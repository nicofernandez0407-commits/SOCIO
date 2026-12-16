import type { MemberProfile } from '../../../shared/types.ts';
import {
  FRIENDSHIP_LEVELS,
  friendshipStateFromXp,
  type FriendshipState,
} from '../../../shared/friendshipLevels.ts';

export { FRIENDSHIP_LEVELS, friendshipStateFromXp, levelForXp, type FriendshipLevel, type FriendshipState } from '../../../shared/friendshipLevels.ts';
import type { SocioDatabase } from '../memory/database.ts';

/**
 * «Nivel de colegueo» con cada colega (idea sacada de Claude Desktop Buddy, que sube
 * de nivel con el uso). Cada mensaje a SOCIO suma puntos; al subir de nivel SOCIO lo
 * celebra y cambia el trato. Se guarda en user_profiles.preferences_json.friendship.
 */

export interface FriendshipUpdate extends FriendshipState {
  memberId: string;
  gained: number;
  leveledUp: boolean;
}

export function readFriendship(member: MemberProfile | null | undefined): FriendshipState {
  const raw = (member?.preferencesJson as Record<string, unknown> | undefined)?.friendship as
    | { xp?: number }
    | undefined;
  return friendshipStateFromXp(raw?.xp ?? 0);
}

/** Puntos por turno: hablar suma 1, un mensaje largo o con voz suma 2, una foto 3. */
export function xpForTurn(opts: { text: string; origin: 'text' | 'voice' | 'group'; hasImage?: boolean }): number {
  if (opts.hasImage) return 3;
  if (opts.origin === 'voice') return 2;
  return opts.text.trim().length > 80 ? 2 : 1;
}

export function addFriendshipXp(db: SocioDatabase, memberId: string | null, amount: number): FriendshipUpdate | null {
  if (!memberId || amount <= 0) return null;
  const member = db.getMember(memberId);
  if (!member) return null;
  const before = readFriendship(member);
  const after = friendshipStateFromXp(before.xp + amount);
  db.patchMemberPreferences(memberId, {
    friendship: { xp: after.xp, level: after.level, updatedAt: new Date().toISOString() },
  });
  return { ...after, memberId, gained: amount, leveledUp: after.level > before.level };
}

/** Línea para el prompt: nivel con quien habla y cómo tratarle. */
export function describeFriendshipForPrompt(member: MemberProfile | null): string | null {
  if (!member) return null;
  const st = readFriendship(member);
  const lvl = FRIENDSHIP_LEVELS.find((l) => l.level === st.level) ?? FRIENDSHIP_LEVELS[0];
  return `NIVEL DE COLEGUEO CON ${member.displayName.toUpperCase()}: ${st.level}/6 «${st.name}». Trato: ${lvl.trato}`;
}
