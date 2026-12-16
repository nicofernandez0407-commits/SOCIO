import type { MemberProfile, MemoryItem } from '../../../shared/types.ts';
import { sanitizeMemoryForPrompt } from '../personality/masterPrompt.ts';
import type { SocioDatabase } from '../memory/database.ts';

/** Nota privada «lo que SOCIO piensa de X», que reescribe cada noche (ver nightly.ts). */
export const OPINION_TITLE_PREFIX = 'Lo que SOCIO piensa de';

export function opinionTitle(member: MemberProfile): string {
  return `${OPINION_TITLE_PREFIX} ${member.displayName}`;
}

export function findOpinionMemory(memories: MemoryItem[], memberId: string): MemoryItem | null {
  return (
    memories.find(
      (m) =>
        m.status === 'confirmed' &&
        m.categorySlug === 'member_profile' &&
        m.ownerMemberId === memberId &&
        m.title.startsWith(OPINION_TITLE_PREFIX)
    ) ?? null
  );
}

export function describeOpinionForPrompt(db: SocioDatabase, member: MemberProfile | null): string | null {
  if (!member) return null;
  const op = findOpinionMemory(db.listAuthorizedMemories(member.id, 'private'), member.id);
  if (!op) return null;
  return `LO QUE PIENSAS DE ${member.displayName.toUpperCase()} (tu nota de anoche, úsala con naturalidad, no la recites): ${sanitizeMemoryForPrompt(op.content)}`;
}
