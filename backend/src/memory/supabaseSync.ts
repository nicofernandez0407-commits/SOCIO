import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseTableQueryResult {
  data: Array<Record<string, unknown>> | null;
  error: { message: string; code?: string } | null;
}

export interface SupabaseMinimalClient {
  from(table: string): {
    select(columns?: string): {
      order(column: string, opts?: { ascending?: boolean }): {
        limit?(n: number): Promise<SupabaseTableQueryResult>;
      } & Promise<SupabaseTableQueryResult>;
      limit?(n: number): Promise<SupabaseTableQueryResult>;
    } & Promise<SupabaseTableQueryResult>;
    upsert(
      values: Record<string, unknown> | Array<Record<string, unknown>>,
      options?: { onConflict?: string; ignoreDuplicates?: boolean }
    ): Promise<{ error: { message: string } | null }>;
    insert(
      values: Record<string, unknown> | Array<Record<string, unknown>>
    ): Promise<{ error: { message: string } | null }>;
    update(values: Record<string, unknown>): {
      eq(column: string, value: unknown): Promise<{ error: { message: string } | null }>;
    };
  };
}

export interface SupabaseHydrationSnapshot {
  groups: Array<Record<string, unknown>>;
  members: Array<Record<string, unknown>>;
  member_credentials?: Array<Record<string, unknown>>;
  user_profiles: Array<Record<string, unknown>>;
  devices: Array<Record<string, unknown>>;
  conversations: Array<Record<string, unknown>>;
  messages: Array<Record<string, unknown>>;
  memory_categories: Array<Record<string, unknown>>;
  memories: Array<Record<string, unknown>>;
  pending_memories: Array<Record<string, unknown>>;
  voice_preferences: Array<Record<string, unknown>>;
  personality_config: Array<Record<string, unknown>>;
  object_assets: Array<Record<string, unknown>>;
  animation_library: Array<Record<string, unknown>>;
}

export function createSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim();
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_KEY?.trim();

  if (!url || !key) return null;

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * SupabasePersistenceAdapter:
 * Synchronizes SOCIO state with Supabase PostgreSQL using an ordered async write queue
 * and startup hydration so in-memory/SQLite reads remain <1ms while all data persists
 * permanently across Cloud Run restarts and devices.
 */
export class SupabasePersistenceAdapter {
  private client: SupabaseMinimalClient;
  private writeChain: Promise<void> = Promise.resolve();
  private lastError: string | null = null;
  private ready = false;
  private lastSyncedAt: string | null = null;

  constructor(client: SupabaseMinimalClient) {
    this.client = client;
  }

  public isReady(): boolean {
    return this.ready;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getLastSyncedAt(): string | null {
    return this.lastSyncedAt;
  }

  public setReady(ready: boolean): void {
    this.ready = ready;
  }

  public setLastError(msg: string | null): void {
    this.lastError = msg;
  }

  public markSyncSuccess(): void {
    this.ready = true;
    this.lastError = null;
    this.lastSyncedAt = new Date().toISOString();
  }

  public enqueue(opName: string, task: () => Promise<void>): void {
    this.writeChain = this.writeChain
      .then(async () => {
        await task();
      })
      .catch((err) => {
        const msg = (err as Error)?.message || String(err);
        this.lastError = `${opName}: ${msg}`;
        console.warn(`[Supabase sync warning] ${opName}:`, msg);
      });
  }

  public async flush(): Promise<void> {
    await this.writeChain;
  }

  public async fetchSnapshot(): Promise<{ ok: boolean; snapshot?: SupabaseHydrationSnapshot; error?: string }> {
    try {
      const readAll = async (
        table: string,
        orderCol?: string,
        ascending = true,
        limit?: number
      ): Promise<Array<Record<string, unknown>>> => {
        const base = this.client.from(table).select('*');
        let res: SupabaseTableQueryResult;
        if (orderCol) {
          const ordered = base.order(orderCol, { ascending });
          res = limit && ordered.limit ? await ordered.limit(limit) : await ordered;
        } else {
          res = limit && base.limit ? await base.limit(limit) : await base;
        }
        if (res.error) {
          throw new Error(`Tabla "${table}": ${res.error.message}`);
        }
        return res.data ?? [];
      };

      const [
        groups,
        members,
        user_profiles,
        devices,
        conversations,
        messagesDesc,
        memory_categories,
        memories,
        pending_memories,
        voice_preferences,
        personality_config,
        object_assets,
        animation_library,
      ] = await Promise.all([
        readAll('groups'),
        readAll('members', 'created_at', true),
        readAll('user_profiles'),
        readAll('devices'),
        readAll('conversations'),
        readAll('messages', 'created_at', false, 200),
        readAll('memory_categories'),
        readAll('memories'),
        readAll('pending_memories'),
        readAll('voice_preferences'),
        readAll('personality_config'),
        readAll('object_assets'),
        readAll('animation_library'),
      ]);

      // Optional table: older Supabase projects may not have it yet (login then stays local)
      let member_credentials: Array<Record<string, unknown>> = [];
      try {
        member_credentials = await readAll('member_credentials');
      } catch (err) {
        console.warn('[Supabase] member_credentials no disponible:', (err as Error)?.message || err);
      }

      this.ready = true;
      this.lastError = null;
      return {
        ok: true,
        snapshot: {
          groups,
          members,
          member_credentials,
          user_profiles,
          devices,
          conversations,
          messages: messagesDesc.reverse(),
          memory_categories,
          memories,
          pending_memories,
          voice_preferences,
          personality_config,
          object_assets,
          animation_library,
        },
      };
    } catch (err) {
      const message = (err as Error)?.message || String(err);
      this.ready = false;
      this.lastError = message;
      return { ok: false, error: message };
    }
  }

  public async seedDefaultsIfEmpty(defaults: {
    group: Record<string, unknown>;
    categories: Array<Record<string, unknown>>;
    voice: Record<string, unknown>;
    personality: Record<string, unknown>;
    collectiveConversation: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.upsert('groups', defaults.group, 'id', true);
      await this.upsert('memory_categories', defaults.categories, 'slug', true);
      await this.upsert('voice_preferences', defaults.voice, 'id', true);
      await this.upsert('personality_config', defaults.personality, 'id', true);
      await this.upsert('conversations', defaults.collectiveConversation, 'id', true);
    } catch (err) {
      const msg = (err as Error)?.message || String(err);
      this.ready = false;
      this.lastError = msg;
      throw err;
    }
  }

  public async upsert(
    table: string,
    payload: Record<string, unknown> | Array<Record<string, unknown>>,
    onConflict = 'id',
    ignoreDuplicates = false
  ): Promise<void> {
    const { error } = await this.client.from(table).upsert(payload, {
      onConflict,
      ignoreDuplicates,
    });
    if (error) {
      throw new Error(`${table} upsert: ${error.message}`);
    }
  }

  public async insert(
    table: string,
    payload: Record<string, unknown> | Array<Record<string, unknown>>
  ): Promise<void> {
    const { error } = await this.client.from(table).insert(payload);
    if (error) {
      throw new Error(`${table} insert: ${error.message}`);
    }
  }

  public async updateEq(
    table: string,
    column: string,
    value: unknown,
    patch: Record<string, unknown>
  ): Promise<void> {
    const { error } = await this.client.from(table).update(patch).eq(column, value);
    if (error) {
      throw new Error(`${table} update: ${error.message}`);
    }
  }
}
