// Mejoras sacadas de repos parecidos: pensamientos, chat global, colegueo,
// recordatorios, noche de SOCIO, mareo y huella de voz.
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import test from 'node:test';
import { createApiRouter } from '../backend/src/api/routes.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';
import { extractInnerThought } from '../backend/src/features/innerThoughts.ts';
import { decideInterjection, isPass } from '../backend/src/features/groupBanter.ts';
import { addFriendshipXp, describeFriendshipForPrompt, readFriendship } from '../backend/src/features/friendship.ts';
import { createReminder, deliverDueReminders, listReminders, resolveDueAt, resolveMemberByName } from '../backend/src/features/reminders.ts';
import { findDuplicateMemories, runNightlyMaintenance } from '../backend/src/features/nightly.ts';
import { computeStateFx } from '../src/engine/stateFx.ts';
import { sharedCommandEngine } from '../shared/commandToAction.ts';
import { computeVoiceprint, identifySpeaker, voiceprintSimilarity } from '../src/features/voiceprint.ts';
import type { ColleagueChatMessage } from '../shared/types.ts';

test('pensamientos: separa lo dicho de lo pensado', () => {
  assert.deepEqual(extractInnerThought('Venga, cuéntame. [[otra vez con la dieta…]]'), {
    spoken: 'Venga, cuéntame.',
    thought: 'otra vez con la dieta…',
  });
  assert.deepEqual(extractInnerThought('Sin pensamiento.'), { spoken: 'Sin pensamiento.', thought: null });
  assert.equal(extractInnerThought('Vale. [[este no aprende').thought, 'este no aprende');
  assert.equal(extractInnerThought('Vale. [[este no aprende').spoken, 'Vale.');
});

const msg = (kind: 'member' | 'socio', secondsAgo: number, text = 'hola'): ColleagueChatMessage => ({
  id: `m${Math.random()}`,
  channel: 'global',
  senderMemberId: kind === 'member' ? 'mem_a' : null,
  senderKind: kind,
  text,
  createdAt: new Date(Date.now() - secondsAgo * 1000).toISOString(),
});

test('chat global: si le nombran contesta siempre; si no, se mete cuando quiere', () => {
  assert.equal(decideInterjection({ text: 'socio qué opinas', recent: [] }).decision, 'must');
  // acaba de hablar hace 10 s → no se mete
  assert.equal(
    decideInterjection({ text: 'jaja', recent: [msg('socio', 10), msg('member', 2)], rand: () => 0 }).decision,
    'no'
  );
  // tras varios mensajes y con un dado favorable → se plantea meterse
  const recent = [msg('socio', 300), msg('member', 30), msg('member', 20), msg('member', 1, '¿quedamos el sábado?')];
  const d = decideInterjection({ text: '¿quedamos el sábado?', recent, rand: () => 0.1 });
  assert.equal(d.decision, 'maybe');
  assert.ok(d.probability > 0.5);
  assert.equal(decideInterjection({ text: 'ok', recent, rand: () => 0.99 }).decision, 'no');
  assert.ok(isPass('PASO'));
  assert.ok(isPass('  paso.'));
  assert.ok(!isPass('Pasota tú'));
});

test('colegueo: suma puntos, sube de nivel y cambia el trato', () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const dani = db.createMember({ displayName: 'Dani' });
  assert.equal(readFriendship(db.getMember(dani.id)).level, 1);
  const up = addFriendshipXp(db, dani.id, 16);
  assert.ok(up?.leveledUp);
  assert.equal(up?.level, 2);
  assert.equal(readFriendship(db.getMember(dani.id)).xp, 16);
  assert.equal(addFriendshipXp(db, dani.id, 1)?.leveledUp, false);
  assert.match(describeFriendshipForPrompt(db.getMember(dani.id)) || '', /Conocido/);
  assert.equal(addFriendshipXp(db, null, 5), null);
});

test('recordatorios: se apuntan, no los ve nadie en el chat y se entregan a su hora', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const pablo = db.createMember({ displayName: 'Pablo' });
  assert.equal(resolveMemberByName(db.listMembers(), 'pablo')?.id, pablo.id);
  assert.ok(resolveDueAt({ inMinutes: 5 }));
  assert.equal(resolveDueAt({ dueAt: 'mañana' }), null);
  const now = Date.now();
  await createReminder(db, { text: 'que hay cena el sábado', forMemberId: pablo.id, createdByMemberId: null, dueAt: new Date(now + 60_000) });
  assert.equal((await listReminders(db)).length, 1);
  assert.equal(await deliverDueReminders(db, { force: true, nowMs: now }), 0);
  assert.equal(await deliverDueReminders(db, { force: true, nowMs: now + 120_000 }), 1);
  assert.equal((await listReminders(db)).length, 0);
  const global = await db.colleagueChat.listMessages('global');
  assert.equal(global.length, 1);
  assert.match(global[0].text, /⏰ Pablo, que hay cena el sábado/);
});

