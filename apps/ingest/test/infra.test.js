import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createInventoryCache, inventoryCacheKey } from '../src/cache.js';
import { loadConfig } from '../src/config.js';

test('loadConfig validates required environment variables', () => {
  assert.throws(() => loadConfig({}), /FORGE_APP_ID/);

  const config = loadConfig({
    FORGE_APP_ID: 'ari:cloud:ecosystem::app/57c30b2b-deb0-4ca8-a093-295419f78556',
    DATABASE_URL: 'postgres://changemap:changemap@localhost:5432/changemap',
    KAFKA_BROKERS: 'localhost:9092',
    REDIS_URL: 'redis://localhost:6379',
  });

  assert.equal(config.port, 3001);
  assert.deepEqual(config.kafkaBrokers, ['localhost:9092']);
  assert.equal(config.ttlSeconds, 30);
});

test('inventory cache fails open if Redis errors or is flushed', async () => {
  const store = new Map();
  const fakeRedis = {
    async get(key) { return store.get(key) ?? null; },
    async set(key, value) { store.set(key, value); },
    async del(key) { store.delete(key); },
  };

  const cache = createInventoryCache({ redis: fakeRedis, ttlSeconds: 30 });
  const key = inventoryCacheKey('inst-1', 'SNS-400');
  assert.equal(key, 'inv:inst-1:SNS-400');

  await cache.set('inst-1', 'SNS-400', [{ lot: 'L1', quantity: 5 }]);
  assert.deepEqual(await cache.get('inst-1', 'SNS-400'), [{ lot: 'L1', quantity: 5 }]);

  store.clear();
  assert.equal(await cache.get('inst-1', 'SNS-400'), null);

  const failingCache = createInventoryCache({
    redis: {
      async get() { throw new Error('Redis down'); },
      async set() { throw new Error('Redis down'); },
      async del() { throw new Error('Redis down'); },
    },
  });
  assert.equal(await failingCache.get('inst-1', 'SNS-400'), null);
  await failingCache.set('inst-1', 'SNS-400', []);
  await failingCache.invalidate('inst-1', 'SNS-400');
});

test('/ready returns 200 when dependencies pass and 503 when degraded', async () => {
  let healthy = true;
  const app = createApp({
    verifyFit: async () => ({ installationId: 'inst-1' }),
    inventory: { list: async () => [], importSnapshot: async () => ({}) },
    publisher: { publish: async () => {} },
    checkReadiness: async () => {
      if (!healthy) throw new Error('Postgres unavailable');
      return { postgres: true, redis: true };
    },
  });

  const okRes = await app.inject({ method: 'GET', url: '/ready' });
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.json().postgres, true);

  healthy = false;
  const errRes = await app.inject({ method: 'GET', url: '/ready' });
  assert.equal(errRes.statusCode, 503);
  assert.equal(errRes.json().status, 'not-ready');
});
