import React from 'react';
import { motion } from 'motion/react';
import type { MemberProfile, MemberProfileLook } from '../../../shared/types.ts';

export const LOOK_COLORS = ['#FF7900', '#FFB020', '#FF4D6D', '#B983FF', '#3FA9F5', '#2EC4B6', '#7BD389', '#E5E5E5'];
export const LOOK_EMOJIS = ['😎', '🦊', '🐻', '🍺', '🚬', '🎸', '⚽', '🎮', '🍕', '🔥', '👑', '🤠', '🥴', '😴', '🤡', '👽'];

export function lookOf(member: Pick<MemberProfile, 'preferencesJson' | 'id'> | null | undefined): Required<MemberProfileLook> {
  const prefs = (member?.preferencesJson || {}) as MemberProfileLook;
  const fallbackColor = member ? LOOK_COLORS[hash(member.id) % LOOK_COLORS.length] : '#FF7900';
  return {
    emoji: typeof prefs.emoji === 'string' ? prefs.emoji : '',
    color: typeof prefs.color === 'string' && prefs.color ? prefs.color : fallbackColor,
    statusText: typeof prefs.statusText === 'string' ? prefs.statusText : '',
  };
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

export const ColleagueAvatar: React.FC<{
  member?: MemberProfile | null;
  /** Sobrescribe nombre/aspecto (p. ej. mientras se edita) */
  name?: string;
  look?: Partial<MemberProfileLook>;
  size?: number;
  layoutId?: string;
  kind?: 'member' | 'group' | 'socio';
  online?: boolean;
}> = ({ member, name, look, size = 48, layoutId, kind = 'member', online }) => {
  const base = lookOf(member);
  const color = look?.color || base.color;
  const emoji = look?.emoji !== undefined ? look.emoji : base.emoji;
  const label = name ?? member?.displayName ?? '';

  if (kind === 'socio') {
    return (
      <motion.div
        layoutId={layoutId}
        className="relative flex shrink-0 items-center justify-center rounded-full bg-black ring-2 ring-[#FF7900]"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        {/* Mini cara de SOCIO: dos ojos y una sonrisa chulesca */}
        <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6.5 9.5h3" />
          <path d="M14.5 9.5h3" />
          <path d="M8 15.5c2 1.4 5.5 1.4 8.5-0.8" />
        </svg>
      </motion.div>
    );
  }

  return (
    <motion.div
      layoutId={layoutId}
      className="relative flex shrink-0 select-none items-center justify-center rounded-full font-bold text-black"
      style={{
        width: size,
        height: size,
        background: kind === 'group' ? 'linear-gradient(135deg,#FF7900,#B983FF)' : color,
        boxShadow: `0 0 0 2px rgba(0,0,0,0.6), 0 6px 22px -6px ${color}`,
        fontSize: emoji ? size * 0.5 : size * 0.36,
      }}
      aria-hidden="true"
    >
      {kind === 'group' ? '👥' : emoji || initials(label)}
      {online !== undefined && (
        <span
          className={`absolute bottom-0 right-0 block rounded-full border-2 border-[#080808] ${online ? 'bg-[#7BD389]' : 'bg-neutral-600'}`}
          style={{ width: size * 0.26, height: size * 0.26 }}
        />
      )}
    </motion.div>
  );
};
