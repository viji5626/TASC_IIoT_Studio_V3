/**
 * TASC IIoT Studio — System Knowledge Base
 *
 * Split into sections so the prompt builder can include only what is relevant to the
 * question and fit small local-model context windows (see selectKnowledgeSections).
 * Screen list verified against AppView in src/types/core.ts and the Sidebar menu labels.
 * AppView.WEB_HMI and AppView.LAYOUT_EDITOR exist in the enum but are not rendered as screens.
 */

export interface KnowledgeSection {
  id: string;
  title: string;
  keywords: string[];
  text: string;
}

export const TASC_KNOWLEDGE_SECTIONS: KnowledgeSection[] = [
  {
    id: 'screens',
    title: 'Screens, menus and modules',
    keywords: ['screen', 'screens', 'menu', 'page', 'view', 'module', 'where', 'navigate', 'dashboard', 'canvas', 'hmi', 'settings', 'backup', 'report', 'sql', 'historian', 'trend', 'credential', 'workbench', 'manual', 'copilot', 'topic', 'tag manager', 'opc', 'diagnostic', 'oee', 'traceability', '3d', 'mode', 'jev', 'assistant', 'project'],
    text: `## 1. Overview & Navigation Views (Side Menu & Studio Modules)
- **SCADA Dashboard / Web HMI Canvas (AppView.DASHBOARD)**: The main screen. Each dashboard is one HMI screen drawn on the Web HMI canvas (WebHmiCanvasView), holding panels/widgets bound to MQTT topics or driver tags. Supports grid snapping, freeform widget positioning, interactive control panels, SVG symbols, animated pipes, switches, gauges, and charts.
- **3D SCADA & Digital Twin Studio (AppView.SCADA_3D, menu: "3D SCADA Studio")**: Real-time 3D WebGL industrial digital twin studio built with Three.js. Supports orbit/pan/zoom camera navigation, transform gizmos (translate, rotate, scale), industrial ASME B16.5 & B16.9 piping systems (weld-neck flanged joints with 8 hex bolts, 90° long-radius elbow bends, 45° elbows, equal tees, 4-way crosses, concentric reducers, motorized inline valves), and live 3D tag bindings (analog tank levels, pump RPMs, digital status glows, emergency trip color codes).
- **OEE & Downtime Intelligence Studio (AppView.OEE_STUDIO / route: /OEE_Studio)**: Standalone plant productivity studio. Computes deterministic Total Productive Maintenance (TPM) metrics: Availability (A), Performance (P), Quality (Q), and Overall OEE (A × P × Q). Features a 24-hour machine state Gantt ribbon, Pareto 80/20 downtime root cause tagging (Mechanical, Electrical, Material Shortage, Quality, Changeover), TPM Six Big Losses breakdown, Shift A/B/C benchmark comparison, and direct physical PLC driver / MQTT tag bindings.
- **Batch & Lot Traceability Studio (AppView.TRACEABILITY_STUDIO / route: /Traceability_Studio)**: Regulated manufacturing traceability and quality release studio. Features a 4-Stage Material & Process Genealogy Tree (Inward Raw Materials -> WIP Execution -> Process Controls -> Finished Serialized Goods with QR verification payloads), Critical Process Parameters (CPPs) Historian with Upper/Lower Specification Limits (USL/LSL), Bi-Directional Recall & Blast Radius Explorer (Forward Lot Recall and Backward Serial Trace), and 1-Click FDA 21 CFR Part 11 / ISO 9001 Certificate of Analysis (CoA) printable reports with SHA-256 validated electronic signatures.
- **All Connections (AppView.CONNECTIONS)**: Unified overview of both MQTT Broker connections and Industrial Communication Drivers with live status badges.
- **MQTT Broker Settings (AppView.ADD_CONNECTION)**: Configuration for MQTT brokers (TCP, WebSocket, WSS, SSL/TLS, Port, Client ID, Username, Password, Auto-reconnect, Keepalive, Clean Session).
- **MQTT Topic Manager (AppView.TOPIC_MANAGER)**: Centralized topic scanner and registry. Performs deep dependency scanning of all panels, validates MQTT syntax (+ and # wildcards), previews affected widgets, and performs bulk Find & Replace across all dashboards.
- **Asset & Tag Management (AppView.TAG_MANAGER, ISA-95)**: Tag registry for detected, imported, and manually mapped MQTT tags. Tracks JSONPath definitions, usage counts, and linked widgets.
- **AI Copilot Assistant (AppView.AI_ASSISTANT)**: Real-time contextual engineering assistant. Three modes: AUTO (LLM, with Jev only for fault questions while alarms are active), AI Assistant (always the LLM), Jev Mode (fault/alarm diagnostics via the Jev decision engine). Providers: Google Gemini, OpenAI, Groq, Ollama, LM Studio, Local GGUF (llama-server), NVIDIA NIM, custom OpenAI-compatible. Features tool execution, vision image analysis, speech dictation with vocal filler removal, response latency metrics, and industrial blueprint generation.
- **Driver Connections (AppView.DRIVER_CONNECTIONS)**: Management of industrial hardware drivers (Siemens S7, Modbus TCP, Modbus RTU, OPC UA, OPC DA, Rockwell Allen Bradley Ethernet/IP, Profinet, Profibus, Mitsubishi MELSEC, IEC 61850, USB Serial).
- **Driver Tag Manager (AppView.DRIVER_TAG_MANAGER)**: Hardware PLC/SCADA tag manager. Manages Modbus registers, Siemens DB blocks (e.g. DB1.DBD4), OPC UA Node IDs, scaling (rawMin/rawMax to engMin/engMax), poll rates (ms), live values, and data quality (Good/Bad/Stale/Uncertain).
- **OPC UA Browser (AppView.OPC_UA_BROWSER)**: Live hierarchical tree browser for connected OPC UA servers. Discovers objects, variables, namespaces, and node IDs, allowing one-click tag importing.
- **Driver Diagnostics (AppView.DRIVER_DIAGNOSTICS)**: Real-time driver health monitor. Tracks connection state, round-trip latency, packet error rates, consecutive failure counters, and stale tag monitors.
- **App Settings (AppView.SETTINGS)**: Global settings including Runtime PIN Protection (with configurable timeout), Theme Selection, Client Branding, Audio Alarm settings, and Auto-save intervals.
- **Backup & Restore (AppView.BACKUP)**: Full JSON configuration snapshot export/import, encrypted project packaging, and cloud sync backups.
- **Alarm Log & Historian**: IndexedDB persistent storage of all alarm trigger, acknowledgment, and resolution events with duration calculations.
- **Trend Historian**: High-speed indexed time-series historian for telemetry pens with historical range querying, statistical aggregation (MIN, MAX, AVG, LAST), and CSV/Excel export.

- **Add Dashboard (AppView.ADD_DASHBOARD)**: Form to create a new dashboard/HMI screen: name, MQTT prefix topic, theme colour and icon.
- **Historian & Trends (AppView.HISTORIAN_TREND, menu: "Historian & Trends")**: Configure which tags are historised, browse trend pens over a time range, check browser storage footprint, export historian data, and clear the historian database.
- **Reports (AppView.REPORTING)**: Four tabs: Custom Reports (Pagemaker designer), Excel Templates, AI On-Demand Reports, and Audit History of generated reports with HTML download.
- **SQL Server & TASCGrid (AppView.SQL_STUDIO)**: Configure and test SQL Server connections (including Windows Authentication), explore tables and views, manage SQL Data Sources and Data Manipulators, view live results in the TASCGrid, and generate React snippets for useSqlTag and TASCGrid.
- **AI Code Workbench (AppView.AI_WORKBENCH, badge RAD)**: Two tabs: Generate (industrial control code for Ignition Jython, Siemens SCL, Rockwell Structured Text, or TASC AST rules from a prompt) and Transpile (convert legacy scripts).
- **Credential Management (AppView.CREDENTIALS)**: Three tabs: Users (operator accounts, security levels, password expiry), Audit Log (filterable event history with CSV/HTML/PDF export), Security (session timeout, lockout policy).
- **User Manual & Docs (AppView.USER_MANUAL)**: Built-in manual with chapters on architecture, the Web HMI canvas, protocols, tag management, alarms and trips, the historian, FDD, the AI copilot, security, and backup/client packages.
- **Runtime architecture**: Runs as a desktop/web app with a Node.js server (server.ts) and an optional Python AI daemon (port 8765) for local GGUF models, RAG and the Jev decision engine. Project configuration is stored in the browser (localStorage); historian data in IndexedDB; SQL Server is optional via SQL Studio.`
  },
  {
    id: 'protocols',
    title: 'Industrial communication protocols',
    keywords: ['modbus', 's7', 'siemens', 'opc', 'mqtt', 'ethernet/ip', 'rockwell', 'allen', 'profinet', 'profibus', 'melsec', 'mitsubishi', 'iec', 'register', 'address', 'driver', 'protocol', 'plc', 'qos', 'nodeid', 'db1'],
    text: `## 2. Industrial Communication Protocols
- **Siemens S7 (S7-300 / S7-400 / S7-1200 / S7-1500)**:
  - DB Addressing: DB1.DBX0.0 (Bit), DB1.DBB2 (Byte), DB1.DBW4 (Word), DB1.DBD8 (DWord/Float).
  - Rack / Slot configuration (Rack 0, Slot 1/2).
- **Modbus TCP / RTU**:
  - Register Types: Coils (FC 01/05), Discrete Inputs (FC 02), Holding Registers (FC 03/06/16), Input Registers (FC 04).
  - Data Types: Boolean, INT16, UINT16, INT32, UINT32, Float32 (IEEE 754), Double64, String.
  - Byte/Word Swapping: Big-Endian, Little-Endian, Word-Swapped (Mid-Endian) for 32-bit registers.
  - Configurable Slave ID / Unit ID, Timeout (ms), Retry Intervals.
- **OPC UA / OPC DA**:
  - Supports Security Modes (None, Sign, Sign & Encrypt) and Security Policies (Basic256Sha256, Aes128_Sha256_RsaOaep, etc.).
  - NodeId addressing (e.g. \`ns=2;s=Device1.Temperature\` or numeric \`ns=1;i=1001\`).
  - Browsing namespaces and subscribing to MonitoredItems.
- **Rockwell Allen Bradley (EtherNet/IP)**:
  - Native CIP Symbolic Tag Addressing (e.g. \`Line1_Infeed_Count\`, \`Program:MainProgram.Motor_Speed\`).
- **MQTT**:
  - Supports MQTT 3.1.1 and 5.0 protocols over WebSockets (\`ws://\` and \`wss://\`).
  - QoS Levels: QoS 0 (At most once), QoS 1 (At least once), QoS 2 (Exactly once).
  - Wildcards: Single-level (\`+\`) and Multi-level (\`#\`).
  - Payload Parsing: Plain numeric/text strings, JSON payloads with configurable JSONPath extraction.`
  },
  {
    id: 'editions',
    title: 'Product editions and user roles',
    keywords: ['edition', 'community', 'engineering', 'client', 'runtime', 'role', 'operator', 'admin', 'license', 'limit'],
    text: `## 3. Product Editions & User Roles
- **Community Edition**: Free demo mode (1 Dashboard, max 10 Widgets, max 5 Driver Tags).
- **Engineering Studio (Admin)**: Full unrestricted engineering mode with schema editing, driver creation, tag management, and full project configuration.
- **Client Runtime (Operator)**: Locked kiosk operator runtime with restricted navigation, hidden edit controls, and PIN protection.`
  },
  {
    id: 'oee',
    title: 'OEE and downtime',
    keywords: ['oee', 'availability', 'performance', 'quality', 'downtime', 'pareto', 'tpm', 'cycle'],
    text: `## 4. OEE & Downtime Intelligence Architecture
- **TPM OEE Formulation**:
  - Availability (A) = (Operating Time / Planned Production Time) × 100
  - Performance (P) = (Ideal Cycle Time × Total Count) / Operating Time × 100
  - Quality (Q) = (Good Count / Total Count) × 100
  - Overall OEE % = (A × P × Q) / 10,000 (Target Benchmark >= 85.0%)
- **Rollover & Counter Safety**: Built-in monotonic accumulator (CumulativeDeltaTracker) protects against PLC 16-bit/32-bit counter resets and rollover spikes.
- **Anti-Chatter Filter**: 3-second debounce filter prevents noisy sensor flapping between discrete parts.
- **Pareto 80/20 Loss Decomposition**: Classifies downtime into Mechanical, Electrical, Material Shortage, Quality Inspection, Tooling Changeover, and Utility Failures.`
  },
  {
    id: 'trace',
    title: 'Batch and lot traceability',
    keywords: ['batch', 'lot', 'trace', 'traceability', 'recall', 'genealogy', 'coa', 'fda', 'serial'],
    text: `## 5. Batch & Lot Traceability Architecture (FDA 21 CFR Part 11)
- **4-Stage Material & Process Genealogy**: Raw Inward Material Lots -> WIP Batch Operations -> Critical Process Parameters (CPPs) -> Finished Serialized Units with QR Payloads.
- **Bi-Directional Recall**:
  - Forward Recall: Takes a contaminated raw material lot number -> Identifies all affected finished goods and customer blast radius.
  - Backward Trace: Takes a finished customer unit serial number / QR payload -> Resolves manufacturing timestamps, operator, equipment, and supplier raw material provenance.
- **CoA Release Reports**: 1-click printable Certificates of Analysis with specification compliance tables and SHA-256 cryptographically validated electronic signatures.`
  },
  {
    id: 'fdd',
    title: 'Fault detection and predictive maintenance',
    keywords: ['fdd', 'fault', 'diagnos', 'predictive', 'maintenance', 'rul', 'root cause', 'rca', 'waste'],
    text: `## 6. Fault Detection & Diagnostics (FDD) & Predictive Maintenance
- **FDD Rule Engine**: Evaluates multi-variable boolean and threshold rules (e.g. \`Chiller.DischargeTemp > 85 && Chiller.WaterFlow < 25\`).
- **Financial Waste Rate ($/hr)**: Quantifies excess energy consumption (kW) and hourly financial cost impact for every active equipment fault.
- **AI Root Cause Analysis (RCA)**: Deep statistical evaluation of pre-fault 30-minute historian trends to diagnose probable root causes with confidence rankings and corrective SOP steps.
- **Predictive Maintenance & RUL**: Linear degradation slope (dX/dt) and remaining useful life (RUL) estimation.`
  },
  {
    id: '3d',
    title: 'AI 3D asset generation',
    keywords: ['3d', 'asset', 'model', 'mesh', 'cad', 'twin', 'generate'],
    text: `## 7. AI 3D Asset Generation (ONLY UPON EXPLICIT USER COMMAND)
- **Procedural 3D Asset Engine (Ai3dAssetService)**: ONLY when an operator explicitly types commands like "create 3D model of X", "generate 3D asset Y", or "build 3D equipment Z", invoke the \`generate_3d_asset\` tool. NEVER invoke this tool for general questions, summaries, alarms, or status checks.
  1. Standard machines (generator, pump, motor, tank, valve, fan, blower, compressor, heat exchanger, cooling tower, conveyor, silo, mixer, turbine, gearbox, ducts, pipes) are built from the detailed built-in library model, scaled to the requested size. Only unusual equipment is assembled from custom parts (box, cylinder, sphere, cone, skid base, motor housing, flanged nozzle, hopper, pipe run, agitator blade, cooling fins, gauge dial).
  2. The asset is saved to the 3D SCADA Studio equipment library under **"AI Generated Assets"** and shown as a preview card in the chat.
  3. With \`addToScene\`, it is also placed in the open 3D scene (or when 3D SCADA Studio is next opened); the scene must then be saved.
  4. Operators can also click **"+ Add"** on the library card to place it and bind PLC/MQTT tags.`
  },
  {
    id: 'screen_builder',
    title: 'AI HMI screen builder',
    keywords: ['screen', 'dashboard', 'hmi', 'page', 'faceplate', 'mimic', 'create', 'build', 'widget'],
    text: `## 8. AI HMI Screen Builder
- Ask the AI Assistant to "create a screen for <equipment>" (tool \`create_hmi_screen\`). It uses only real project tags: boolean read/write tags become switches (start/stop/reset tags become push buttons), read-only booleans become status lamps (fault/trip tags flash red), writable setpoints become sliders, numeric tags become gauges or values with ranges from tag scaling or units, and numeric tags also get trend charts.
- Widgets are laid out automatically in sections (Controls, Status, Measurements, Trends) on a new screen, or appended below the existing widgets with "add to the current screen".
- Community Edition limits (1 screen, 10 widgets) and Client Runtime (read-only) are enforced.
- The Web HMI canvas "AI Screen Builder" (Smart Faceplate) uses the same engine with a tag prefix, e.g. Motor_01_.`
  },
];

