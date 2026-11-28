/**
 * Parses PLC/HMI boolean payloads safely so string falsy representations
 * like "0", "false", "off", "no", or "" evaluate to false instead of JS truthy true.
 */
export function parsePlcBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) && val !== 0;
  if (typeof val === 'string') {
    const norm = val.trim().toLowerCase();
    if (norm === '' || norm === '0' || norm === 'false' || norm === 'off' || norm === 'no') {
      return false;
    }
    if (norm === '1' || norm === 'true' || norm === 'on' || norm === 'yes') {
      return true;
    }
    const asNum = Number(norm);
    if (Number.isFinite(asNum)) return asNum !== 0;
  }
  return Boolean(val);
}

/**
 * Escapes RegExp metacharacters in dynamic strings (e.g. client/folder names).
 */
export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
