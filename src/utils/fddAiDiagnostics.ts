import { FddActiveFault, FddAiDiagnosticReport, FddState } from './fddTypes';
import { queryHistoricalRange } from './trendHistorianEngine';
import { getCurrencySymbol } from './currencyManager';
import { pythonBridge } from '../services/ai/pythonBridgeClient';

export interface FddJevOptions {
  provider?: string;
  server_url?: string;
  model_id?: string;
}

/**
 * Pre-processes 30-minute historical telemetry into a compact statistical feature matrix
 * to avoid token bloat and enable sub-second AI reasoning.
 */
export async function extractFaultStatisticalFeatures(
  fault: FddActiveFault
): Promise<Record<string, { min: number; max: number; avg: number; slopePerHour: number; sampleCount: number }>> {
  const features: Record<string, { min: number; max: number; avg: number; slopePerHour: number; sampleCount: number }> = {};
  const endMs = fault.triggerTimestampMs || Date.now();
  const startMs = endMs - 30 * 60 * 1000; // 30 minutes pre-fault window

  const tagKeys = Object.keys(fault.triggerValues || {});
  for (const tag of tagKeys) {
    try {
      const points = await queryHistoricalRange(tag, startMs, endMs, 100);
      if (points && points.length > 1) {
        const values = points.map(p => typeof p.v === 'number' ? p.v : Number(p.v)).filter(v => !isNaN(v));
        if (values.length > 0) {
          const min = Math.min(...values);
          const max = Math.max(...values);
          const avg = values.reduce((a, b) => a + b, 0) / values.length;

          // Compute linear regression slope (rate of change per hour)
          const firstVal = values[0];
          const lastVal = values[values.length - 1];
          const slopePerHour = Math.round(((lastVal - firstVal) / 0.5) * 100) / 100; // 0.5 hours

          features[tag] = {
            min: Math.round(min * 100) / 100,
            max: Math.round(max * 100) / 100,
            avg: Math.round(avg * 100) / 100,
            slopePerHour,
            sampleCount: values.length
          };
        }
      }
    } catch {}
  }

  return features;
}

/**
 * Generates a JEV / Laya calibrated Root Cause Analysis + Maintenance Routing report
 * from live fault telemetry and 30-min statistical slope features, falling back cleanly
 * to rule-based heuristics when local JEV providers are offline.
 */
