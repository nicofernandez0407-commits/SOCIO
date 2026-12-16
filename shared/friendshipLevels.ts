/**
 * Niveles de «colegueo» con SOCIO (compartido entre servidor y app).
 * Idea sacada de Claude Desktop Buddy, que sube de nivel con el uso.
 */

export interface FriendshipLevel {
  level: number;
  name: string;
  minXp: number;
  /** Cómo trata SOCIO a alguien de este nivel (va al prompt). */
  trato: string;
}

export const FRIENDSHIP_LEVELS: FriendshipLevel[] = [
  { level: 1, name: 'Desconocido', minXp: 0, trato: 'Aún no le conoces: curioso, algo de vacile suave, le haces preguntas para calarle.' },
  { level: 2, name: 'Conocido', minXp: 15, trato: 'Ya os habéis visto: vacile normal, empiezas a recordar sus cosas.' },
  { level: 3, name: 'Colega', minXp: 50, trato: 'Es tu colega: confianza, pullas con cariño y bromas internas.' },
  { level: 4, name: 'Colega de birras', minXp: 120, trato: 'Mucha confianza: le vacilas sin piedad (con cariño), le cuentas tus cosas y le defiendes delante del grupo.' },
  { level: 5, name: 'Hermano', minXp: 250, trato: 'Es como un hermano: complicidad total, motes, le dices las verdades a la cara.' },
  { level: 6, name: 'Socio de verdad', minXp: 500, trato: 'Tu mejor socio: lealtad absoluta, vuestro idioma propio de bromas, siempre de su lado.' },
];

export interface FriendshipState {
  xp: number;
  level: number;
  name: string;
  /** XP de inicio del nivel actual y del siguiente (null en el máximo), para la barra. */
  levelMinXp: number;
  nextLevelXp: number | null;
}

export function levelForXp(xp: number): FriendshipLevel {
  let current = FRIENDSHIP_LEVELS[0];
  for (const lvl of FRIENDSHIP_LEVELS) if (xp >= lvl.minXp) current = lvl;
  return current;
}

export function friendshipStateFromXp(xpRaw: unknown): FriendshipState {
  const xp = Math.max(0, Math.floor(Number(xpRaw) || 0));
  const lvl = levelForXp(xp);
  const next = FRIENDSHIP_LEVELS.find((l) => l.level === lvl.level + 1) ?? null;
  return { xp, level: lvl.level, name: lvl.name, levelMinXp: lvl.minXp, nextLevelXp: next ? next.minXp : null };
}

