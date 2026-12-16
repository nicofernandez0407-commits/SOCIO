import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import type { MemberProfile, MemberProfileLook } from '../../../shared/types.ts';
import { apiFetch } from '../../utils/apiClient.ts';
import { SocioIcon } from '../icons/SocioIcons.tsx';
import { ColleagueAvatar, LOOK_COLORS, LOOK_EMOJIS, lookOf } from './ColleagueAvatar.tsx';
import { popItem, RevealSheet, type RevealOrigin, staggerList } from './RevealSheet.tsx';
import { FRIENDSHIP_LEVELS, friendshipStateFromXp } from '../../../shared/friendshipLevels.ts';
import { readVoiceprint, recordVoiceprint } from '../../features/voiceprint.ts';

/**
 * Panel de colegas: tarjetas que entran en cascada, la tarjeta pulsada se expande
 * en la ficha del colega (transición compartida) y desde ahí se edita el perfil o
 * se abre un chat privado.
 */

type View = { kind: 'grid' } | { kind: 'profile'; id: string } | { kind: 'edit'; id: string } | { kind: 'new' };

const fieldClass =
  'w-full rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 transition-colors focus:border-[#FF7900] focus:bg-white/[0.07] focus:outline-none';

export const ColleaguesPanel: React.FC<{
  open: boolean;
  origin: RevealOrigin | null;
  onClose: () => void;
  members: MemberProfile[];
  myMemberId: string | null;
  onMembersChanged: () => void | Promise<void>;
  onOpenPrivateChat: (memberId: string) => void;
}> = ({ open, origin, onClose, members, myMemberId, onMembersChanged, onOpenPrivateChat }) => {
  const [view, setView] = useState<View>({ kind: 'grid' });

  useEffect(() => {
    if (open) setView({ kind: 'grid' });
  }, [open]);

  const selected = view.kind === 'profile' || view.kind === 'edit' ? members.find((m) => m.id === view.id) ?? null : null;

  const title =
    view.kind === 'grid'
      ? 'Colegas'
      : view.kind === 'new'
        ? 'Nuevo colega'
        : view.kind === 'edit'
          ? 'Editar perfil'
          : selected?.displayName ?? 'Colega';

  return (
    <RevealSheet
      open={open}
      origin={origin}
      onClose={onClose}
      title={title}
      subtitle={view.kind === 'grid' ? `${members.length} en el grupo · toca a alguien para ver su ficha` : undefined}
      onBack={
        view.kind === 'grid'
          ? undefined
          : () => setView(view.kind === 'edit' ? { kind: 'profile', id: view.id } : { kind: 'grid' })
      }
    >
      <LayoutGroup>
        <div className="absolute inset-0 overflow-y-auto px-4 pb-10">
          <AnimatePresence mode="popLayout" initial={false}>
            {view.kind === 'grid' && (
              <motion.ul
                key="grid"
                className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3"
                variants={staggerList}
                initial="hidden"
                animate="shown"
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
              >
                {members.map((m) => (
                  <ColleagueCard
                    key={m.id}
                    member={m}
                    isMe={m.id === myMemberId}
                    onOpen={() => setView({ kind: 'profile', id: m.id })}
                  />
                ))}
                <motion.li variants={popItem}>
                  <motion.button
                    type="button"
                    onClick={() => setView({ kind: 'new' })}
                    whileHover={{ y: -4 }}
                    whileTap={{ scale: 0.94 }}
                    className="flex h-full min-h-[168px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/15 text-neutral-400 transition-colors hover:border-[#FF7900]/60 hover:text-[#FF7900]"
                  >
                    <SocioIcon name="plus" size={28} />
                    <span className="text-sm font-medium">Añadir colega</span>
                  </motion.button>
                </motion.li>
              </motion.ul>
            )}

            {view.kind === 'profile' && selected && (
              <ProfileDetail
                key={`profile-${selected.id}`}
                member={selected}
                isMe={selected.id === myMemberId}
                canChat={Boolean(myMemberId) && selected.id !== myMemberId}
                onEdit={() => setView({ kind: 'edit', id: selected.id })}
                onChat={() => onOpenPrivateChat(selected.id)}
                onChanged={onMembersChanged}
              />
            )}

            {view.kind === 'edit' && selected && (
              <ProfileEditor
                key={`edit-${selected.id}`}
                member={selected}
                onSaved={async () => {
                  await onMembersChanged();
                  setView({ kind: 'profile', id: selected.id });
                }}
              />
            )}

            {view.kind === 'new' && (
              <ProfileEditor
                key="new"
                member={null}
                onSaved={async (id) => {
                  await onMembersChanged();
                  setView(id ? { kind: 'profile', id } : { kind: 'grid' });
                }}
              />
            )}
          </AnimatePresence>
        </div>
      </LayoutGroup>
    </RevealSheet>
  );
};

