import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimit } from '../server/ratelimit.mjs';

test('ratelimit: allows up to maxPerWindow, then blocks within the same window', () => {
  let now = 0;
  const rl = createRateLimit({ maxPerWindow: 3, windowMs: 60_000, clock: { now: () => now } });
  assert.equal(rl.check('1.1.1.1'), true);
  assert.equal(rl.check('1.1.1.1'), true);
  assert.equal(rl.check('1.1.1.1'), true);
  assert.equal(rl.check('1.1.1.1'), false);
});

test('ratelimit: resets after window elapses', () => {
  let now = 0;
  const rl = createRateLimit({ maxPerWindow: 1, windowMs: 1000, clock: { now: () => now } });
  assert.equal(rl.check('1.1.1.1'), true);
  assert.equal(rl.check('1.1.1.1'), false);
  now = 1500;
  assert.equal(rl.check('1.1.1.1'), true);
});

test('ratelimit: tracks IPs independently', () => {
  const rl = createRateLimit({ maxPerWindow: 1, windowMs: 60_000 });
  assert.equal(rl.check('1.1.1.1'), true);
  assert.equal(rl.check('2.2.2.2'), true);
  assert.equal(rl.check('1.1.1.1'), false);
});
