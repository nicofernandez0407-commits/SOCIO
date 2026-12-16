import assert from 'node:assert/strict';
import test from 'node:test';
import { SmokingSequenceManager } from '../src/engine/smoking/SmokingSequenceManager.ts';
import { DEFAULT_SMOKING_CONFIG } from '../shared/types.ts';

test('cigarette withdraws even when the interrupt guard fires every frame', () => {
  const m = new SmokingSequenceManager();
  m.startSequence(DEFAULT_SMOKING_CONFIG);
  let f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
  // run until the natural withdrawal starts
  for (let i = 0; i < 60 * 60 && f.phase !== 'DISAPPEARING'; i++) {
    f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
  }
  assert.equal(f.phase, 'DISAPPEARING');
  let frames = 0;
  while (f.phase !== 'RESTING' && frames < 120) {
    m.interruptImmediately(); // what FaceAnimationEngine does while an event/speech guard holds
    f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
    frames++;
  }
  assert.equal(f.phase, 'RESTING', 'cigarette got stuck half-way out');
  assert.ok(frames <= 20, `withdrawal took ${frames} frames`);
});

test('interrupting mid-withdrawal never slides the cigarette back in', () => {
  const m = new SmokingSequenceManager();
  m.startSequence(DEFAULT_SMOKING_CONFIG);
  let f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
  for (let i = 0; i < 60 * 60 && f.phase !== 'DISAPPEARING'; i++) f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
  for (let i = 0; i < 20; i++) f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
  const before = f.slideProgress;
  m.interruptImmediately();
  f = m.step(1 / 60, { x: 240, y: 310 }, DEFAULT_SMOKING_CONFIG, 0);
  assert.ok(f.slideProgress <= before + 1e-6, `slide went from ${before} to ${f.slideProgress}`);
});