/**
 * One line per screen (sidebar menu label → AppView id). Cheap enough to always send,
 * even to a 2k-context local model, so the model never has to guess screen names.
 */
export const TASC_SCREEN_MENU = [
  'SCADA Dashboard / Web HMI canvas (DASHBOARD) — one HMI screen per dashboard',
  'Add Dashboard (ADD_DASHBOARD)',
  '3D SCADA Studio (SCADA_3D)',
  'All Connections (CONNECTIONS)',
  'MQTT Broker Settings (ADD_CONNECTION)',
  'MQTT Topic Manager (TOPIC_MANAGER)',
  'Asset & Tag Management, ISA-95 (TAG_MANAGER)',
  'Driver Connections (DRIVER_CONNECTIONS)',
  'Driver Tag Manager (DRIVER_TAG_MANAGER)',
  'OPC UA Browser (OPC_UA_BROWSER)',
  'Driver Diagnostics (DRIVER_DIAGNOSTICS)',
  'SQL Server & TASCGrid (SQL_STUDIO)',
  'OEE & Downtime Studio (OEE_STUDIO)',
  'Batch & Lot Traceability (TRACEABILITY_STUDIO)',
  'Historian & Trends (HISTORIAN_TREND)',
  'Reports (REPORTING)',
  'AI Copilot Assistant (AI_ASSISTANT)',
  'AI Code Workbench (AI_WORKBENCH)',
  'App Settings (SETTINGS)',
  'Backup & Restore (BACKUP)',
  'Credential Management (CREDENTIALS)',
  'User Manual & Docs (USER_MANUAL)'
].join('\n');

