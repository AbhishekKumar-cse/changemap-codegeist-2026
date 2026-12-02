const SASL_MECHANISMS = new Set(['plain', 'scram-sha-256', 'scram-sha-512']);

export function buildKafkaClientOptions(env = process.env, { clientId = 'changemap-ingest', brokers } = {}) {
  const kafkaBrokers = brokers ?? (env.KAFKA_BROKERS ?? '')
    .split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);

  const sslEnabled = env.KAFKA_SSL === 'true' || env.KAFKA_SSL === '1';
  const mechanism = env.KAFKA_SASL_MECHANISM?.trim().toLowerCase() || '';
  const username = env.KAFKA_SASL_USERNAME?.trim() || '';
  const password = env.KAFKA_SASL_PASSWORD || '';

  let sasl;
  if (mechanism || username || password) {
    if (!SASL_MECHANISMS.has(mechanism)) {
      throw new Error('KAFKA_SASL_MECHANISM must be one of plain, scram-sha-256, scram-sha-512');
    }
    if (!username || !password) {
      throw new Error('KAFKA_SASL_USERNAME and KAFKA_SASL_PASSWORD are required when SASL is enabled');
    }
    sasl = { mechanism, username, password };
  }

  return {
    clientId,
    brokers: kafkaBrokers,
    ...(sslEnabled ? { ssl: true } : {}),
    ...(sasl ? { sasl } : {}),
  };
}

export function loadConfig(env = process.env) {
  const forgeAppId = env.FORGE_APP_ID?.trim();
  if (!forgeAppId?.startsWith('ari:cloud:ecosystem::app/')) {
    throw new Error('FORGE_APP_ID must be a registered Forge app ARI');
  }
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }
  const kafkaBrokers = (env.KAFKA_BROKERS ?? '')
    .split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);
  if (kafkaBrokers.length === 0) {
    throw new Error('KAFKA_BROKERS must include at least one broker');
  }
  const redisUrl = env.REDIS_URL?.trim();
  if (!redisUrl) {
    throw new Error('REDIS_URL is required');
  }
  const port = Number.parseInt(env.PORT ?? '3001', 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('PORT must be a valid TCP port');
  }
  const ttlSeconds = Number.parseInt(env.INVENTORY_CACHE_TTL_SECONDS ?? '30', 10);
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error('INVENTORY_CACHE_TTL_SECONDS must be a positive integer');
  }

  const kafkaClient = buildKafkaClientOptions(env, { clientId: 'changemap-ingest', brokers: kafkaBrokers });

  return {
    port,
    host: env.HOST?.trim() || '0.0.0.0',
    forgeAppId,
    databaseUrl,
    kafkaBrokers,
    kafkaClient,
    kafkaTopic: env.KAFKA_TOPIC?.trim() || 'changemap.inventory.events',
    kafkaGroupId: env.KAFKA_GROUP_ID?.trim() || 'changemap-ingest-consumer',
    redisUrl,
    ttlSeconds,
  };
}