export async function runFddRootCauseAnalysis(
  fault: FddActiveFault,
  jevOptions: FddJevOptions = { provider: 'auto', model_id: 'auto' }
): Promise<FddAiDiagnosticReport> {
  const statFeatures = await extractFaultStatisticalFeatures(fault);
  const nowIso = new Date().toISOString();

  const report: FddAiDiagnosticReport = {
    reportId: `rca_${fault.faultId}_${Date.now()}`,
    faultId: fault.faultId,
    assetName: fault.assetName,
    timestamp: nowIso,
    probableCauses: [],
    immediateActions: [],
    preventiveRecommendations: [],
    estimatedCostAvoidance: Math.round(fault.costPerHour * 24 * 100) / 100
  };

  // Format deterministic telemetry + 30-min slope packet for JEV/Laya
  const statLines = Object.entries(statFeatures)
    .map(([tag, s]) => `${tag}: avg=${s.avg}, min=${s.min}, max=${s.max}, slope=${s.slopePerHour}/hr (${s.sampleCount} pts)`)
    .join('; ');
  const fddTelemetry = [
    `FDD FAULT EVALUATION: Asset="${fault.assetName}" (Category: ${fault.category})`,
    `RULE: "${fault.ruleName}" | Severity: ${fault.severity} | Duration: ${Math.round(fault.durationSeconds / 60)} min | Waste: ${fault.energyWasteKw} kW`,
    `TRIGGER VALUES: ${JSON.stringify(fault.triggerValues || {})}`,
    statLines ? `30M TREND SLOPES: ${statLines}` : '30M TREND SLOPES: No multi-point historian window available'
  ].join('\n');

  try {
    const isRealJev = (b?: string) => Boolean(b) && !/fallback|unknown|none/i.test(String(b));
    const [rca, maint, pred] = await Promise.all([
      pythonBridge.runRootCauseAnalysis(fddTelemetry, jevOptions).catch(() => null),
      pythonBridge.scheduleMaintenance(fddTelemetry, jevOptions).catch(() => null),
      pythonBridge.predictEarlyWarning(fddTelemetry, jevOptions).catch(() => null),
    ]);

    if (rca && isRealJev(rca.backend) && rca.answers) {
      const dist = rca.probabilities?.primary_root_cause || {};
      const sortedCauses = Object.entries(dist)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 3);

      const evidenceLine = statLines
        ? `30m Slopes: ${statLines} | Trigger: ${JSON.stringify(fault.triggerValues)}`
        : `Initiating event: ${rca.initiating_event.replace(/_/g, ' ')} | Target: ${rca.subsystem_target.replace(/_/g, ' ')} | Values: ${JSON.stringify(fault.triggerValues)}`;

      report.probableCauses = (sortedCauses.length > 0
        ? sortedCauses
        : [[rca.primary_root_cause, rca.confidence ?? 0.8]]
      ).map(([cause, prob], idx) => ({
        cause: String(cause).replace(/_/g, ' '),
        confidence: Math.round(Number(prob) * 1000) / 10,
        evidence: idx === 0
          ? evidenceLine
          : `Calibrated runner-up (${Math.round(Number(prob) * 1000) / 10}% via ${rca.backend})`
      }));

      report.immediateActions = [
        `[${rca.severity_badge}] ${rca.immediate_rec_safety_action.replace(/_/g, ' ')} on ${rca.subsystem_target.replace(/_/g, ' ')}`,
        `Mitigate collateral 60s risk: ${rca.secondary_damage_risk.replace(/_/g, ' ')}`
      ];

      if (maint && maint.answers) {
        const wear = maint.answers.wear_status || 'MODERATE_WEAR';
        const win = maint.answers.maintenance_window || 'NEXT_SHIFT';
        const part = maint.answers.part_dispatch || 'NONE';
        report.preventiveRecommendations.push(
          `Wear Stage: ${wear.replace(/_/g, ' ')} (${Math.round((maint.confidence?.wear_status ?? 0.7) * 100)}%)`,
          `Service Window: ${win.replace(/_/g, ' ')} | Spare Part Kit: ${part.replace(/_/g, ' ')}`
        );
      }
      if (pred && pred.answers) {
        report.preventiveRecommendations.push(
          `Trend Trajectory: ${pred.answers.degradation_trend?.replace(/_/g, ' ') || 'N/A'} | Action: ${(pred.answers.early_warning_action || '').replace(/_/g, ' ')}`
        );
      }

      report.jevMeta = {
        backend: rca.backend || 'jev',
        latencyMs: Math.round(((rca.latencyMs || 0) + (maint?.executionTimeMs || 0)) * 10) / 10,
        overallRoute: rca.overallRoute,
        predictionSet: rca.predictionSets?.primary_root_cause,
        jevConfidence: rca.jevConfidence,
        wearStatus: maint?.answers?.wear_status,
        maintenanceWindow: maint?.answers?.maintenance_window,
        partDispatch: maint?.answers?.part_dispatch,
        trendPrediction: pred?.answers?.degradation_trend,
        failureHorizon: pred?.answers?.failure_horizon,
      };
      return report;
    }
  } catch (err) {
    console.warn('[FDD] JEV RCA failed, using deterministic baseline:', err);
  }

  // Deterministic rule-based baseline when local JEV providers are unavailable

  const cat = fault.category.toLowerCase();
  const ruleName = fault.ruleName.toLowerCase();

  if (cat.includes('chiller') || ruleName.includes('chiller')) {
    report.probableCauses = [
      {
        cause: 'Fouled Condenser Tubes / Reduced Chilled Water Flow',
        confidence: 88,
        evidence: `Discharge temperature climbed while flow remained restricted. Triggered values: ${JSON.stringify(fault.triggerValues)}`
      },
      {
        cause: 'Stuck Expansion Valve or Refrigerant Undercooling',
        confidence: 72,
        evidence: 'Rapid temperature creep accompanied by sub-optimal evaporator pressure.'
      }
    ];
    report.immediateActions = [
      'Inspect chilled water primary bypass valve and circulating pump status.',
      'Check refrigerant suction/discharge differential pressure gauges.',
      'Verify condenser water cooling tower approach temperature.'
    ];
    report.preventiveRecommendations = [
      'Schedule chemical de-scaling and tube bundle brush cleaning within 7 days.',
      'Calibrate flow differential pressure transmitter.',
      'Verify water treatment biocide dosing schedule.'
    ];
  } else if (cat.includes('ahu') || ruleName.includes('filter')) {
    report.probableCauses = [
      {
        cause: 'HEPA / Pre-Filter Particulate Saturation',
        confidence: 94,
        evidence: `High differential pressure across filter bank with elevated motor current draw.`
      },
      {
        cause: 'Supply Air Damper Partial Jamming',
        confidence: 65,
        evidence: 'Airflow restriction forcing fan VFD to ramp to max current output.'
      }
    ];
    report.immediateActions = [
      'Switch AHU to secondary bypass or reduce VFD speed to prevent motor thermal overload.',
      'Perform visual inspection of pre-filter and bag filter differential magnehelic gauges.'
    ];
    report.preventiveRecommendations = [
      'Replace primary G4 pre-filters and inspect F8 secondary filters.',
      'Check fan drive belt tension and alignment.'
    ];
  } else if (cat.includes('compressor')) {
    report.probableCauses = [
      {
        cause: 'Compressor Unloader Valve Failure or Air-End Leakage',
        confidence: 85,
        evidence: `Discharge pressure below target despite motor pulling full rated current load.`
      },
      {
        cause: 'Downstream Main Airline Rupture or Blow-off Valve Stuck Open',
        confidence: 75,
        evidence: 'Excess volume consumption preventing system pressure buildup.'
      }
    ];
    report.immediateActions = [
      'Inspect air receiver tank drain valve and solenoid blowdown valve.',
      'Check compressor oil separator differential pressure.'
    ];
    report.preventiveRecommendations = [
      'Perform ultrasonic compressed air leak survey across main headers.',
      'Service air inlet throttle valve and replace separator element.'
    ];
  } else if (cat.includes('fan') || ruleName.includes('vibration')) {
    report.probableCauses = [
      {
        cause: 'Bearing Race Fatigue or Lubricant Breakdown',
        confidence: 90,
        evidence: `Vibration RMS velocity exceeded ISO 10816 threshold (> 4.5 mm/s).`
      },
      {
        cause: 'Impeller Blade Dust Accumulation / Dynamic Unbalance',
        confidence: 78,
        evidence: 'Progressive steady vibration increase over runtime hours.'
      }
    ];
    report.immediateActions = [
      'Inspect bearing housing temperature using infrared thermometer.',
      'Check for loose foundation mounting anchor bolts.'
    ];
    report.preventiveRecommendations = [
      'Re-grease bearings using manufacturer-specified Polyurea synthetic grease.',
      'Perform dynamic in-situ rotor balancing.'
    ];
  } else {
    report.probableCauses = [
      {
        cause: 'Operating Parameter Envelope Breach',
        confidence: 80,
        evidence: `Telemetry breached multi-variable threshold criteria: ${JSON.stringify(fault.triggerValues)}`
      }
    ];
    report.immediateActions = [
      'Verify physical sensor calibration and signal wiring.',
      'Inspect connected mechanical actuators and drive status.'
    ];
    report.preventiveRecommendations = [
      'Review operational setpoints and schedule preventative servicing.'
    ];
  }

  return report;
}