test('noche de SOCIO: junta recuerdos repetidos y no rompe sin Gemini', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  db.saveMemory({ ownerMemberId: null, categorySlug: 'inside_jokes', scope: 'collective', title: 'La liada de Gijón', content: 'Dani perdió las llaves del coche en la playa de Gijón', origin: 'text' });
  await new Promise((r) => setTimeout(r, 5));
  db.saveMemory({ ownerMemberId: null, categorySlug: 'inside_jokes', scope: 'collective', title: 'La liada de Gijón', content: 'Dani perdió las llaves del coche en la playa de Gijón otra vez', origin: 'text' });
  db.saveMemory({ ownerMemberId: null, categorySlug: 'preferences', scope: 'collective', title: 'Cerveza', content: 'A Elena le gusta la cerveza tostada', origin: 'text' });
  assert.equal(findDuplicateMemories(db.listAllConfirmedMemories()).length, 1);
  const report = await runNightlyMaintenance({ db, ai: null, models: [], deadlineMs: Date.now() + 5_000 });
  assert.equal(report.duplicatesForgotten, 1);
  assert.equal(db.listAllConfirmedMemories().length, 2);
});

test('mareado: existe la acción y pinta ojos en espiral', () => {
  assert.ok(sharedCommandEngine.resolveActionById('dizzy' as any, true, `t_${Date.now()}`));
  const fx = computeStateFx('dizzy', 0.5, 2);
  assert.equal(fx.id, 'dizzy');
  assert.ok(fx.spiralEyes > 0.9);
});

function synthVoice(f0: number, formants: number[], seconds = 3, sr = 16000, seed = 1): Float32Array {
  const out = new Float32Array(seconds * sr);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const vib = 1 + 0.02 * Math.sin(2 * Math.PI * 5 * t);
    let v = 0;
    for (let h = 1; h * f0 < 4000; h++) {
      const f = h * f0 * vib;
      const gain = formants.reduce((g, F) => g + 1 / (1 + ((f - F) / 120) ** 2), 0.02);
      v += gain * Math.sin(2 * Math.PI * f * t + h);
    }
    const env = Math.sin(Math.PI * ((t * 2.2) % 1)) > 0.25 ? 1 : 0.05; // sílabas
    out[i] = (v * 0.05 + rnd() * 0.004) * env;
  }
  return out;
}

test('huella de voz: distingue dos voces distintas y reconoce la misma', () => {
  const graveA = computeVoiceprint(synthVoice(105, [600, 1100, 2400], 3, 16000, 3), 16000)!;
  const graveA2 = computeVoiceprint(synthVoice(108, [610, 1090, 2420], 3, 16000, 9), 16000)!;
  const agudaB = computeVoiceprint(synthVoice(220, [850, 1900, 2900], 3, 16000, 5), 16000)!;
  assert.ok(graveA && graveA2 && agudaB);
  assert.ok(voiceprintSimilarity(graveA, graveA2) > voiceprintSimilarity(graveA, agudaB));
  const match = identifySpeaker(graveA2, [
    { memberId: 'dani', voiceprint: graveA },
    { memberId: 'elena', voiceprint: agudaB },
  ], { minScore: 0.5 });
  assert.equal(match?.memberId, 'dani');
  assert.equal(computeVoiceprint(new Float32Array(800), 16000), null);
});

async function startServer(db: SocioDatabase, deps: Parameters<typeof createApiRouter>[1]) {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(db, deps));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as any };
  };
  return { call, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('ruta del chat global: SOCIO se mete sin que le nombren y deja su pensamiento', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test';
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const dani = db.createMember({ displayName: 'Dani' });
  const calls: any[] = [];
  const srv = await startServer(db, {
    randomFn: () => 0,
    generateTextTurn: (async (p: any) => {
      calls.push(p);
      return {
        message: { id: 'x', conversationId: 'c', memberId: null, sender: 'socio', text: 'Tú al sábado llegas tarde fijo.', createdAt: new Date().toISOString() },
        thought: 'este no ha llegado puntual en su vida',
        characterAction: null,
      };
    }) as any,
  });
  try {
    const token = (await srv.call('POST', '/session', { memberId: dani.id, deviceId: 'web_test' })).data.session.token;
    const r = await srv.call('POST', '/colleague-chat/messages', { channel: 'global', text: '¿quedamos el sábado?' }, token);
    assert.equal(r.status, 201);
    assert.equal(r.data.socioMessage?.text, 'Tú al sábado llegas tarde fijo.');
    assert.match(r.data.socioThought?.text, /^💭 este no ha llegado/);
    assert.equal(calls[0].persist, false);
    assert.match(calls[0].extraContext, /CHAT GLOBAL/);
    // si contesta PASO no escribe nada
    const srv2 = await startServer(db, {
      randomFn: () => 0,
      generateTextTurn: (async () => ({ message: { text: 'PASO' }, thought: null, characterAction: null })) as any,
    });
    try {
      await new Promise((res) => setTimeout(res, 5));
      const r2 = await srv2.call('POST', '/colleague-chat/messages', { channel: 'global', text: 'jajaja' }, token);
      assert.equal(r2.data.socioMessage, null);
    } finally {
      await srv2.close();
    }
  } finally {
    await srv.close();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('perfil: guarda y borra la huella de voz', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const elena = db.createMember({ displayName: 'Elena' });
  const srv = await startServer(db, {});
  try {
    const vp = Array.from({ length: 26 }, (_, i) => i / 10);
    const ok = await srv.call('PATCH', `/members/${elena.id}`, { voiceprint: vp });
    assert.equal(ok.status, 200);
    assert.equal((db.getMember(elena.id)?.preferencesJson as any).voiceprint.length, 26);
    const bad = await srv.call('PATCH', `/members/${elena.id}`, { voiceprint: ['x'] });
    assert.equal(bad.status, 400);
    await srv.call('PATCH', `/members/${elena.id}`, { voiceprint: null });
    assert.equal((db.getMember(elena.id)?.preferencesJson as any).voiceprint, undefined);
  } finally {
    await srv.close();
  }
});