const ColleagueCard: React.FC<{ member: MemberProfile; isMe: boolean; onOpen: () => void }> = ({ member, isMe, onOpen }) => {
  const look = lookOf(member);
  return (
    <motion.li variants={popItem} layout>
      <motion.button
        type="button"
        layoutId={`card-${member.id}`}
        onClick={onOpen}
        whileHover={{ y: -4, rotate: -0.6 }}
        whileTap={{ scale: 0.95 }}
        className="relative flex w-full flex-col items-center gap-2 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] px-3 pb-4 pt-5 text-center"
        style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.06)` }}
      >
        <span
          className="pointer-events-none absolute inset-x-0 top-0 h-16 opacity-40"
          style={{ background: `radial-gradient(ellipse at top, ${look.color}, transparent 70%)` }}
        />
        <ColleagueAvatar member={member} size={64} layoutId={`avatar-${member.id}`} />
        <div className="relative min-w-0">
          <p className="truncate text-sm font-semibold">
            {member.displayName}
            {isMe && <span className="ml-1 text-[10px] font-medium text-[#FF7900]">(tú)</span>}
          </p>
          {member.nickname && member.nickname !== member.displayName && (
            <p className="truncate text-xs text-neutral-400">«{member.nickname}»</p>
          )}
          {look.statusText && <p className="mt-1 truncate text-[11px] text-neutral-500">{look.statusText}</p>}
        </div>
      </motion.button>
    </motion.li>
  );
};

/** «Nivel de colegueo» con SOCIO: sube cuanto más habla con él. */
const FriendshipMeter: React.FC<{ member: MemberProfile }> = ({ member }) => {
  const raw = (member.preferencesJson as Record<string, unknown> | undefined)?.friendship as { xp?: number } | undefined;
  const st = friendshipStateFromXp(raw?.xp ?? 0);
  const k = st.nextLevelXp ? (st.xp - st.levelMinXp) / (st.nextLevelXp - st.levelMinXp) : 1;
  return (
    <div className="mx-auto mt-5 w-full max-w-xs rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-left">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-neutral-400">Colegueo con SOCIO</span>
        <span className="text-xs font-semibold text-[#FF7900]">
          Nivel {st.level}/{FRIENDSHIP_LEVELS.length} · {st.name}
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
        <motion.div
          className="h-full rounded-full bg-[#FF7900]"
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(4, Math.round(k * 100))}%` }}
          transition={{ type: 'spring', stiffness: 90, damping: 18, delay: 0.25 }}
        />
      </div>
      <p className="mt-1.5 text-[10px] text-neutral-500">
        {st.nextLevelXp ? `${st.xp} / ${st.nextLevelXp} puntos para el siguiente nivel` : `${st.xp} puntos · nivel máximo`}
      </p>
    </div>
  );
};