/**
 * Natural Language Query Handler for FDD
 * Converts plain English into structured insights and diagnostics.
 */
export function queryFddNaturalLanguage(
  prompt: string,
  state: FddState
): string {
  const query = prompt.toLowerCase();
  const sym = getCurrencySymbol();

  if (query.includes('active') || query.includes('current') || query.includes('what faults') || query.includes('status')) {
    if (state.activeFaults.length === 0) {
      return '**All Systems Normal**: No active faults or operating envelope violations are currently detected.';
    }
    const rows = state.activeFaults.map(f => 
      `| **${f.assetName}** | ${f.severity} | ${f.ruleName} | ${Math.floor(f.durationSeconds / 60)} min | ${sym}${f.costPerHour}/hr |`
    ).join('\n');

    return `### Active Faults Detected (${state.activeFaults.length})\n\n| Asset | Severity | Fault Description | Duration | Financial Impact |\n| :--- | :--- | :--- | :--- | :--- |\n${rows}\n\n**Total Financial Waste Rate:** ${sym}${state.kpis.totalCostPerHour}/hr (${state.kpis.totalEnergyWasteKw} kW excess power)`;
  }

  if (query.includes('chiller')) {
    const chillerFaults = state.activeFaults.filter(f => f.category === 'chiller' || f.assetName.toLowerCase().includes('chiller'));
    const chillerAsset = state.assets.find(a => a.category === 'chiller');
    return `### Chiller Health & Fault Summary\n- **Asset:** ${chillerAsset?.name || 'York 450 TR Chiller'}\n- **Health Index:** ${chillerAsset?.healthIndex || 88}%\n- **Active Faults:** ${chillerFaults.length}\n${chillerFaults.map(f => `- **${f.severity}:** ${f.ruleName} (Wasting ${sym}${f.costPerHour}/hr)`).join('\n') || '- Operating within optimal thermal envelope.'}`;
  }

  if (query.includes('cost') || query.includes('money') || query.includes('financial') || query.includes('waste')) {
    return `### FDD Financial Impact & Energy Waste\n- **Current Financial Waste Rate:** ${sym}${state.kpis.totalCostPerHour}/hr\n- **Excess Power Draw:** ${state.kpis.totalEnergyWasteKw} kW\n- **Accumulated Today:** ${sym}${state.kpis.accumulatedDailyCost}\n- **Top Offender:** ${state.activeFaults[0]?.assetName || 'None'} (${sym}${state.activeFaults[0]?.costPerHour || 0}/hr)`;
  }

  if (query.includes('work order') || query.includes('maintenance') || query.includes('schedule')) {
    const orders = state.workOrders;
    if (orders.length === 0) return '**Maintenance Schedule**: No open work orders currently scheduled.';
    return `### Maintenance Schedule (${orders.length} orders)\n` + orders.map(o => `- **[${o.priority}] ${o.title}** on *${o.assetName}* (Status: \`${o.status}\`, Due: ${o.dueIso.split('T')[0]})`).join('\n');
  }

  // Default overview
  return `### TASC FDD Predictive Module Status\n- **Monitored Assets:** ${state.assets.length}\n- **Active Faults:** ${state.kpis.activeCount} (${state.kpis.criticalCount} Critical, ${state.kpis.highCount} High)\n- **Plant Average Health Index:** ${state.kpis.avgHealthIndex}%\n- **Energy Waste Rate:** ${state.kpis.totalEnergyWasteKw} kW (${sym}${state.kpis.totalCostPerHour}/hr)\n- **Open Work Orders:** ${state.kpis.openWorkOrdersCount}`;
}
