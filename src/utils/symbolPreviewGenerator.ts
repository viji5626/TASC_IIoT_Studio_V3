import { sanitizeSvgMarkup } from './svgUtils';

/**
 * Automated SVG to High-Resolution PNG Preview Generator Utility
 * Converts vector SVGs to high-fidelity PNG Data URLs and raster image buffers for browser previews & exports.
 */

export interface PreviewOptions {
  width?: number;
  height?: number;
  quality?: number;
  backgroundColor?: string;
}

/**
 * Ensures explicit numeric width/height attributes on root <svg> so browsers report
 * non-zero intrinsic image dimensions when rasterizing SVG blobs onto <canvas>.
 */
function ensureExplicitDimensions(svg: string, width: number, height: number): string {
  const clean = sanitizeSvgMarkup(svg);
  if (!clean) return '';
  return clean.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
    let attrs = rawAttrs || '';
    if (!/\bviewBox\s*=/i.test(attrs)) {
      const wMatch = attrs.match(/\bwidth\s*=\s*['"](\d+(?:\.\d+)?)(?:px)?['"]/i);
      const hMatch = attrs.match(/\bheight\s*=\s*['"](\d+(?:\.\d+)?)(?:px)?['"]/i);
      attrs += ` viewBox="0 0 ${wMatch ? wMatch[1] : width} ${hMatch ? hMatch[1] : height}"`;
    }
    attrs = attrs
      .replace(/\s+\bwidth\s*=\s*(['"])[^'"]*\1/gi, '')
      .replace(/\s+\bheight\s*=\s*(['"])[^'"]*\1/gi, '');
    return `<svg${attrs} width="${width}" height="${height}">`;
  });
}

/**
 * Converts any raw SVG vector markup string to a high-resolution PNG Data URL.
 */
export function generatePngPreviewFromSvg(
  svgString: string,
  options: PreviewOptions = {}
): Promise<string> {
  const {
    width = 400,
    height = 400,
    quality = 0.95,
    backgroundColor = 'transparent'
  } = options;

  const sizedSvg = ensureExplicitDimensions(svgString, width, height);

  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      // Server-side / fallback: return standard SVG data URL
      resolve(`data:image/svg+xml;utf8,${encodeURIComponent(sizedSvg)}`);
      return;
    }

    const img = new Image();
    const blob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          if (backgroundColor && backgroundColor !== 'transparent') {
            ctx.fillStyle = backgroundColor;
            ctx.fillRect(0, 0, width, height);
          } else {
            ctx.clearRect(0, 0, width, height);
          }

          // Guard against 0 intrinsic dimensions on viewBox-only SVGs
          const natW = img.naturalWidth || img.width || width;
          const natH = img.naturalHeight || img.height || height;
          const scale = Math.min(width / natW, height / natH);
          const drawW = natW * scale;
          const drawH = natH * scale;
          const drawX = (width - drawW) / 2;
          const drawY = (height - drawH) / 2;

          ctx.drawImage(img, drawX, drawY, drawW, drawH);
          const pngDataUrl = canvas.toDataURL('image/png', quality);
          URL.revokeObjectURL(url);
          resolve(pngDataUrl);
        } else {
          URL.revokeObjectURL(url);
          resolve(`data:image/svg+xml;utf8,${encodeURIComponent(sizedSvg)}`);
        }
      } catch (err) {
        URL.revokeObjectURL(url);
        resolve(`data:image/svg+xml;utf8,${encodeURIComponent(sizedSvg)}`);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(`data:image/svg+xml;utf8,${encodeURIComponent(sizedSvg)}`);
    };

    img.src = url;
  });
}
