// Login de usuarios: crear cuenta, entrar, sesión persistente y tablas de Supabase.
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import test from 'node:test';
import { createApiRouter } from '../backend/src/api/routes.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';

async function startServer(db: SocioDatabase) {
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(db));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}/api`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as any };
  };
  return { call, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('crear usuario, entrar y recuperar la sesión guardada', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const srv = await startServer(db);
  try {
    const reg = await srv.call('/auth/register', { username: 'Tester1', password: 'clave123', displayName: 'Tester Uno' });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.username, 'tester1');
    assert.equal(reg.data.member.displayName, 'Tester Uno');
    assert.ok(reg.data.session.token);

    const dup = await srv.call('/auth/register', { username: 'tester1', password: 'otra1234' });
    assert.equal(dup.status, 409);

    const bad = await srv.call('/auth/login', { username: 'tester1', password: 'mala' });
    assert.equal(bad.status, 401);

    const ok = await srv.call('/auth/login', { username: 'TESTER1', password: 'clave123' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.member.id, reg.data.member.id);

    const me = await srv.call('/auth/me', undefined, ok.data.session.token);
    assert.equal(me.status, 200);
    assert.equal(me.data.member.id, reg.data.member.id);

    const noSession = await srv.call('/auth/me');
    assert.equal(noSession.status, 401);

    const forged = await srv.call('/auth/me', undefined, 'a.b.c');
    assert.equal(forged.status, 401);
    assert.equal(forged.data.sessionInvalid, true);

    // The password is never stored in clear text nor exposed in the members list
    const row = db.getCredentialByUsername('tester1')!;
    assert.ok(row.passwordHash.startsWith('scrypt$'));
    const members = await srv.call('/members');
    assert.ok(!JSON.stringify(members.data).includes('scrypt$'));
  } finally {
    await srv.close();
  }
});

test('valida el formato del usuario y la contraseña', async () => {
  const db = new SocioDatabase(':memory:', { supabaseClient: null });
  const srv = await startServer(db);
  try {
    assert.equal((await srv.call('/auth/register', { username: 'a', password: 'clave123' })).status, 400);
    assert.equal((await srv.call('/auth/register', { username: 'con espacio', password: 'clave123' })).status, 400);
    assert.equal((await srv.call('/auth/register', { username: 'pepe', password: '12' })).status, 400);
  } finally {
    await srv.close();
  }
});

test('los usuarios se sincronizan con Supabase y se recuperan al hidratar', async () => {
  const upserts: Array<{ table: string; values: any }> = [];
  const fakeClient = {
    from(table: string) {
      const rows = () => upserts.filter((u) => u.table === table).map((u) => u.values);
      const result = () => Promise.resolve({ data: rows(), error: null });
      const select = () => Object.assign(result(), {
        order: () => Object.assign(result(), { limit: () => result() }),
        limit: () => result(),
      });
      return {
        select,
        upsert: (values: any) => {
          for (const v of Array.isArray(values) ? values : [values]) upserts.push({ table, values: v });
          return Promise.resolve({ error: null });
        },
        insert: (values: any) => {
          for (const v of Array.isArray(values) ? values : [values]) upserts.push({ table, values: v });
          return Promise.resolve({ error: null });
        },
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    },
  };
  const dbA = new SocioDatabase(':memory:', { supabaseClient: fakeClient as any });
  dbA.registerUser({ username: 'tester2', password: 'clave123', displayName: 'Tester Dos' });
  await dbA.flush();
  await dbA.processSyncQueue({ forceDue: true });
  assert.ok(upserts.some((u) => u.table === 'member_credentials' && u.values.username === 'tester2'));

  // A second server instance (cold start) learns the user from Supabase
  const dbB = new SocioDatabase(':memory:', { supabaseClient: fakeClient as any });
  assert.equal(dbB.getCredentialByUsername('tester2'), null);
  await dbB.refreshFromCloud();
  const cred = dbB.getCredentialByUsername('tester2');
  assert.ok(cred);
  assert.ok(SocioDatabase.verifyPassword('clave123', cred!.passwordHash));
});
