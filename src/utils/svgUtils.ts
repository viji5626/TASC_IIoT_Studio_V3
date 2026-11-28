/**
 * SVG Sanitization, Responsive Normalization, and Per-Instance ID Scoping Utilities
 * Prevents cross-symbol <defs> / <linearGradient> / <filter> ID collisions and XSS vectors.
 */

const DANGEROUS_TAG_NAMES = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'meta',
  'base',
  'link',
]);

const sanitizeCache = new Map<string, string>();
const MAX_SANITIZE_CACHE = 400;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDangerousUri(val: string): boolean {
  const normalized = val.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:text/html')
  );
}

/**
 * Strips scripts, foreignObject, inline on* event handlers, and javascript: URIs from SVG markup.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  if (!rawSvg || typeof rawSvg !== 'string') return '';
  const trimmed = rawSvg.trim();
  if (!trimmed) return '';

  const cached = sanitizeCache.get(trimmed);
  if (cached !== undefined) return cached;

  let clean = trimmed;

  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(trimmed, 'image/svg+xml');
      const parseError = doc.querySelector('parsererror');
      const root = doc.documentElement;

      if (!parseError && root && root.nodeName.toLowerCase() === 'svg') {
        // Remove dangerous elements
        const allElements = Array.from(root.querySelectorAll('*'));
        for (const el of allElements) {
          if (DANGEROUS_TAG_NAMES.has(el.localName.toLowerCase())) {
            el.remove();
            continue;
          }
          // Inspect attributes
          const attrs = Array.from(el.attributes);
          for (const attr of attrs) {
            const attrName = attr.name.toLowerCase();
            if (attrName.startsWith('on')) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (
              (attrName === 'href' || attrName === 'xlink:href' || attrName === 'src') &&
              isDangerousUri(attr.value)
            ) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (attrName === 'style' && /(expression\s*\(|javascript:|url\s*\(\s*['"]?\s*javascript:)/i.test(attr.value)) {
              el.removeAttribute(attr.name);
            }
          }
        }

        // Also sanitize root <svg> attributes
        for (const attr of Array.from(root.attributes)) {
          const attrName = attr.name.toLowerCase();
          if (attrName.startsWith('on')) {
            root.removeAttribute(attr.name);
          } else if (attrName === 'style' && /(expression\s*\(|javascript:)/i.test(attr.value)) {
            root.removeAttribute(attr.name);
          }
        }

        clean = new XMLSerializer().serializeToString(root);
        if (sanitizeCache.size >= MAX_SANITIZE_CACHE) sanitizeCache.clear();
        sanitizeCache.set(trimmed, clean);
        return clean;
      }
    } catch {
      // Fall through to regex sanitization fallback
    }
  }

  // Regex fallback for non-DOM environments or malformed XML fragments
  clean = clean
    .replace(/<\s*(script|foreignObject|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|foreignObject|iframe|object|embed|meta|base|link)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href|src)\s*=\s*(['"])\s*(?:javascript:|vbscript:|data:text\/html)[\s\S]*?\2/gi, '$1="#"');

  if (sanitizeCache.size >= MAX_SANITIZE_CACHE) sanitizeCache.clear();
  sanitizeCache.set(trimmed, clean);
  return clean;
}

/**
 * Guarantees the root <svg> scales cleanly to fill its container (100% x 100%)
 * while preserving aspect ratio via viewBox.
 */
export function ensureResponsiveSvgRoot(svg: string): string {
  if (!svg) return '';
  return svg.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
    let attrs = rawAttrs || '';
    const hasViewBox = /\bviewBox\s*=/i.test(attrs);
    if (!hasViewBox) {
      const wMatch = attrs.match(/\bwidth\s*=\s*['"](\d+(?:\.\d+)?)(?:px)?['"]/i);
      const hMatch = attrs.match(/\bheight\s*=\s*['"](\d+(?:\.\d+)?)(?:px)?['"]/i);
      const vbW = wMatch ? wMatch[1] : '120';
      const vbH = hMatch ? hMatch[1] : '120';
      attrs += ` viewBox="0 0 ${vbW} ${vbH}"`;
    }
    attrs = attrs
      .replace(/\s+\bwidth\s*=\s*(['"])[^'"]*\1/gi, '')
      .replace(/\s+\bheight\s*=\s*(['"])[^'"]*\1/gi, '');
    return `<svg${attrs} width="100%" height="100%">`;
  });
}

/**
 * Rewrites every <defs>/element `id="..."` and its `#id` references (`url(#...)`, `href="#..."`,
 * `xlink:href="#..."`, `<style>` selectors) using a per-instance scope prefix so multiple instances
 * of the same symbol never collide in the document DOM.
 */
export function scopeSvgIds(svg: string, scopeId: string): string {
  if (!svg) return '';
  const safeScope = String(scopeId || 'sym').replace(/[^a-zA-Z0-9_-]/g, '_');
  const prefix = `sc_${safeScope}_`;

  const ids = new Set<string>();
  const idRegex = /\bid\s*=\s*(['"])([^'"]+)\1/g;
  let m: RegExpExecArray | null;
  while ((m = idRegex.exec(svg)) !== null) {
    if (m[2] && !m[2].startsWith(prefix)) {
      ids.add(m[2]);
    }
  }

  if (ids.size === 0) return svg;

  let scoped = svg;
  for (const oldId of ids) {
    const newId = `${prefix}${oldId}`;
    const escaped = escapeRegExp(oldId);

    // Replace id="oldId" and id='oldId'
    scoped = scoped.replace(
      new RegExp(`(\\bid\\s*=\\s*['"])${escaped}(['"])`, 'g'),
      `$1${newId}$2`
    );

    // Replace url(#oldId), url('#oldId'), url("#oldId")
    scoped = scoped.replace(
      new RegExp(`url\\(\\s*(['"]?)#${escaped}\\1\\s*\\)`, 'g'),
      `url(#${newId})`
    );

    // Replace href="#oldId" and xlink:href="#oldId"
    scoped = scoped.replace(
      new RegExp(`((?:xlink:)?href\\s*=\\s*['"])#${escaped}(['"])`, 'g'),
      `$1#${newId}$2`
    );

    // Replace #oldId selectors inside <style> blocks
    scoped = scoped.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (styleFull, cssBody: string) => {
      const updatedCss = cssBody.replace(
        new RegExp(`#${escaped}(?![A-Za-z0-9_-])`, 'g'),
        `#${newId}`
      );
      return styleFull.replace(cssBody, updatedCss);
    });
  }

  return scoped;
}

/**
 * Full pipeline for safe, scalable, collision-free inline SVG rendering.
 */
export function prepareSvgForRender(rawSvg: string, scopeId: string): string {
  const clean = sanitizeSvgMarkup(rawSvg);
  const responsive = ensureResponsiveSvgRoot(clean);
  return scopeSvgIds(responsive, scopeId);
}
