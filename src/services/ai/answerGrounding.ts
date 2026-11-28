/**
 * TASC IIoT Studio — Answer Grounding Check
 *
 * Runs on every final AI answer. It flags:
 *  1. Identifier-like names (Pump_1_Speed, DB1.DBD4, line2/flow) that do not exist in the
 *     project (tags, panels, dashboards, drivers, topics) or in the product knowledge base.
 *  2. Values cited next to a real tag name that differ from the live value by more than 2%.
 *
 * It does not rewrite the answer; it appends a short, visible warning so operators can tell
 * grounded statements from guesses. Matching is exact (case-insensitive) on purpose: the older
 * multiTierFactShield matched substrings in both directions, which mis-attributes values.
 */

export interface GroundingInput {
  answer: string;
  userQuery: string;
  knownNames: Set<string>;               // lower-case project names
  referenceText: string;                 // knowledge base + tool names, lower-case
  liveValues: Record<string, number>;    // lower-case tag name -> numeric live value
}

export interface GroundingResult {
  unknownNames: string[];
  valueMismatches: Array<{ tag: string; cited: number; live: number }>;
  footnote: string;                      // '' when nothing to flag
}

// Words with separators that are normal English / units / formats, never project names
const IGNORE = new Set([
  'm3/h', 'm³/h', 'kw/h', 'l/min', 'l/s', 'kg/h', 't/h', 'km/h', 'and/or', 'n/a', 'e.g', 'i.e', 'etc.',
  'ws://', 'wss://', 'tcp/ip', 'ethernet/ip', 'modbus/tcp', 'opc-ua', 'opc-da', 's7-1200', 's7-1500',
  's7-300', 's7-400', 'iec-61850', 'isa-95', 'isa-18.2', 'json-path', 'real-time', 'up-to-date'
]);

const IDENT_RE = /\b[A-Za-z][A-Za-z0-9]*(?:[_.\-/][A-Za-z0-9]+)+\b/g;

function looksLikeNonName(token: string): boolean {
  const t = token.toLowerCase();
  if (IGNORE.has(t)) return true;
  if (/^https?:/.test(t) || t.includes('://')) return true;
  if (/\.(ts|tsx|js|py|json|csv|xlsx|pdf|html|gguf|exe|md)$/.test(t)) return true;
  if (/^v?\d+(\.\d+)+$/.test(t)) return true;                // version numbers
  if (/^[a-z]+-[a-z]+$/.test(t) && !/[0-9_]/.test(t)) return true; // ordinary hyphenated words
  return false;
}

export function checkAnswerGrounding(input: GroundingInput): GroundingResult {
  const { answer, userQuery, knownNames, referenceText, liveValues } = input;
  const result: GroundingResult = { unknownNames: [], valueMismatches: [], footnote: '' };
  if (!answer || knownNames.size === 0) return result; // nothing to compare against

  const queryLower = (userQuery || '').toLowerCase();
  // "Run / Trip" in a tool result should ground "Run/Trip" in the answer
  const refCompact = referenceText.replace(/\s*([_.\-/])\s*/g, '$1');
  const seen = new Set<string>();

  // Strip fenced code blocks: code samples legitimately contain identifiers
  const prose = answer.replace(/```[\s\S]*?```/g, ' ');

  for (const m of prose.matchAll(IDENT_RE)) {
    const token = m[0];
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    if (looksLikeNonName(token)) continue;
    if (knownNames.has(lower)) continue;
    if (queryLower.includes(lower)) continue;      // the user named it; not invented by the model
    if (referenceText.includes(lower) || refCompact.includes(lower)) continue; // knowledge base, tool names, this turn's tool results
    result.unknownNames.push(token);
  }

  // Values cited right after a real tag name: "Tank_Level is 42.5", "Tank_Level: 42.5 %"
  const ENTITY_NOUNS = /\b(station|unit|bay|device|channel|module|sensor|fan|pump|motor|valve|rack|slot|line|section|stage|area|phase|no|num|number)\b/i;

  for (const [tag, live] of Object.entries(liveValues)) {
    if (!tag || !Number.isFinite(live)) continue;
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const startB = /^\w/.test(tag) ? '\\b' : '';
    const endB = /\w$/.test(tag) ? '\\b' : '';
    // The number must stand alone and follow a value-like citation, not an entity label like "Station 2"
    const re = new RegExp(`${startB}${escaped}${endB}([^0-9\\n|]{0,24}?)(?<![A-Za-z_./:#])(-?\\d+(?:\\.\\d+)?)(?![A-Za-z_])`, 'gi');
    for (const vm of prose.matchAll(re)) {
      const intervening = vm[1] || '';
      // If intervening text mentions entity nouns (e.g. "Station 2", "Unit 3"), this is an entity reference, not a value
      if (ENTITY_NOUNS.test(intervening)) continue;
      // If intervening text has non-assignment words, skip
      if (/[A-Za-z]{3,}/.test(intervening) && !/\b(is|was|are|at|reads?|reading|value|measures?|level|temp|val)\b/i.test(intervening)) continue;

      const cited = parseFloat(vm[2]);
      if (!Number.isFinite(cited)) continue;
      const deviation = Math.abs(cited - live) / Math.max(Math.abs(live), 1e-3);
      if (deviation > 0.02) {
        result.valueMismatches.push({ tag: vm[0].slice(0, tag.length), cited, live });
        break;
      }
    }
  }

  const lines: string[] = [];
  if (result.unknownNames.length > 0) {
    const shown = result.unknownNames.slice(0, 8).map(n => `\`${n}\``).join(', ');
    lines.push(`> **Unverified:** ${shown} ${result.unknownNames.length === 1 ? 'does' : 'do'} not exist in this project's tags, screens or drivers.`);
  }
  for (const mm of result.valueMismatches.slice(0, 5)) {
    lines.push(`> **Value check:** \`${mm.tag}\` is ${mm.live} live, not ${mm.cited}.`);
  }
  result.footnote = lines.length ? `\n\n${lines.join('\n')}` : '';
  return result;
}
