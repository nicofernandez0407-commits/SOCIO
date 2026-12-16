import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { CharacterEventId, ColleagueChatMessage, MemberProfile } from '../../../shared/types.ts';
import { apiFetch } from '../../utils/apiClient.ts';
import { SocioIcon } from '../icons/SocioIcons.tsx';
import { ColleagueAvatar, lookOf } from './ColleagueAvatar.tsx';
import { popItem, RevealSheet, type RevealOrigin, staggerList } from './RevealSheet.tsx';

/**
 * Chat de colegas: «Todos» (sala global, SOCIO contesta si le nombras) y un privado
 * con cada colega. Se refresca cada pocos segundos mientras está abierto.
 */

export const GLOBAL_CHANNEL = 'global';
const SEEN_KEY = 'socio_chat_seen';

export function privateChannelId(a: string, b: string): string {
  const [x, y] = [a, b].sort();
  return `dm:${x}:${y}`;
}

export type ChatSummaryItem = { channel: string; lastMessage: ColleagueChatMessage };

function readSeen(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function markChannelSeen(channel: string, iso: string): void {
  const seen = readSeen();
  if (seen[channel] && seen[channel] >= iso) return;
  seen[channel] = iso;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // ignore
  }
}

export function countUnread(items: ChatSummaryItem[], myMemberId: string | null): number {
  const seen = readSeen();
  return items.filter(
    (i) => i.lastMessage.senderMemberId !== myMemberId && (!seen[i.channel] || seen[i.channel] < i.lastMessage.createdAt)
  ).length;
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}

export const ChatPanel: React.FC<{
  open: boolean;
  origin: RevealOrigin | null;
  onClose: () => void;
  members: MemberProfile[];
  myMemberId: string | null;
  /** Abre directamente un privado con este colega */
  initialPeerId?: string | null;
  onSummary?: (items: ChatSummaryItem[]) => void;
  onSocioAction?: (eventId: CharacterEventId, executionId?: string) => void;
}> = ({ open, origin, onClose, members, myMemberId, initialPeerId, onSummary, onSocioAction }) => {
  const [channel, setChannel] = useState<string | null>(null);
  const [summary, setSummary] = useState<ChatSummaryItem[]>([]);
  const [, forceSeenRender] = useState(0);

  useEffect(() => {
    if (!open) return;
    if (initialPeerId && myMemberId && initialPeerId !== myMemberId) {
      setChannel(privateChannelId(myMemberId, initialPeerId));
    } else {
      setChannel(null);
    }
  }, [open, initialPeerId, myMemberId]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiFetch('/api/colleague-chat/summary');
      if (!res.ok) return;
      const data = await res.json();
      const items = (data.items || []) as ChatSummaryItem[];
      setSummary(items);
      onSummary?.(items);
    } catch {
      // offline: keep the last list
    }
  }, [onSummary]);

  useEffect(() => {
    if (!open || channel) return;
    void loadSummary();
    const t = setInterval(loadSummary, 6000);
    return () => clearInterval(t);
  }, [open, channel, loadSummary]);

  const peerOf = (ch: string): MemberProfile | null => {
    const m = /^dm:([^:]+):([^:]+)$/.exec(ch);
    if (!m) return null;
    const other = m[1] === myMemberId ? m[2] : m[1];
    return members.find((x) => x.id === other) ?? null;
  };

  const peer = channel && channel !== GLOBAL_CHANNEL ? peerOf(channel) : null;
  const title = !channel ? 'Chats' : channel === GLOBAL_CHANNEL ? 'Todos' : peer?.displayName ?? 'Privado';
  const subtitle = !channel
    ? myMemberId
      ? 'Sala con todo el grupo o un privado con quien quieras'
      : 'En modo grupo solo está la sala de todos'
    : channel === GLOBAL_CHANNEL
      ? `${members.length} colegas + SOCIO · nómbrale y contesta`
      : 'Solo lo veis vosotros dos';

  return (
    <RevealSheet
      open={open}
      origin={origin}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      onBack={
        channel
          ? () => {
              setChannel(null);
              forceSeenRender((n) => n + 1);
            }
          : undefined
      }
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {!channel ? (
          <ChannelList
            key="list"
            members={members}
            myMemberId={myMemberId}
            summary={summary}
            onPick={setChannel}
          />
        ) : (
          <Conversation
            key={channel}
            channel={channel}
            members={members}
            myMemberId={myMemberId}
            peer={peer}
            onSocioAction={(eventId, executionId) => {
              // Cerramos el panel para que se vea a SOCIO haciéndolo
              onClose();
              window.setTimeout(() => onSocioAction?.(eventId, executionId), 450);
            }}
          />
        )}
      </AnimatePresence>
    </RevealSheet>
  );
};

