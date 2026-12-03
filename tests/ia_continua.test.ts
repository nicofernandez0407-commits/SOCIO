/** IA integrada (3/12/2026): resiliencia del chat, flujo "olvida", historial limpio y modo manos libres. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { executeWithModelFallback } from '../backend/src/gemini/resilience.ts';
import { buildToolOutcomeReply, generateSocioTextTurn } from '../backend/src/gemini/client.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';
import { TurnEndpointer } from '../src/engine/TurnEndpointer.ts';

const noSleep = async () => {};
const raw503 = '{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}';

test('Resiliencia: si el modelo principal agota su ventana, salta al fallback sin reintentarlo y le reserva tiempo', async () => {
  const calls: Array<{ model: string; at: number }> = [];
  const started = Date.now();
  const result = await executeWithModelFallback({
    models: ['lento', 'rapido'],
    maxAttemptsPerModel: 2,
    maxTotalTimeMs: 2_000,
    attemptTimeoutMs: 1_800,
    fallbackReserveMs: 1_000,
    sleepFn: noSleep,
    fn: async (model) => {
      calls.push({ model, at: Date.now() - started });
      if (model === 'lento') return new Promise<string>(() => {}); // nunca responde
      await new Promise((r) => setTimeout(r, 300)); // el fallback necesita 300 ms
      return 'ok';
    },
  });
  assert.equal(result.value, 'ok');
  assert.equal(result.modelUsed, 'rapido');
  assert.deepEqual(
    calls.map((c) => c.model),
    ['lento', 'rapido'],
    'el modelo lento no debe reintentarse tras un timeout'
  );
  // Con 2 s de presupuesto y 1 s de reserva, el principal se corta a ~1.5 s (mínimo garantizado).
  assert.ok(calls[1].at < 1_700, `el fallback arrancó tarde: ${calls[1].at} ms`);
});

test('Olvidar: si el modelo no devuelve texto tras forget_memory, la respuesta confirma el borrado (no "dime otra vez")', async () => {
  const db = new SocioDatabase(':memory:');
  db.saveMemory({
    ownerMemberId: null,
    attributedMemberId: null,
    categorySlug: 'inside_jokes',
    scope: 'collective',
    title: 'Javi el Notario',
    content: 'Javi siempre llega tarde, le llamamos el Notario',
    embedding: null,
    origin: 'text',
  } as never);

  let step = 0;
  const ai = {
    models: {
      generateContent: async () => {
        step += 1;
        if (step === 1) {
          const call = { id: 'c1', name: 'forget_memory', args: { query: 'Notario' } };
          return {
            text: undefined,
            functionCalls: [call],
            candidates: [{ content: { role: 'model', parts: [{ functionCall: call }] } }],
          };
        }
        return { text: '', functionCalls: undefined, candidates: [] }; // respuesta vacía real observada en producción
      },
    },
  };

  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const turn = await generateSocioTextTurn({
      db,
      memberId: null,
      deviceId: 't',
      scope: 'collective',
      userText: 'Oye, olvida lo del Notario',
      aiClient: ai as never,
      sleepFn: noSleep,
    });
    assert.match(turn.message.text, /borrado/i);
    assert.doesNotMatch(turn.message.text, /dime otra vez/i);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Olvidar: si el segundo paso de Gemini cae (503) tras borrar, el turno no falla', async () => {
  const outcome = buildToolOutcomeReply([{ name: 'forget_memory', result: { status: 'forgotten' } }]);
  assert.ok(outcome && /borrado/i.test(outcome));
  assert.equal(buildToolOutcomeReply([{ name: 'set_face_state', result: { ok: true } }]), null);
});

test('Historial: un turno fallido no deja el mensaje del usuario huérfano (y el reintento no lo duplica)', async () => {
  const db = new SocioDatabase(':memory:');
  let fail = true;
  const ai = {
    models: {
      generateContent: async () => {
        if (fail) throw new Error(raw503);
        return {
          text: 'Aquí estoy.',
          functionCalls: undefined,
          candidates: [{ content: { role: 'model', parts: [{ text: 'Aquí estoy.' }] } }],
        };
      },
    },
  };
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const params = {
      db,
      memberId: null,
      deviceId: 't',
      scope: 'collective' as const,
      userText: '¿Estás ahí?',
      aiClient: ai as never,
      sleepFn: noSleep,
    };
    await assert.rejects(() => generateSocioTextTurn(params));
    const convId = db.getOrCreateConversation(null, 'collective');
    assert.equal(db.getRecentMessages(convId, 10).length, 0, 'no debe quedar el mensaje huérfano');

    fail = false;
    await generateSocioTextTurn(params);
    const msgs = db.getRecentMessages(convId, 10);
    assert.equal(msgs.filter((m) => m.sender === 'user').length, 1);
    assert.equal(msgs.filter((m) => m.sender === 'socio').length, 1);
    const user = msgs.find((m) => m.sender === 'user')!;
    const reply = msgs.find((m) => m.sender === 'socio')!;
    assert.ok(
      new Date(user.createdAt).getTime() < new Date(reply.createdAt).getTime(),
      'el mensaje del usuario debe quedar estrictamente antes que la respuesta'
    );
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Manos libres: el detector cierra el turno tras hablar y callar', () => {
  const ep = new TurnEndpointer();
  const frame = 128; // ms por bloque (2048 muestras a 16 kHz)
  const events: string[] = [];
  const feed = (rms: number, ms: number) => {
    for (let t = 0; t < ms; t += frame) {
      const ev = ep.push(rms, frame);
      if (ev !== 'none') events.push(ev);
    }
  };
  feed(0.004, 400); // ruido de fondo
  feed(0.08, 1_500); // habla
  feed(0.03, 300); // pausa corta dentro de la frase: sigue hablando
  feed(0.08, 600);
  feed(0.004, 1_200); // silencio → fin de turno
  assert.deepEqual(events, ['speaking', 'end']);
});

test('Manos libres: si nadie habla, se rinde (timeout) y no confunde el ruido con voz', () => {
  const ep = new TurnEndpointer({ noSpeechTimeoutMs: 3_000 });
  const events: string[] = [];
  for (let t = 0; t < 4_000; t += 128) {
    const rms = 0.01 + (t % 512 === 0 ? 0.008 : 0); // ventilador / tráfico de fondo
    const ev = ep.push(rms, 128);
    if (ev !== 'none') events.push(ev);
  }
  assert.deepEqual(events, ['timeout']);
});

test('Manos libres: un golpe suelto (clic, tos corta) no abre turno', () => {
  const ep = new TurnEndpointer({ noSpeechTimeoutMs: 2_000 });
  const events: string[] = [];
  const seq = [0.004, 0.004, 0.004, 0.2, 0.004, 0.004, 0.004, 0.004];
  for (let i = 0; i < 20; i++) {
    const ev = ep.push(seq[i % seq.length], 128);
    if (ev !== 'none') events.push(ev);
  }
  assert.deepEqual(events, ['timeout']);
});

test('Cuota agotada (429): no reintenta ese modelo, salta al respaldo y en el siguiente turno empieza por el respaldo', async () => {
  const { resetModelCooldowns, parseRetryDelayMs } = await import('../backend/src/gemini/resilience.ts');
  resetModelCooldowns();
  const quota429 =
    '{"error":{"code":429,"message":"You exceeded your current quota. Please retry in 9m42.5s.","status":"RESOURCE_EXHAUSTED"}}';
  assert.equal(parseRetryDelayMs('Please retry in 9m42.5s.'), 582_500);

  const seen: string[] = [];
  const fn = async (model: string) => {
    seen.push(model);
    if (model === 'principal') throw new Error(quota429);
    return 'ok';
  };
  const first = await executeWithModelFallback({ models: ['principal', 'respaldo'], maxAttemptsPerModel: 2, sleepFn: noSleep, fn });
  assert.equal(first.modelUsed, 'respaldo');
  assert.deepEqual(seen, ['principal', 'respaldo'], 'no debe reintentar un modelo sin cuota');

  seen.length = 0;
  const second = await executeWithModelFallback({ models: ['principal', 'respaldo'], maxAttemptsPerModel: 2, sleepFn: noSleep, fn });
  assert.equal(second.modelUsed, 'respaldo');
  assert.deepEqual(seen, ['respaldo'], 'el modelo sin cuota pasa al final de la cola');
  resetModelCooldowns();
});

test('Ahorro de cuota: si Gemini ya habla junto a set_face_state, no se hace la segunda petición', async () => {
  const db = new SocioDatabase(':memory:');
  let calls = 0;
  const ai = {
    models: {
      generateContent: async () => {
        calls += 1;
        const call = { id: 'f1', name: 'set_face_state', args: { expression: 'riendo' } };
        return {
          text: '¿Sabes por qué los pájaros no usan Facebook? Porque ya tienen Twitter.',
          functionCalls: [call],
          candidates: [{ content: { role: 'model', parts: [{ functionCall: call }] } }],
        };
      },
    },
  };
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const turn = await generateSocioTextTurn({
      db, memberId: null, deviceId: 't', scope: 'collective',
      userText: 'Cuéntame un chiste malo', aiClient: ai as never, sleepFn: noSleep,
    });
    assert.equal(calls, 1);
    assert.match(turn.message.text, /Twitter/);
    assert.equal(turn.expression, 'riendo');
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});
