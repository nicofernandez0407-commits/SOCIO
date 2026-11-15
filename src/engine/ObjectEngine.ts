import type { ObjectAssetRecord } from '../../shared/types.ts';

export interface SvgValidationResult {
  valid: boolean;
  reason?: string;
}

const MAX_SVG_BYTES = 16 * 1024;

const FORBIDDEN_SVG_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /<script\b/i, reason: 'Contiene etiqueta <script> prohibida' },
  { pattern: /javascript\s*:/i, reason: 'Contiene URI javascript: prohibida' },
  { pattern: /\bon[a-z]+\s*=/i, reason: 'Contiene manejadores de eventos inline' },
  { pattern: /<foreignObject\b/i, reason: 'Contiene <foreignObject> incompatible' },
  { pattern: /https?:\/\//i, reason: 'Contiene referencias externas no autorizadas' },
  { pattern: /\bxlink:href\b|\bhref\s*=/i, reason: 'Contiene atributos href externos' },
  { pattern: /<filter\b|<fe[A-Za-z]+\b/i, reason: 'Contiene filtros SVG costosos para ESP32-S3' },
  { pattern: /<(linear|radial)Gradient\b/i, reason: 'Contiene degradados incompatibles con la estética plana' },
  { pattern: /<image\b|<iframe\b|<object\b|<embed\b/i, reason: 'Contiene elementos embebidos no autorizados' },
];

/**
 * Validates any built-in or AI-generated SVG object against security,
 * performance, aesthetic, and proportion constraints.
 */
export function validateSafeSvg(svgMarkup: string): SvgValidationResult {
  if (typeof svgMarkup !== 'string' || svgMarkup.trim().length === 0) {
    return { valid: false, reason: 'SVG vacío' };
  }
  if (svgMarkup.length > MAX_SVG_BYTES) {
    return { valid: false, reason: 'SVG excede el tamaño máximo permitido (16KB)' };
  }

  const trimmed = svgMarkup.trim();
  if (!/^<svg\b[^>]*>[\s\S]*<\/svg>$/i.test(trimmed)) {
    return { valid: false, reason: 'Raíz SVG inválida' };
  }

  for (const rule of FORBIDDEN_SVG_PATTERNS) {
    // Allow standard W3C SVG namespace declaration while rejecting all external URLs
    const sample =
      rule.pattern.source === 'https?:\\/\\/'
        ? trimmed.replace(/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/gi, '')
        : trimmed;
    if (rule.pattern.test(sample)) {
      return { valid: false, reason: rule.reason };
    }
  }

  const viewBoxMatch = trimmed.match(/viewBox\s*=\s*["']\s*([^"']+)\s*["']/i);
  if (!viewBoxMatch) {
    return { valid: false, reason: 'Falta viewBox obligatorio en el SVG' };
  }
  const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return { valid: false, reason: 'viewBox malformado' };
  }
  const [, , w, h] = parts;
  if (w <= 0 || h <= 0 || w > 1200 || h > 1200) {
    return { valid: false, reason: 'Dimensiones desproporcionadas en viewBox' };
  }

  const allowedTags = new Set([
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
  const tagMatches = trimmed.matchAll(/<\/?([a-zA-Z0-9:-]+)/g);
  for (const m of tagMatches) {
    const tag = m[1].toLowerCase();
    if (!allowedTags.has(tag)) {
      return { valid: false, reason: `Etiqueta SVG no permitida: <${tag}>` };
    }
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
  <path d="M26 11 L38 11 L40 42 C46 49 52 58 52 72 L52 128 C52 134 47 137 40 137 L24 137 C17 137 12 134 12 128 L12 72 C12 58 18 49 24 42 Z" fill="#2A5B2F"/>
  <path d="M26 11 L38 11 L39 20 C35 23 29 23 25 20 Z" fill="#FFFFFF"/>
  <circle cx="29" cy="14" r="3.5" fill="#FFFFFF"/>
  <circle cx="35" cy="15" r="3" fill="#FFFFFF"/>
  <rect x="14" y="76" width="36" height="34" rx="5" fill="#FF7900"/>
  <rect x="19" y="84" width="26" height="6" rx="3" fill="#FFFFFF"/>
  <rect x="23" y="95" width="18" height="4" rx="2" fill="#171717"/>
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
  <ellipse cx="43" cy="20" rx="27" ry="6" fill="#3B2314"/>
  <rect x="26" y="38" width="34" height="12" rx="4" fill="#FF7900"/>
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
  <path d="M8 14 L222 14" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round"/>
  <rect x="14" y="10" width="84" height="48" rx="14" fill="#121212" stroke="#FFFFFF" stroke-width="3.5"/>
  <rect x="132" y="10" width="84" height="48" rx="14" fill="#121212" stroke="#FFFFFF" stroke-width="3.5"/>
  <path d="M98 20 Q115 12 132 20" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
  <path d="M28 20 L48 20 L34 46 L22 46 Z" fill="#FFFFFF" opacity="0.22"/>
  <path d="M146 20 L166 20 L152 46 L140 46 Z" fill="#FFFFFF" opacity="0.22"/>
</svg>`,
    anchorX: 204,
    anchorY: 22,
    defaultScale: 1,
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
  <rect x="4" y="6" width="24" height="14" rx="4" fill="#D4883A"/>
  <rect x="28" y="6" width="66" height="14" rx="2" fill="#F2F2F2"/>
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
