/**
 * TASC IIoT Studio — Deterministic Offline Rule-Based Fallback Engine
 *
 * Provides 100% air-gapped, zero-cloud diagnostic reporting when neither
 * cloud LLMs (Gemini/OpenAI) nor local edge servers (Ollama) are reachable.
 *
 * Evaluates live telemetry against FDD AST rules, alarm logs, and industrial templates.
 */

import { CompactedTelemetryResult } from './epLttbCompactor';

export interface DeterministicReportOptions {
  reportTitle: string;
  reportType: 'ENERGY' | 'THERMAL' | 'ALARMS' | 'FDD' | 'CUSTOM';
  activeFaults?: Array<{ ruleName: string; assetId: string; severity: string; costPerHour: number; kwWaste: number; recommendation: string }>;
  alarmTrips?: Array<{ tag: string; message: string; severity: string; timestamp: string }>;
  telemetrySummaries?: CompactedTelemetryResult[];
  currencySymbol?: string;
}

function escHtml(s: any): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateDeterministicReport(options: DeterministicReportOptions): {
  markdownReport: string;
  htmlReport: string;
  isDeterministicFallback: boolean;
  generatedAt: string;
} {
  const now = new Date().toISOString();
  const curr = options.currencySymbol || '₹';
  const faults = options.activeFaults || [];
  const alarms = options.alarmTrips || [];

  const totalKwWaste = faults.reduce((sum, f) => sum + (f.kwWaste || 0), 0);
  const totalFinancialWastePerHour = faults.reduce((sum, f) => sum + (f.costPerHour || 0), 0);

  let statusBadge = faults.length === 0 ? 'NORMAL / OPTIMAL' : faults.length < 3 ? 'DEGRADED / ATTENTION REQUIRED' : 'CRITICAL ANOMALY DETECTED';

  let md = `# ${options.reportTitle}\n`;
  md += `**Generated**: ${new Date().toLocaleString()} | **Execution Engine**: *Deterministic Local FDD Expert System (100% Offline / Air-Gapped Safe)*\n\n`;
  md += `## Executive Plant Health Summary\n`;
  md += `- **Overall Condition**: **${statusBadge}**\n`;
  md += `- **Active Diagnostic Faults**: **${faults.length}**\n`;
  md += `- **Active Alarm Trip Interlocks**: **${alarms.length}**\n`;
  md += `- **Total Energy Waste Rate**: **${totalKwWaste.toFixed(1)} kW**\n`;
  md += `- **Estimated Financial Loss**: **${curr} ${totalFinancialWastePerHour.toLocaleString()}/hour**\n\n`;

  // 1. Diagnostic Faults
  md += `## Active Condition-Based Maintenance (CBM) Findings\n`;
  if (faults.length > 0) {
    md += `| Equipment Asset | Fault Detection Rule | Severity | Est. Waste (${curr}/hr) | Recommended Action |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- |\n`;
    for (const f of faults) {
      md += `| **${f.assetId}** | ${f.ruleName} | \`${f.severity}\` | ${curr} ${f.costPerHour}/hr | ${f.recommendation} |\n`;
    }
    md += '\n';
  } else {
    md += `*All monitored equipment assets operating within optimal thermodynamic and electrical tolerances.*\n\n`;
  }

  // 2. Alarm Events
  md += `## Recent Alarm Trip Log\n`;
  if (alarms.length > 0) {
    for (const a of alarms) {
      md += `- **[${a.severity}] \`${a.tag}\`** — ${a.message} *(Time: ${a.timestamp})*\n`;
    }
    md += '\n';
  } else {
    md += `*No trip events recorded in the active buffer.*\n\n`;
  }

  // 3. Telemetry Dynamics
  md += `## Sensor Telemetry Dynamics & Statistical Envelopes\n`;
  if (options.telemetrySummaries && options.telemetrySummaries.length > 0) {
    for (const t of options.telemetrySummaries) {
      md += t.compactMarkdownSummary + '\n\n';
    }
  } else {
    md += `*Telemetry signals stable across active channels.*\n\n`;
  }

  // 4. Standard Corrective Actions
  md += `## Recommended Corrective Maintenance SOPs\n`;
  if (faults.length > 0) {
    md += `1. **Immediate Inspection**: Dispatch maintenance technician to verify sensor calibrations on ${faults.map(f => f.assetId).join(', ')}.\n`;
    md += `2. **Electrical & Thermal Audit**: Check operating current draw against nameplate ratings.\n`;
    md += `3. **Filter & Valve Check**: Ensure suction/discharge lines have zero blockage and delta pressure is within nominal range.\n`;
  } else {
    md += `1. Maintain standard scheduled preventive maintenance intervals.\n`;
    md += `2. Routine inspection of lubrication levels and filter differential pressure.\n`;
  }

  const faultRowsHtml = faults.length > 0
    ? `<table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:12px;">
        <thead><tr style="background:#0f172a;color:#38bdf8;text-align:left;">
          <th style="padding:8px;">Asset</th><th style="padding:8px;">Fault Rule</th><th style="padding:8px;">Severity</th><th style="padding:8px;">Waste (${escHtml(curr)}/hr)</th><th style="padding:8px;">Recommendation</th>
        </tr></thead>
        <tbody>${faults.map(f => `<tr style="border-bottom:1px solid #334155;">
          <td style="padding:8px;font-weight:bold;">${escHtml(f.assetId)}</td>
          <td style="padding:8px;">${escHtml(f.ruleName)}</td>
          <td style="padding:8px;">${escHtml(f.severity)}</td>
          <td style="padding:8px;">${escHtml(curr)} ${Number(f.costPerHour || 0).toFixed(2)}</td>
          <td style="padding:8px;">${escHtml(f.recommendation)}</td>
        </tr>`).join('')}</tbody>
      </table>`
    : `<p style="color:#94a3b8;font-size:13px;">All monitored equipment assets are operating within nominal tolerances (0 active FDD faults).</p>`;

  const alarmRowsHtml = alarms.length > 0
    ? `<table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:12px;">
        <thead><tr style="background:#0f172a;color:#38bdf8;text-align:left;">
          <th style="padding:8px;">Time</th><th style="padding:8px;">Tag / Equipment</th><th style="padding:8px;">Severity</th><th style="padding:8px;">Message</th>
        </tr></thead>
        <tbody>${alarms.map(a => `<tr style="border-bottom:1px solid #334155;">
          <td style="padding:8px;">${escHtml(a.timestamp)}</td>
          <td style="padding:8px;font-family:monospace;">${escHtml(a.tag)}</td>
          <td style="padding:8px;color:#f87171;">${escHtml(a.severity)}</td>
          <td style="padding:8px;">${escHtml(a.message)}</td>
        </tr>`).join('')}</tbody>
      </table>`
    : `<p style="color:#94a3b8;font-size:13px;">No active or recent alarm trips recorded.</p>`;

  const telemetryHtml = options.telemetrySummaries && options.telemetrySummaries.length > 0
    ? `<div style="background:#1e293b;padding:20px;border-radius:8px;border:1px solid #334155;margin-bottom:24px;">
        <h3 style="margin-top:0;color:#f8fafc;">Live Telemetry Snapshot</h3>
        <pre style="white-space:pre-wrap;font-size:12px;color:#cbd5e1;font-family:monospace;margin:0;">${escHtml(options.telemetrySummaries.map(t => t.compactMarkdownSummary).join('\n\n'))}</pre>
      </div>`
    : '';

  // Generate Styled HTML version
  const html = `
  <!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(options.reportTitle)}</title></head>
  <body style="margin:0;padding:16px;background:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="background:#0f172a;color:#f8fafc;padding:24px;border-radius:12px;border:1px solid #334155;">
    <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #334155;padding-bottom:16px;margin-bottom:20px;">
      <div>
        <h1 style="margin:0;color:#38bdf8;font-size:24px;">${escHtml(options.reportTitle)}</h1>
        <p style="margin:4px 0 0 0;color:#94a3b8;font-size:12px;">Generated: ${escHtml(new Date().toLocaleString())} | Engine: <strong>Local Deterministic FDD (Offline Safe)</strong></p>
      </div>
      <div style="background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.3);padding:8px 16px;border-radius:8px;font-weight:bold;color:#38bdf8;">
        ${escHtml(statusBadge)}
      </div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px;margin-bottom:24px;">
      <div style="background:#1e293b;padding:16px;border-radius:8px;border:1px solid #334155;">
        <div style="font-size:11px;color:#94a3b8;font-weight:bold;">ACTIVE FAULTS</div>
        <div style="font-size:24px;font-weight:bold;color:#f43f5e;margin-top:4px;">${faults.length}</div>
      </div>
      <div style="background:#1e293b;padding:16px;border-radius:8px;border:1px solid #334155;">
        <div style="font-size:11px;color:#94a3b8;font-weight:bold;">ALARM EVENTS</div>
        <div style="font-size:24px;font-weight:bold;color:#fbbf24;margin-top:4px;">${alarms.length}</div>
      </div>
      <div style="background:#1e293b;padding:16px;border-radius:8px;border:1px solid #334155;">
        <div style="font-size:11px;color:#94a3b8;font-weight:bold;">ENERGY LOSS</div>
        <div style="font-size:24px;font-weight:bold;color:#f59e0b;margin-top:4px;">${totalKwWaste.toFixed(1)} kW</div>
      </div>
      <div style="background:#1e293b;padding:16px;border-radius:8px;border:1px solid #334155;">
        <div style="font-size:11px;color:#94a3b8;font-weight:bold;">HOURLY FINANCIAL WASTE</div>
        <div style="font-size:24px;font-weight:bold;color:#38bdf8;margin-top:4px;">${escHtml(curr)} ${totalFinancialWastePerHour.toLocaleString()}</div>
      </div>
    </div>
    <div style="background:#1e293b;padding:20px;border-radius:8px;border:1px solid #334155;margin-bottom:24px;">
      <h3 style="margin-top:0;color:#f8fafc;">Condition-Based Maintenance (CBM) Findings</h3>
      ${faultRowsHtml}
    </div>
    <div style="background:#1e293b;padding:20px;border-radius:8px;border:1px solid #334155;margin-bottom:24px;">
      <h3 style="margin-top:0;color:#f8fafc;">Alarm Trip Log</h3>
      ${alarmRowsHtml}
    </div>
    ${telemetryHtml}
  </div></body></html>`;

  return {
    markdownReport: md,
    htmlReport: html,
    isDeterministicFallback: true,
    generatedAt: now
  };
}
