import pg from 'pg';
import Redis from 'ioredis';
import { Kafka, logLevel } from 'kafkajs';
import { createApp } from './app.js';
import { createFitVerifier } from './auth.js';
import { createInventoryCache } from './cache.js';
import { loadConfig } from './config.js';
import { createInventoryStore, migrateDatabase } from './db.js';
import { createKafkaPipeline } from './kafka.js';

const config = loadConfig();

const pool = new pg.Pool({ connectionString: config.databaseUrl });
const redis = new Redis(config.redisUrl);
const kafka = new Kafka({
  clientId: 'changemap-ingest',
  brokers: config.kafkaBrokers,
  logLevel: logLevel.WARN,
});

await migrateDatabase(pool);

const cache = createInventoryCache({ redis, ttlSeconds: config.ttlSeconds });
const inventory = createInventoryStore({ pool, cache });
const pipeline = createKafkaPipeline({
  kafka,
  topic: config.kafkaTopic,
  groupId: config.kafkaGroupId,
  onEvent: (installationId, event) => inventory.applyEvent(installationId, event),
});

await pipeline.start();

const app = createApp({
  verifyFit: createFitVerifier({ appId: config.forgeAppId }),
  inventory,
  publisher: pipeline,
  checkReadiness: async () => {
    await pool.query('SELECT 1');
    const pong = await redis.ping();
    if (pong !== 'PONG') throw new Error('Redis ping failed');
    return { postgres: true, redis: true };
  },
  logger: true,
});

async function shutdown() {
  await app.close();
  await pipeline.stop();
  await redis.quit();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.port, host: config.host });
