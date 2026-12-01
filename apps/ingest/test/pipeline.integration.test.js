import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import Redis from 'ioredis';
import { Kafka, logLevel } from 'kafkajs';
import { createApp } from '../src/app.js';
import { createInventoryCache, inventoryCacheKey } from '../src/cache.js';
import { createInventoryStore, migrateDatabase } from '../src/db.js';
import { createKafkaPipeline } from '../src/kafka.js';

const runIntegration = process.env.RUN_INTEGRATION === '1';

test('real Postgres, Kafka, and Redis pipeline handles import, event projection, replay, tenant isolation, and Redis flush', { skip: !runIntegration }, async () => {
  const databaseUrl = process.env.DATABASE_URL ?? 'postgres://changemap:changemap@localhost:5434/changemap';
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const kafkaBrokers = (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(',');
  const topic = `changemap.inventory.test.${Date.now()}`;
  const groupId = `changemap-test-${Date.now()}`;

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const redis = new Redis(redisUrl);
  const kafka = new Kafka({ clientId: 'changemap-test', brokers: kafkaBrokers, logLevel: logLevel.NOTHING });

  await migrateDatabase(pool);
  await pool.query('TRUNCATE inventory_lots, inventory_events, import_snapshots');
  await redis.flushall();

  const cache = createInventoryCache({ redis, ttlSeconds: 30 });
  const inventory = createInventoryStore({ pool, cache });
  const pipeline = createKafkaPipeline({
    kafka,
    topic,
    groupId,
    onEvent: (installationId, event) => inventory.applyEvent(installationId, event),
  });

  await pipeline.start();

  const verifyFit = async (token) => ({ installationId: token });
  const app = createApp({ verifyFit, inventory, publisher: pipeline });

  try {
    const csv = 'part,revision,lot,site,quantity,disposition\nSNS-400,A,LOT-1,Plant-1,12,available\n';
    const importRes = await app.inject({
      method: 'POST',
      url: '/v1/inventory/import',
      headers: { authorization: 'Bearer inst-alpha' },
      payload: { csv },
    });
    assert.equal(importRes.statusCode, 201);

    const betaRes = await app.inject({
      method: 'GET',
      url: '/v1/inventory?part=SNS-400',
      headers: { authorization: 'Bearer inst-beta' },
    });
    assert.equal(betaRes.statusCode, 200);
    assert.deepEqual(betaRes.json().lots, []);

    const alphaInitial = await app.inject({
      method: 'GET',
      url: '/v1/inventory?part=SNS-400',
      headers: { authorization: 'Bearer inst-alpha' },
    });
    assert.equal(alphaInitial.statusCode, 200);
    assert.equal(alphaInitial.json().lots[0].disposition, 'available');
    assert.ok(await redis.get(inventoryCacheKey('inst-alpha', 'SNS-400')));

    const startedAt = Date.now();
    const eventPayload = {
      eventId: `evt-${Date.now()}`,
      part: 'SNS-400',
      lot: 'LOT-1',
      revision: 'A',
      site: 'Plant-1',
      quantity: 12,
      disposition: 'quarantined',
      version: 1,
    };
    const eventRes = await app.inject({
      method: 'POST',
      url: '/v1/inventory/events',
      headers: { authorization: 'Bearer inst-alpha' },
      payload: eventPayload,
    });
    assert.equal(eventRes.statusCode, 202);

    let updatedLots = [];
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const check = await app.inject({
        method: 'GET',
        url: '/v1/inventory?part=SNS-400',
        headers: { authorization: 'Bearer inst-alpha' },
      });
      updatedLots = check.json().lots;
      if (updatedLots[0]?.version === 1 && updatedLots[0]?.disposition === 'quarantined') {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const latencyMs = Date.now() - startedAt;
    assert.equal(updatedLots[0]?.version, 1);
    assert.equal(updatedLots[0]?.disposition, 'quarantined');
    console.log(`Observed Kafka event-to-projection latency: ${latencyMs}ms`);

    const replay = await inventory.applyEvent('inst-alpha', eventPayload);
    assert.equal(replay.status, 'duplicate');

    await redis.flushall();
    const afterFlush = await app.inject({
      method: 'GET',
      url: '/v1/inventory?part=SNS-400',
      headers: { authorization: 'Bearer inst-alpha' },
    });
    assert.equal(afterFlush.statusCode, 200);
    assert.equal(afterFlush.json().lots[0].disposition, 'quarantined');
    assert.equal(afterFlush.json().lots[0].version, 1);
  } finally {
    await app.close();
    await pipeline.stop();
    await redis.quit();
    await pool.end();
  }
});
