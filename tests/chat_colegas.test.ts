// Chat entre colegas (global + privado) y edición de perfiles.
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import test from 'node:test';
import { createApiRouter } from '../backend/src/api/routes.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';
import { privateChannelId } from '../backend/src/chat/colleagueChat.ts';

async function startServer(db: SocioDatabase) {
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(db));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}/api`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as any };
  };
  return { call, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function login(srv: Awaited<ReturnType<typeof startServer>>, memberId: string) {
  const r = await srv.call('POST', '/session', { memberId, deviceId: 'web_test' });
  return r.data.session.token as string;
}

test('chat global: todos leen lo que escribe cualquiera (también el modo grupo)', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const dani = db.createMember({ displayName: 'Dani' });
  const elena = db.createMember({ displayName: 'Elena' });
  const srv = await startServer(db);
  try {
    const tDani = await login(srv, dani.id);
    const tElena = await login(srv, elena.id);
    const sent = await srv.call('POST', '/colleague-chat/messages', { channel: 'global', text: 'Esta noche cañas' }, tDani);
    assert.equal(sent.status, 201);
    assert.equal(sent.data.message.senderMemberId, dani.id);
    const group = await srv.call('POST', '/colleague-chat/messages', { channel: 'global', text: 'Desde el móvil del grupo' });
    assert.equal(group.data.message.senderKind, 'group');

    const read = await srv.call('GET', '/colleague-chat/messages?channel=global', undefined, tElena);
    assert.deepEqual(read.data.messages.map((m: any) => m.text), ['Esta noche cañas', 'Desde el móvil del grupo']);

    const since = await srv.call('GET', `/colleague-chat/messages?channel=global&since=${encodeURIComponent(sent.data.message.createdAt)}`, undefined, tElena);
    assert.deepEqual(since.data.messages.map((m: any) => m.text), ['Desde el móvil del grupo']);
  } finally {
    await srv.close();
  }
});

test('chat privado: solo lo ven sus dos colegas', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const dani = db.createMember({ displayName: 'Dani' });
  const elena = db.createMember({ displayName: 'Elena' });
  const german = db.createMember({ displayName: 'German' });
  const srv = await startServer(db);
  try {
    const tDani = await login(srv, dani.id);
    const tElena = await login(srv, elena.id);
    const tGerman = await login(srv, german.id);

    const sent = await srv.call('POST', '/colleague-chat/messages', { channel: `with:${elena.id}`, text: 'Psst, ¿vienes?' }, tDani);
    assert.equal(sent.status, 201);
    const channel = privateChannelId(dani.id, elena.id);
    assert.equal(sent.data.channel, channel);

    const elenaReads = await srv.call('GET', `/colleague-chat/messages?channel=${encodeURIComponent(channel)}`, undefined, tElena);
    assert.equal(elenaReads.status, 200);
    assert.equal(elenaReads.data.messages[0].text, 'Psst, ¿vienes?');

    const germanReads = await srv.call('GET', `/colleague-chat/messages?channel=${encodeURIComponent(channel)}`, undefined, tGerman);
    assert.equal(germanReads.status, 403);
    const anonReads = await srv.call('GET', `/colleague-chat/messages?channel=with:${elena.id}`);
    assert.equal(anonReads.status, 403);

    const summaryElena = await srv.call('GET', '/colleague-chat/summary', undefined, tElena);
    assert.ok(summaryElena.data.items.some((i: any) => i.channel === channel));
    const summaryGerman = await srv.call('GET', '/colleague-chat/summary', undefined, tGerman);
    assert.ok(!summaryGerman.data.items.some((i: any) => i.channel === channel));
  } finally {
    await srv.close();
  }
});

test('perfiles: se editan nombre, mote, bio, emoji, color y estado', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const dani = db.createMember({ displayName: 'Dani' });
  const srv = await startServer(db);
  try {
    const r = await srv.call('PATCH', `/members/${dani.id}`, {
      displayName: 'Daniel',
      nickname: 'Txino',
      bio: 'El que nunca paga la ronda',
      look: { emoji: '🦊', color: '#FF7900', statusText: 'De resaca' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.member.displayName, 'Daniel');
    assert.equal(r.data.member.nickname, 'Txino');
    assert.equal(r.data.member.bio, 'El que nunca paga la ronda');
    assert.deepEqual(r.data.member.preferencesJson, { emoji: '🦊', color: '#FF7900', statusText: 'De resaca' });

    const bad = await srv.call('PATCH', `/members/${dani.id}`, { look: { color: 'javascript:alert(1)' } });
    assert.equal(bad.data.member.preferencesJson.color, '#FF7900');
    const empty = await srv.call('PATCH', `/members/${dani.id}`, { displayName: '   ' });
    assert.equal(empty.status, 400);
    const missing = await srv.call('PATCH', '/members/mem_nope', { nickname: 'x' });
    assert.equal(missing.status, 404);
  } finally {
    await srv.close();
  }
});
