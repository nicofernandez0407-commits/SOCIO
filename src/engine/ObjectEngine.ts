import type { ObjectAssetRecord } from '../../shared/types.ts';

export interface SvgValidationResult {
  valid: boolean;
  reason?: string;
}

const MAX_SVG_BYTES = 16 * 1024;
const MAX_SVG_NODES = 128;

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'line',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'xmlns',
  'viewbox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-opacity',
  'opacity',
  'transform',
  'overflow',
]);

/**
 * Parses attributes of an opening XML tag with strict validation.
 * Rejects unquoted attribute values, event handlers (`on*`), `style`, `href`,
 * `xlink:href`, `url(...)`, `javascript:`, `data:`, and external HTTP(S) URIs.
 */
function validateXmlAttributes(rawAttrStr: string, tagName: string): SvgValidationResult {
  let i = 0;
  const len = rawAttrStr.length;

  while (i < len) {
    while (i < len && /\s/.test(rawAttrStr[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && /[a-zA-Z0-9_:-]/.test(rawAttrStr[i])) i++;
    const rawName = rawAttrStr.slice(nameStart, i);
    if (!rawName) {
      return { valid: false, reason: `Sintaxis de atributo inválida en <${tagName}>` };
    }
    const attrName = rawName.toLowerCase();

    if (attrName.startsWith('on')) {
      return { valid: false, reason: `Manejador de evento prohibido (${rawName})` };
    }
    if (!ALLOWED_SVG_ATTRS.has(attrName)) {
      return { valid: false, reason: `Atributo SVG no permitido: ${rawName}` };
    }

    while (i < len && /\s/.test(rawAttrStr[i])) i++;
    if (rawAttrStr[i] !== '=') {
      return { valid: false, reason: `Atributo sin valor explícito: ${rawName}` };
    }
    i++; // consume '='
    while (i < len && /\s/.test(rawAttrStr[i])) i++;

    const quote = rawAttrStr[i];
    if (quote !== '"' && quote !== "'") {
      return { valid: false, reason: `Valor sin comillas en atributo ${rawName}` };
    }
    i++; // consume opening quote

    const valStart = i;
    while (i < len && rawAttrStr[i] !== quote) i++;
    if (i >= len) {
      return { valid: false, reason: `Comilla sin cerrar en atributo ${rawName}` };
    }
    const attrVal = rawAttrStr.slice(valStart, i);
    i++; // consume closing quote

    const lowerVal = attrVal.toLowerCase().trim();
    if (attrName === 'xmlns') {
      if (tagName !== 'svg' || attrVal !== 'http://www.w3.org/2000/svg') {
        return { valid: false, reason: 'Namespace xmlns inválido en SVG' };
      }
      continue;
    }

    if (
      lowerVal.includes('javascript:') ||
      lowerVal.includes('data:') ||
      lowerVal.includes('http://') ||
      lowerVal.includes('https://') ||
      lowerVal.includes('url(') ||
      lowerVal.includes('expression(')
    ) {
      return { valid: false, reason: `Valor inseguro o referencia externa en ${rawName}` };
    }

    if (attrName === 'd' && attrVal.length > 2048) {
      return { valid: false, reason: 'Ruta <path d=...> excesivamente larga' };
    }
    if (attrName === 'transform' && !/^(translate|rotate|scale)\([^()]+\)(\s+(translate|rotate|scale)\([^()]+\))*$/i.test(lowerVal)) {
      return { valid: false, reason: 'Transformación SVG no permitida' };
    }
  }

  return { valid: true };
}

/**
 * Validates any built-in or AI-generated SVG object using genuine XML tokenization
 * + strict tag & attribute allowlists + proportion & node count limits.
 */
export function validateSafeSvg(svgMarkup: string): SvgValidationResult {
  if (typeof svgMarkup !== 'string' || svgMarkup.trim().length === 0) {
    return { valid: false, reason: 'SVG vacío' };
  }
  if (svgMarkup.length > MAX_SVG_BYTES) {
    return { valid: false, reason: 'SVG excede el tamaño máximo permitido (16KB)' };
  }

  const trimmed = svgMarkup.trim();
  if (/<!--|<!\[CDATA\[|<!DOCTYPE|<\?xml/i.test(trimmed)) {
    return { valid: false, reason: 'Contiene directivas XML/comentarios no permitidos' };
  }

  const stack: string[] = [];
  let nodeCount = 0;
  let rootSeen = false;
  let rootViewBox: string | null = null;
  let pos = 0;

  while (pos < trimmed.length) {
    const lt = trimmed.indexOf('<', pos);
    if (lt < 0) {
      const trailing = trimmed.slice(pos).trim();
      if (trailing.length > 0) {
        return { valid: false, reason: 'Contenido textual fuera de nodos SVG' };
      }
      break;
    }

    const between = trimmed.slice(pos, lt).trim();
    if (between.length > 0) {
      return { valid: false, reason: 'Texto arbitrario no permitido dentro del SVG' };
    }

    const gt = trimmed.indexOf('>', lt + 1);
    if (gt < 0) {
      return { valid: false, reason: 'Etiqueta XML malformada sin cierre ">"' };
    }

    const rawTag = trimmed.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!rawTag) {
      return { valid: false, reason: 'Etiqueta XML vacía <>' };
    }

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().toLowerCase();
      const expected = stack.pop();
      if (!expected || expected !== closeName) {
        return { valid: false, reason: `Cierre XML inesperado: </${closeName}>` };
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const innerTag = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = innerTag.search(/\s/);
    const tagName = (spaceIdx < 0 ? innerTag : innerTag.slice(0, spaceIdx)).toLowerCase();
    const attrStr = spaceIdx < 0 ? '' : innerTag.slice(spaceIdx + 1);

    if (!ALLOWED_SVG_TAGS.has(tagName)) {
      return { valid: false, reason: `Etiqueta SVG no permitida: <${tagName}>` };
    }

    nodeCount += 1;
    if (nodeCount > MAX_SVG_NODES) {
      return { valid: false, reason: `Demasiados nodos SVG (máx. ${MAX_SVG_NODES})` };
    }

    if (!rootSeen) {
      if (tagName !== 'svg') {
        return { valid: false, reason: 'El nodo raíz debe ser <svg>' };
      }
      rootSeen = true;
      const vbMatch = attrStr.match(/\bviewBox\s*=\s*["']\s*([^"']+)\s*["']/i);
      rootViewBox = vbMatch ? vbMatch[1].trim() : null;
    } else if (tagName === 'svg') {
      return { valid: false, reason: 'No se permiten <svg> anidados' };
    } else if (stack.length === 0) {
      return { valid: false, reason: 'Múltiples elementos raíz XML no permitidos' };
    }

    const attrCheck = validateXmlAttributes(attrStr, tagName);
    if (!attrCheck.valid) {
      return attrCheck;
    }

    if (!selfClosing) {
      stack.push(tagName);
    }
  }

  if (!rootSeen || stack.length !== 0) {
    return { valid: false, reason: 'Estructura XML SVG incompleta o sin cerrar' };
  }

  if (!rootViewBox) {
    return { valid: false, reason: 'Falta viewBox obligatorio en el SVG' };
  }
  const parts = rootViewBox.split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return { valid: false, reason: 'viewBox malformado' };
  }
  const [, , w, h] = parts;
  if (w <= 0 || h <= 0 || w > 1200 || h > 1200) {
    return { valid: false, reason: 'Dimensiones desproporcionadas en viewBox' };
  }

  return { valid: true };
}

/**
 * Extracts clean inner SVG markup and viewBox for safe React/Canvas/ESP32 rendering
 * without dangerouslySetInnerHTML of unvalidated scripts.
 */
export function parseValidatedSvgViewBox(svgMarkup: string): {
  viewBox: string;
  width: number;
  height: number;
  innerBody: string;
} | null {
  const check = validateSafeSvg(svgMarkup);
  if (!check.valid) return null;

  const trimmed = svgMarkup.trim();
  const vbMatch = trimmed.match(/viewBox\s*=\s*["']([^"']+)["']/i);
  const viewBox = vbMatch ? vbMatch[1].trim() : '0 0 100 100';
  const [,, w, h] = viewBox.split(/[\s,]+/).map(Number);
  const openEnd = trimmed.indexOf('>');
  const closeStart = trimmed.lastIndexOf('</svg>');
  if (openEnd < 0 || closeStart <= openEnd) return null;

  return {
    viewBox,
    width: w || 100,
    height: h || 100,
    innerBody: trimmed.slice(openEnd + 1, closeStart),
  };
}

const NOW_ISO = '2026-11-15T00:00:00.000Z';

export const BUILTIN_OBJECT_ASSETS: ObjectAssetRecord[] = [
  {
    id: 'obj_beer_bottle',
    slug: 'beer_bottle',
    name: 'Botella de cerveza',
    svgMarkup: `<svg viewBox="0 0 64 140" xmlns="http://www.w3.org/2000/svg">
  <rect x="25" y="4" width="14" height="7" rx="3" fill="#FF7900"/>
  <path d="M26 11 L38 11 L40 42 C46 49 52 58 52 72 L52 128 C52 134 47 137 40 137 L24 137 C17 137 12 134 12 128 L12 72 C12 58 18 49 24 42 Z" fill="#FFFFFF"/>
  <path d="M27 46 C22 52 19 59 19 67" fill="none" stroke="#000000" stroke-width="4" stroke-linecap="round"/>
  <rect x="16" y="75" width="32" height="36" rx="5" fill="#000000"/>
  <rect x="21" y="84" width="22" height="6" rx="3" fill="#FF7900"/>
  <rect x="24" y="96" width="16" height="4" rx="2" fill="#FFFFFF"/>
</svg>`,
    anchorX: 32,
    anchorY: 42,
    defaultScale: 1,
    gripStyle: 'bottle',
    origin: 'builtin',
    version: 1,
    validated: true,
    usageCount: 0,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: 'obj_coffee_cup',
    slug: 'coffee_cup',
    name: 'Taza de café',
    svgMarkup: `<svg viewBox="0 0 96 84" xmlns="http://www.w3.org/2000/svg">
  <path d="M68 28 C84 28 88 56 68 58" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
  <path d="M16 20 L70 20 L65 66 C64 74 58 78 49 78 L37 78 C28 78 22 74 21 66 Z" fill="#FFFFFF"/>
  <ellipse cx="43" cy="20" rx="25" ry="5.5" fill="#000000"/>
  <rect x="26" y="42" width="34" height="6" rx="3" fill="#000000"/>
</svg>`,
    anchorX: 74,
    anchorY: 44,
    defaultScale: 1,
    gripStyle: 'cup',
    origin: 'builtin',
    version: 1,
    validated: true,
    usageCount: 0,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: 'obj_sunglasses',
    slug: 'sunglasses',
    name: 'Gafas de sol',
    svgMarkup: `<svg viewBox="0 0 230 68" xmlns="http://www.w3.org/2000/svg">
  <path d="M4 16 L226 16" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
  <rect x="14" y="10" width="84" height="48" rx="14" fill="#000000" stroke="#FFFFFF" stroke-width="6"/>
  <rect x="132" y="10" width="84" height="48" rx="14" fill="#000000" stroke="#FFFFFF" stroke-width="6"/>
  <path d="M98 20 Q115 12 132 20" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
  <path d="M35 22 L27 38" stroke="#FFFFFF" stroke-width="5" stroke-linecap="round"/>
  <path d="M153 22 L145 38" stroke="#FFFFFF" stroke-width="5" stroke-linecap="round"/>
</svg>`,
    anchorX: 115,
    anchorY: 34,
    defaultScale: 1.2,
    gripStyle: 'glasses',
    origin: 'builtin',
    version: 1,
    validated: true,
    usageCount: 0,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: 'obj_cigar',
    slug: 'cigar',
    name: 'Cigarro digital',
    svgMarkup: `<svg viewBox="0 0 110 26" xmlns="http://www.w3.org/2000/svg">
  <rect x="4" y="6" width="21" height="14" rx="4" fill="#FFFFFF"/>
  <rect x="25" y="6" width="3" height="14" fill="#000000"/>
  <rect x="28" y="6" width="64" height="14" rx="2" fill="#FFFFFF"/>
  <rect x="92" y="6" width="2" height="14" fill="#000000"/>
  <rect x="94" y="6" width="12" height="14" rx="4" fill="#FF7900"/>
</svg>`,
    anchorX: 30,
    anchorY: 13,
    defaultScale: 1,
    gripStyle: 'cigar',
    origin: 'builtin',
    version: 1,
    validated: true,
    usageCount: 0,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: 'obj_celebration_confetti',
    slug: 'celebration_confetti',
    name: 'Confeti de celebración',
    svgMarkup: `<svg viewBox="0 0 240 180" xmlns="http://www.w3.org/2000/svg">
  <circle cx="38" cy="40" r="8" fill="#FF7900"/>
  <circle cx="196" cy="36" r="9" fill="#FFFFFF"/>
  <rect x="76" y="20" width="16" height="8" rx="4" transform="rotate(-24 84 24)" fill="#FFFFFF"/>
  <rect x="152" y="26" width="18" height="8" rx="4" transform="rotate(28 161 30)" fill="#FF7900"/>
  <polygon points="120,12 128,28 112,28" fill="#FF7900"/>
  <circle cx="24" cy="112" r="7" fill="#FFFFFF"/>
  <circle cx="212" cy="108" r="7" fill="#FF7900"/>
  <rect x="48" y="136" width="14" height="7" rx="3.5" transform="rotate(18 55 140)" fill="#FF7900"/>
  <rect x="176" y="138" width="16" height="7" rx="3.5" transform="rotate(-22 184 141)" fill="#FFFFFF"/>
</svg>`,
    anchorX: 120,
    anchorY: 90,
    defaultScale: 1,
    gripStyle: 'none',
    origin: 'builtin',
    version: 1,
    validated: true,
    usageCount: 0,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: 'obj_reaction_cloud',
    slug: 'reaction_cloud',
    name: 'Nube cartoon de reacción',
    svgMarkup: `<svg viewBox="0 0 110 72" xmlns="http://www.w3.org/2000/svg">
  <circle cx="32" cy="40" r="18" fill="#FFFFFF"/>
  <circle cx="54" cy="28" r="22" fill="#FFFFFF"/>
  <circle cx="78" cy="40" r="16" fill="#FFFFFF"/>
  <rect x="28" y="40" width="52" height="18" rx="9" fill="#FFFFFF"/>
</svg>`,
    anchorX: 55,
    anchorY: 36,
    defaultScale: 1,
    gripStyle: 'none',
    origin: 'builtin',
    version: 1,
    validated: true,
    usageCount: 0,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
];

export class ObjectEngine {
  private assets = new Map<string, ObjectAssetRecord>();

  constructor(initial: ObjectAssetRecord[] = BUILTIN_OBJECT_ASSETS) {
    for (const item of initial) {
      if (validateSafeSvg(item.svgMarkup).valid) {
        this.assets.set(item.slug, { ...item });
      }
    }
  }

  public get(slug: string): ObjectAssetRecord | null {
    return this.assets.get(slug) ?? null;
  }

  public list(): ObjectAssetRecord[] {
    return Array.from(this.assets.values());
  }

  public registerAsset(asset: ObjectAssetRecord): SvgValidationResult {
    const check = validateSafeSvg(asset.svgMarkup);
    if (!check.valid) {
      return check;
    }
    this.assets.set(asset.slug, { ...asset, validated: true });
    return { valid: true };
  }

  public syncFromLibrary(remoteAssets: ObjectAssetRecord[]): void {
    for (const asset of remoteAssets) {
      this.registerAsset(asset);
    }
  }

  public recordUsage(slug: string): void {
    const existing = this.assets.get(slug);
    if (existing) {
      existing.usageCount += 1;
    }
  }
}

export const sharedObjectEngine = new ObjectEngine();
