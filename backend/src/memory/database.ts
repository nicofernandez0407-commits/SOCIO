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
  ObjectAssetRecord,
  PendingMemoryItem,
  PersonalityConfigState,
  VoiceConfigState,
  VoiceRegister,
} from '../../../shared/types.ts';
import { MASTER_VOCAL_INSTRUCTION } from '../personality/masterPrompt.ts';

const DEFAULT_DB_PATH = process.env.SOCIO_DB_PATH || './data/socio.db';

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

  constructor(dbPath: string = DEFAULT_DB_PATH) {
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(process.cwd(), dbPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.db = new Database(resolved);
    } else {
      this.db = new Database(':memory:');
    }
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
    this.seedDefaults();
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
    this.db
      .prepare(
        `INSERT INTO system_events (id, group_id, device_id, member_id, event_type, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `evt_${crypto.randomUUID()}`,
        this.defaultGroupId,
        deviceId || null,
        memberId || null,
        eventType,
        JSON.stringify(payload),
        new Date().toISOString()
      );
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

    this.logEvent('member_created', { displayName, nickname }, id);
    return this.getMember(id)!;
  }

  public removeMember(memberId: string): boolean {
    const info = this.db
      .prepare(`UPDATE members SET status = 'removed', updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), memberId);
    if (info.changes > 0) {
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
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE voice_preferences
         SET preferred_engine = ?, tts_model = ?, voice_name = ?, register = ?, updated_at = ?
         WHERE group_id = ?`
      )
      .run(
        patch.preferredEngine ?? curr.preferredEngine,
        patch.ttsModel ?? curr.ttsModel,
        patch.voiceName ?? curr.voiceName,
        patch.register ?? curr.register,
        now,
        this.defaultGroupId
      );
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
  }): ChatMessageItem {
    const id = `msg_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, member_id, device_id, sender, text, expression, register, audio_played, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.conversationId,
        input.memberId || null,
        input.deviceId || null,
        input.sender,
        input.text,
        input.expression || null,
        input.register || null,
        input.audioPlayed ? 1 : 0,
        now
      );

    return {
      id,
      conversationId: input.conversationId,
      memberId: input.memberId || null,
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
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?`
      )
      .all(conversationId, limit) as Array<Record<string, unknown>>;
    return rows.reverse().map((r) => ({
      id: String(r.id),
      conversationId: String(r.conversation_id),
      memberId: r.member_id ? String(r.member_id) : null,
      sender: r.sender as 'user' | 'socio' | 'system',
      text: String(r.text),
      expression: r.expression ? (String(r.expression) as ChatMessageItem['expression']) : undefined,
      register: r.register ? (String(r.register) as ChatMessageItem['register']) : undefined,
      audioPlayed: Boolean(r.audio_played),
      createdAt: String(r.created_at),
    }));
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

    this.db
      .prepare(
        `INSERT INTO memories (id, group_id, owner_member_id, attributed_member_id, category_slug, scope, title, content, embedding_json, origin, confidence, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)`
      )
      .run(
        id,
        this.defaultGroupId,
        input.ownerMemberId,
        input.attributedMemberId || input.ownerMemberId || null,
        input.categorySlug,
        input.scope,
        input.title.trim(),
        input.content.trim(),
        JSON.stringify(input.embedding || []),
        input.origin,
        confidence,
        now,
        now
      );

    if (input.ownerMemberId) {
      this.db
        .prepare(
          `INSERT INTO memory_permissions (id, memory_id, member_id, can_read, can_edit, can_delete, created_at)
           VALUES (?, ?, ?, 1, 1, 1, ?)`
        )
        .run(`perm_${crypto.randomUUID().slice(0, 8)}`, id, input.ownerMemberId, now);
    }

    this.db
      .prepare(
        `INSERT INTO consent_records (id, group_id, member_id, action, target_type, target_id, granted, notes, created_at)
         VALUES (?, ?, ?, 'save_memory', 'memory', ?, 1, ?, ?)`
      )
      .run(
        `con_${crypto.randomUUID().slice(0, 8)}`,
        this.defaultGroupId,
        input.ownerMemberId,
        id,
        `Scope=${input.scope}, Origin=${input.origin}`,
        now
      );

    this.logEvent('memory_saved', { id, scope: input.scope, category: input.categorySlug }, input.ownerMemberId);
    return this.getMemoryById(id)!;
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
    this.db
      .prepare(
        `UPDATE memories SET title = ?, content = ?, scope = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        updates.title ?? existing.title,
        updates.content ?? existing.content,
        updates.scope ?? existing.scope,
        now,
        memoryId
      );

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

    this.db
      .prepare(
        `INSERT INTO consent_records (id, group_id, member_id, action, target_type, target_id, granted, notes, created_at)
         VALUES (?, ?, ?, 'forget_memory', 'memory', ?, 1, 'Borrado explícito por usuario', ?)`
      )
      .run(`con_${crypto.randomUUID().slice(0, 8)}`, this.defaultGroupId, requestingMemberId, memoryId, now);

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
    this.db
      .prepare(
        `INSERT INTO pending_memories (id, group_id, requested_by_member_id, attributed_member_id, proposed_scope, category_slug, title, content, origin, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(
        id,
        this.defaultGroupId,
        input.requestedByMemberId,
        input.attributedMemberId || input.requestedByMemberId,
        input.proposedScope,
        input.categorySlug,
        input.title.trim(),
        input.content.trim(),
        input.origin,
        now
      );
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
    this.db
      .prepare(`UPDATE pending_memories SET status = ?, resolved_at = ? WHERE id = ?`)
      .run(approve ? 'approved' : 'rejected', now, pendingId);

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
    return {
      id: String(row.id),
      name: String(row.name),
      kind: row.kind as DeviceInfo['kind'],
      lastSeenAt: String(row.last_seen_at),
      isActiveAudioOutput: Boolean(row.is_active_audio_output),
    };
  }

  public claimAudioOutputDevice(deviceId: string): void {
    this.activeAudioDeviceIdCache = deviceId;
    this.db.prepare(`UPDATE devices SET is_active_audio_output = 0 WHERE group_id = ?`).run(this.defaultGroupId);
    this.db.prepare(`UPDATE devices SET is_active_audio_output = 1, last_seen_at = ? WHERE id = ?`).run(new Date().toISOString(), deviceId);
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
    const existing = this.db
      .prepare(`SELECT id, version FROM object_assets WHERE slug = ?`)
      .get(input.slug) as { id: string; version: number } | undefined;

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
          input.slug.trim(),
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

    return this.listObjectAssets().find((o) => o.slug === input.slug.trim())!;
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

    this.logAnimationDiagnostic(input.slug, 'validated', `v=${existing ? existing.version + 1 : 1}`);
    return this.listAnimationSpecs(true).find((a) => a.slug === input.slug)!;
  }

  public recordAnimationDiagnostic(slug: string, success: boolean, details = ''): { retired: boolean } {
    const row = this.db
      .prepare(`SELECT id, failure_count, object_slug FROM animation_library WHERE slug = ?`)
      .get(slug) as { id: string; failure_count: number; object_slug: string | null } | undefined;
    if (!row) return { retired: false };

    const now = new Date().toISOString();
    if (success) {
      this.db
        .prepare(`UPDATE animation_library SET usage_count = usage_count + 1, updated_at = ? WHERE id = ?`)
        .run(now, row.id);
      if (row.object_slug) {
        this.db.prepare(`UPDATE object_assets SET usage_count = usage_count + 1 WHERE slug = ?`).run(row.object_slug);
      }
      this.logAnimationDiagnostic(slug, 'executed', details);
      return { retired: false };
    }

    const nextFailures = row.failure_count + 1;
    const shouldRetire = nextFailures >= 2;
    this.db
      .prepare(`UPDATE animation_library SET failure_count = ?, status = ?, updated_at = ? WHERE id = ?`)
      .run(nextFailures, shouldRetire ? 'retired' : 'active', now, row.id);
    this.logAnimationDiagnostic(slug, shouldRetire ? 'retired' : 'failed', details);
    return { retired: shouldRetire };
  }

  private logAnimationDiagnostic(
    animationSlug: string,
    outcome: 'validated' | 'executed' | 'failed' | 'retired',
    details: string
  ): void {
    this.db
      .prepare(
        `INSERT INTO animation_diagnostics (id, group_id, animation_slug, outcome, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(`diag_${crypto.randomUUID().slice(0, 10)}`, this.defaultGroupId, animationSlug, outcome, details, new Date().toISOString());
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