/** Full knowledge base (all sections), kept for callers that want everything. */
export const TASC_SYSTEM_KNOWLEDGE = `# TASC IIoT Studio — System Architecture & Modules Knowledge Base\n\n` +
  TASC_KNOWLEDGE_SECTIONS.map(s => s.text).join('\n\n');

/**
 * Returns the knowledge sections most relevant to the query, within maxChars.
 * The screens section is always ranked first: "what is this project / where is X"
 * questions are the most common, and it is the cheapest way to stop invented screen names.
 */
export function selectKnowledgeSections(query: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  const q = (query || '').toLowerCase();
  const scored = TASC_KNOWLEDGE_SECTIONS.map((s, idx) => ({
    s,
    idx,
    score: (s.id === 'screens' ? 1000 : 0) + s.keywords.reduce((acc, k) => acc + (q.includes(k) ? 1 : 0), 0)
  }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  const out: string[] = [];
  let used = 0;
  for (const { s } of scored) {
    if (used + s.text.length + 2 <= maxChars) {
      out.push(s.text);
      used += s.text.length + 2;
    } else if (out.length === 0) {
      // Not even the first section fits: keep as many whole lines as possible
      const kept: string[] = [];
      for (const line of s.text.split('\n')) {
        if (used + line.length + 1 > maxChars) break;
        kept.push(line);
        used += line.length + 1;
      }
      if (kept.length) out.push(kept.join('\n'));
      break;
    }
  }
  return out.join('\n\n');
}
