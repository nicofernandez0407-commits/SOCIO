import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ColleagueChatMessage, ColleagueChatSenderKind } from '../../../shared/types.ts';

/**
 * Chat entre colegas: una sala «global» con todo el grupo y chats privados 1 a 1.
 *
 * En Vercel cada instancia tiene su propia SQLite, así que los mensajes se leen y
 * escriben directamente en Supabase (tabla colleague_messages) para que todos vean
 * lo mismo al momento. Sin Supabase (local / tests) se usa la SQLite del servidor.
 */

export const GLOBAL_CHANNEL = 'global';
export const MAX_CHAT_TEXT_LENGTH = 1000;

export function privateChannelId(memberA: string, memberB: string): string {
  const [a, b] = [memberA, memberB].sort();
  return `dm:${a}:${b}`;
}

export function parsePrivateChannel(channel: string): [string, string] | null {
  const m = /^dm:([^:]+):([^:]+)$/.exec(channel);
  return m ? [m[1], m[2]] : null;
}

/** Who may read/write a channel: global = everyone; dm = only its two colleagues. */
export function canAccessChannel(channel: string, memberId: string | null): boolean {
  if (channel === GLOBAL_CHANNEL) return true;
  const pair = parsePrivateChannel(channel);
  if (!pair || !memberId) return false;
  return pair[0] === memberId || pair[1] === memberId;
}

function mapRow(r: Record<string, unknown>): ColleagueChatMessage {
  const created = r.created_at;
  return {
    id: String(r.id),
    channel: String(r.channel),
    senderMemberId: r.sender_member_id ? String(r.sender_member_id) : null,
    senderKind: (String(r.sender_kind || 'member') as ColleagueChatSenderKind),
    text: String(r.text ?? ''),
    createdAt: created instanceof Date ? created.toISOString() : new Date(String(created)).toISOString(),
  };
}

export interface ColleagueChatSummaryItem {
  channel: string;
  lastMessage: ColleagueChatMessage;
}

export class ColleagueChatStore {
  constructor(
    private readonly sqlite: Database.Database,
    private supabase: SupabaseClient | null
  ) {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS colleague_messages (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL,
        sender_member_id TEXT,
        sender_kind TEXT NOT NULL DEFAULT 'member',
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_colleague_messages_channel ON colleague_messages(channel, created_at);
    `);
  }

  /** Pasa a guardar el chat en SQLite local (la clave de Supabase no tiene permisos). */
  public disableCloud(): void {
    this.supabase = null;
  }

  public isCloud(): boolean {
    return Boolean(this.supabase);
  }

  public async addMessage(input: {
    channel: string;
    senderMemberId: string | null;
    senderKind: ColleagueChatSenderKind;
    text: string;
  }): Promise<ColleagueChatMessage> {
    const row = {
      id: `cm_${crypto.randomUUID()}`,
      channel: input.channel,
      sender_member_id: input.senderMemberId,
      sender_kind: input.senderKind,
      text: input.text.slice(0, MAX_CHAT_TEXT_LENGTH),
      created_at: new Date().toISOString(),
    };
    if (this.supabase) {
      const { error } = await this.supabase.from('colleague_messages').insert(row);
      if (error) throw new Error(`No se pudo guardar el mensaje: ${error.message}`);
    } else {
      this.sqlite
        .prepare(
          `INSERT INTO colleague_messages (id, channel, sender_member_id, sender_kind, text, created_at)
           VALUES (@id, @channel, @sender_member_id, @sender_kind, @text, @created_at)`
        )
        .run(row);
    }
    return mapRow(row);
  }

  /** Newest `limit` messages of a channel (optionally only those after `since`), oldest first. */
  public async listMessages(channel: string, opts: { since?: string | null; limit?: number } = {}) {
    const limit = Math.max(1, Math.min(200, opts.limit ?? 60));
    if (this.supabase) {
      let q = this.supabase
        .from('colleague_messages')
        .select('*')
        .eq('channel', channel)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (opts.since) q = q.gt('created_at', opts.since);
      const { data, error } = await q;
      if (error) throw new Error(`No se pudieron leer los mensajes: ${error.message}`);
      return (data ?? []).map(mapRow).reverse();
    }
    const rows = (
      opts.since
        ? this.sqlite
            .prepare(
              `SELECT * FROM colleague_messages WHERE channel = ? AND created_at > ? ORDER BY created_at DESC LIMIT ?`
            )
            .all(channel, opts.since, limit)
        : this.sqlite
            .prepare(`SELECT * FROM colleague_messages WHERE channel = ? ORDER BY created_at DESC LIMIT ?`)
            .all(channel, limit)
    ) as Array<Record<string, unknown>>;
    return rows.map(mapRow).reverse();
  }

  /**
   * Borra un mensaje y dice si lo ha borrado esta llamada (sirve de «candado» entre
   * instancias de Vercel: solo quien lo borra entrega el recordatorio).
   */
  public async deleteMessage(id: string): Promise<boolean> {
    if (this.supabase) {
      const { data, error } = await this.supabase.from('colleague_messages').delete().eq('id', id).select('id');
      if (error) throw new Error(`No se pudo borrar el mensaje: ${error.message}`);
      return Array.isArray(data) && data.length > 0;
    }
    const info = this.sqlite.prepare(`DELETE FROM colleague_messages WHERE id = ?`).run(id);
    return info.changes > 0;
  }

  /** Last message of every channel this colleague can see (global + their private chats). */
  public async summary(memberId: string | null): Promise<ColleagueChatSummaryItem[]> {
    let rows: Array<Record<string, unknown>>;
    if (this.supabase) {
      const sb = this.supabase;
      const read = async (build: (q: ReturnType<typeof sb.from>) => any) => {
        const { data, error } = await build(sb.from('colleague_messages'))
          .order('created_at', { ascending: false })
          .limit(150);
        if (error) throw new Error(`No se pudieron leer los chats: ${error.message}`);
        return (data ?? []) as Array<Record<string, unknown>>;
      };
      const [globalRows, privateRows] = await Promise.all([
        read((q) => q.select('*').eq('channel', GLOBAL_CHANNEL)),
        memberId && /^[A-Za-z0-9_-]+$/.test(memberId)
          ? read((q) => q.select('*').like('channel', `dm:%${memberId}%`))
          : Promise.resolve([] as Array<Record<string, unknown>>),
      ]);
      rows = [...globalRows, ...privateRows];
    } else {
      rows = (
        memberId
          ? this.sqlite
              .prepare(
                `SELECT * FROM colleague_messages WHERE channel = ? OR channel LIKE ? ORDER BY created_at DESC LIMIT 300`
              )
              .all(GLOBAL_CHANNEL, `dm:%${memberId}%`)
          : this.sqlite
              .prepare(`SELECT * FROM colleague_messages WHERE channel = ? ORDER BY created_at DESC LIMIT 300`)
              .all(GLOBAL_CHANNEL)
      ) as Array<Record<string, unknown>>;
    }
    const latest = new Map<string, ColleagueChatMessage>();
    for (const r of rows) {
      const msg = mapRow(r);
      if (!canAccessChannel(msg.channel, memberId)) continue;
      if (!latest.has(msg.channel)) latest.set(msg.channel, msg);
    }
    return [...latest.entries()].map(([channel, lastMessage]) => ({ channel, lastMessage }));
  }
}