const ChannelList: React.FC<{
  members: MemberProfile[];
  myMemberId: string | null;
  summary: ChatSummaryItem[];
  onPick: (channel: string) => void;
}> = ({ members, myMemberId, summary, onPick }) => {
  const seen = readSeen();
  const byChannel = new Map(summary.map((s) => [s.channel, s.lastMessage]));
  const nameOf = (msg: ColleagueChatMessage) =>
    msg.senderKind === 'socio'
      ? 'SOCIO'
      : msg.senderKind === 'group'
        ? 'Grupo'
        : msg.senderMemberId === myMemberId
          ? 'Tú'
          : members.find((m) => m.id === msg.senderMemberId)?.displayName ?? 'Alguien';

  const rows: Array<{ channel: string; label: string; member: MemberProfile | null; last?: ColleagueChatMessage }> = [
    { channel: GLOBAL_CHANNEL, label: 'Todos', member: null, last: byChannel.get(GLOBAL_CHANNEL) },
  ];
  if (myMemberId) {
    const privates = members
      .filter((m) => m.id !== myMemberId)
      .map((m) => {
        const ch = privateChannelId(myMemberId, m.id);
        return { channel: ch, label: m.displayName, member: m, last: byChannel.get(ch) };
      })
      .sort((a, b) => (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? ''));
    rows.push(...privates);
  }

  return (
    <motion.ul
      className="absolute inset-0 space-y-1.5 overflow-y-auto px-3 pb-10 pt-1"
      variants={staggerList}
      initial="hidden"
      animate="shown"
      exit={{ opacity: 0, x: -40, transition: { duration: 0.2 } }}
    >
      {rows.map((r, idx) => {
        const unread = Boolean(
          r.last && r.last.senderMemberId !== myMemberId && (!seen[r.channel] || seen[r.channel] < r.last.createdAt)
        );
        return (
          <React.Fragment key={r.channel}>
            {idx === 1 && (
              <motion.li variants={popItem} className="px-2 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Privados
              </motion.li>
            )}
            <motion.li variants={popItem}>
              <motion.button
                type="button"
                onClick={() => onPick(r.channel)}
                whileHover={{ x: 4 }}
                whileTap={{ scale: 0.97 }}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${
                  r.channel === GLOBAL_CHANNEL ? 'border border-[#FF7900]/30 bg-[#FF7900]/[0.07]' : 'hover:bg-white/[0.05]'
                }`}
              >
                <ColleagueAvatar member={r.member} kind={r.member ? 'member' : 'group'} size={46} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={`truncate text-sm ${unread ? 'font-bold text-white' : 'font-semibold text-neutral-100'}`}>{r.label}</p>
                    {r.last && <span className="shrink-0 text-[11px] text-neutral-500">{timeLabel(r.last.createdAt)}</span>}
                  </div>
                  <p className={`truncate text-xs ${unread ? 'text-neutral-200' : 'text-neutral-500'}`}>
                    {r.last
                      ? `${nameOf(r.last)}: ${r.last.text}`
                      : r.channel === GLOBAL_CHANNEL
                        ? 'Di algo al grupo (o «socio, …» para que conteste él)'
                        : r.member
                          ? lookOf(r.member).statusText || 'Sin mensajes todavía'
                          : ''}
                  </p>
                </div>
                <AnimatePresence>
                  {unread && (
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: [0, 1.4, 1] }}
                      exit={{ scale: 0 }}
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#FF7900]"
                    />
                  )}
                </AnimatePresence>
              </motion.button>
            </motion.li>
          </React.Fragment>
        );
      })}
      {!myMemberId && (
        <motion.li variants={popItem} className="px-3 pt-4 text-xs leading-relaxed text-neutral-500">
          Para tener privados, entra como tú en Ajustes → Colegas en lugar de «Estamos en grupo».
        </motion.li>
      )}
    </motion.ul>
  );
};

const Conversation: React.FC<{
  channel: string;
  members: MemberProfile[];
  myMemberId: string | null;
  peer: MemberProfile | null;
  onSocioAction: (eventId: CharacterEventId, executionId?: string) => void;
}> = ({ channel, members, myMemberId, peer, onSocioAction }) => {
  const [messages, setMessages] = useState<ColleagueChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [socioTyping, setSocioTyping] = useState(false);
  // Mi mensaje se ve al momento mientras el servidor decide si SOCIO se mete
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastAtRef = useRef<string | null>(null);

  const merge = useCallback((incoming: ColleagueChatMessage[]) => {
    if (incoming.length === 0) return;
    setMessages((prev) => {
      const ids = new Set(prev.map((m) => m.id));
      const next = [...prev, ...incoming.filter((m) => !ids.has(m.id))].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const last = next[next.length - 1];
      if (last) {
        lastAtRef.current = last.createdAt;
        markChannelSeen(channel, last.createdAt);
      }
      return next;
    });
  }, [channel]);

  const fetchNew = useCallback(async () => {
    const qs = new URLSearchParams({ channel });
    if (lastAtRef.current) qs.set('since', lastAtRef.current);
    try {
      const res = await apiFetch(`/api/colleague-chat/messages?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'No se pudo cargar el chat.');
        return;
      }
      setError(null);
      merge(data.messages || []);
    } catch {
      setError('Sin conexión. Reintentando…');
    } finally {
      setLoading(false);
    }
  }, [channel, merge]);

  useEffect(() => {
    void fetchNew();
    const t = setInterval(fetchNew, 3000);
    return () => clearInterval(t);
  }, [fetchNew]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length, socioTyping]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setDraft('');
    setSending(true);
    setPendingText(text);
    const mentionsSocio = channel === GLOBAL_CHANNEL && /\bsocio\b/i.test(text);
    if (mentionsSocio) setSocioTyping(true);
    try {
      const res = await apiFetch('/api/colleague-chat/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel, text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'No se pudo enviar.');
      merge([data.message, data.socioMessage, data.socioThought].filter(Boolean));
      if (data.characterAction?.eventId) {
        window.setTimeout(
          () => onSocioAction(data.characterAction.eventId as CharacterEventId, data.characterAction.executionId),
          1100
        );
      }
    } catch (err) {
      setDraft(text);
      setError((err as Error).message);
    } finally {
      setSending(false);
      setSocioTyping(false);
      setPendingText(null);
    }
  };

  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col"
      initial={{ opacity: 0, x: 60 }}
      animate={{ opacity: 1, x: 0, transition: { type: 'spring', stiffness: 220, damping: 26 } }}
      exit={{ opacity: 0, x: 60, transition: { duration: 0.18 } }}
    >
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-4 pt-2">
        {loading && <p className="pt-10 text-center text-sm text-neutral-500">Cargando…</p>}
        {!loading && messages.length === 0 && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center gap-3 pt-14 text-center"
          >
            <ColleagueAvatar member={peer} kind={peer ? 'member' : 'group'} size={72} />
            <p className="max-w-xs text-sm text-neutral-400">
              {peer
                ? `Aquí empieza tu privado con ${peer.displayName}. Nadie más lo ve.`
                : 'Sala de todos. SOCIO lee el chat y se mete cuando le da la gana (y si le nombras, contesta seguro).'}
            </p>
          </motion.div>
        )}
        <AnimatePresence initial={false}>
          {messages.map((m, i) => {
            const mine = m.senderKind === 'member' && m.senderMemberId === myMemberId && Boolean(myMemberId);
            const sender = m.senderMemberId ? memberById.get(m.senderMemberId) ?? null : null;
            const prev = messages[i - 1];
            const grouped = prev && prev.senderKind === m.senderKind && prev.senderMemberId === m.senderMemberId;
            const senderName = m.senderKind === 'socio' ? 'SOCIO' : m.senderKind === 'group' ? 'Grupo' : sender?.displayName ?? 'Alguien';
            const color = m.senderKind === 'socio' ? '#FF7900' : lookOf(sender).color;
            return (
              <motion.div
                key={m.id}
                layout
                initial={{ opacity: 0, y: 16, scale: 0.9, originX: mine ? 1 : 0 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'} ${grouped ? '' : 'pt-2'}`}
              >
                {!mine && (
                  <div className="w-8">
                    {!grouped && <ColleagueAvatar member={sender} kind={m.senderKind} size={32} />}
                  </div>
                )}
                <div className={`max-w-[78%] ${mine ? 'items-end' : 'items-start'} flex flex-col`}>
                  {!mine && !grouped && channel === GLOBAL_CHANNEL && (
                    <span className="mb-0.5 px-1 text-[11px] font-semibold" style={{ color }}>
                      {senderName}
                    </span>
                  )}
                  <div
                    className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-snug ${
                      mine
                        ? 'rounded-br-md bg-[#FF7900] text-black'
                        : m.senderKind === 'socio'
                          ? 'rounded-bl-md border border-[#FF7900]/40 bg-black text-white'
                          : 'rounded-bl-md bg-white/[0.08] text-white'
                    }`}
                  >
                    {m.senderKind === 'socio' && m.text.startsWith('💭') ? (
                      <span className="italic text-neutral-400" title="Lo que SOCIO piensa y no dice">
                        {m.text}
                      </span>
                    ) : (
                      m.text
                    )}
                  </div>
                  <span className="mt-0.5 px-1 text-[10px] text-neutral-600">{timeLabel(m.createdAt)}</span>
                </div>
              </motion.div>
            );
          })}
          {pendingText && (
            <motion.div
              key="pending-mine"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 0.7, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex justify-end pt-2"
            >
              <div className="max-w-[78%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[#FF7900] px-3.5 py-2 text-sm leading-snug text-black">
                {pendingText}
              </div>
            </motion.div>
          )}
          {socioTyping && (
            <motion.div
              key="socio-typing"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className="flex items-end gap-2 pt-2"
            >
              <ColleagueAvatar kind="socio" size={32} />
              <div className="flex gap-1 rounded-2xl rounded-bl-md border border-[#FF7900]/40 bg-black px-3.5 py-3">
                {[0, 1, 2].map((d) => (
                  <motion.span
                    key={d}
                    className="h-1.5 w-1.5 rounded-full bg-[#FF7900]"
                    animate={{ y: [0, -4, 0], opacity: [0.4, 1, 0.4] }}
                    transition={{ duration: 0.8, repeat: Infinity, delay: d * 0.15 }}
                  />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {error && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="px-4 pb-1 text-xs text-red-400"
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      <form
        onSubmit={send}
        className="flex items-center gap-2 border-t border-white/10 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={1000}
          placeholder={peer ? `Mensaje a ${peer.displayName}` : 'Mensaje a todos…'}
          className="min-h-[44px] flex-1 rounded-full border border-white/10 bg-white/[0.05] px-4 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
        />
        <motion.button
          type="submit"
          disabled={!draft.trim() || sending}
          whileTap={{ scale: 0.85, rotate: -12 }}
          animate={{ scale: draft.trim() ? 1 : 0.85, opacity: draft.trim() ? 1 : 0.5 }}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FF7900] text-black"
          aria-label="Enviar"
        >
          <SocioIcon name="send" size={18} />
        </motion.button>
      </form>
    </motion.div>
  );
};
