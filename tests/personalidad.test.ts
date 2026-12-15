import assert from 'node:assert/strict';
import test from 'node:test';
import { detectIntent } from '../shared/intentRouter.ts';
import { computeMood, describeMoodForPrompt } from '../backend/src/personality/moodEngine.ts';
import { buildSocioSystemInstruction } from '../backend/src/personality/masterPrompt.ts';
import type { ChatMessageItem, PersonalityConfigState } from '../shared/types.ts';

test('detectIntent clasifica los casos típicos del grupo', () => {
  const cases: Array<[string, string]> = [
    ['Eres un inútil, Socio', 'insulto'],
    ['Cállate ya, pesado', 'insulto'],
    ['Estoy fatal, me han despedido', 'momento_jodido'],
    ['Échate un cigarro', 'orden_accion'],
    ['Acuérdate de que Juan odia el cilantro', 'memoria'],
    ['No te vas a creer lo que me ha pasado', 'anecdota'],
    ['¿Cuánto mide la Torre Eiffel?', 'pregunta'],
    ['jajaja eres un crack', 'piropo'],
    ['Buenas, ¿qué pasa?', 'saludo'],
    ['Me piro, hasta mañana', 'despedida'],
    ['Pues nada, aquí con el café', 'charla'],
  ];
  for (const [text, expected] of cases) {
    assert.equal(detectIntent(text).intent, expected, text);
  }
});

test('el momento jodido manda sobre el insulto y la cara se pone empática', () => {
  const r = detectIntent('Estoy fatal, soy un inútil');
  assert.equal(r.intent, 'momento_jodido');
  assert.equal(r.anticipation.expression, 'empatico');
  assert.equal(r.anticipation.register, 'serio');
});

const msg = (text: string, minutesAgo: number, now: Date, sender: 'user' | 'socio' = 'user'): ChatMessageItem => ({
  id: Math.random().toString(36),
  conversationId: 'c',
  memberId: null,
  sender,
  text,
  createdAt: new Date(now.getTime() - minutesAgo * 60000).toISOString(),
});

test('computeMood: insultos recientes le dejan picado y se le pasa con el tiempo', () => {
  const now = new Date('2026-12-15T18:00:00');
  const recent = computeMood([msg('eres un inútil', 5, now), msg('cállate, pesado', 3, now)], now);
  assert.equal(recent.label, 'picado');
  const old = computeMood([msg('eres un inútil', 60 * 12, now)], now);
  assert.notEqual(old.label, 'picado');
});

test('computeMood: risas le ponen pletórico; madrugada le cansa; ausencia le aburre', () => {
  const now = new Date('2026-12-15T18:00:00');
  assert.equal(computeMood([msg('jajaja crack', 2, now), msg('me parto', 1, now)], now).label, 'pletorico');
  const late = new Date('2026-12-15T04:00:00');
  assert.equal(computeMood([msg('hola', 1, late)], late).label, 'cansado');
  assert.equal(computeMood([msg('hola', 60 * 30, now)], now).label, 'aburrido');
  assert.match(describeMoodForPrompt(computeMood([], now)), /primera vez/);
});

test('el prompt incluye el oficio de humor, la regla de insultos y el bloque del turno', () => {
  const personality: PersonalityConfigState = {
    id: 'p', version: '1', humorLevel: 8, sarcasmLevel: 7, initiativeLevel: 7,
    regionTone: '', allowDigitalProps: true, customNotes: '', updatedAt: '',
  };
  const prompt = buildSocioSystemInstruction({
    personality, activeMember: null, allMembers: [], retrievedMemories: [], channel: 'web',
    moodLine: 'Sigues un poco picado.', turnHint: 'Te están faltando.',
  });
  assert.match(prompt, /CÓMO TENER GRACIA DE VERDAD/);
  assert.match(prompt, /SI TE FALTAN AL RESPETO/);
  assert.match(prompt, /ESTADO DE ÁNIMO DE SOCIO AHORA: Sigues un poco picado\./);
  assert.match(prompt, /LECTURA RÁPIDA DE ESTE TURNO: Te están faltando\./);
  assert.doesNotMatch(prompt, /máximo ~35 palabras/);
});
