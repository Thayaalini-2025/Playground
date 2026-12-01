import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

test('health endpoint', async () => {
  const s = createApp().listen(0);
  const r = await fetch(`http://localhost:${s.address().port}/api/health`);
  assert.deepEqual(await r.json(), { ok: true });
  s.close();
});
