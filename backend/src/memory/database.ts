import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatMessageItem,
  DeclarativeAnimationSpec,
  DeviceInfo,
  GeminiVoiceName,
  HandEdge,
  HandGripStyle,
  MemberProfile,
  MemoryCategorySlug,
  MemoryItem,
  MemoryScope,
  MessagePaginationResult,
  ObjectAssetRecord,
  PendingMemoryItem,
  PersonalityConfigState,
  SyncQueueStatus,
  VoiceConfigState,
  VoiceRegister,
} from '../../../shared/types.ts';
import { MASTER_VOCAL_INSTRUCTION } from '../personality/masterPrompt.ts';
import {
  createSupabaseAdminClient,
  type SupabaseHydrationSnapshot,
  type SupabaseMinimalClient,
  SupabasePersistenceAdapter,
} from './supabaseSync.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ColleagueChatStore } from '../chat/colleagueChat.ts';

export function resolveDefaultDbPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SOCIO_DB_PATH?.trim()) {
    return env.SOCIO_DB_PATH.trim();
  }
  if (env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME) {
    return '/tmp/socio.db';
  }
  return './data/socio.db';
}

function toIsoString(val: unknown, fallback = new Date().toISOString()): string {
  if (!val) return fallback;
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? String(val) : d.toISOString();
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class SocioDatabase {
  public db: Database.Database;
  public readonly defaultGroupId = 'group_principal';
  private activeAudioDeviceIdCache: string | null = null;
  private supabase: SupabasePersistenceAdapter | null = null;
  public readonly colleagueChat: ColleagueChatStore;

  constructor(
    dbPath: string = resolveDefaultDbPath(),
    opts?: { supabaseClient?: SupabaseMinimalClient | null }
  ) {
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(process.cwd(), dbPath);
      try {
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        this.db = new Database(resolved);
      } catch {
        const tmpFallback = '/tmp/socio.db';
        fs.mkdirSync(path.dirname(tmpFallback), { recursive: true });
        this.db = new Database(tmpFallback);
      }
    } else {
      this.db = new Database(':memory:');
    }
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
    this.seedDefaults();

    let chatCloudClient: SupabaseClient | null = null;
    if (opts?.supabaseClient !== undefined) {
      this.supabase = opts.supabaseClient
        ? new SupabasePersistenceAdapter(opts.supabaseClient)
        : null;
    } else if (dbPath !== ':memory:') {
      const client = createSupabaseAdminClient();
      if (client) {
        chatCloudClient = client;
        this.supabase = new SupabasePersistenceAdapter(
          client as unknown as SupabaseMinimalClient
        );
      }
    }
    this.colleagueChat = new ColleagueChatStore(this.db, chatCloudClient);
  }

  /**
   * Errores que no se arreglan reintentando: la clave de Supabase no tiene permiso
   * (anon/publishable key con RLS, clave inválida). Pasa en la vista previa de
   * AI Studio cuando SUPABASE_KEY no es la service_role.
   */
  public static isSupabasePermissionError(message: string): boolean {
    return /row-level security|permission denied|42501|invalid api key|jwt|unauthori[sz]ed|\b401\b|\b403\b/i.test(
      message || ''
    );
  }

  private cloudSyncDisabledReason: string | null = null;

  /** Apaga la copia en Supabase y deja todo en SQLite local (una sola vez, con un aviso claro). */
  private disableCloudSync(reason: string): void {
    if (!this.supabase && this.cloudSyncDisabledReason) return;
    this.supabase = null;
    this.colleagueChat.disableCloud();
    this.cloudSyncDisabledReason = reason;
    this.db.prepare(`DELETE FROM sync_queue WHERE status IN ('pending','failed')`).run();
    console.warn(
      `SOCIO persistence: la clave de Supabase de este entorno no puede escribir (${reason}). ` +
        'Sigo en modo local SQLite. Para usar Supabase pon SUPABASE_SERVICE_ROLE_KEY (no la anon key).'
    );
  }

  public getStorageMode(): 'supabase' | 'sqlite_local' {
    return this.supabase && this.supabase.isReady() ? 'supabase' : 'sqlite_local';
  }

  public getSupabaseStatus(): SyncQueueStatus {
    const counts = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_count,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_count,
           MAX(CASE WHEN status = 'synced' THEN updated_at ELSE NULL END) as last_synced_at
         FROM sync_queue`
      )
      .get() as {
        pending_count: number | null;
        failed_count: number | null;
        last_synced_at: string | null;
      };

    return {
      configured: Boolean(this.supabase),
      ready: Boolean(this.supabase?.isReady()),
      error: this.supabase?.getLastError() ?? null,
      pendingCount: Number(counts?.pending_count ?? 0),
      failedCount: Number(counts?.failed_count ?? 0),
      lastSyncedAt: this.supabase?.getLastSyncedAt() ?? counts?.last_synced_at ?? null,
    };
  }

  public async flush(): Promise<void> {
    if (this.supabase) {
      await this.supabase.flush();
    }
  }

  public async processSyncQueue(opts?: { forceDue?: boolean; maxAttempts?: number }): Promise<number> {
    if (!this.supabase) return 0;
    const nowIso = new Date().toISOString();
    const forceDue = Boolean(opts?.forceDue);
    const maxAttempts = opts?.maxAttempts ?? 5;

    const rows = (
      forceDue
        ? this.db
            .prepare(`SELECT * FROM sync_queue WHERE status = 'pending' ORDER BY created_at ASC, rowid ASC`)
            .all()
        : this.db
            .prepare(
              `SELECT * FROM sync_queue WHERE status = 'pending' AND next_retry_at <= ? ORDER BY created_at ASC, rowid ASC`
            )
            .all(nowIso)
    ) as Array<Record<string, unknown>>;

    let syncedNow = 0;
    for (const row of rows) {
      const id = String(row.id);
      const opName = String(row.op_name);
      const tableName = String(row.table_name);
      const operation = String(row.operation) as 'upsert' | 'update_eq';
      const payload = JSON.parse(String(row.payload_json)) as Record<string, unknown>;
      const conflictCol = String(row.conflict_col || 'id');
      const ignoreDuplicates = Boolean(row.ignore_duplicates);
      const matchCol = row.match_col ? String(row.match_col) : null;
      const matchVal = row.match_val ? String(row.match_val) : null;
      const attempts = Number(row.attempts ?? 0);

      try {
        if (operation === 'update_eq' && matchCol !== null) {
          await this.supabase.updateEq(tableName, matchCol, matchVal, payload);
        } else {
          await this.supabase.upsert(tableName, payload, conflictCol, ignoreDuplicates);
        }
        const doneAt = new Date().toISOString();
        this.db
          .prepare(`UPDATE sync_queue SET status = 'synced', last_error = NULL, updated_at = ? WHERE id = ?`)
          .run(doneAt, id);
        this.supabase.markSyncSuccess();
        syncedNow++;
      } catch (err) {
        const msg = (err as Error)?.message || String(err);
        const nextAttempts = attempts + 1;
        const backoffMs = Math.min(60_000, 400 * Math.pow(2, nextAttempts - 1));
        const nextRetryAt = new Date(Date.now() + backoffMs).toISOString();
        const nextStatus = nextAttempts >= maxAttempts ? 'failed' : 'pending';
        const failAt = new Date().toISOString();

        this.db
          .prepare(
            `UPDATE sync_queue SET status = ?, attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ? WHERE id = ?`
          )
          .run(nextStatus, nextAttempts, nextRetryAt, msg, failAt, id);
        if (SocioDatabase.isSupabasePermissionError(msg)) {
          this.disableCloudSync(`${tableName}: ${msg}`);
          return syncedNow;
        }
        this.supabase.setLastError(`${opName}: ${msg}`);
        console.warn(`[Supabase sync retry #${nextAttempts}] ${opName}:`, msg);
      }
    }

    return syncedNow;
  }

  public async retryFailedSyncs(): Promise<SyncQueueStatus> {
    if (!this.supabase) return this.getSupabaseStatus();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE sync_queue SET status = 'pending', attempts = 0, next_retry_at = ?, updated_at = ? WHERE status = 'failed'`
      )
      .run(now, now);
    await this.processSyncQueue({ forceDue: true });
    return this.getSupabaseStatus();
  }

  private enqueueSyncStep(step: {
    idempotencyKey: string;
    opName: string;
    tableName: string;
    operation: 'upsert' | 'update_eq';
    payload: Record<string, unknown>;
    conflictCol?: string;
    ignoreDuplicates?: boolean;
    matchCol?: string;
    matchVal?: string;
  }): void {
    if (!this.supabase) return;
    const now = new Date().toISOString();
    const id = `sq_${crypto.randomUUID().slice(0, 12)}`;

    this.db
      .prepare(
        `INSERT INTO sync_queue (id, idempotency_key, op_name, table_name, operation, payload_json, conflict_col, ignore_duplicates, match_col, match_val, status, attempts, next_retry_at, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?)
         ON CONFLICT(idempotency_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           status = 'pending',
           next_retry_at = excluded.next_retry_at,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        step.idempotencyKey,
        step.opName,
        step.tableName,
        step.operation,
        JSON.stringify(step.payload),
        step.conflictCol || 'id',
        step.ignoreDuplicates ? 1 : 0,
        step.matchCol || null,
        step.matchVal || null,
        now,
        now,
        now
      );

    this.supabase.enqueue(step.opName, async () => {
      await this.processSyncQueue({ forceDue: false });
    });
  }

  public async initCloudSync(): Promise<{
    mode: 'supabase' | 'sqlite_local';
    warning?: string;
  }> {
    if (!this.supabase) {
      return { mode: 'sqlite_local' };
    }

    try {
      // 1. Reconcile any locally queued mutations BEFORE pulling remote state
      await this.processSyncQueue({ forceDue: true });
      if (!this.supabase) {
        return { mode: 'sqlite_local', warning: 'la clave no tiene permisos de escritura' };
      }

      const groupRow = this.db
        .prepare(`SELECT * FROM groups WHERE id = ?`)
        .get(this.defaultGroupId) as Record<string, unknown>;
      const categoriesRows = this.db
        .prepare(`SELECT * FROM memory_categories`)
        .all() as Array<Record<string, unknown>>;
      const voiceRow = this.db
        .prepare(`SELECT * FROM voice_preferences WHERE group_id = ? LIMIT 1`)
        .get(this.defaultGroupId) as Record<string, unknown>;
      const personalityRow = this.db
        .prepare(`SELECT * FROM personality_config WHERE group_id = ? LIMIT 1`)
        .get(this.defaultGroupId) as Record<string, unknown>;
      const convRow = this.db
        .prepare(`SELECT * FROM conversations WHERE id = 'conv_collective'`)
        .get() as Record<string, unknown>;

      await this.supabase.seedDefaultsIfEmpty({
        group: groupRow,
        categories: categoriesRows,
        voice: voiceRow,
        personality: personalityRow,
        collectiveConversation: convRow,
      });

      const res = await this.supabase.fetchSnapshot();
      if (!res.ok || !res.snapshot) {
        if (res.error && SocioDatabase.isSupabasePermissionError(res.error)) this.disableCloudSync(res.error);
        return { mode: 'sqlite_local', warning: res.error };
      }

      const unsynced = this.getUnsyncedKeysByTable();
      this.hydrateFromSnapshot(res.snapshot, unsynced);
      return { mode: 'supabase' };
    } catch (err) {
      const warning = (err as Error)?.message || String(err);
      if (SocioDatabase.isSupabasePermissionError(warning)) this.disableCloudSync(warning);
      return {
        mode: 'sqlite_local',
        warning,
      };
    }
  }

  private getUnsyncedKeysByTable(): Map<string, Set<string>> {
    const map = new Map<string, Set<string>>();
    const rows = this.db
      .prepare(`SELECT table_name, payload_json, match_val FROM sync_queue WHERE status IN ('pending','failed')`)
      .all() as Array<{ table_name: string; payload_json: string; match_val: string | null }>;
    for (const r of rows) {
      let set = map.get(r.table_name);
      if (!set) {
        set = new Set<string>();
        map.set(r.table_name, set);
      }
      if (r.match_val) set.add(r.match_val);
      try {
        const parsed = JSON.parse(r.payload_json) as Record<string, unknown>;
        if (parsed.id) set.add(String(parsed.id));
        if (parsed.slug) set.add(String(parsed.slug));
        if (parsed.member_id) set.add(String(parsed.member_id));
      } catch {
        // ignore parse errors
      }
    }
    return map;
  }

  private hydrateFromSnapshot(
    snapshot: SupabaseHydrationSnapshot,
    unsyncedByTable: Map<string, Set<string>> = new Map()
  ): void {
    const isProtected = (table: string, key: unknown) => {
      if (!key) return false;
      return unsyncedByTable.get(table)?.has(String(key)) ?? false;
    };
    const tx = this.db.transaction(() => {
      const upsertGroup = this.db.prepare(
        `INSERT INTO groups (id, name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at`
      );
      for (const g of snapshot.groups) {
        upsertGroup.run(
          String(g.id),
          String(g.name),
          String(g.description ?? ''),
          toIsoString(g.created_at),
          toIsoString(g.updated_at)
        );
      }

      const upsertCategory = this.db.prepare(
        `INSERT INTO memory_categories (slug, label, description, default_scope)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET label = excluded.label, description = excluded.description, default_scope = excluded.default_scope`
      );
      for (const c of snapshot.memory_categories) {
        upsertCategory.run(
          String(c.slug),
          String(c.label),
          String(c.description),
          String(c.default_scope)
        );
      }

      const upsertMember = this.db.prepare(
        `INSERT INTO members (id, group_id, display_name, nickname, role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           display_name = excluded.display_name,
           nickname = excluded.nickname,
           role = excluded.role,
           status = excluded.status,
           updated_at = excluded.updated_at`
      );
      for (const m of snapshot.members) {
        if (isProtected('members', m.id)) continue;
        upsertMember.run(
          String(m.id),
          String(m.group_id || this.defaultGroupId),
          String(m.display_name),
          String(m.nickname),
          String(m.role || 'member'),
          String(m.status || 'active'),
          toIsoString(m.created_at),
          toIsoString(m.updated_at)
        );
      }

      const upsertProfile = this.db.prepare(
        `INSERT INTO user_profiles (member_id, bio, preferences_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(member_id) DO UPDATE SET
           bio = excluded.bio,
           preferences_json = excluded.preferences_json,
           updated_at = excluded.updated_at`
      );
      for (const p of snapshot.user_profiles) {
        upsertProfile.run(
          String(p.member_id),
          String(p.bio ?? ''),
          String(p.preferences_json ?? '{}'),
          toIsoString(p.updated_at)
        );
      }

      const upsertCredential = this.db.prepare(
        `INSERT INTO member_credentials (member_id, username, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(member_id) DO UPDATE SET
           username = excluded.username,
           password_hash = excluded.password_hash,
           updated_at = excluded.updated_at`
      );
      const memberExists = this.db.prepare('SELECT 1 FROM members WHERE id = ?');
      const usernameOwner = this.db.prepare('SELECT member_id FROM member_credentials WHERE username = ?');
      for (const c of snapshot.member_credentials ?? []) {
        if (isProtected('member_credentials', c.member_id)) continue;
        if (!memberExists.get(String(c.member_id))) continue;
        // A username already taken locally by another (unsynced) member must not break hydration
        const owner = usernameOwner.get(String(c.username)) as { member_id: string } | undefined;
        if (owner && owner.member_id !== String(c.member_id)) continue;
        upsertCredential.run(
          String(c.member_id),
          String(c.username),
          String(c.password_hash),
          toIsoString(c.created_at),
          toIsoString(c.updated_at)
        );
      }

      const upsertDevice = this.db.prepare(
        `INSERT INTO devices (id, group_id, name, kind, firmware_version, last_seen_at, is_active_audio_output, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           kind = excluded.kind,
           firmware_version = excluded.firmware_version,
           last_seen_at = excluded.last_seen_at,
           is_active_audio_output = excluded.is_active_audio_output`
      );
      for (const d of snapshot.devices) {
        upsertDevice.run(
          String(d.id),
          String(d.group_id || this.defaultGroupId),
          String(d.name),
          String(d.kind),
          d.firmware_version ? String(d.firmware_version) : null,
          toIsoString(d.last_seen_at),
          d.is_active_audio_output ? 1 : 0,
          toIsoString(d.created_at)
        );
      }

      const upsertConv = this.db.prepare(
        `INSERT INTO conversations (id, group_id, member_id, scope, title, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           updated_at = excluded.updated_at`
      );
      for (const cv of snapshot.conversations) {
        upsertConv.run(
          String(cv.id),
          String(cv.group_id || this.defaultGroupId),
          cv.member_id ? String(cv.member_id) : null,
          String(cv.scope || 'collective'),
          String(cv.title || 'Charla con SOCIO'),
          toIsoString(cv.created_at),
          toIsoString(cv.updated_at)
        );
      }

      const upsertMsg = this.db.prepare(
        `INSERT INTO messages (id, conversation_id, member_id, device_id, sender, text, expression, register, audio_played, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, audio_played = excluded.audio_played`
      );
      for (const msg of snapshot.messages) {
        upsertMsg.run(
          String(msg.id),
          String(msg.conversation_id),
          msg.member_id ? String(msg.member_id) : null,
          msg.device_id ? String(msg.device_id) : null,
          String(msg.sender),
          String(msg.text),
          msg.expression ? String(msg.expression) : null,
          msg.register ? String(msg.register) : null,
          msg.audio_played ? 1 : 0,
          toIsoString(msg.created_at)
        );
      }

      const upsertMem = this.db.prepare(
        `INSERT INTO memories (id, group_id, owner_member_id, attributed_member_id, category_slug, scope, title, content, embedding_json, origin, confidence, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           content = excluded.content,
           scope = excluded.scope,
           embedding_json = excluded.embedding_json,
           confidence = excluded.confidence,
           status = excluded.status,
           updated_at = excluded.updated_at`
      );
      for (const mem of snapshot.memories) {
        if (isProtected('memories', mem.id)) continue;
        upsertMem.run(
          String(mem.id),
          String(mem.group_id || this.defaultGroupId),
          mem.owner_member_id ? String(mem.owner_member_id) : null,
          mem.attributed_member_id ? String(mem.attributed_member_id) : null,
          String(mem.category_slug),
          String(mem.scope),
          String(mem.title),
          String(mem.content),
          String(mem.embedding_json ?? '[]'),
          String(mem.origin || 'text'),
          Number(mem.confidence ?? 0.9),
          String(mem.status || 'confirmed'),
          toIsoString(mem.created_at),
          toIsoString(mem.updated_at)
        );
      }

      const upsertPending = this.db.prepare(
        `INSERT INTO pending_memories (id, group_id, requested_by_member_id, attributed_member_id, proposed_scope, category_slug, title, content, origin, status, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           resolved_at = excluded.resolved_at`
      );
      for (const pm of snapshot.pending_memories) {
        upsertPending.run(
          String(pm.id),
          String(pm.group_id || this.defaultGroupId),
          String(pm.requested_by_member_id),
          pm.attributed_member_id ? String(pm.attributed_member_id) : null,
          String(pm.proposed_scope),
          String(pm.category_slug),
          String(pm.title),
          String(pm.content),
          String(pm.origin || 'text'),
          String(pm.status || 'pending'),
          toIsoString(pm.created_at),
          pm.resolved_at ? toIsoString(pm.resolved_at) : null
        );
      }

      const upsertVoice = this.db.prepare(
        `INSERT INTO voice_preferences (id, group_id, preferred_engine, live_model, tts_model, voice_name, register, vocal_style_instruction, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           preferred_engine = excluded.preferred_engine,
           live_model = excluded.live_model,
           tts_model = excluded.tts_model,
           voice_name = excluded.voice_name,
           register = excluded.register,
           vocal_style_instruction = excluded.vocal_style_instruction,
           updated_at = excluded.updated_at`
      );
      for (const v of snapshot.voice_preferences) {
        upsertVoice.run(
          String(v.id),
          String(v.group_id || this.defaultGroupId),
          String(v.preferred_engine || 'live'),
          String(v.live_model || 'gemini-3.8-live'),
          String(v.tts_model || 'gemini-3.8-flash-lite-tts'),
          String(v.voice_name || 'Charon'),
          String(v.register || 'normal'),
          String(v.vocal_style_instruction ?? MASTER_VOCAL_INSTRUCTION),
          toIsoString(v.updated_at)
        );
      }

      const upsertPersonality = this.db.prepare(
        `INSERT INTO personality_config (id, group_id, version, humor_level, sarcasm_level, initiative_level, region_tone, allow_digital_props, custom_notes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           version = excluded.version,
           humor_level = excluded.humor_level,
           sarcasm_level = excluded.sarcasm_level,
           initiative_level = excluded.initiative_level,
           region_tone = excluded.region_tone,
           allow_digital_props = excluded.allow_digital_props,
           custom_notes = excluded.custom_notes,
           updated_at = excluded.updated_at`
      );
      for (const pc of snapshot.personality_config) {
        upsertPersonality.run(
          String(pc.id),
          String(pc.group_id || this.defaultGroupId),
          String(pc.version || '1.0'),
          Number(pc.humor_level ?? 8),
          Number(pc.sarcasm_level ?? 7),
          Number(pc.initiative_level ?? 5),
          String(pc.region_tone || 'Castellano peninsular norteño natural'),
          pc.allow_digital_props ? 1 : 0,
          String(pc.custom_notes ?? ''),
          toIsoString(pc.updated_at)
        );
      }

      const upsertObj = this.db.prepare(
        `INSERT INTO object_assets (id, group_id, slug, name, svg_markup, anchor_x, anchor_y, default_scale, grip_style, origin, version, validated, usage_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           name = excluded.name,
           svg_markup = excluded.svg_markup,
           anchor_x = excluded.anchor_x,
           anchor_y = excluded.anchor_y,
           default_scale = excluded.default_scale,
           grip_style = excluded.grip_style,
           version = excluded.version,
           validated = excluded.validated,
           usage_count = excluded.usage_count,
           updated_at = excluded.updated_at`
      );
      for (const obj of snapshot.object_assets) {
        upsertObj.run(
          String(obj.id),
          String(obj.group_id || this.defaultGroupId),
          String(obj.slug),
          String(obj.name),
          String(obj.svg_markup),
          Number(obj.anchor_x ?? 50),
          Number(obj.anchor_y ?? 50),
          Number(obj.default_scale ?? 1),
          String(obj.grip_style || 'none'),
          String(obj.origin || 'ai_generated'),
          Number(obj.version ?? 1),
          obj.validated ? 1 : 0,
          Number(obj.usage_count ?? 0),
          toIsoString(obj.created_at),
          toIsoString(obj.updated_at)
        );
      }

      const upsertAnim = this.db.prepare(
        `INSERT INTO animation_library (id, group_id, slug, name, object_slug, hand_grip, entry_edge, duration_ms, interruptible, keyframes_json, sound_cues_json, trigger_intents_json, responses_json, version, origin, validated, status, usage_count, failure_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           name = excluded.name,
           object_slug = excluded.object_slug,
           hand_grip = excluded.hand_grip,
           entry_edge = excluded.entry_edge,
           duration_ms = excluded.duration_ms,
           interruptible = excluded.interruptible,
           keyframes_json = excluded.keyframes_json,
           sound_cues_json = excluded.sound_cues_json,
           trigger_intents_json = excluded.trigger_intents_json,
           responses_json = excluded.responses_json,
           version = excluded.version,
           validated = excluded.validated,
           status = excluded.status,
           usage_count = excluded.usage_count,
           failure_count = excluded.failure_count,
           updated_at = excluded.updated_at`
      );
      for (const a of snapshot.animation_library) {
        upsertAnim.run(
          String(a.id),
          String(a.group_id || this.defaultGroupId),
          String(a.slug),
          String(a.name),
          a.object_slug ? String(a.object_slug) : null,
          String(a.hand_grip || 'none'),
          String(a.entry_edge || 'right'),
          Number(a.duration_ms ?? 3200),
          a.interruptible ? 1 : 0,
          String(a.keyframes_json ?? '[]'),
          String(a.sound_cues_json ?? '[]'),
          String(a.trigger_intents_json ?? '[]'),
          String(a.responses_json ?? '[]'),
          Number(a.version ?? 1),
          String(a.origin || 'ai_generated'),
          a.validated ? 1 : 0,
          String(a.status || 'active'),
          Number(a.usage_count ?? 0),
          Number(a.failure_count ?? 0),
          toIsoString(a.created_at),
          toIsoString(a.updated_at)
        );
      }
    });

    tx();
    this.activeAudioDeviceIdCache = null;
  }

  private initSchema() {
    this.db.exec(`
      -- 1. groups
      CREATE TABLE IF NOT EXISTS groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 2. members
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        display_name TEXT NOT NULL,
        nickname TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('member','admin')) DEFAULT 'member',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 3. user_profiles
      CREATE TABLE IF NOT EXISTS user_profiles (
        member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        bio TEXT NOT NULL DEFAULT '',
        preferences_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      -- 4. devices
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('web_mobile','web_desktop','waveshare_esp32s3')),
        firmware_version TEXT,
        last_seen_at TEXT NOT NULL,
        is_active_audio_output INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      -- 5. device_sessions
      CREATE TABLE IF NOT EXISTS device_sessions (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        connection_type TEXT NOT NULL CHECK(connection_type IN ('http','ws_live','esp32_ws')),
        state TEXT NOT NULL DEFAULT 'active',
        gemini_session_handle TEXT,
        started_at TEXT NOT NULL,
        last_heartbeat_at TEXT NOT NULL,
        ended_at TEXT
      );

      -- 6. conversations
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        scope TEXT NOT NULL CHECK(scope IN ('collective','private')) DEFAULT 'collective',
        title TEXT NOT NULL DEFAULT 'Charla con SOCIO',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 7. messages
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
        sender TEXT NOT NULL CHECK(sender IN ('user','socio','system')),
        text TEXT NOT NULL,
        expression TEXT,
        register TEXT,
        audio_played INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      -- 8. memory_categories
      CREATE TABLE IF NOT EXISTS memory_categories (
        slug TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        description TEXT NOT NULL,
        default_scope TEXT NOT NULL CHECK(default_scope IN ('collective','private'))
      );

      -- 9. memories
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        attributed_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        category_slug TEXT NOT NULL REFERENCES memory_categories(slug),
        scope TEXT NOT NULL CHECK(scope IN ('collective','private')),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        embedding_json TEXT NOT NULL DEFAULT '[]',
        origin TEXT NOT NULL CHECK(origin IN ('voice','text','manual')) DEFAULT 'text',
        confidence REAL NOT NULL DEFAULT 0.9,
        status TEXT NOT NULL CHECK(status IN ('confirmed','forgotten','superseded')) DEFAULT 'confirmed',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 10. memory_permissions
      CREATE TABLE IF NOT EXISTS memory_permissions (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
        member_id TEXT REFERENCES members(id) ON DELETE CASCADE,
        can_read INTEGER NOT NULL DEFAULT 1,
        can_edit INTEGER NOT NULL DEFAULT 1,
        can_delete INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      -- 11. consent_records
      CREATE TABLE IF NOT EXISTS consent_records (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        granted INTEGER NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      -- 12. pending_memories
      CREATE TABLE IF NOT EXISTS pending_memories (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        requested_by_member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        attributed_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
        proposed_scope TEXT NOT NULL CHECK(proposed_scope IN ('collective','private')),
        category_slug TEXT NOT NULL REFERENCES memory_categories(slug),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        origin TEXT NOT NULL CHECK(origin IN ('voice','text')) DEFAULT 'text',
        status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')) DEFAULT 'pending',
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      -- 13. voice_preferences
      CREATE TABLE IF NOT EXISTS voice_preferences (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        preferred_engine TEXT NOT NULL CHECK(preferred_engine IN ('live','tts')) DEFAULT 'live',
        live_model TEXT NOT NULL DEFAULT 'gemini-3.8-live',
        tts_model TEXT NOT NULL DEFAULT 'gemini-3.8-flash-lite-tts',
        voice_name TEXT NOT NULL DEFAULT 'Charon',
        register TEXT NOT NULL DEFAULT 'normal',
        vocal_style_instruction TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 14. personality_config
      CREATE TABLE IF NOT EXISTS personality_config (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        version TEXT NOT NULL DEFAULT '1.0',
        humor_level INTEGER NOT NULL DEFAULT 8,
        sarcasm_level INTEGER NOT NULL DEFAULT 7,
        initiative_level INTEGER NOT NULL DEFAULT 5,
        region_tone TEXT NOT NULL DEFAULT 'Castellano peninsular norteño natural',
        allow_digital_props INTEGER NOT NULL DEFAULT 1,
        custom_notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      -- 15. system_events
      CREATE TABLE IF NOT EXISTS system_events (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        device_id TEXT,
        member_id TEXT,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memories_group_status ON memories(group_id, status);
      CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at);

      -- 16. object_assets (Central validated SVG object library)
      CREATE TABLE IF NOT EXISTS object_assets (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        svg_markup TEXT NOT NULL,
        anchor_x REAL NOT NULL DEFAULT 50,
        anchor_y REAL NOT NULL DEFAULT 50,
        default_scale REAL NOT NULL DEFAULT 1,
        grip_style TEXT NOT NULL DEFAULT 'none',
        origin TEXT NOT NULL CHECK(origin IN ('builtin','ai_generated')) DEFAULT 'ai_generated',
        version INTEGER NOT NULL DEFAULT 1,
        validated INTEGER NOT NULL DEFAULT 1,
        usage_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 17. animation_library (Declarative behaviors & voice intents)
      CREATE TABLE IF NOT EXISTS animation_library (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        object_slug TEXT,
        hand_grip TEXT NOT NULL DEFAULT 'none',
        entry_edge TEXT NOT NULL DEFAULT 'right',
        duration_ms INTEGER NOT NULL DEFAULT 3200,
        interruptible INTEGER NOT NULL DEFAULT 1,
        keyframes_json TEXT NOT NULL,
        sound_cues_json TEXT NOT NULL DEFAULT '[]',
        trigger_intents_json TEXT NOT NULL DEFAULT '[]',
        responses_json TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1,
        origin TEXT NOT NULL CHECK(origin IN ('builtin','ai_generated')) DEFAULT 'ai_generated',
        validated INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL CHECK(status IN ('active','retired')) DEFAULT 'active',
        usage_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 18. animation_diagnostics (Minimal internal technical diagnostics)
      CREATE TABLE IF NOT EXISTS animation_diagnostics (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        animation_slug TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK(outcome IN ('validated','executed','failed','retired')),
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      -- 18b. member_credentials (usuario + contraseña de cada colega para el login)
      CREATE TABLE IF NOT EXISTS member_credentials (
        member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 19. sync_queue (Durable outbox for Supabase cloud synchronization & backoff retries)
      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        op_name TEXT NOT NULL,
        table_name TEXT NOT NULL,
        operation TEXT NOT NULL CHECK(operation IN ('upsert','update_eq')),
        payload_json TEXT NOT NULL,
        conflict_col TEXT NOT NULL DEFAULT 'id',
        ignore_duplicates INTEGER NOT NULL DEFAULT 0,
        match_col TEXT,
        match_val TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending','synced','failed')) DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT NOT NULL,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sync_queue_status_retry ON sync_queue(status, next_retry_at);
    `);
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const existingGroup = this.db
      .prepare('SELECT id FROM groups WHERE id = ?')
      .get(this.defaultGroupId);

    if (!existingGroup) {
      this.db
        .prepare('INSERT INTO groups (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(this.defaultGroupId, 'El Grupo', 'Grupo principal de colegas de SOCIO', now, now);
    }

    const categories: Array<[MemoryCategorySlug, string, string, MemoryScope]> = [
      ['collective_authorized', 'Memoria colectiva autorizada', 'Recuerdos aprobados para todo el grupo', 'collective'],
      ['personal_private', 'Memoria personal privada', 'Datos privados visibles solo para su dueño', 'private'],
      ['member_profile', 'Perfil de integrante', 'Rasgos, gustos y contexto de un miembro', 'collective'],
      ['inside_jokes', 'Bromas internas', 'Chascarrillos y coñas recurrentes del grupo', 'collective'],
      ['stories_anecdotes', 'Historias y anécdotas', 'Batallitas reales y momentos épicos', 'collective'],
      ['preferences', 'Preferencias', 'Gustos de comida, bebida, planes o música', 'collective'],
      ['recent_context', 'Contexto reciente', 'Hilos recientes pendientes de seguimiento', 'collective'],
      ['pending_confirmation', 'Pendiente de confirmar', 'Información aún no confirmada', 'private'],
    ];

    const insertCat = this.db.prepare(
      'INSERT OR IGNORE INTO memory_categories (slug, label, description, default_scope) VALUES (?, ?, ?, ?)'
    );
    for (const [slug, label, desc, scope] of categories) {
      insertCat.run(slug, label, desc, scope);
    }

    const existingVoice = this.db
      .prepare('SELECT id FROM voice_preferences WHERE group_id = ?')
      .get(this.defaultGroupId);
    if (!existingVoice) {
      this.db
        .prepare(
          `INSERT INTO voice_preferences (id, group_id, preferred_engine, live_model, tts_model, voice_name, register, vocal_style_instruction, updated_at)
           VALUES (?, ?, 'live', 'gemini-3.8-live', 'gemini-3.8-flash-lite-tts', 'Charon', 'normal', ?, ?)`
        )
        .run('voice_default', this.defaultGroupId, MASTER_VOCAL_INSTRUCTION, now);
    }

    const existingPersonality = this.db
      .prepare('SELECT id FROM personality_config WHERE group_id = ?')
      .get(this.defaultGroupId);
    if (!existingPersonality) {
      this.db
        .prepare(
          `INSERT INTO personality_config (id, group_id, version, humor_level, sarcasm_level, initiative_level, region_tone, allow_digital_props, custom_notes, updated_at)
           VALUES (?, ?, '1.0', 8, 7, 5, 'Castellano peninsular norteño natural', 1, '', ?)`
        )
        .run('personality_default', this.defaultGroupId, now);
    }

    const existingConv = this.db
      .prepare('SELECT id FROM conversations WHERE id = ?')
      .get('conv_collective');
    if (!existingConv) {
      this.db
        .prepare(
          `INSERT INTO conversations (id, group_id, member_id, scope, title, created_at, updated_at)
           VALUES ('conv_collective', ?, NULL, 'collective', 'Conversación del grupo', ?, ?)`
        )
        .run(this.defaultGroupId, now, now);
    }
  }

  public logEvent(eventType: string, payload: Record<string, unknown>, memberId?: string | null, deviceId?: string | null) {
    const id = `evt_${crypto.randomUUID()}`;
    const payloadJson = JSON.stringify(payload);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO system_events (id, group_id, device_id, member_id, event_type, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        this.defaultGroupId,
        deviceId || null,
        memberId || null,
        eventType,
        payloadJson,
        now
      );

    this.enqueueSyncStep({
      idempotencyKey: `upsert:system_events:${id}`,
      opName: 'logEvent',
      tableName: 'system_events',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id,
        group_id: this.defaultGroupId,
        device_id: deviceId || null,
        member_id: memberId || null,
        event_type: eventType,
        payload_json: payloadJson,
        created_at: now,
      },
    });
  }

  // Members (never auto-invented; created explicitly by user)
  public listMembers(): MemberProfile[] {
    const rows = this.db
      .prepare(
        `SELECT m.id, m.group_id, m.display_name, m.nickname, m.role, m.created_at, m.updated_at,
                COALESCE(p.bio, '') as bio, COALESCE(p.preferences_json, '{}') as preferences_json
         FROM members m
         LEFT JOIN user_profiles p ON p.member_id = m.id
         WHERE m.group_id = ? AND m.status = 'active'
         ORDER BY m.created_at ASC`
      )
      .all(this.defaultGroupId) as Array<Record<string, string>>;

    return rows.map((r) => ({
      id: r.id,
      groupId: r.group_id,
      displayName: r.display_name,
      nickname: r.nickname,
      role: r.role as 'member' | 'admin',
      bio: r.bio,
      preferencesJson: JSON.parse(r.preferences_json || '{}'),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public getMember(memberId: string | null | undefined): MemberProfile | null {
    if (!memberId) return null;
    const row = this.db
      .prepare(
        `SELECT m.id, m.group_id, m.display_name, m.nickname, m.role, m.created_at, m.updated_at,
                COALESCE(p.bio, '') as bio, COALESCE(p.preferences_json, '{}') as preferences_json
         FROM members m
         LEFT JOIN user_profiles p ON p.member_id = m.id
         WHERE m.id = ? AND m.status = 'active'`
      )
      .get(memberId) as Record<string, string> | undefined;

    if (!row) return null;
    return {
      id: row.id,
      groupId: row.group_id,
      displayName: row.display_name,
      nickname: row.nickname,
      role: row.role as 'member' | 'admin',
      bio: row.bio,
      preferencesJson: JSON.parse(row.preferences_json || '{}'),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public createMember(input: {
    displayName: string;
    nickname?: string;
    role?: 'member' | 'admin';
    bio?: string;
  }): MemberProfile {
    const now = new Date().toISOString();
    const id = `mem_${crypto.randomUUID().slice(0, 8)}`;
    const displayName = input.displayName.trim();
    const nickname = (input.nickname || displayName).trim();
    const role = input.role || 'member';
    const bio = (input.bio || '').trim();

    this.db
      .prepare(
        `INSERT INTO members (id, group_id, display_name, nickname, role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(id, this.defaultGroupId, displayName, nickname, role, now, now);

    this.db
      .prepare(
        `INSERT INTO user_profiles (member_id, bio, preferences_json, updated_at)
         VALUES (?, ?, '{}', ?)`
      )
      .run(id, bio, now);

    this.enqueueSyncStep({
      idempotencyKey: `upsert:members:${id}`,
      opName: 'createMember.member',
      tableName: 'members',
      operation: 'upsert',
      conflictCol: 'id',
      payload: {
        id,
        group_id: this.defaultGroupId,
        display_name: displayName,
        nickname,
        role,
        status: 'active',
        created_at: now,
        updated_at: now,
      },
    });
    this.enqueueSyncStep({
      idempotencyKey: `upsert:user_profiles:${id}`,
      opName: 'createMember.profile',
      tableName: 'user_profiles',
      operation: 'upsert',
      conflictCol: 'member_id',
      payload: {
        member_id: id,
        bio,
        preferences_json: '{}',
        updated_at: now,
      },
    });

    this.logEvent('member_created', { displayName, nickname }, id);
    return this.getMember(id)!;
  }

  // ---------------------------------------------------------------------------
  // Usuarios (login): cada colega puede tener usuario + contraseña.
  // ---------------------------------------------------------------------------
  public static normalizeUsername(raw: string): string {
    return raw.trim().toLowerCase();
  }

  public static isValidUsername(username: string): boolean {
    return /^[a-z0-9._-]{3,24}$/.test(username);
  }

  public static hashPassword(password: string): string {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 32);
    return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
  }

  public static verifyPassword(password: string, stored: string): boolean {
    const [algo, saltHex, hashHex] = stored.split('$');
    if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  public getCredentialByUsername(
    username: string
  ): { memberId: string; username: string; passwordHash: string } | null {
    const row = this.db
      .prepare(
        `SELECT c.member_id, c.username, c.password_hash
         FROM member_credentials c
         JOIN members m ON m.id = c.member_id
         WHERE c.username = ? AND m.status = 'active'`
      )
      .get(SocioDatabase.normalizeUsername(username)) as
      | { member_id: string; username: string; password_hash: string }
      | undefined;
    if (!row) return null;
    return { memberId: row.member_id, username: row.username, passwordHash: row.password_hash };
  }

  public getUsernameForMember(memberId: string): string | null {
    const row = this.db
      .prepare('SELECT username FROM member_credentials WHERE member_id = ?')
      .get(memberId) as { username: string } | undefined;
    return row?.username ?? null;
  }

  /** Re-reads Supabase so a user created on another server instance can log in right away. */
  public async refreshFromCloud(): Promise<void> {
    if (!this.supabase) return;
    await this.initCloudSync();
  }

  public setMemberCredentials(memberId: string, username: string, password: string): void {
    const now = new Date().toISOString();
    const normalized = SocioDatabase.normalizeUsername(username);
    const passwordHash = SocioDatabase.hashPassword(password);
    const existing = this.db
      .prepare('SELECT created_at FROM member_credentials WHERE member_id = ?')
      .get(memberId) as { created_at: string } | undefined;
    const createdAt = existing?.created_at ?? now;
    this.db
      .prepare(
        `INSERT INTO member_credentials (member_id, username, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(member_id) DO UPDATE SET
           username = excluded.username,
           password_hash = excluded.password_hash,
           updated_at = excluded.updated_at`
      )
      .run(memberId, normalized, passwordHash, createdAt, now);

    this.enqueueSyncStep({
      idempotencyKey: `upsert:member_credentials:${memberId}:${now}`,
      opName: 'setMemberCredentials',
      tableName: 'member_credentials',
      operation: 'upsert',
      conflictCol: 'member_id',
      payload: {
        member_id: memberId,
        username: normalized,
        password_hash: passwordHash,
        created_at: createdAt,
        updated_at: now,
      },
    });
  }

  public registerUser(input: {
    username: string;
    password: string;
    displayName?: string;
    role?: 'member' | 'admin';
  }): MemberProfile {
    const username = SocioDatabase.normalizeUsername(input.username);
    const displayName = (input.displayName || input.username).trim();
    const tx = this.db.transaction(() => {
      const member = this.createMember({ displayName, nickname: displayName, role: input.role || 'member' });
      this.setMemberCredentials(member.id, username, input.password);
      return member;
    });
    return tx();
  }

  /** Edita el perfil de un colega (nombre, mote, bio y aspecto: emoji, color, estado). */
  public updateMember(
    memberId: string,
    patch: {
      displayName?: string;
      nickname?: string;
      bio?: string;
      look?: { emoji?: string; color?: string; statusText?: string };
    }
  ): MemberProfile | null {
    const current = this.getMember(memberId);
    if (!current) return null;
    const now = new Date().toISOString();
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

    const displayName = clean(patch.displayName, 40) || current.displayName;
    const nickname = clean(patch.nickname, 40) || current.nickname;
    const bio = patch.bio !== undefined ? clean(patch.bio, 400) ?? current.bio : current.bio;

    const prefs: Record<string, unknown> = { ...(current.preferencesJson || {}) };
    if (patch.look) {
      const emoji = clean(patch.look.emoji, 8);
      const color = clean(patch.look.color, 9);
      const statusText = clean(patch.look.statusText, 60);
      if (emoji !== undefined) prefs.emoji = emoji;
      if (color !== undefined && (color === '' || /^#[0-9a-fA-F]{6}$/.test(color))) prefs.color = color;
      if (statusText !== undefined) prefs.statusText = statusText;
    }
    const prefsJson = JSON.stringify(prefs);

    this.db
      .prepare(`UPDATE members SET display_name = ?, nickname = ?, updated_at = ? WHERE id = ?`)
      .run(displayName, nickname, now, memberId);
    this.db
      .prepare(
        `INSERT INTO user_profiles (member_id, bio, preferences_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(member_id) DO UPDATE SET bio = excluded.bio, preferences_json = excluded.preferences_json, updated_at = excluded.updated_at`
      )
      .run(memberId, bio, prefsJson, now);

    this.enqueueSyncStep({
      idempotencyKey: `update:members:profile:${memberId}:${now}`,
      opName: 'updateMember.member',
      tableName: 'members',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: memberId,
      payload: { display_name: displayName, nickname, updated_at: now },
    });
    this.enqueueSyncStep({
      idempotencyKey: `upsert:user_profiles:${memberId}:${now}`,
      opName: 'updateMember.profile',
      tableName: 'user_profiles',
      operation: 'upsert',
      conflictCol: 'member_id',
      payload: { member_id: memberId, bio, preferences_json: prefsJson, updated_at: now },
    });
    this.logEvent('member_updated', { displayName, nickname }, memberId);
    return this.getMember(memberId);
  }

  /**
   * Mezcla claves sueltas en user_profiles.preferences_json (nivel de colegueo, huella de voz…)
   * sin tocar el resto del perfil. `null` borra la clave.
   */
  public patchMemberPreferences(memberId: string, patch: Record<string, unknown>): MemberProfile | null {
    const current = this.getMember(memberId);
    if (!current) return null;
    const now = new Date().toISOString();
    const prefs: Record<string, unknown> = { ...(current.preferencesJson || {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined) delete prefs[k];
      else prefs[k] = v;
    }
    const prefsJson = JSON.stringify(prefs);
    this.db
      .prepare(
        `INSERT INTO user_profiles (member_id, bio, preferences_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(member_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at`
      )
      .run(memberId, current.bio || '', prefsJson, now);
    this.enqueueSyncStep({
      idempotencyKey: `upsert:user_profiles:prefs:${memberId}:${now}:${Math.random().toString(36).slice(2, 7)}`,
      opName: 'patchMemberPreferences',
      tableName: 'user_profiles',
      operation: 'upsert',
      conflictCol: 'member_id',
      payload: { member_id: memberId, bio: current.bio || '', preferences_json: prefsJson, updated_at: now },
    });
    return this.getMember(memberId);
  }

  /** Mensajes de conversación con SOCIO desde una fecha (para el resumen nocturno). */
  public listMessagesSince(sinceIso: string, limit = 400): Array<{ memberId: string | null; sender: string; text: string; createdAt: string }> {
    const rows = this.db
      .prepare(`SELECT member_id, sender, text, created_at FROM messages WHERE created_at >= ? ORDER BY created_at ASC LIMIT ?`)
      .all(sinceIso, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      memberId: r.member_id ? String(r.member_id) : null,
      sender: String(r.sender),
      text: String(r.text ?? ''),
      createdAt: String(r.created_at),
    }));
  }

  /** Todos los recuerdos confirmados (uso interno del mantenimiento nocturno, sin filtro de privacidad). */
  public listAllConfirmedMemories(): MemoryItem[] {
    const rows = this.db
      .prepare(`SELECT * FROM memories WHERE group_id = ? AND status = 'confirmed' ORDER BY updated_at DESC`)
      .all(this.defaultGroupId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMemoryRow(r));
  }

  public removeMember(memberId: string): boolean {
    const now = new Date().toISOString();
    const info = this.db
      .prepare(`UPDATE members SET status = 'removed', updated_at = ? WHERE id = ?`)
      .run(now, memberId);
    if (info.changes > 0) {
      this.enqueueSyncStep({
        idempotencyKey: `update:members:remove:${memberId}:${now}`,
        opName: 'removeMember',
        tableName: 'members',
        operation: 'update_eq',
        matchCol: 'id',
        matchVal: memberId,
        payload: {
          status: 'removed',
          updated_at: now,
        },
      });
      this.logEvent('member_removed', { memberId }, memberId);
      return true;
    }
    return false;
  }

  // Personality & Voice Config
  public getPersonalityConfig(): PersonalityConfigState {
    const row = this.db
      .prepare(`SELECT * FROM personality_config WHERE group_id = ? LIMIT 1`)
      .get(this.defaultGroupId) as Record<string, unknown>;
    return {
      id: String(row.id),
      version: String(row.version),
      humorLevel: Number(row.humor_level),
      sarcasmLevel: Number(row.sarcasm_level),
      initiativeLevel: Number(row.initiative_level),
      regionTone: String(row.region_tone),
      allowDigitalProps: Boolean(row.allow_digital_props),
      customNotes: String(row.custom_notes || ''),
      updatedAt: String(row.updated_at),
    };
  }

  public updatePersonalityConfig(patch: Partial<PersonalityConfigState>): PersonalityConfigState {
    const curr = this.getPersonalityConfig();
    const next = {
      humorLevel: Math.min(10, Math.max(1, patch.humorLevel ?? curr.humorLevel)),
      sarcasmLevel: Math.min(10, Math.max(1, patch.sarcasmLevel ?? curr.sarcasmLevel)),
      initiativeLevel: Math.min(10, Math.max(1, patch.initiativeLevel ?? curr.initiativeLevel)),
      allowDigitalProps: patch.allowDigitalProps ?? curr.allowDigitalProps,
      customNotes: patch.customNotes ?? curr.customNotes,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `UPDATE personality_config
         SET humor_level = ?, sarcasm_level = ?, initiative_level = ?, allow_digital_props = ?, custom_notes = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.humorLevel,
        next.sarcasmLevel,
        next.initiativeLevel,
        next.allowDigitalProps ? 1 : 0,
        next.customNotes,
        next.updatedAt,
        curr.id
      );

    this.enqueueSyncStep({
      idempotencyKey: `upsert:personality_config:${curr.id}:${next.updatedAt}`,
      opName: 'updatePersonalityConfig',
      tableName: 'personality_config',
      operation: 'upsert',
      conflictCol: 'id',
      payload: {
        id: curr.id,
        group_id: this.defaultGroupId,
        version: curr.version,
        humor_level: next.humorLevel,
        sarcasm_level: next.sarcasmLevel,
        initiative_level: next.initiativeLevel,
        region_tone: curr.regionTone,
        allow_digital_props: next.allowDigitalProps ? 1 : 0,
        custom_notes: next.customNotes,
        updated_at: next.updatedAt,
      },
    });

    this.logEvent('personality_updated', next);
    return this.getPersonalityConfig();
  }

  public getVoiceConfig(): VoiceConfigState {
    const row = this.db
      .prepare(`SELECT * FROM voice_preferences WHERE group_id = ? LIMIT 1`)
      .get(this.defaultGroupId) as Record<string, string>;
    return {
      preferredEngine: (row.preferred_engine as 'live' | 'tts') || 'live',
      liveModel: row.live_model,
      ttsModel: row.tts_model,
      voiceName: row.voice_name as GeminiVoiceName,
      register: (row.register as VoiceRegister) || 'normal',
      vocalStyleInstruction: row.vocal_style_instruction,
    };
  }

  public updateVoiceConfig(patch: Partial<VoiceConfigState>): VoiceConfigState {
    const curr = this.getVoiceConfig();
    const row = this.db
      .prepare(`SELECT id FROM voice_preferences WHERE group_id = ? LIMIT 1`)
      .get(this.defaultGroupId) as { id: string };
    const now = new Date().toISOString();
    const preferredEngine = patch.preferredEngine ?? curr.preferredEngine;
    const ttsModel = patch.ttsModel ?? curr.ttsModel;
    const voiceName = patch.voiceName ?? curr.voiceName;
    const register = patch.register ?? curr.register;

    this.db
      .prepare(
        `UPDATE voice_preferences
         SET preferred_engine = ?, tts_model = ?, voice_name = ?, register = ?, updated_at = ?
         WHERE group_id = ?`
      )
      .run(
        preferredEngine,
        ttsModel,
        voiceName,
        register,
        now,
        this.defaultGroupId
      );

    this.enqueueSyncStep({
      idempotencyKey: `upsert:voice_preferences:${row.id}:${now}`,
      opName: 'updateVoiceConfig',
      tableName: 'voice_preferences',
      operation: 'upsert',
      conflictCol: 'id',
      payload: {
        id: row.id,
        group_id: this.defaultGroupId,
        preferred_engine: preferredEngine,
        live_model: curr.liveModel,
        tts_model: ttsModel,
        voice_name: voiceName,
        register,
        vocal_style_instruction: curr.vocalStyleInstruction,
        updated_at: now,
      },
    });

    this.logEvent('voice_config_updated', patch);
    return this.getVoiceConfig();
  }

  // Conversations & Messages (private vs collective separation)
  public getOrCreateConversation(memberId: string | null, scope: MemoryScope): string {
    if (scope === 'collective' || !memberId) {
      return 'conv_collective';
    }
    const existing = this.db
      .prepare(`SELECT id FROM conversations WHERE group_id = ? AND member_id = ? AND scope = 'private' LIMIT 1`)
      .get(this.defaultGroupId, memberId) as { id: string } | undefined;
    if (existing) return existing.id;

    const id = `conv_priv_${memberId}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO conversations (id, group_id, member_id, scope, title, created_at, updated_at)
         VALUES (?, ?, ?, 'private', 'Charla privada', ?, ?)`
      )
      .run(id, this.defaultGroupId, memberId, now, now);

    this.enqueueSyncStep({
      idempotencyKey: `upsert:conversations:${id}`,
      opName: 'createConversation',
      tableName: 'conversations',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id,
        group_id: this.defaultGroupId,
        member_id: memberId,
        scope: 'private',
        title: 'Charla privada',
        created_at: now,
        updated_at: now,
      },
    });
    return id;
  }

  public addMessage(input: {
    conversationId: string;
    memberId?: string | null;
    deviceId?: string | null;
    sender: 'user' | 'socio' | 'system';
    text: string;
    expression?: string;
    register?: string;
    audioPlayed?: boolean;
    /** Marca de tiempo explícita (ms). Permite fijar el orden usuario → SOCIO aunque se guarden juntos. */
    createdAtMs?: number;
  }): ChatMessageItem {
    const id = `msg_${crypto.randomUUID()}`;
    const now = new Date(input.createdAtMs ?? Date.now()).toISOString();

    const safeMemberId =
      input.memberId &&
      this.db.prepare(`SELECT id FROM members WHERE id = ?`).get(input.memberId)
        ? input.memberId
        : null;
    const safeDeviceId =
      input.deviceId &&
      this.db.prepare(`SELECT id FROM devices WHERE id = ?`).get(input.deviceId)
        ? input.deviceId
        : null;

    this.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, member_id, device_id, sender, text, expression, register, audio_played, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.conversationId,
        safeMemberId,
        safeDeviceId,
        input.sender,
        input.text,
        input.expression || null,
        input.register || null,
        input.audioPlayed ? 1 : 0,
        now
      );

    this.enqueueSyncStep({
      idempotencyKey: `upsert:messages:${id}`,
      opName: 'addMessage',
      tableName: 'messages',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id,
        conversation_id: input.conversationId,
        member_id: safeMemberId,
        device_id: safeDeviceId,
        sender: input.sender,
        text: input.text,
        expression: input.expression || null,
        register: input.register || null,
        audio_played: input.audioPlayed ? 1 : 0,
        created_at: now,
      },
    });

    return {
      id,
      conversationId: input.conversationId,
      memberId: safeMemberId,
      sender: input.sender,
      text: input.text,
      expression: input.expression as ChatMessageItem['expression'],
      register: input.register as ChatMessageItem['register'],
      audioPlayed: Boolean(input.audioPlayed),
      createdAt: now,
    };
  }

  public getRecentMessages(conversationId: string, limit = 30): ChatMessageItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
      )
      .all(conversationId, limit) as Array<Record<string, unknown>>;
    return rows.reverse().map((r) => this.mapMessageRow(r));
  }

  public getMessagesPage(
    conversationId: string,
    opts?: { before?: string | null; limit?: number }
  ): MessagePaginationResult {
    const safeLimit = Math.max(1, Math.min(100, opts?.limit ?? 30));
    const before = opts?.before?.trim() || null;

    let rows: Array<Record<string, unknown>>;
    if (before) {
      const anchor = this.db
        .prepare(`SELECT rowid, created_at FROM messages WHERE id = ? AND conversation_id = ?`)
        .get(before, conversationId) as { rowid: number; created_at: string } | undefined;

      if (anchor) {
        rows = this.db
          .prepare(
            `SELECT * FROM messages
             WHERE conversation_id = ?
               AND (created_at < ? OR (created_at = ? AND rowid < ?))
             ORDER BY created_at DESC, rowid DESC
             LIMIT ?`
          )
          .all(conversationId, anchor.created_at, anchor.created_at, anchor.rowid, safeLimit + 1) as Array<
          Record<string, unknown>
        >;
      } else {
        rows = this.db
          .prepare(
            `SELECT * FROM messages
             WHERE conversation_id = ? AND created_at < ?
             ORDER BY created_at DESC, rowid DESC
             LIMIT ?`
          )
          .all(conversationId, before, safeLimit + 1) as Array<Record<string, unknown>>;
      }
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
        )
        .all(conversationId, safeLimit + 1) as Array<Record<string, unknown>>;
    }

    const hasMore = rows.length > safeLimit;
    const sliced = hasMore ? rows.slice(0, safeLimit) : rows;
    const messages = sliced.reverse().map((r) => this.mapMessageRow(r));
    const nextCursor = hasMore && messages.length > 0 ? messages[0].id : null;
    return {
      messages,
      hasMore,
      nextCursor,
    };
  }

  private mapMessageRow(r: Record<string, unknown>): ChatMessageItem {
    return {
      id: String(r.id),
      conversationId: String(r.conversation_id),
      memberId: r.member_id ? String(r.member_id) : null,
      sender: r.sender as 'user' | 'socio' | 'system',
      text: String(r.text),
      expression: r.expression ? (String(r.expression) as ChatMessageItem['expression']) : undefined,
      register: r.register ? (String(r.register) as ChatMessageItem['register']) : undefined,
      audioPlayed: Boolean(r.audio_played),
      createdAt: String(r.created_at),
    };
  }

  // Memories & Semantic Search with Strict Privacy Isolation
  public saveMemory(input: {
    ownerMemberId: string | null;
    attributedMemberId?: string | null;
    categorySlug: MemoryCategorySlug;
    scope: MemoryScope;
    title: string;
    content: string;
    embedding?: number[];
    origin: 'voice' | 'text' | 'manual';
    confidence?: number;
  }): MemoryItem {
    // Check for duplicate or near-duplicate content in the same scope
    const normalized = input.content.trim().toLowerCase();
    const existing = this.db
      .prepare(
        `SELECT * FROM memories WHERE group_id = ? AND scope = ? AND status = 'confirmed' AND lower(trim(content)) = ? LIMIT 1`
      )
      .get(this.defaultGroupId, input.scope, normalized) as Record<string, unknown> | undefined;

    if (existing) {
      return this.mapMemoryRow(existing);
    }

    const id = `m_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const confidence = input.confidence ?? 0.92;
    const titleTrimmed = input.title.trim();
    const contentTrimmed = input.content.trim();
    const embeddingJson = JSON.stringify(input.embedding || []);
    const attributedMemberId = input.attributedMemberId || input.ownerMemberId || null;

    this.db
      .prepare(
        `INSERT INTO memories (id, group_id, owner_member_id, attributed_member_id, category_slug, scope, title, content, embedding_json, origin, confidence, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)`
      )
      .run(
        id,
        this.defaultGroupId,
        input.ownerMemberId,
        attributedMemberId,
        input.categorySlug,
        input.scope,
        titleTrimmed,
        contentTrimmed,
        embeddingJson,
        input.origin,
        confidence,
        now,
        now
      );

    const permId = input.ownerMemberId ? `perm_${crypto.randomUUID().slice(0, 8)}` : null;
    if (permId && input.ownerMemberId) {
      this.db
        .prepare(
          `INSERT INTO memory_permissions (id, memory_id, member_id, can_read, can_edit, can_delete, created_at)
           VALUES (?, ?, ?, 1, 1, 1, ?)`
        )
        .run(permId, id, input.ownerMemberId, now);
    }

    const consentId = `con_${crypto.randomUUID().slice(0, 8)}`;
    const consentNotes = `Scope=${input.scope}, Origin=${input.origin}`;
    this.db
      .prepare(
        `INSERT INTO consent_records (id, group_id, member_id, action, target_type, target_id, granted, notes, created_at)
         VALUES (?, ?, ?, 'save_memory', 'memory', ?, 1, ?, ?)`
      )
      .run(
        consentId,
        this.defaultGroupId,
        input.ownerMemberId,
        id,
        consentNotes,
        now
      );

    this.enqueueSyncStep({
      idempotencyKey: `upsert:memories:${id}`,
      opName: 'saveMemory.memory',
      tableName: 'memories',
      operation: 'upsert',
      conflictCol: 'id',
      payload: {
        id,
        group_id: this.defaultGroupId,
        owner_member_id: input.ownerMemberId,
        attributed_member_id: attributedMemberId,
        category_slug: input.categorySlug,
        scope: input.scope,
        title: titleTrimmed,
        content: contentTrimmed,
        embedding_json: embeddingJson,
        origin: input.origin,
        confidence,
        status: 'confirmed',
        created_at: now,
        updated_at: now,
      },
    });
    if (permId && input.ownerMemberId) {
      this.enqueueSyncStep({
        idempotencyKey: `upsert:memory_permissions:${permId}`,
        opName: 'saveMemory.perm',
        tableName: 'memory_permissions',
        operation: 'upsert',
        conflictCol: 'id',
        ignoreDuplicates: true,
        payload: {
          id: permId,
          memory_id: id,
          member_id: input.ownerMemberId,
          can_read: 1,
          can_edit: 1,
          can_delete: 1,
          created_at: now,
        },
      });
    }
    this.enqueueSyncStep({
      idempotencyKey: `upsert:consent_records:${consentId}`,
      opName: 'saveMemory.consent',
      tableName: 'consent_records',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id: consentId,
        group_id: this.defaultGroupId,
        member_id: input.ownerMemberId,
        action: 'save_memory',
        target_type: 'memory',
        target_id: id,
        granted: 1,
        notes: consentNotes,
        created_at: now,
      },
    });

    this.logEvent('memory_saved', { id, scope: input.scope, category: input.categorySlug }, input.ownerMemberId);
    return this.getMemoryById(id)!;
  }

  public updateMemoryEmbedding(memoryId: string, embedding: number[]): void {
    const embJson = JSON.stringify(embedding);
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE memories SET embedding_json = ?, updated_at = ? WHERE id = ?`)
      .run(embJson, now, memoryId);
    this.enqueueSyncStep({
      idempotencyKey: `update:memories:emb:${memoryId}:${now}`,
      opName: 'updateMemoryEmbedding',
      tableName: 'memories',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: memoryId,
      payload: {
        embedding_json: embJson,
        updated_at: now,
      },
    });
  }

  public getMemoryById(id: string): MemoryItem | null {
    const row = this.db.prepare(`SELECT * FROM memories WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? this.mapMemoryRow(row) : null;
  }

  public listAuthorizedMemories(requestingMemberId: string | null, scopeFilter?: MemoryScope): MemoryItem[] {
    let query = `SELECT * FROM memories WHERE group_id = ? AND status = 'confirmed'`;
    const params: unknown[] = [this.defaultGroupId];

    if (scopeFilter === 'collective') {
      query += ` AND scope = 'collective'`;
    } else if (scopeFilter === 'private') {
      if (!requestingMemberId) return [];
      query += ` AND scope = 'private' AND owner_member_id = ?`;
      params.push(requestingMemberId);
    } else {
      if (requestingMemberId) {
        query += ` AND (scope = 'collective' OR (scope = 'private' AND owner_member_id = ?))`;
        params.push(requestingMemberId);
      } else {
        query += ` AND scope = 'collective'`;
      }
    }

    query += ` ORDER BY updated_at DESC`;
    const rows = this.db.prepare(query).all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMemoryRow(r));
  }

  public searchMemoriesSemantic(params: {
    requestingMemberId: string | null;
    queryText: string;
    queryEmbedding?: number[];
    limit?: number;
  }): MemoryItem[] {
    const limit = params.limit ?? 6;
    const candidates = this.db
      .prepare(
        params.requestingMemberId
          ? `SELECT * FROM memories WHERE group_id = ? AND status = 'confirmed' AND (scope = 'collective' OR (scope = 'private' AND owner_member_id = ?))`
          : `SELECT * FROM memories WHERE group_id = ? AND status = 'confirmed' AND scope = 'collective'`
      )
      .all(...(params.requestingMemberId ? [this.defaultGroupId, params.requestingMemberId] : [this.defaultGroupId])) as Array<
      Record<string, unknown>
    >;

    const tokens = params.queryText
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 2);

    const scored = candidates.map((row) => {
      const emb = JSON.parse(String(row.embedding_json || '[]')) as number[];
      const vecScore =
        params.queryEmbedding && params.queryEmbedding.length > 0 && emb.length === params.queryEmbedding.length
          ? cosineSimilarity(params.queryEmbedding, emb)
          : 0;

      const haystack = `${row.title} ${row.content}`.toLowerCase();
      let lexicalScore = 0;
      for (const tok of tokens) {
        if (haystack.includes(tok)) lexicalScore += 0.15;
      }
      const totalScore = vecScore * 0.8 + Math.min(0.4, lexicalScore);
      const item = this.mapMemoryRow(row);
      item.similarity = totalScore;
      return item;
    });

    scored.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
    return scored.slice(0, limit);
  }

  public updateMemory(memoryId: string, requestingMemberId: string | null, updates: { title?: string; content?: string; scope?: MemoryScope }): MemoryItem | null {
    const existing = this.getMemoryById(memoryId);
    if (!existing || existing.status !== 'confirmed') return null;
    if (existing.scope === 'private' && existing.ownerMemberId !== requestingMemberId) {
      throw new Error('PERMISSION_DENIED: No puedes modificar un recuerdo privado ajeno.');
    }

    const now = new Date().toISOString();
    const nextTitle = updates.title ?? existing.title;
    const nextContent = updates.content ?? existing.content;
    const nextScope = updates.scope ?? existing.scope;
    this.db
      .prepare(
        `UPDATE memories SET title = ?, content = ?, scope = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        nextTitle,
        nextContent,
        nextScope,
        now,
        memoryId
      );

    this.enqueueSyncStep({
      idempotencyKey: `update:memories:edit:${memoryId}:${now}`,
      opName: 'updateMemory',
      tableName: 'memories',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: memoryId,
      payload: {
        title: nextTitle,
        content: nextContent,
        scope: nextScope,
        updated_at: now,
      },
    });

    this.logEvent('memory_corrected', { memoryId, updates }, requestingMemberId);
    return this.getMemoryById(memoryId);
  }

  public forgetMemory(memoryId: string, requestingMemberId: string | null): boolean {
    const existing = this.getMemoryById(memoryId);
    if (!existing) return false;
    if (existing.scope === 'private' && existing.ownerMemberId !== requestingMemberId) {
      throw new Error('PERMISSION_DENIED: No puedes borrar un recuerdo privado ajeno.');
    }

    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE memories SET status = 'forgotten', updated_at = ? WHERE id = ?`)
      .run(now, memoryId);

    const consentId = `con_${crypto.randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO consent_records (id, group_id, member_id, action, target_type, target_id, granted, notes, created_at)
         VALUES (?, ?, ?, 'forget_memory', 'memory', ?, 1, 'Borrado explícito por usuario', ?)`
      )
      .run(consentId, this.defaultGroupId, requestingMemberId, memoryId, now);

    this.enqueueSyncStep({
      idempotencyKey: `update:memories:forget:${memoryId}:${now}`,
      opName: 'forgetMemory.memory',
      tableName: 'memories',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: memoryId,
      payload: {
        status: 'forgotten',
        updated_at: now,
      },
    });
    this.enqueueSyncStep({
      idempotencyKey: `upsert:consent_records:${consentId}`,
      opName: 'forgetMemory.consent',
      tableName: 'consent_records',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id: consentId,
        group_id: this.defaultGroupId,
        member_id: requestingMemberId,
        action: 'forget_memory',
        target_type: 'memory',
        target_id: memoryId,
        granted: 1,
        notes: 'Borrado explícito por usuario',
        created_at: now,
      },
    });

    this.logEvent('memory_forgotten', { memoryId }, requestingMemberId);
    return true;
  }

  // Pending Memories (Confirmation Flow)
  public createPendingMemory(input: {
    requestedByMemberId: string;
    attributedMemberId?: string | null;
    proposedScope: MemoryScope;
    categorySlug: MemoryCategorySlug;
    title: string;
    content: string;
    origin: 'voice' | 'text';
  }): PendingMemoryItem {
    const id = `pend_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const attributedMemberId = input.attributedMemberId || input.requestedByMemberId;
    const titleTrimmed = input.title.trim();
    const contentTrimmed = input.content.trim();
    this.db
      .prepare(
        `INSERT INTO pending_memories (id, group_id, requested_by_member_id, attributed_member_id, proposed_scope, category_slug, title, content, origin, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(
        id,
        this.defaultGroupId,
        input.requestedByMemberId,
        attributedMemberId,
        input.proposedScope,
        input.categorySlug,
        titleTrimmed,
        contentTrimmed,
        input.origin,
        now
      );

    this.enqueueSyncStep({
      idempotencyKey: `upsert:pending_memories:${id}`,
      opName: 'createPendingMemory',
      tableName: 'pending_memories',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id,
        group_id: this.defaultGroupId,
        requested_by_member_id: input.requestedByMemberId,
        attributed_member_id: attributedMemberId,
        proposed_scope: input.proposedScope,
        category_slug: input.categorySlug,
        title: titleTrimmed,
        content: contentTrimmed,
        origin: input.origin,
        status: 'pending',
        created_at: now,
      },
    });

    this.logEvent('pending_memory_created', { id, proposedScope: input.proposedScope }, input.requestedByMemberId);
    return this.listPendingMemories(input.requestedByMemberId).find((p) => p.id === id)!;
  }

  public listPendingMemories(requestingMemberId: string | null): PendingMemoryItem[] {
    if (!requestingMemberId) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM pending_memories WHERE group_id = ? AND requested_by_member_id = ? AND status = 'pending' ORDER BY created_at DESC`
      )
      .all(this.defaultGroupId, requestingMemberId) as Array<Record<string, string>>;
    return rows.map((r) => ({
      id: r.id,
      groupId: r.group_id,
      requestedByMemberId: r.requested_by_member_id,
      attributedMemberId: r.attributed_member_id || null,
      proposedScope: r.proposed_scope as MemoryScope,
      categorySlug: r.category_slug as MemoryCategorySlug,
      title: r.title,
      content: r.content,
      origin: r.origin as 'voice' | 'text',
      status: r.status as 'pending' | 'approved' | 'rejected',
      createdAt: r.created_at,
    }));
  }

  public resolvePendingMemory(pendingId: string, approve: boolean, overrideScope?: MemoryScope, embedding?: number[]): MemoryItem | null {
    const row = this.db
      .prepare(`SELECT * FROM pending_memories WHERE id = ? AND status = 'pending'`)
      .get(pendingId) as Record<string, string> | undefined;
    if (!row) return null;

    const now = new Date().toISOString();
    const nextStatus = approve ? 'approved' : 'rejected';
    this.db
      .prepare(`UPDATE pending_memories SET status = ?, resolved_at = ? WHERE id = ?`)
      .run(nextStatus, now, pendingId);

    this.enqueueSyncStep({
      idempotencyKey: `update:pending_memories:${pendingId}:${now}`,
      opName: 'resolvePendingMemory',
      tableName: 'pending_memories',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: pendingId,
      payload: {
        status: nextStatus,
        resolved_at: now,
      },
    });

    if (!approve) {
      this.logEvent('pending_memory_rejected', { pendingId }, row.requested_by_member_id);
      return null;
    }

    return this.saveMemory({
      ownerMemberId: row.requested_by_member_id,
      attributedMemberId: row.attributed_member_id || row.requested_by_member_id,
      categorySlug: row.category_slug as MemoryCategorySlug,
      scope: overrideScope || (row.proposed_scope as MemoryScope),
      title: row.title,
      content: row.content,
      embedding,
      origin: row.origin as 'voice' | 'text',
      confidence: 0.98,
    });
  }

  // Devices & Concurrency Audio Lock (§12.3)
  public registerDevice(input: { id: string; name: string; kind: DeviceInfo['kind']; firmwareVersion?: string }): DeviceInfo {
    const now = new Date().toISOString();
    const existing = this.db.prepare(`SELECT * FROM devices WHERE id = ?`).get(input.id) as Record<string, unknown> | undefined;
    if (existing) {
      this.db
        .prepare(`UPDATE devices SET name = ?, kind = ?, firmware_version = ?, last_seen_at = ? WHERE id = ?`)
        .run(input.name, input.kind, input.firmwareVersion || null, now, input.id);
    } else {
      const anyActive = this.db.prepare(`SELECT id FROM devices WHERE is_active_audio_output = 1 LIMIT 1`).get();
      this.db
        .prepare(
          `INSERT INTO devices (id, group_id, name, kind, firmware_version, last_seen_at, is_active_audio_output, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(input.id, this.defaultGroupId, input.name, input.kind, input.firmwareVersion || null, now, anyActive ? 0 : 1, now);
      if (!anyActive) {
        this.activeAudioDeviceIdCache = input.id;
      }
    }
    const row = this.db.prepare(`SELECT * FROM devices WHERE id = ?`).get(input.id) as Record<string, unknown>;
    this.enqueueSyncStep({
      idempotencyKey: `upsert:devices:${row.id}:${row.last_seen_at}`,
      opName: 'registerDevice',
      tableName: 'devices',
      operation: 'upsert',
      conflictCol: 'id',
      payload: {
        id: String(row.id),
        group_id: String(row.group_id),
        name: String(row.name),
        kind: String(row.kind),
        firmware_version: row.firmware_version ? String(row.firmware_version) : null,
        last_seen_at: String(row.last_seen_at),
        is_active_audio_output: Number(row.is_active_audio_output),
        created_at: String(row.created_at),
      },
    });
    return {
      id: String(row.id),
      name: String(row.name),
      kind: row.kind as DeviceInfo['kind'],
      lastSeenAt: String(row.last_seen_at),
      isActiveAudioOutput: Boolean(row.is_active_audio_output),
    };
  }

  public claimAudioOutputDevice(deviceId: string): void {
    const now = new Date().toISOString();
    this.activeAudioDeviceIdCache = deviceId;
    this.db.prepare(`UPDATE devices SET is_active_audio_output = 0 WHERE group_id = ?`).run(this.defaultGroupId);
    this.db.prepare(`UPDATE devices SET is_active_audio_output = 1, last_seen_at = ? WHERE id = ?`).run(now, deviceId);
    this.enqueueSyncStep({
      idempotencyKey: `update:devices:reset_audio:${this.defaultGroupId}:${now}`,
      opName: 'claimAudioOutputDevice.reset',
      tableName: 'devices',
      operation: 'update_eq',
      matchCol: 'group_id',
      matchVal: this.defaultGroupId,
      payload: { is_active_audio_output: 0 },
    });
    this.enqueueSyncStep({
      idempotencyKey: `update:devices:claim_audio:${deviceId}:${now}`,
      opName: 'claimAudioOutputDevice.set',
      tableName: 'devices',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: deviceId,
      payload: {
        is_active_audio_output: 1,
        last_seen_at: now,
      },
    });
  }

  public isActiveAudioOutputDevice(deviceId: string): boolean {
    if (!this.activeAudioDeviceIdCache) {
      const row = this.db
        .prepare(`SELECT id FROM devices WHERE group_id = ? AND is_active_audio_output = 1 LIMIT 1`)
        .get(this.defaultGroupId) as { id: string } | undefined;
      if (row) {
        this.activeAudioDeviceIdCache = row.id;
      } else {
        return true;
      }
    }
    return this.activeAudioDeviceIdCache === deviceId;
  }

  public listDevices(): DeviceInfo[] {
    const rows = this.db
      .prepare(`SELECT * FROM devices WHERE group_id = ? ORDER BY last_seen_at DESC`)
      .all(this.defaultGroupId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      kind: r.kind as DeviceInfo['kind'],
      lastSeenAt: String(r.last_seen_at),
      isActiveAudioOutput: Boolean(r.is_active_audio_output),
    }));
  }

  // Central Object & Animation Library (§18 & §19)
  public listObjectAssets(): ObjectAssetRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM object_assets WHERE group_id = ? AND validated = 1 ORDER BY usage_count DESC, updated_at DESC`)
      .all(this.defaultGroupId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      name: String(r.name),
      svgMarkup: String(r.svg_markup),
      anchorX: Number(r.anchor_x),
      anchorY: Number(r.anchor_y),
      defaultScale: Number(r.default_scale),
      gripStyle: String(r.grip_style) as HandGripStyle,
      origin: r.origin as 'builtin' | 'ai_generated',
      version: Number(r.version),
      validated: Boolean(r.validated),
      usageCount: Number(r.usage_count),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertObjectAsset(input: {
    slug: string;
    name: string;
    svgMarkup: string;
    anchorX?: number;
    anchorY?: number;
    defaultScale?: number;
    gripStyle?: HandGripStyle;
    origin?: 'builtin' | 'ai_generated';
  }): ObjectAssetRecord {
    const now = new Date().toISOString();
    const cleanSlug = input.slug.trim();
    const existing = this.db
      .prepare(`SELECT id, version FROM object_assets WHERE slug = ?`)
      .get(cleanSlug) as { id: string; version: number } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE object_assets SET name = ?, svg_markup = ?, anchor_x = ?, anchor_y = ?, default_scale = ?, grip_style = ?, version = ?, validated = 1, updated_at = ? WHERE id = ?`
        )
        .run(
          input.name.trim(),
          input.svgMarkup.trim(),
          input.anchorX ?? 50,
          input.anchorY ?? 50,
          input.defaultScale ?? 1,
          input.gripStyle ?? 'none',
          existing.version + 1,
          now,
          existing.id
        );
    } else {
      const id = `obj_${crypto.randomUUID().slice(0, 10)}`;
      this.db
        .prepare(
          `INSERT INTO object_assets (id, group_id, slug, name, svg_markup, anchor_x, anchor_y, default_scale, grip_style, origin, version, validated, usage_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, ?)`
        )
        .run(
          id,
          this.defaultGroupId,
          cleanSlug,
          input.name.trim(),
          input.svgMarkup.trim(),
          input.anchorX ?? 50,
          input.anchorY ?? 50,
          input.defaultScale ?? 1,
          input.gripStyle ?? 'none',
          input.origin ?? 'ai_generated',
          now,
          now
        );
    }

    const row = this.db.prepare(`SELECT * FROM object_assets WHERE slug = ?`).get(cleanSlug) as Record<string, unknown>;
    this.enqueueSyncStep({
      idempotencyKey: `upsert:object_assets:${cleanSlug}:v${row.version}`,
      opName: 'upsertObjectAsset',
      tableName: 'object_assets',
      operation: 'upsert',
      conflictCol: 'slug',
      payload: {
        id: String(row.id),
        group_id: String(row.group_id),
        slug: String(row.slug),
        name: String(row.name),
        svg_markup: String(row.svg_markup),
        anchor_x: Number(row.anchor_x),
        anchor_y: Number(row.anchor_y),
        default_scale: Number(row.default_scale),
        grip_style: String(row.grip_style),
        origin: String(row.origin),
        version: Number(row.version),
        validated: Number(row.validated),
        usage_count: Number(row.usage_count),
        created_at: String(row.created_at),
        updated_at: String(row.updated_at),
      },
    });

    return this.listObjectAssets().find((o) => o.slug === cleanSlug)!;
  }

  public listAnimationSpecs(includeRetired = false): DeclarativeAnimationSpec[] {
    const sql = includeRetired
      ? `SELECT * FROM animation_library WHERE group_id = ? ORDER BY updated_at DESC`
      : `SELECT * FROM animation_library WHERE group_id = ? AND status = 'active' AND validated = 1 ORDER BY usage_count DESC, updated_at DESC`;
    const rows = this.db.prepare(sql).all(this.defaultGroupId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      name: String(r.name),
      objectSlug: r.object_slug ? String(r.object_slug) : null,
      handGrip: String(r.hand_grip) as HandGripStyle,
      entryEdge: String(r.entry_edge) as HandEdge,
      durationMs: Number(r.duration_ms),
      interruptible: Boolean(r.interruptible),
      keyframes: JSON.parse(String(r.keyframes_json)),
      soundCues: JSON.parse(String(r.sound_cues_json)),
      triggerIntents: JSON.parse(String(r.trigger_intents_json)),
      responses: JSON.parse(String(r.responses_json)),
      version: Number(r.version),
      origin: r.origin as 'builtin' | 'ai_generated',
      validated: Boolean(r.validated),
      status: r.status as 'active' | 'retired',
      usageCount: Number(r.usage_count),
      failureCount: Number(r.failure_count),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertAnimationSpec(input: Omit<DeclarativeAnimationSpec, 'id' | 'version' | 'usageCount' | 'failureCount' | 'createdAt' | 'updatedAt'>): DeclarativeAnimationSpec {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare(`SELECT id, version FROM animation_library WHERE slug = ?`)
      .get(input.slug) as { id: string; version: number } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE animation_library SET name = ?, object_slug = ?, hand_grip = ?, entry_edge = ?, duration_ms = ?, interruptible = ?, keyframes_json = ?, sound_cues_json = ?, trigger_intents_json = ?, responses_json = ?, version = ?, validated = ?, status = ?, updated_at = ? WHERE id = ?`
        )
        .run(
          input.name,
          input.objectSlug,
          input.handGrip,
          input.entryEdge,
          input.durationMs,
          input.interruptible ? 1 : 0,
          JSON.stringify(input.keyframes),
          JSON.stringify(input.soundCues),
          JSON.stringify(input.triggerIntents),
          JSON.stringify(input.responses),
          existing.version + 1,
          input.validated ? 1 : 0,
          input.status,
          now,
          existing.id
        );
    } else {
      const id = `anim_${crypto.randomUUID().slice(0, 10)}`;
      this.db
        .prepare(
          `INSERT INTO animation_library (id, group_id, slug, name, object_slug, hand_grip, entry_edge, duration_ms, interruptible, keyframes_json, sound_cues_json, trigger_intents_json, responses_json, version, origin, validated, status, usage_count, failure_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, 0, ?, ?)`
        )
        .run(
          id,
          this.defaultGroupId,
          input.slug,
          input.name,
          input.objectSlug,
          input.handGrip,
          input.entryEdge,
          input.durationMs,
          input.interruptible ? 1 : 0,
          JSON.stringify(input.keyframes),
          JSON.stringify(input.soundCues),
          JSON.stringify(input.triggerIntents),
          JSON.stringify(input.responses),
          input.origin,
          input.validated ? 1 : 0,
          input.status,
          now,
          now
        );
    }

    const row = this.db.prepare(`SELECT * FROM animation_library WHERE slug = ?`).get(input.slug) as Record<string, unknown>;
    this.enqueueSyncStep({
      idempotencyKey: `upsert:animation_library:${input.slug}:v${row.version}`,
      opName: 'upsertAnimationSpec',
      tableName: 'animation_library',
      operation: 'upsert',
      conflictCol: 'slug',
      payload: {
        id: String(row.id),
        group_id: String(row.group_id),
        slug: String(row.slug),
        name: String(row.name),
        object_slug: row.object_slug ? String(row.object_slug) : null,
        hand_grip: String(row.hand_grip),
        entry_edge: String(row.entry_edge),
        duration_ms: Number(row.duration_ms),
        interruptible: Number(row.interruptible),
        keyframes_json: String(row.keyframes_json),
        sound_cues_json: String(row.sound_cues_json),
        trigger_intents_json: String(row.trigger_intents_json),
        responses_json: String(row.responses_json),
        version: Number(row.version),
        origin: String(row.origin),
        validated: Number(row.validated),
        status: String(row.status),
        usage_count: Number(row.usage_count),
        failure_count: Number(row.failure_count),
        created_at: String(row.created_at),
        updated_at: String(row.updated_at),
      },
    });

    this.logAnimationDiagnostic(input.slug, 'validated', `v=${existing ? existing.version + 1 : 1}`);
    return this.listAnimationSpecs(true).find((a) => a.slug === input.slug)!;
  }

  public recordAnimationDiagnostic(slug: string, success: boolean, details = ''): { retired: boolean } {
    const row = this.db
      .prepare(`SELECT id, usage_count, failure_count, object_slug FROM animation_library WHERE slug = ?`)
      .get(slug) as { id: string; usage_count: number; failure_count: number; object_slug: string | null } | undefined;
    if (!row) return { retired: false };

    const now = new Date().toISOString();
    if (success) {
      const nextUsage = row.usage_count + 1;
      this.db
        .prepare(`UPDATE animation_library SET usage_count = ?, updated_at = ? WHERE id = ?`)
        .run(nextUsage, now, row.id);

      let nextObjUsage: number | null = null;
      if (row.object_slug) {
        this.db.prepare(`UPDATE object_assets SET usage_count = usage_count + 1 WHERE slug = ?`).run(row.object_slug);
        const objRow = this.db.prepare(`SELECT usage_count FROM object_assets WHERE slug = ?`).get(row.object_slug) as { usage_count: number } | undefined;
        nextObjUsage = objRow?.usage_count ?? null;
      }

      this.enqueueSyncStep({
        idempotencyKey: `update:animation_library:usage:${row.id}:${nextUsage}`,
        opName: 'recordAnimationSuccess.anim',
        tableName: 'animation_library',
        operation: 'update_eq',
        matchCol: 'id',
        matchVal: row.id,
        payload: {
          usage_count: nextUsage,
          updated_at: now,
        },
      });
      if (row.object_slug && nextObjUsage !== null) {
        this.enqueueSyncStep({
          idempotencyKey: `update:object_assets:usage:${row.object_slug}:${nextObjUsage}`,
          opName: 'recordAnimationSuccess.obj',
          tableName: 'object_assets',
          operation: 'update_eq',
          matchCol: 'slug',
          matchVal: row.object_slug,
          payload: {
            usage_count: nextObjUsage,
            updated_at: now,
          },
        });
      }

      this.logAnimationDiagnostic(slug, 'executed', details);
      return { retired: false };
    }

    const nextFailures = row.failure_count + 1;
    const shouldRetire = nextFailures >= 2;
    const nextStatus = shouldRetire ? 'retired' : 'active';
    this.db
      .prepare(`UPDATE animation_library SET failure_count = ?, status = ?, updated_at = ? WHERE id = ?`)
      .run(nextFailures, nextStatus, now, row.id);

    this.enqueueSyncStep({
      idempotencyKey: `update:animation_library:fail:${row.id}:${nextFailures}`,
      opName: 'recordAnimationFailure',
      tableName: 'animation_library',
      operation: 'update_eq',
      matchCol: 'id',
      matchVal: row.id,
      payload: {
        failure_count: nextFailures,
        status: nextStatus,
        updated_at: now,
      },
    });

    this.logAnimationDiagnostic(slug, shouldRetire ? 'retired' : 'failed', details);
    return { retired: shouldRetire };
  }

  private logAnimationDiagnostic(
    animationSlug: string,
    outcome: 'validated' | 'executed' | 'failed' | 'retired',
    details: string
  ): void {
    const id = `diag_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO animation_diagnostics (id, group_id, animation_slug, outcome, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, this.defaultGroupId, animationSlug, outcome, details, now);

    this.enqueueSyncStep({
      idempotencyKey: `upsert:animation_diagnostics:${id}`,
      opName: 'logAnimationDiagnostic',
      tableName: 'animation_diagnostics',
      operation: 'upsert',
      conflictCol: 'id',
      ignoreDuplicates: true,
      payload: {
        id,
        group_id: this.defaultGroupId,
        animation_slug: animationSlug,
        outcome,
        details,
        created_at: now,
      },
    });
  }

  private mapMemoryRow(r: Record<string, unknown>): MemoryItem {
    return {
      id: String(r.id),
      groupId: String(r.group_id),
      ownerMemberId: r.owner_member_id ? String(r.owner_member_id) : null,
      attributedMemberId: r.attributed_member_id ? String(r.attributed_member_id) : null,
      categorySlug: r.category_slug as MemoryCategorySlug,
      scope: r.scope as MemoryScope,
      title: String(r.title),
      content: String(r.content),
      origin: r.origin as 'voice' | 'text' | 'manual',
      confidence: Number(r.confidence),
      status: r.status as 'confirmed' | 'forgotten' | 'superseded',
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }
}
