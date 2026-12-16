import type { MemberProfile } from '../../../shared/types.ts';
import { GLOBAL_CHANNEL } from '../chat/colleagueChat.ts';
import type { SocioDatabase } from '../memory/database.ts';

/**
 * Recordatorios del grupo (idea sacada de las herramientas MCP de xiaozhi-esp32).
 * «Socio, acuérdale a Pablo el sábado de la cena» → cuando llega la hora SOCIO lo
 * suelta en el chat global y se lo recuerda a Pablo la próxima vez que hable con él.
 *
 * Se guardan en la tabla colleague_messages bajo un canal interno («sys:reminders»)
 * que ningún colega puede leer, así no hace falta crear tablas nuevas en Supabase.
 */

export const REMINDERS_CHANNEL = 'sys:reminders';
export const MAX_REMINDER_TEXT = 300;
const MAX_AHEAD_MS = 400 * 24 * 3600 * 1000;

export interface SocioReminder {
  id: string;
  text: string;
  forMemberId: string | null;
  createdByMemberId: string | null;
  dueAt: string;
  createdAt: string;
}

interface StoredReminder {
  k: 'reminder';
  text: string;
  for: string | null;
  by: string | null;
  due: string;
}

export function resolveMemberByName(members: MemberProfile[], raw: unknown): MemberProfile | null {
  const q = String(raw ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  if (!q) return null;
  const norm = (v: string) => v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return (
    members.find((m) => m.id.toLowerCase() === q) ||
    members.find((m) => norm(m.displayName) === q || norm(m.nickname) === q) ||
    members.find((m) => norm(m.displayName).split(/\s+/)[0] === q.split(/\s+/)[0]) ||
    null
  );
}

/** Acepta una fecha ISO o «dentro de N minutos». Devuelve null si no tiene sentido. */
export function resolveDueAt(args: { dueAt?: unknown; inMinutes?: unknown }, nowMs = Date.now()): Date | null {
  const mins = Number(args.inMinutes);
  if (Number.isFinite(mins) && mins > 0) return new Date(nowMs + mins * 60_000);
  if (typeof args.dueAt === 'string' && args.dueAt.trim()) {
    const d = new Date(args.dueAt.trim());
    if (!Number.isNaN(d.getTime()) && d.getTime() > nowMs - 60_000 && d.getTime() < nowMs + MAX_AHEAD_MS) return d;
  }
  return null;
}

function parseStored(id: string, text: string, createdAt: string): SocioReminder | null {
  try {
    const raw = JSON.parse(text) as StoredReminder;
    if (raw?.k !== 'reminder' || !raw.text || !raw.due) return null;
    return { id, text: raw.text, forMemberId: raw.for ?? null, createdByMemberId: raw.by ?? null, dueAt: raw.due, createdAt };
  } catch {
    return null;
  }
}

export async function createReminder(
  db: SocioDatabase,
  input: { text: string; forMemberId: string | null; createdByMemberId: string | null; dueAt: Date }
): Promise<SocioReminder> {
  const stored: StoredReminder = {
    k: 'reminder',
    text: input.text.trim().slice(0, MAX_REMINDER_TEXT),
    for: input.forMemberId,
    by: input.createdByMemberId,
    due: input.dueAt.toISOString(),
  };
  const msg = await db.colleagueChat.addMessage({
    channel: REMINDERS_CHANNEL,
    senderMemberId: input.createdByMemberId,
    senderKind: 'socio',
    text: JSON.stringify(stored),
  });
  return parseStored(msg.id, msg.text, msg.createdAt)!;
}

export async function listReminders(db: SocioDatabase): Promise<SocioReminder[]> {
  const rows = await db.colleagueChat.listMessages(REMINDERS_CHANNEL, { limit: 200 });
  return rows
    .map((r) => parseStored(r.id, r.text, r.createdAt))
    .filter((r): r is SocioReminder => Boolean(r))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

/** Recordatorios de un colega (o de todo el grupo) para meterlos en el prompt. */
export async function remindersForPrompt(db: SocioDatabase, memberId: string | null, nowMs = Date.now()): Promise<string | null> {
  let all: SocioReminder[];
  try {
    all = await listReminders(db);
  } catch {
    return null;
  }
  const mine = all.filter((r) => r.forMemberId === null || r.forMemberId === memberId).slice(0, 6);
  if (mine.length === 0) return null;
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    'RECORDATORIOS PENDIENTES (sácalos con naturalidad si vienen a cuento o si ya ha pasado la hora):\n' +
    mine
      .map((r) => `- ${new Date(r.dueAt).getTime() <= nowMs ? '[YA TOCA] ' : ''}${fmt(r.dueAt)}: ${r.text}${r.forMemberId ? '' : ' (para todo el grupo)'}`)
      .join('\n')
  );
}

let lastDeliveryCheckMs = 0;

/**
 * Entrega los recordatorios vencidos: SOCIO los suelta en el chat global.
 * Se llama al leer el chat (como mucho cada 20 s por instancia) y en el cron nocturno.
 */
export async function deliverDueReminders(db: SocioDatabase, opts: { force?: boolean; nowMs?: number } = {}): Promise<number> {
  const nowMs = opts.nowMs ?? Date.now();
  if (!opts.force && nowMs - lastDeliveryCheckMs < 20_000) return 0;
  lastDeliveryCheckMs = nowMs;
  let delivered = 0;
  const due = (await listReminders(db)).filter((r) => new Date(r.dueAt).getTime() <= nowMs);
  if (due.length === 0) return 0;
  const members = db.listMembers();
  for (const r of due) {
    // Solo quien consigue borrarlo lo entrega (evita duplicados entre instancias)
    if (!(await db.colleagueChat.deleteMessage(r.id))) continue;
    const who = r.forMemberId ? members.find((m) => m.id === r.forMemberId) : null;
    const by = r.createdByMemberId ? members.find((m) => m.id === r.createdByMemberId) : null;
    const head = who ? `${who.displayName}, ` : 'Peña, ';
    const tail = by && by.id !== who?.id ? ` (me lo encargó ${by.displayName})` : '';
    await db.colleagueChat.addMessage({
      channel: GLOBAL_CHANNEL,
      senderMemberId: null,
      senderKind: 'socio',
      text: `⏰ ${head}${r.text}${tail}`,
    });
    delivered += 1;
  }
  return delivered;
}
