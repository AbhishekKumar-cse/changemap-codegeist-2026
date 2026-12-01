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

  return {
    port,
    host: env.HOST?.trim() || '0.0.0.0',
    forgeAppId,
    databaseUrl,
    kafkaBrokers,
    kafkaTopic: env.KAFKA_TOPIC?.trim() || 'changemap.inventory.events',
    kafkaGroupId: env.KAFKA_GROUP_ID?.trim() || 'changemap-ingest-consumer',
    redisUrl,
    ttlSeconds,
  };
}
