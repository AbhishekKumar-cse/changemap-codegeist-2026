export function inventoryCacheKey(installationId, part) {
  return `inv:${installationId}:${part}`;
}

export function createInventoryCache({ redis, ttlSeconds = 30 }) {
  async function get(installationId, part) {
    try {
      const raw = await redis.get(inventoryCacheKey(installationId, part));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function set(installationId, part, lots) {
    try {
      await redis.set(
        inventoryCacheKey(installationId, part),
        JSON.stringify(lots),
        'EX',
        ttlSeconds,
      );
    } catch {
      // Cache writes are best-effort; Postgres remains the source of truth.
    }
  }

  async function invalidate(installationId, part) {
    try {
      await redis.del(inventoryCacheKey(installationId, part));
    } catch {
      // Ignore transient cache invalidation failures; TTL bounds staleness.
    }
  }

  return { get, set, invalidate };
}
