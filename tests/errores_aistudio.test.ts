// Errores vistos en la vista previa de Google AI Studio:
// 1) Supabase con una clave sin permisos (RLS) → reintentos infinitos en el log.
// 2) Gemini TTS sin cuota diaria (429) → cada respuesta volvía a llamar y fallar.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SocioDatabase } from '../backend/src/memory/database.ts';
import {
  allModelsCoolingDown,
  markModelExhausted,
  parseRetryDelayMs,
  resetModelCooldowns,
  SocioGeminiUnavailableError,
} from '../backend/src/gemini/resilience.ts';
import { synthesizeSocioSpeech } from '../backend/src/gemini/client.ts';
import { cleanForSpeech } from '../src/features/browserVoice.ts';

const RLS = 'new row violates row-level security policy for table "devices"';

test('reconoce errores de permisos de Supabase y no los transitorios', () => {
  assert.equal(SocioDatabase.isSupabasePermissionError(RLS), true);
  assert.equal(SocioDatabase.isSupabasePermissionError('Invalid API key'), true);
  assert.equal(SocioDatabase.isSupabasePermissionError('Supabase temporary 503'), false);
  assert.equal(SocioDatabase.isSupabasePermissionError('fetch failed ECONNRESET'), false);
});

test('con una clave sin permisos SOCIO pasa a modo local en vez de reintentar', async () => {
  let writes = 0;
  const rlsSupabase = {
    from() {
      return {
        select() {
          const p = Promise.resolve({ data: [], error: null });
          return Object.assign(p, { order: () => Object.assign(p, { limit: () => p }), limit: () => p });
        },
        async upsert() {
          writes++;
          return { error: { message: RLS } };
        },
        async insert() {
          writes++;
          return { error: { message: RLS } };
        },
        update() {
          return { async eq() { writes++; return { error: { message: RLS } }; } };
        },
      };
    },
  };
  const db = new SocioDatabase(':memory:', { supabaseClient: rlsSupabase as never });
  const status = await db.initCloudSync();
  assert.equal(status.mode, 'sqlite_local');
  assert.equal(db.getStorageMode(), 'sqlite_local');
  assert.equal(db.getSupabaseStatus().configured, false, 'la copia en Supabase queda apagada');
  const before = writes;
  const m = db.createMember({ displayName: 'Prueba', nickname: 'Pru', bio: '' });
  await db.flush();
  await db.processSyncQueue({ forceDue: true });
  assert.equal(writes, before, 'no vuelve a intentar escribir en Supabase');
  assert.equal(db.getMember(m.id)?.nickname, 'Pru', 'los datos siguen en local');
  const msg = await db.colleagueChat.addMessage({ channel: 'global', senderMemberId: m.id, senderKind: 'member', text: 'hola' });
  const list = await db.colleagueChat.listMessages('global');
  assert.ok(list.some((x) => x.id === msg.id), 'el chat de colegas también funciona en local');
});

test('la cuota diaria de TTS se respeta durante horas y no se vuelve a llamar', async () => {
  resetModelCooldowns();
  const raw = 'Please retry in 3h32m34.8s. "retryDelay":"12754s"';
  const delay = parseRetryDelayMs(raw);
  assert.ok(delay > 3 * 3600_000);
  const now = Date.now();
  markModelExhausted('gemini-3.8-flash-tts', delay, now);
  markModelExhausted('gemini-3.8-flash-lite-tts', delay, now);
  assert.equal(allModelsCoolingDown(['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'], now + 2 * 3600_000), true);

  await assert.rejects(
    synthesizeSocioSpeech({ text: 'hola', model: 'gemini-3.8-flash-lite-tts', voiceName: 'Charon' as never }),
    (err: unknown) => err instanceof SocioGeminiUnavailableError && err.attemptedModels.length === 0
  );
  resetModelCooldowns();
  assert.equal(allModelsCoolingDown(['gemini-3.8-flash-tts']), false);
});

test('la voz del navegador no lee pensamientos ni emojis', () => {
  assert.equal(cleanForSpeech('Venga 🍕 ya está [[qué hambre]] tío'), 'Venga ya está tío');
});