/** Grabar la voz para que SOCIO reconozca a este colega en el modo «Estamos en grupo». */
const VoiceprintRow: React.FC<{ member: MemberProfile; isMe: boolean; onChanged?: () => void | Promise<void> }> = ({
  member,
  isMe,
  onChanged,
}) => {
  const has = Boolean(readVoiceprint(member.preferencesJson as Record<string, unknown>));
  const [state, setState] = useState<'idle' | 'recording' | 'saving' | 'error'>('idle');
  const [level, setLevel] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);

  const record = async () => {
    setMsg(null);
    setState('recording');
    try {
      const print = await recordVoiceprint(6000, setLevel);
      if (!print) {
        setState('error');
        setMsg('No te he oído bien. Habla seguido los 6 segundos, cerca del móvil.');
        return;
      }
      setState('saving');
      const res = await apiFetch(`/api/members/${encodeURIComponent(member.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voiceprint: print }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || 'No se pudo guardar.');
      setState('idle');
      setMsg('Hecho. En modo grupo te reconoceré cuando hables pulsando el botón.');
      await onChanged?.();
    } catch (err) {
      setState('error');
      setMsg((err as Error).message || 'No se pudo grabar.');
    } finally {
      setLevel(0);
    }
  };

  return (
    <div className="mx-auto mt-3 w-full max-w-xs rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-left">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-neutral-400">Voz para el modo grupo</p>
          <p className="text-xs text-neutral-200">{has ? 'SOCIO ya conoce su voz' : 'Aún no la conoce'}</p>
        </div>
        <button
          type="button"
          onClick={() => void record()}
          disabled={state === 'recording' || state === 'saving'}
          className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-xs font-medium text-white hover:border-[#FF7900]/60 disabled:opacity-60"
        >
          <SocioIcon name="voice_id" size={16} className={state === 'recording' ? 'text-[#FF7900]' : ''} />
          {state === 'recording' ? 'Grabando…' : state === 'saving' ? 'Guardando…' : has ? 'Regrabar' : isMe ? 'Grabar mi voz' : 'Grabar su voz'}
        </button>
      </div>
      {state === 'recording' && (
        <>
          <p className="mt-2 text-[11px] text-neutral-400">Habla normal 6 segundos: cuéntale qué tal el día.</p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#FF7900] transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
        </>
      )}
      {msg && <p className={`mt-2 text-[11px] ${state === 'error' ? 'text-[#FF5A4E]' : 'text-neutral-400'}`}>{msg}</p>}
    </div>
  );
};

const ProfileDetail: React.FC<{
  member: MemberProfile;
  isMe: boolean;
  canChat: boolean;
  onEdit: () => void;
  onChat: () => void;
  onChanged?: () => void | Promise<void>;
}> = ({ member, isMe, canChat, onEdit, onChat, onChanged }) => {
  const look = lookOf(member);
  return (
    <motion.div
      layoutId={`card-${member.id}`}
      className="relative mx-auto mt-2 max-w-md overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] px-6 pb-6 pt-8 text-center"
      transition={{ type: 'spring', stiffness: 200, damping: 26 }}
    >
      <motion.span
        className="pointer-events-none absolute inset-x-0 top-0 h-40"
        style={{ background: `radial-gradient(ellipse at top, ${look.color}, transparent 70%)` }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.45 }}
      />
      <div className="relative flex flex-col items-center">
        <ColleagueAvatar member={member} size={112} layoutId={`avatar-${member.id}`} />
        <motion.div variants={staggerList} initial="hidden" animate="shown" className="mt-4 w-full space-y-1">
          <motion.h3 variants={popItem} className="text-2xl font-bold tracking-tight">
            {member.displayName}
          </motion.h3>
          {member.nickname && member.nickname !== member.displayName && (
            <motion.p variants={popItem} className="text-sm text-neutral-300">
              «{member.nickname}»
            </motion.p>
          )}
          {look.statusText && (
            <motion.p variants={popItem}>
              <span className="inline-block rounded-full border border-white/10 bg-black/40 px-3 py-1 text-xs text-neutral-200">
                {look.statusText}
              </span>
            </motion.p>
          )}
          <motion.p variants={popItem} className="pt-3 text-sm leading-relaxed text-neutral-400">
            {member.bio || (isMe ? 'Aún no has contado nada de ti. Dale a editar.' : 'Sin bio todavía.')}
          </motion.p>
          <motion.div variants={popItem}>
            <FriendshipMeter member={member} />
          </motion.div>
          <motion.div variants={popItem}>
            <VoiceprintRow member={member} isMe={isMe} onChanged={onChanged} />
          </motion.div>
          <motion.div variants={popItem} className="flex flex-wrap justify-center gap-2 pt-5">
            {canChat && (
              <motion.button
                type="button"
                onClick={onChat}
                whileTap={{ scale: 0.94 }}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#FF7900] px-4 text-sm font-semibold text-black"
              >
                <SocioIcon name="chat_group" size={18} /> Escribir en privado
              </motion.button>
            )}
            <motion.button
              type="button"
              onClick={onEdit}
              whileTap={{ scale: 0.94 }}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/15 px-4 text-sm font-medium text-white hover:bg-white/10"
            >
              <SocioIcon name="edit" size={18} /> Editar perfil
            </motion.button>
          </motion.div>
        </motion.div>
      </div>
    </motion.div>
  );
};

const ProfileEditor: React.FC<{
  member: MemberProfile | null;
  onSaved: (memberId: string | null) => void | Promise<void>;
}> = ({ member, onSaved }) => {
  const initialLook = useMemo(() => lookOf(member), [member]);
  const [displayName, setDisplayName] = useState(member?.displayName ?? '');
  const [nickname, setNickname] = useState(member?.nickname && member.nickname !== member.displayName ? member.nickname : '');
  const [bio, setBio] = useState(member?.bio ?? '');
  const [look, setLook] = useState<Required<MemberProfileLook>>(initialLook);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Ponle al menos un nombre.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let id = member?.id ?? null;
      if (!id) {
        const res = await apiFetch('/api/members', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ displayName: displayName.trim(), nickname: nickname.trim() || displayName.trim(), bio }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.member?.id) throw new Error(data?.error || 'No se pudo crear.');
        id = data.member.id as string;
      }
      const res = await apiFetch(`/api/members/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          displayName: displayName.trim(),
          nickname: nickname.trim() || displayName.trim(),
          bio,
          look,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'No se pudo guardar.');
      setSavedFlash(true);
      await new Promise((r) => setTimeout(r, 650));
      await onSaved(id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.form
      onSubmit={save}
      className="mx-auto mt-2 max-w-md space-y-5"
      variants={staggerList}
      initial="hidden"
      animate="shown"
      exit={{ opacity: 0, y: 30, transition: { duration: 0.18 } }}
    >
      <motion.div variants={popItem} className="flex flex-col items-center gap-2 pt-2">
        <motion.div
          key={`${look.emoji}-${look.color}`}
          initial={{ scale: 0.7, rotate: -12 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 14 }}
        >
          <ColleagueAvatar member={member} name={displayName || '?'} look={look} size={96} layoutId={member ? `avatar-${member.id}` : undefined} />
        </motion.div>
        <p className="text-xs text-neutral-500">Así le verá todo el grupo</p>
      </motion.div>

      <motion.label variants={popItem} className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Nombre</span>
        <input className={fieldClass} value={displayName} maxLength={40} onChange={(e) => setDisplayName(e.target.value)} placeholder="Ej. Dani" />
      </motion.label>
      <motion.label variants={popItem} className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Mote (cómo le llama SOCIO)</span>
        <input className={fieldClass} value={nickname} maxLength={40} onChange={(e) => setNickname(e.target.value)} placeholder="Ej. Txino" />
      </motion.label>
      <motion.label variants={popItem} className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Estado</span>
        <input
          className={fieldClass}
          value={look.statusText}
          maxLength={60}
          onChange={(e) => setLook((l) => ({ ...l, statusText: e.target.value }))}
          placeholder="Ej. De resaca hasta el lunes"
        />
      </motion.label>
      <motion.label variants={popItem} className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Bio</span>
        <textarea
          className={`${fieldClass} min-h-[88px] resize-none`}
          value={bio}
          maxLength={400}
          onChange={(e) => setBio(e.target.value)}
          placeholder="Lo que SOCIO y el grupo deberían saber de esta persona"
        />
      </motion.label>

      <motion.div variants={popItem} className="space-y-2">
        <span className="text-xs font-medium text-neutral-400">Emoji</span>
        <div className="flex flex-wrap gap-1.5">
          <EmojiChip active={!look.emoji} onClick={() => setLook((l) => ({ ...l, emoji: '' }))}>
            <span className="text-xs font-bold">Aa</span>
          </EmojiChip>
          {LOOK_EMOJIS.map((em) => (
            <EmojiChip key={em} active={look.emoji === em} onClick={() => setLook((l) => ({ ...l, emoji: em }))}>
              {em}
            </EmojiChip>
          ))}
        </div>
      </motion.div>

      <motion.div variants={popItem} className="space-y-2">
        <span className="text-xs font-medium text-neutral-400">Color</span>
        <div className="flex flex-wrap gap-2.5">
          {LOOK_COLORS.map((c) => (
            <motion.button
              key={c}
              type="button"
              onClick={() => setLook((l) => ({ ...l, color: c }))}
              whileTap={{ scale: 0.85 }}
              animate={{ scale: look.color === c ? 1.15 : 1 }}
              className="h-9 w-9 rounded-full"
              style={{ background: c, boxShadow: look.color === c ? `0 0 0 3px #080808, 0 0 0 5px ${c}` : 'none' }}
              aria-label={`Color ${c}`}
            />
          ))}
        </div>
      </motion.div>

      <AnimatePresence>
        {error && (
          <motion.p
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: [0, -6, 6, -4, 4, 0] }}
            exit={{ opacity: 0 }}
            className="text-sm text-red-400"
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      <motion.button
        variants={popItem}
        type="submit"
        disabled={saving}
        whileTap={{ scale: 0.96 }}
        className="relative flex min-h-[48px] w-full items-center justify-center overflow-hidden rounded-xl bg-[#FF7900] text-sm font-bold text-black disabled:opacity-70"
      >
        <AnimatePresence mode="wait" initial={false}>
          {savedFlash ? (
            <motion.span key="ok" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="flex items-center gap-2">
              <SocioIcon name="check" size={18} /> ¡Guardado!
            </motion.span>
          ) : (
            <motion.span key="save" initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }}>
              {saving ? 'Guardando…' : member ? 'Guardar cambios' : 'Crear colega'}
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
    </motion.form>
  );
};

const EmojiChip: React.FC<{ active: boolean; onClick: () => void; children: React.ReactNode }> = ({ active, onClick, children }) => (
  <motion.button
    type="button"
    onClick={onClick}
    whileTap={{ scale: 0.8 }}
    animate={{ scale: active ? 1.12 : 1 }}
    className={`flex h-10 w-10 items-center justify-center rounded-xl text-lg transition-colors ${
      active ? 'bg-[#FF7900]/25 ring-2 ring-[#FF7900]' : 'bg-white/[0.05] hover:bg-white/10'
    }`}
  >
    {children}
  </motion.button>
);
