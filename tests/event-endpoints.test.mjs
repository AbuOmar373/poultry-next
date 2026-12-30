import assert from 'node:assert/strict';
import test from 'node:test';
import { TYPES, FarmError } from '../lib/engine.mjs';
import { resolveRoute } from '../backend/dist/common/in-process.js';
import endpoints from './fixtures/event-routes.json' with { type: 'json' };

// Stop just before domain validation. This isolates the mapping from HTTP
// contracts to the movement passed to the real transaction-bound store.
test('كل نوع حركة يصل للخدمة نفسها من المسار المباشر ومسار event', async () => {
  const { run: legacy } = await resolveRoute(false, 'POST event');
  assert.deepEqual(Object.keys(endpoints).sort(), Object.keys(TYPES).sort());
  const writes = [];
  const ctx = {
    mode: 'live', lang: 'ar', u: { username: 'first', role: 'owner' },
    json: (result, status) => ({ result, status }),
    store: {
      saveEvent: async (...args) => {
        writes.push(args);
        return { ref: args[1].ref, alreadySaved: false };
      },
    },
  };
  for (const [type, path] of Object.entries(endpoints)) {
    const { run, dataset, translatedInput, anonymous } = await resolveRoute(false, 'POST ' + path);
    assert.ok(dataset && translatedInput && !anonymous);
    const body = { date: '2026-06-01', ref: type + '-001' };
    const event = { ...body, type };
    const direct = await run({ ...ctx, body });
    const original = await legacy({ ...ctx, body: { event } });
    assert.deepEqual(direct, { result: { ref: body.ref, alreadySaved: false }, status: 201 });
    assert.deepEqual(original, direct);
    const expected = ['live', event, 'first', 'ar'];
    assert.deepEqual(writes.splice(0), [expected, expected], type);
    await assert.rejects(async () => run({ ...ctx, body: { ...body, type: 'other' } }), FarmError);
    const worker = { ...ctx, u: { username: 'second', role: 'worker' } };
    const financial = { ...body, center: 'C1' };
    await assert.rejects(async () => run({ ...worker, body: financial }), /صلاحية/);
    await assert.rejects(async () => legacy({ ...worker, body: { event: { ...financial, type } } }), /صلاحية/);
    assert.equal(writes.length, 0);
  }
});
