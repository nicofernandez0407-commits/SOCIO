export type AvatarStyle = '3d' | '2d';

const STORAGE_KEY = 'socio.avatarStyle';

/**
 * 3D is the default. `?avatar=2d` / `?avatar=3d` in the URL overrides it,
 * and the choice from the in-face toggle is remembered in localStorage.
 * Browsers without WebGL2 always get the 2D face.
 */
export function loadAvatarStyle(): AvatarStyle {
  if (typeof window === 'undefined') return '2d';
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('avatar');
    if (fromUrl === '2d' || fromUrl === '3d') return fromUrl === '3d' && !hasWebGL2() ? '2d' : fromUrl;
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === '2d') return '2d';
  } catch {
    // storage blocked: fall through to default
  }
  return hasWebGL2() ? '3d' : '2d';
}

export function saveAvatarStyle(style: AvatarStyle): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, style);
  } catch {
    // ignore
  }
}

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}
