/** Auditoría 2 (3/12/2026): regresiones encontradas en main tras la versión de AI Studio. */
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createApiRouter } from '../backend/src/api/routes.ts';
import { attachLiveWebSocketServer } from '../backend/src/live/liveBridge.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';
import { CharacterEventsEngine } from '../src/engine/CharacterEventsEngine.ts';
import { HandEngine } from '../src/engine/HandEngine.ts';

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('a commanded event that pre-empts a hand event withdraws the hand (no frozen hand)', () => {
  const hand = new HandEngine();
  const events = new CharacterEventsEngine(hand, null);
  const guards = {
    behaviorState: 'IDLE' as const,
    isPlayingAudio: false,
    isMicActive: false,
    hasPendingResponse: false,
    isRestMode: false,
    isOffline: false,
    isDocumentHidden: false,
    isSmokingActive: false,
    allowProps: true,
  };
  const step = (nowMs: number) =>
    events.step({
      dt: 1 / 60,
      nowMs,
      guards,
      participantEstimate: { estimatedCount: 1, conversationActivity: 'normal' } as never,
      volume: 0,
      muted: true,
    } as never);
  let now = 1_000_000;
  events.startEvent({ eventId: 'drink_coffee', category: 'spontaneous', nowMs: now });
  for (let i = 0; i < 120; i++) step((now += 16));
  assert.equal(hand.getPose().visible, true, 'coffee shows the hand');
  assert.equal(events.startEvent({ eventId: 'sneeze', category: 'commanded', nowMs: now }), true);
  for (let i = 0; i < 90; i++) step((now += 16));
  assert.equal(hand.getPose().visible, false, 'hand must leave when sneeze pre-empts coffee');
});

async function startApi(db: SocioDatabase) {
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(db));
  const server = http.createServer(app);
  attachLiveWebSocketServer(server, db);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { server, port, base: `http://127.0.0.1:${port}` };
}

test('with SOCIO_ACCESS_KEY the physical device still authenticates with its own secret', async () => {
  await withEnv(
    { SOCIO_ACCESS_KEY: 'clave-grupo-123456', SOCIO_DEVICE_SHARED_SECRET: 'secreto-placa-abcdef', GEMINI_API_KEY: undefined },
    async () => {
      const db = new SocioDatabase(':memory:');
      const { server, port, base } = await startApi(db);
      try {
        const reg = await fetch(`${base}/api/devices/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-socio-device-secret': 'secreto-placa-abcdef' },
          body: JSON.stringify({ id: 'wave_1', name: 'Placa', kind: 'waveshare_esp32s3' }),
        });
        assert.equal(reg.status, 200, 'device register must not require the group key');

        const wrong = await fetch(`${base}/api/members`, { headers: { 'x-socio-device-secret': 'mala' } });
        assert.equal(wrong.status, 401, 'a wrong device secret does not bypass the key');

        const closeCode = await new Promise<number>((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/live?kind=waveshare_esp32s3&deviceId=wave_1`, {
            headers: { 'x-socio-device-secret': 'secreto-placa-abcdef' },
          });
          ws.on('message', (m) => {
            const msg = JSON.parse(m.toString());
            // Reaching Gemini init (fails without key) proves auth passed
            if (msg.type === 'error' && !/clave|autoriz/i.test(msg.message)) resolve(0);
          });
          ws.on('close', (c) => resolve(c));
          ws.on('unexpected-response', (_r, res) => resolve(res.statusCode ?? -1));
          ws.on('error', () => undefined);
        });
        assert.notEqual(closeCode, 401);
        assert.notEqual(closeCode, 1008);
      } finally {
        server.close();
      }
    }
  );
});

test('WebSocket handshake echoes socio.v1, never the access key', async () => {
  await withEnv({ SOCIO_ACCESS_KEY: 'clave-grupo-123456', GEMINI_API_KEY: undefined }, async () => {
    const db = new SocioDatabase(':memory:');
    const { server, port } = await startApi(db);
    try {
      const proto = await new Promise<string>((resolve) => {
        const key = Buffer.from('clave-grupo-123456').toString('base64url');
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/live?kind=web_desktop&deviceId=w1`, ['socio.v1', `socio-key.${key}`]);
        ws.on('open', () => resolve(ws.protocol));
        ws.on('error', () => resolve('error'));
      });
      assert.equal(proto, 'socio.v1');
    } finally {
      server.close();
    }
  });
});

test('memories/search ignores a spoofed memberId when a member session exists', async () => {
  await withEnv({ SOCIO_ACCESS_KEY: undefined }, async () => {
    const db = new SocioDatabase(':memory:');
    const ana = db.createMember({ displayName: 'Ana', nickname: 'Ana', bio: '', role: 'member' });
    const luis = db.createMember({ displayName: 'Luis', nickname: 'Luis', bio: '', role: 'member' });
    db.saveMemory({
      ownerMemberId: ana.id,
      attributedMemberId: ana.id,
      categorySlug: 'personal_private',
      scope: 'private',
      title: 'Secreto de Ana',
      content: 'Ana tiene miedo a las palomas',
      embedding: [],
      origin: 'manual',
    });
    const { server, base } = await startApi(db);
    try {
      const { session } = await (
        await fetch(`${base}/api/session`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ memberId: luis.id }),
        })
      ).json();
      const body = await (
        await fetch(`${base}/api/memories/search`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` },
          body: JSON.stringify({ memberId: ana.id, query: 'palomas' }),
        })
      ).json();
      assert.ok(!body.memories.some((m: { title: string }) => m.title === 'Secreto de Ana'));
    } finally {
      server.close();
    }
  });
});
