"""
jev_decision.scada_decisions — Industrial Automation & SCADA IIoT Decision Pack
==============================================================================
Pre-configured, low-latency decision schemas for factory floor, PLC/DCS,
sensor telemetry classification, safety interlocks, and Root Cause Analysis (RCA).
"""

from typing import Dict, Any, List
from .client import JevClient, JevResult
from .schema import DecisionSchema, DecisionField


class ScadaDecisions:
    """Pre-built SCADA IIoT decision schemas and high-level methods."""

    # 1. Alarm Classification & Priority Routing (ISA-18.2)
    ALARM_ROUTING = DecisionSchema({
        "severity": DecisionField(
            description="Alarm severity level based on ISA-18.2 safety threshold",
            field_type="score",
            choices=["CRITICAL", "HIGH", "MEDIUM", "LOW", "NORMAL"],
            criteria={
                "CRITICAL": "Safety trip hazard, relief threshold exceeded, or acute physical damage risk",
                "HIGH": "Active process fault or abnormal trip requiring prompt operator response",
                "MEDIUM": "Degraded operation or sustained drift needing scheduled corrective work",
                "LOW": "Early advisory deviation within recoverable operating limits",
                "NORMAL": "All monitored tags healthy within nominal steady-state limits",
            },
        ),
        "target_subsystem": DecisionField(
            description="Affected plant subsystem",
            choices=["POWER_GRID", "COOLING_LOOP", "COMPRESSOR_STAGE", "REACTOR_VESSEL", "EXHAUST_VENT", "HYDRAULIC_UNIT"],
            criteria={
                "POWER_GRID": "Main incomer, transformer, MCC switchgear, bus voltage/current or power quality",
                "COOLING_LOOP": "Centrifugal pumps, chillers, cooling water headers, flow or exchanger temperature",
                "COMPRESSOR_STAGE": "Compressed air headers, receivers, discharge pressure or compressor skid",
                "REACTOR_VESSEL": "Process vessel/boiler temperature, pressure or exothermic reaction control",
                "EXHAUST_VENT": "AHU ventilation, extraction fans, damper airflow or scrubber ducting",
                "HYDRAULIC_UNIT": "High-pressure hydraulic power pack, actuator oil temperature or line pressure",
            },
        ),
        "immediate_action": DecisionField(
            description="Automated safety action matching the diagnosed severity and subsystem",
            stage=2,
            choices=["EMERGENCY_SHUTDOWN", "RELIEF_VALVE_OPEN", "REDUCE_LOAD_50", "START_BACKUP_PUMP", "LOG_AND_MONITOR", "NO_ACTION"],
            criteria={
                "EMERGENCY_SHUTDOWN": "Execute ESD trip immediately due to critical mechanical/thermal/electrical hazard",
                "RELIEF_VALVE_OPEN": "Vent excess downstream or vessel overpressure via relief bypass",
                "REDUCE_LOAD_50": "Shed load or derate demand to stabilize motor current or thermal excursion",
                "START_BACKUP_PUMP": "Transfer duty to redundant standby skid while isolating primary pump",
                "LOG_AND_MONITOR": "Keep asset running, log event trend, and inspect on next check",
                "NO_ACTION": "Readings nominal; no corrective intervention needed",
            },
        ),
        "operator_notification": DecisionField(
            description="Urgency of human operator escalation",
            stage=2,
            choices=["CALL_CONTROL_ROOM", "PAGE_ENGINEER", "DASHBOARD_BANNER", "SILENT_LOG"],
        )
    })

    # 2. Root Cause Analysis (RCA) & Alarm Avalanche Triage
    ROOT_CAUSE_ANALYSIS = DecisionSchema({
        "primary_root_cause": DecisionField(
            description="The initiating physical, electrical, or instrumentation root cause failure",
            choices=[
                "SUCTION_STARVATION_CAVITATION",
                "MECHANICAL_BEARING_SEIZURE",
                "ELECTRICAL_MOTOR_OVERLOAD",
                "DISCHARGE_LINE_BLOCKAGE",
                "THERMAL_RUNAWAY_EXCURSION",
                "SENSOR_TRANSMITTER_FAILURE",
                "POWER_SUPPLY_SAG_SURGE",
                "OPERATOR_MANUAL_VALVE_ERROR",
                "ELECTRICAL_PHASE_IMBALANCE_OR_LOW_POWER_FACTOR",
                "HVAC_AIRFLOW_OR_FILTER_BLOCKAGE",
                "CHILLER_REFRIGERANT_OR_COMPRESSOR_FAULT",
                "PLC_OR_NETWORK_COMMUNICATION_LOSS",
                "SETPOINT_OR_CONTROL_LOGIC_ERROR",
                "NORMAL_TRANSIENT_DYNAMICS"
            ],
            criteria={
                "SUCTION_STARVATION_CAVITATION": "Low pump inlet/suction pressure paired with vibration spike and flow collapse",
                "MECHANICAL_BEARING_SEIZURE": "Severe bearing vibration and temperature rise with normal suction pressure and flow",
                "ELECTRICAL_MOTOR_OVERLOAD": "Motor overcurrent trip, locked rotor amps, or thermal overload relay trip",
                "DISCHARGE_LINE_BLOCKAGE": "High discharge pressure spike with low/zero flow against closed outlet valve",
                "THERMAL_RUNAWAY_EXCURSION": "Uncontrolled temperature climb exceeding heat removal capacity",
                "SENSOR_TRANSMITTER_FAILURE": "Single isolated transmitter fault/bad quality contradicting corroborating tags",
                "POWER_SUPPLY_SAG_SURGE": "Utility bus undervoltage sag, swell, or transient supply trip",
                "OPERATOR_MANUAL_VALVE_ERROR": "Flow path isolated or throttled due to manual valve position mismatch",
                "ELECTRICAL_PHASE_IMBALANCE_OR_LOW_POWER_FACTOR": "Unbalanced phase currents/voltages or degraded kVAR/power factor",
                "HVAC_AIRFLOW_OR_FILTER_BLOCKAGE": "High fan/filter differential pressure with reduced AHU supply airflow",
                "CHILLER_REFRIGERANT_OR_COMPRESSOR_FAULT": "High chiller approach temp, compressor fault, or low refrigerant charge",
                "PLC_OR_NETWORK_COMMUNICATION_LOSS": "Modbus/OPC-UA polling timeout, stale timestamps, or BAD comm quality",
                "SETPOINT_OR_CONTROL_LOGIC_ERROR": "Loop hunting, saturated PID output, or incorrect PLC setpoint/interlock state",
                "NORMAL_TRANSIENT_DYNAMICS": "Expected startup/changeover transient within normal engineering envelopes",
            },
        ),
        "initiating_event": DecisionField(
            description="Which event in the alarm cascade occurred first",
            choices=[
                "PRESSURE_DROP_INLET",
                "CURRENT_OVERLOAD_MOTOR",
                "VIBRATION_SPIKE_STAGE",
                "TEMPERATURE_LIMIT_EXCEEDED",
                "VALVE_FEEDBACK_FAULT",
                "FLOW_RATE_ZERO_DROP",
                "ENERGY_DEMAND_SPIKE",
                "AIRFLOW_OR_DIFFERENTIAL_PRESSURE_DROP",
                "COMMUNICATION_TIMEOUT_BAD_QUALITY"
            ],
            criteria={
                "PRESSURE_DROP_INLET": "Suction/inlet header pressure fell below cavitation NPSHr threshold first",
                "CURRENT_OVERLOAD_MOTOR": "Motor phase current exceeded FLA/trip curve first",
                "VIBRATION_SPIKE_STAGE": "Radial/axial RMS vibration crossed alarm/trip threshold first",
                "TEMPERATURE_LIMIT_EXCEEDED": "Process, winding, or bearing temperature crossed high limit first",
                "VALVE_FEEDBACK_FAULT": "Actuator position feedback disagreed with open/close command",
                "FLOW_RATE_ZERO_DROP": "Primary mass or volumetric flow dropped sharply toward zero",
                "ENERGY_DEMAND_SPIKE": "Electrical kW/kVA demand surged abnormally above baseline",
                "AIRFLOW_OR_DIFFERENTIAL_PRESSURE_DROP": "Duct static pressure or filter DP indicated airflow starvation",
                "COMMUNICATION_TIMEOUT_BAD_QUALITY": "PLC/RTU telemetry packet timeout or communication link quality loss",
            },
        ),
        "severity_badge": DecisionField(
            description="Overall plant risk severity badge",
            field_type="score",
            choices=["CRITICAL", "HIGH", "MEDIUM", "LOW"],
            criteria={
                "CRITICAL": "Equipment trip, safety hazard, or imminent mechanical/electrical damage",
                "HIGH": "Active fault impairing production that requires immediate operator action",
                "MEDIUM": "Localized abnormality with backup margin; schedule corrective maintenance",
                "LOW": "Minor advisory or normal steady-state transient",
            },
        ),
        "immediate_rec_safety_action": DecisionField(
            description="Best physical action for the Stage-1 root cause right now",
            stage=2,
            choices=[
                "TRIP_MAIN_CIRCUIT_BREAKER",
                "OPEN_SUCTION_LINE_VALVE",
                "OPEN_PRESSURE_RELIEF_VALVE",
                "SWITCH_TO_BACKUP_SKID",
                "ACTIVATE_COOLING_BOOST",
                "ISOLATE_FEED_STREAM",
                "RESET_TRIP_LATCH_AND_MONITOR",
                "DISPATCH_ELECTRICIAN",
                "SHED_NON_CRITICAL_LOAD",
                "CHECK_PLC_AND_NETWORK_LINK",
                "DISPATCH_HVAC_TECHNICIAN"
            ],
            criteria={
                "TRIP_MAIN_CIRCUIT_BREAKER": "Isolate electrical power for motor overload, short circuit, or phase fault",
                "OPEN_SUCTION_LINE_VALVE": "Restore pump suction flow / clear suction strainer for cavitation starvation",
                "OPEN_PRESSURE_RELIEF_VALVE": "Relieve excessive discharge blockage or vessel overpressure",
                "SWITCH_TO_BACKUP_SKID": "Fail over to standby skid to maintain process flow during mechanical/bearing failure",
                "ACTIVATE_COOLING_BOOST": "Increase cooling water/chiller capacity to arrest thermal excursion",
                "ISOLATE_FEED_STREAM": "Close feed isolation valve during runaway or downstream containment risk",
                "RESET_TRIP_LATCH_AND_MONITOR": "No physical fault present; reset latched trip/verify sensor quality",
                "DISPATCH_ELECTRICIAN": "Inspect MCC starter, CT/PT wiring, power factor bank, or power supply",
                "SHED_NON_CRITICAL_LOAD": "Reduce peak electrical demand during energy/tariff excursion",
                "CHECK_PLC_AND_NETWORK_LINK": "Verify Modbus/OPC-UA gateway, PLC ethernet link, or fieldbus wiring",
                "DISPATCH_HVAC_TECHNICIAN": "Inspect AHU filters, chilled water coil, belts, or refrigerant charge",
            },
        ),
        "subsystem_target": DecisionField(
            description="Exact plant zone or skid to dispatch response team to",
            stage=2,
            choices=[
                "PUMP_SKID_PRIMARY",
                "BOILER_STEAM_HEADER",
                "ELECTRICAL_MCC_ROOM",
                "DISTILLATION_COLUMN",
                "FEEDWATER_STORAGE_TANK",
                "FIELD_INSTRUMENT_JUNCTION",
                "HVAC_AHU_CHILLER_PLANT",
                "ENERGY_METERING_SUBSTATION",
                "CONTROL_NETWORK_PLC_PANEL"
            ]
        ),
        "secondary_damage_risk": DecisionField(
            description="Collateral asset damage risk within 60s if uncontained",
            stage=2,
            choices=[
                "IMPELLER_CAVITATION_EROSION",
                "STATOR_WINDING_BURNOUT",
                "PIPE_WATERHAMMER_RUPTURE",
                "SEAL_OVERHEAT_LEAKAGE",
                "TRANSFORMER_OR_CABLE_OVERHEATING",
                "LOSS_OF_MONITORING_VISIBILITY",
                "NONE_TRANSIENT_SAFE"
            ]
        )
    })

    # 3. Sensor Telemetry & Anomaly Diagnosis
    SENSOR_DIAGNOSIS = DecisionSchema({
        "signal_health": DecisionField(
            description="Integrity of sensor electrical signal",
            choices=["VALID", "SPIKE_TRANSIENT", "DRIFT_DEGRADATION", "OPEN_CIRCUIT", "STUCK_VALUE"],
            criteria={
                "VALID": "Live sensor tracking process dynamics cleanly within expected range and noise band",
                "SPIKE_TRANSIENT": "Short impulsive EMI/outlier spike inconsistent with physical inertia",
                "DRIFT_DEGRADATION": "Gradual zero/span bias diverging from redundant process measurements",
                "OPEN_CIRCUIT": "0 mA / NaN / out-of-range rail indicating broken loop or disconnected wire",
                "STUCK_VALUE": "Flat-lined constant reading despite active pump/valve state transitions",
            },
        ),
        "physical_state": DecisionField(
            description="Underlying process state assessment",
            choices=["STABLE_OPERATION", "OVER_PRESSURE", "THERMAL_RUNAWAY", "CAVITATION", "VIBRATION_FATIGUE"],
            criteria={
                "STABLE_OPERATION": "Actual physical process is steady and healthy",
                "OVER_PRESSURE": "Sustained elevated line/vessel pressure near or above high limit",
                "THERMAL_RUNAWAY": "Rising process/winding temperature exceeding safe limit",
                "CAVITATION": "Low suction pressure with turbulent flow/vibration fluctuations",
                "VIBRATION_FATIGUE": "Elevated mechanical vibration spectrum indicating wear or unbalance",
            },
        ),
        "calibration_needed": DecisionField(
            description="Whether the field transmitter requires zero/span recalibration or loop repair",
            field_type="boolean",
            stage=2,
            choices=["true", "false"],
            criteria={
                "true": "Signal health indicates drift, stuck reading, or open circuit needing calibration/check",
                "false": "Sensor signal accurately reflects true physical process state",
            },
        )
    })

    # 4. Preventive Maintenance Scheduling
    MAINTENANCE_ROUTING = DecisionSchema({
        "wear_status": DecisionField(
            description="Estimated mechanical/thermal wear stage",
            field_type="score",
            choices=["OPTIMAL", "EARLY_WEAR", "MODERATE_WEAR", "CRITICAL_FAILURE_IMMINENT"],
            criteria={
                "OPTIMAL": "Vibration, temperature, and hours cleanly within OEM baseline",
                "EARLY_WEAR": "Early measurable drift/vibration trend above baseline; asset healthy",
                "MODERATE_WEAR": "Sustained bearing/seal/filter degradation needing planned intervention",
                "CRITICAL_FAILURE_IMMINENT": "Severe mechanical/thermal wear threatening imminent breakdown",
            },
        ),
        "maintenance_window": DecisionField(
            description="Recommended servicing timeframe matched to wear severity",
            stage=2,
            choices=["IMMEDIATE_STOP", "NEXT_SHIFT", "WEEKLY_SHUTDOWN", "MONTHLY_OVERHAUL", "RUN_TO_FAILURE"],
            criteria={
                "IMMEDIATE_STOP": "Isolate and stop asset immediately to avoid catastrophic damage",
                "NEXT_SHIFT": "Schedule corrective maintenance at the next shift handover",
                "WEEKLY_SHUTDOWN": "Plan work order for upcoming weekly scheduled maintenance window",
                "MONTHLY_OVERHAUL": "Include in standard monthly preventive maintenance cycle",
                "RUN_TO_FAILURE": "Monitor normal wear; non-critical auxiliary requires no intervention",
            },
        ),
        "part_dispatch": DecisionField(
            description="Primary spare parts kit required for servicing",
            stage=2,
            choices=["BEARING_KIT", "SEAL_PACK", "IMPELLER_ASSY", "LUBRICANT_TOPUP", "NONE"],
            criteria={
                "BEARING_KIT": "Rolling element bearing kit for radial/axial vibration or overheat",
                "SEAL_PACK": "Mechanical shaft seal / packing kit for suction or pressure leakage",
                "IMPELLER_ASSY": "Impeller/rotor assembly for cavitation erosion or unbalance damage",
                "LUBRICANT_TOPUP": "Oil/grease replenishment for early friction or lubrication drift",
                "NONE": "Inspection/cleaning/calibration only; no spare parts needed",
            },
        )
    })

    # 4b. Predictive Early Warning & Pre-Fault Drift Diagnosis (before hard alarm trips)
    PREDICTIVE_EARLY_WARNING = DecisionSchema({
        "degradation_trend": DecisionField(
            description="Pre-fault telemetry regression trend and anomaly trajectory",
            choices=[
                "STABLE_BASELINE",
                "GRADUAL_THERMAL_CREEP",
                "BEARING_VIBRATION_ESCALATION",
                "FOULING_OR_FILTER_CLOGGING",
                "SUCTION_OR_PRESSURE_INSTABILITY",
                "ELECTRICAL_INSULATION_OR_PHASE_DRIFT",
            ],
            criteria={
                "STABLE_BASELINE": "Near-zero 30-min slope; signals steady within normal noise margin",
                "GRADUAL_THERMAL_CREEP": "Positive temperature slope/hr indicating cooling deficit or friction",
                "BEARING_VIBRATION_ESCALATION": "Rising RMS vibration trend before trip threshold is crossed",
                "FOULING_OR_FILTER_CLOGGING": "Rising differential pressure or falling heat transfer efficiency",
                "SUCTION_OR_PRESSURE_INSTABILITY": "Oscillating suction/discharge pressure or erratic valve tracking",
                "ELECTRICAL_INSULATION_OR_PHASE_DRIFT": "Creeping motor current, phase imbalance, or degrading power factor",
            },
        ),
        "failure_horizon": DecisionField(
            description="Estimated urgency before hard trip or production impact",
            field_type="score",
            choices=["NOMINAL_LONG_HORIZON", "WATCH_DAYS", "PRE_ALARM_HOURS", "IMMINENT_TRIP_MINUTES"],
            criteria={
                "NOMINAL_LONG_HORIZON": "Healthy long-term trajectory; no trip expected within 7+ days",
                "WATCH_DAYS": "Slow drift requiring inspection within days",
                "PRE_ALARM_HOURS": "Accelerating slope likely to cross alarm limits within hours",
                "IMMINENT_TRIP_MINUTES": "Steep excursion approaching interlock trip immediately",
            },
        ),
        "early_warning_action": DecisionField(
            description="Proactive intervention to prevent unplanned downtime",
            stage=2,
            choices=[
                "CONTINUE_BASELINE_MONITORING",
                "CREATE_PREVENTIVE_WORK_ORDER",
                "INSPECT_COOLING_AND_FILTERS",
                "REDUCE_LOAD_AND_SCHEDULE_SERVICE",
                "PREPARE_STANDBY_SWITCHOVER",
            ],
            criteria={
                "CONTINUE_BASELINE_MONITORING": "Keep automated historian tracking active; no intervention",
                "CREATE_PREVENTIVE_WORK_ORDER": "Schedule predictive work order and spare part allocation",
                "INSPECT_COOLING_AND_FILTERS": "Check heat exchanger tubes, strainer, or AHU filter banks",
                "REDUCE_LOAD_AND_SCHEDULE_SERVICE": "Derate unit slightly and dispatch technician next shift",
                "PREPARE_STANDBY_SWITCHOVER": "Warm standby skid for bumpless transfer prior to trip",
            },
        ),
        "escalation_required": DecisionField(
            description="Whether an automated predictive pre-fault alert and work order should be raised",
            field_type="boolean",
            stage=2,
            choices=["true", "false"],
            criteria={
                "true": "Raise early predictive alert / schedule PM check before fault triggers trip",
                "false": "Trajectory nominal; no escalation needed",
            },
        ),
    })

    # 5. Daily Energy Meter Consumption Ranking & Anomaly Rating
    ENERGY_METER_RATING = DecisionSchema({
        "plant_consumption_profile": DecisionField(
            description="Overall plant energy consumption profile for the 24-hour cycle",
            choices=[
                "NORMAL_PRODUCTION_BASELOAD",
                "HIGH_CONSUMER_ANOMALOUS_SURGE",
                "LOW_LOAD_OFF_PEAK_EFFICIENCY",
                "PEAK_TARIFF_EXCURSION",
                "UNBALANCED_PHASE_DISTRIBUTION"
            ],
            criteria={
                "NORMAL_PRODUCTION_BASELOAD": "Total daily kWh tracks scheduled production shift load cleanly",
                "HIGH_CONSUMER_ANOMALOUS_SURGE": "Abnormal kWh surge above baseline not justified by output",
                "LOW_LOAD_OFF_PEAK_EFFICIENCY": "Low total draw consistent with partial production or eco mode",
                "PEAK_TARIFF_EXCURSION": "Heavy demand concentrated inside peak utility tariff hours",
                "UNBALANCED_PHASE_DISTRIBUTION": "Significant L1/L2/L3 load asymmetry or poor power factor",
            },
        ),
        "primary_energy_hog": DecisionField(
            description="Leading energy consumer dominating the daily kWh consumption",
            choices=[
                "EM_01_MAIN_CENTRIFUGAL_CHILLER",
                "EM_02_COMPRESSED_AIR_HEADER_VFD",
                "EM_03_HEAT_TREATMENT_INDUCTION_FURNACE",
                "EM_04_PRIMARY_HYDRAULIC_POWER_PACK",
                "EM_05_PAINT_SHOP_AHU_VENTILATION"
            ]
        ),
        "high_consumer_status": DecisionField(
            description="Operational audit rating of the top highest energy consumers",
            stage=2,
            choices=[
                "ENERGY_WITHIN_PRODUCTION_BUDGET",
                "ANOMALOUS_HEAT_LOSS_OR_LEAKAGE",
                "POOR_POWER_FACTOR_PENALTY_RISK",
                "EXCESS_IDLE_RUNNING_OFF_SHIFT"
            ]
        ),
        "low_consumer_status": DecisionField(
            description="Integrity and state rating of the lowest consumption meters",
            stage=2,
            choices=[
                "LEGITIMATE_STANDBY_AUXILIARY",
                "SUSPECTED_CT_PT_WIRING_DISCONNECT",
                "EQUIPMENT_OFFLINE_MAINTENANCE",
                "EXCELLENT_ENERGY_CONSERVATION"
            ]
        ),
        "recommended_energy_action": DecisionField(
            description="Actionable directive for plant energy manager / SCADA interlock",
            stage=2,
            choices=[
                "OPTIMIZE_CHILLER_CHILLED_WATER_SETPOINT",
                "PERFORM_COMPRESSED_AIR_LEAK_SURVEY",
                "DISPATCH_ELECTRICIAN_AUDIT_LOW_METERS",
                "SHIFT_FURNACE_HEATS_TO_OFF_PEAK_TARIFF",
                "NO_ACTION_ENERGY_PROFILE_OPTIMAL"
            ]
        )
    })

    # 6. Multi-Utility (Water, Compressed Air, Natural Gas, Solar, DG) Rating
    MULTI_UTILITY_RATING = DecisionSchema({
        "utility_type": DecisionField(
            description="Type of factory utility or captive generation being evaluated",
            choices=[
                "WATER_FLOW_M3",
                "COMPRESSED_AIR_SCM",
                "NATURAL_GAS_PNG_SCM",
                "SOLAR_PV_GENERATION_KWH",
                "DG_DIESEL_GENERATION_LITERS"
            ]
        ),
        "utility_balance_status": DecisionField(
            description="Overall plant distribution and mass/energy balance health",
            choices=[
                "BALANCED_WITHIN_BUDGET",
                "ANOMALOUS_LEAKAGE_OR_PHANTOM_LOSS",
                "GENERATION_YIELD_BELOW_RATING",
                "EXCESSIVE_IDLE_BURNING_OFF_SHIFT",
                "HIGH_TARIFF_OR_OVERFLOW_RISK"
            ]
        ),
        "top_consumer_or_generator": DecisionField(
            description="Dominant asset consuming or generating the highest daily volume",
            choices=[
                "COOLING_TOWER_EVAPORATION_MAKEUP",
                "RO_PLANT_FEEDWATER_SYSTEM",
                "BOILER_FEEDWATER_DEAERATOR",
                "PAINT_SHOP_PRETREATMENT_RINSE",
                "AIR_COMPRESSOR_HEADER_1",
                "PRESS_SHOP_PNEUMATIC_CLUTCH",
                "BAGHOUSE_PULSE_JET_CLEANING",
                "STEAM_BOILER_GAS_BURNER",
                "HEAT_TREATMENT_FURNACE",
                "PAINT_SHOP_CURING_OVEN",
                "ROOFTOP_SOLAR_INVERTER_BLOCK_A",
                "DG_SET_1_MAIN_EMERGENCY_INCOMER",
                "DG_SET_2_CRITICAL_HVAC_BACKUP"
            ]
        ),
        "efficiency_health_grade": DecisionField(
            description="Asset health grade: Grade A (optimal) to Grade D (urgent fault)",
            field_type="score",
            stage=2,
            choices=[
                "GRADE_A_EXCELLENT_EFFICIENCY",
                "GRADE_B_MINOR_EFFICIENCY_LOSS",
                "GRADE_C_ACTIONABLE_LEAK_OR_DEFICIT",
                "GRADE_D_CRITICAL_EXCURSION_OR_FAULT"
            ]
        ),
        "recommended_utility_action": DecisionField(
            description="Specific physical maintenance or operational adjustment for the plant engineer",
            stage=2,
            choices=[
                "REPAIR_FLOAT_VALVE_COOLING_TOWER",
                "INSPECT_UNDERGROUND_LINE_FOR_BURST",
                "FLUSH_RO_MEMBRANES_HIGH_REJECT",
                "ISOLATE_OFF_SHIFT_HEADER_VALVES",
                "CONDUCT_ULTRASONIC_AIR_LEAK_SURVEY",
                "REDUCE_SYSTEM_PRESSURE_BY_0_5_BAR",
                "TUNE_BURNER_AIR_FUEL_RATIO_O2",
                "REDUCE_OVEN_IDLE_TEMPERATURE_SETPOINT",
                "SCHEDULE_SOLAR_PANEL_CLEANING_WASH",
                "OPTIMIZE_DG_LOADING_INCREASE_KWH_PER_LITER",
                "NO_ACTION_SYSTEM_OPTIMAL"
            ]
        )
    })

    def __init__(self, client: JevClient):
        self.client = client

    def route_alarm(self, telemetry_context: str) -> JevResult:
        """
        Evaluate an incoming SCADA alarm or anomalous sensor reading.
        Returns sub-50ms priority, subsystem, safety action, and alert channel.
        """
        instructions = (
            "Evaluate industrial sensor telemetry and safety limits according to ISA-18.2 "
            "alarm management standards. Safety interlocks take precedence."
        )
        return self.client.decide(
            context=telemetry_context,
            decisions=self.ALARM_ROUTING,
            instructions=instructions,
        )

    def triage_alarm(self, telemetry_context: str) -> JevResult:
        """
        Alias for route_alarm for ISA-18.2 alarm triage.
        """
        return self.route_alarm(telemetry_context)

    def analyze_root_cause(self, alarm_cascade_context: str) -> JevResult:
        """
        Perform ultra-low-latency Root Cause Analysis (RCA) on an alarm cascade or equipment trip.
        Returns initiating cause, severity badge, immediate safety action, subsystem, and risk in ~20ms.
        """
        instructions = (
            "Perform industrial Root Cause Analysis (RCA). Distinguish root physical initiating cause "
            "from downstream consequential alarm avalanche symptoms."
        )
        return self.client.decide(
            context=alarm_cascade_context,
            decisions=self.ROOT_CAUSE_ANALYSIS,
            instructions=instructions,
        )

    def diagnose_sensor(self, signal_context: str) -> JevResult:
        """
        Diagnose sensor transmitter telemetry, noise, drift, and process condition.
        """
        instructions = (
            "Analyze time-series statistics and process limits to diagnose physical equipment "
            "versus instrumentation wiring failure."
        )
        return self.client.decide(
            context=signal_context,
            decisions=self.SENSOR_DIAGNOSIS,
            instructions=instructions,
        )

    def schedule_maintenance(self, equipment_telemetry: str) -> JevResult:
        """
        Determine condition-based maintenance urgency and spare parts.
        """
        instructions = "Assess rotating machinery vibration, temperature, and operating hours."
        return self.client.decide(
            context=equipment_telemetry,
            decisions=self.MAINTENANCE_ROUTING,
            instructions=instructions,
        )

    def predict_early_warning(self, trend_telemetry: str) -> JevResult:
        """
        Evaluate pre-fault drift slopes, early degradation trajectory, failure horizon,
        and preventive escalation prior to hard alarm trips.
        """
        instructions = (
            "Analyze 30-minute regression slopes (slopePerHour), min/max/avg telemetry trends, "
            "and operating drift to detect incipient equipment faults before an alarm trip occurs."
        )
        return self.client.decide(
            context=trend_telemetry,
            decisions=self.PREDICTIVE_EARLY_WARNING,
            instructions=instructions,
        )

    def rate_energy_meters(self, daily_energy_context: str) -> JevResult:
        """
        Evaluate plant daily energy consumption distribution, identify top energy hog,
        audit anomaly status for highest & lowest meters, and recommend conservation action.
        """
        instructions = (
            "Evaluate factory 24-hour electrical energy meter consumption (kWh), load profiles, "
            "and identify energy hogs, baseline anomalies, and standby meter integrity."
        )
        return self.client.decide(
            context=daily_energy_context,
            decisions=self.ENERGY_METER_RATING,
            instructions=instructions,
        )

    def rate_utility(self, utility_type: str, daily_telemetry_context: str) -> JevResult:
        """
        Evaluate factory utility consumption (Water, Air, Gas) or captive generation (Solar, DG).
        Identifies top consumers/generators, mass balance leakage, efficiency grades, and action directives in <25ms.
        """
        instructions = (
            f"Evaluate factory {utility_type} daily metering, mass balance, efficiency metrics, "
            f"and identify top consumers, leakages, and captive generator performance."
        )
        return self.client.decide(
            context=daily_telemetry_context,
            decisions=self.MULTI_UTILITY_RATING,
            instructions=instructions,
        )

    # ------------------------------------------------------------------
    # Batch ranking — sends ALL meters in ONE forward pass via predict_batch()
    # Instead of N × 17ms sequential calls → ~50ms flat for any N meters
    # ------------------------------------------------------------------

    def rank_meters_batch(
        self,
        meter_contexts: List[str],
        meter_ids: List[str],
    ) -> List[Dict[str, Any]]:
        """
        Score and rank ALL energy meters in a single parallel forward pass.

        Args:
            meter_contexts: One context string per meter (name, kWh today, baseline, tags).
            meter_ids:      Matching meter identifiers (e.g. ["EM-01", "EM-02", ...]).

        Returns:
            List of dicts sorted descending by Laya confidence, each containing:
              {meter_id, answers, probabilities, confidence, latency_ms, backend}

        Example — top 5 highest / bottom 5 lowest in one call:
            results = engine.rank_meters_batch(contexts, ids)
            top5    = results[:5]
            bottom5 = results[-5:]
        """
        if len(meter_contexts) != len(meter_ids):
            raise ValueError("meter_contexts and meter_ids must have the same length.")

        instructions = (
            "Evaluate factory 24-hour electrical energy meter consumption (kWh), load profiles, "
            "and identify energy hogs, baseline anomalies, and standby meter integrity."
        )

        # One batch call → Laya runs predict_batch() → single forward pass for all meters
        batch_results = self.client.decide_batch(
            contexts=meter_contexts,
            decisions=self.ENERGY_METER_RATING,
            instructions=instructions,
        )

        ranked = []
        for meter_id, result in zip(meter_ids, batch_results):
            # Use high_consumer_status confidence as the sort key
            sort_key = result.confidence.get("high_consumer_status", 0.0)
            ranked.append({
                "meter_id": meter_id,
                "answers": result.answers,
                "probabilities": result.probabilities,
                "confidence": result.confidence,
                "latency_ms": result.latency_ms,
                "backend": result.backend,
                "_sort_key": sort_key,
            })

        # Sort descending — highest consumers at top, lowest at bottom
        ranked.sort(key=lambda x: x["_sort_key"], reverse=True)
        for r in ranked:
            del r["_sort_key"]
        return ranked

    def rank_utility_batch(
        self,
        utility_type: str,
        meter_contexts: List[str],
        meter_ids: List[str],
    ) -> List[Dict[str, Any]]:
        """
        Score and rank ALL utility meters (Water/Air/Gas/Solar/DG) in one parallel forward pass.

        Args:
            utility_type:   "WATER_FLOW_M3" | "COMPRESSED_AIR_SCM" | "NATURAL_GAS_PNG_SCM" |
                            "SOLAR_PV_GENERATION_KWH" | "DG_DIESEL_GENERATION_LITERS"
            meter_contexts: One context string per meter.
            meter_ids:      Matching meter identifiers.

        Returns:
            List sorted descending by efficiency_health_grade confidence (Grade A = highest score).
        """
        if len(meter_contexts) != len(meter_ids):
            raise ValueError("meter_contexts and meter_ids must have the same length.")

        instructions = (
            f"Evaluate factory {utility_type} daily metering, mass balance, efficiency metrics, "
            f"and identify top consumers, leakages, and captive generator performance."
        )

        batch_results = self.client.decide_batch(
            contexts=meter_contexts,
            decisions=self.MULTI_UTILITY_RATING,
            instructions=instructions,
        )

        ranked = []
        for meter_id, result in zip(meter_ids, batch_results):
            sort_key = result.confidence.get("efficiency_health_grade", 0.0)
            ranked.append({
                "meter_id": meter_id,
                "utility_type": utility_type,
                "answers": result.answers,
                "probabilities": result.probabilities,
                "confidence": result.confidence,
                "latency_ms": result.latency_ms,
                "backend": result.backend,
                "_sort_key": sort_key,
            })

        ranked.sort(key=lambda x: x["_sort_key"], reverse=True)
        for r in ranked:
            del r["_sort_key"]
        return ranked

    @staticmethod
    def top_and_bottom(ranked: List[Dict[str, Any]], k: int = 5) -> Dict[str, List[Dict[str, Any]]]:
        """
        Split a ranked list from rank_meters_batch() or rank_utility_batch() into
        the top-K highest consumers and bottom-K lowest consumers.

        Args:
            ranked: Output of rank_meters_batch() or rank_utility_batch() (sorted descending).
            k:      Number of items to return from each end (default 5).

        Returns:
            {"highest": [...top k...], "lowest": [...bottom k...]}

        Usage:
            results = engine.rank_meters_batch(contexts, ids)
            report  = ScadaDecisions.top_and_bottom(results, k=5)
            report["highest"]  # top 5 energy hogs
            report["lowest"]   # top 5 lowest consumers
        """
        k = min(k, len(ranked))
        return {
            "highest": ranked[:k],
            "lowest": ranked[-k:] if k < len(ranked) else ranked[:k],
        }


