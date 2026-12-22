import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';

test('serves ChangeMap UI at / while keeping /v1/inventory FIT-protected and /health public', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'changemap-ui-'));
  await fs.mkdir(path.join(tmpDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(tmpDir, 'index.html'), '<!doctype html><html><body>ChangeMap UI</body></html>');
  await fs.writeFile(path.join(tmpDir, 'assets', 'app.js'), 'console.log("ok");');

  const app = createApp({
    verifyFit: async () => { throw new Error('Invalid'); },
    inventory: { async list() { return []; }, async importSnapshot() { return {}; } },
    publisher: { async publish() {} },
    staticDir: tmpDir,
  });

  try {
    const rootRes = await app.inject({ method: 'GET', url: '/' });
    assert.equal(rootRes.statusCode, 200);
    assert.match(rootRes.headers['content-type'], /text\/html/);
    assert.match(rootRes.body, /ChangeMap UI/);

    const assetRes = await app.inject({ method: 'GET', url: '/assets/app.js' });
    assert.equal(assetRes.statusCode, 200);
    assert.match(assetRes.headers['content-type'], /application\/javascript/);

    const apiRes = await app.inject({ method: 'GET', url: '/v1/inventory?part=SNS-400' });
    assert.equal(apiRes.statusCode, 401);

    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
  } finally {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
