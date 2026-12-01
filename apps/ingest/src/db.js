import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function migrateDatabase(pool) {
  const sql = await readFile(join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

export function createInventoryStore({ pool, cache = null }) {
  async function list(installationId, part) {
    if (cache) {
      const cached = await cache.get(installationId, part);
      if (cached) return cached;
    }

    const { rows } = await pool.query(
      `SELECT part, revision, lot, site, quantity, disposition, version, updated_at AS "updatedAt"
       FROM inventory_lots
       WHERE installation_id = $1 AND part = $2
       ORDER BY lot ASC`,
      [installationId, part],
    );

    if (cache) {
      await cache.set(installationId, part, rows);
    }
    return rows;
  }

  async function importSnapshot(installationId, records) {
    const client = await pool.connect();
    const parts = [...new Set(records.map((record) => record.part))];
    try {
      await client.query('BEGIN');
      if (parts.length > 0) {
        await client.query(
          `DELETE FROM inventory_lots
           WHERE installation_id = $1 AND part = ANY($2::text[])`,
          [installationId, parts],
        );
      }

      for (const record of records) {
        await client.query(
          `INSERT INTO inventory_lots (
             installation_id, part, lot, revision, site, quantity, disposition, version, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, NOW())`,
          [
            installationId,
            record.part,
            record.lot,
            record.revision,
            record.site,
            record.quantity,
            record.disposition,
          ],
        );
      }

      await client.query(
        `INSERT INTO import_snapshots (installation_id, record_count)
         VALUES ($1, $2)`,
        [installationId, records.length],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    if (cache) {
      await Promise.all(parts.map((part) => cache.invalidate(installationId, part)));
    }

    return { imported: records.length, parts };
  }

  async function applyEvent(installationId, event) {
    const client = await pool.connect();
    let outcome;
    let current = null;

    try {
      await client.query('BEGIN');
      const seen = await client.query(
        `SELECT outcome FROM inventory_events
         WHERE installation_id = $1 AND event_id = $2`,
        [installationId, event.eventId],
      );
      if (seen.rowCount > 0) {
        await client.query('COMMIT');
        return { status: 'duplicate', lot: null };
      }

      const existing = await client.query(
        `SELECT part, lot, revision, site, quantity, disposition, version
         FROM inventory_lots
         WHERE installation_id = $1 AND part = $2 AND lot = $3
         FOR UPDATE`,
        [installationId, event.part, event.lot],
      );
      current = existing.rows[0] ?? null;
      const expectedVersion = current ? current.version + 1 : 1;

      if (event.version < expectedVersion) {
        outcome = 'stale';
      } else if (event.version > expectedVersion) {
        outcome = 'gap';
      } else {
        outcome = 'applied';
        await client.query(
          `INSERT INTO inventory_lots (
             installation_id, part, lot, revision, site, quantity, disposition, version, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
           ON CONFLICT (installation_id, part, lot)
           DO UPDATE SET
             revision = EXCLUDED.revision,
             site = EXCLUDED.site,
             quantity = EXCLUDED.quantity,
             disposition = EXCLUDED.disposition,
             version = EXCLUDED.version,
             updated_at = NOW()`,
          [
            installationId,
            event.part,
            event.lot,
            event.revision,
            event.site,
            event.quantity,
            event.disposition,
            event.version,
          ],
        );
      }

      await client.query(
        `INSERT INTO inventory_events (
           installation_id, event_id, part, lot, revision, site, quantity, disposition, version, outcome
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (installation_id, event_id) DO NOTHING`,
        [
          installationId,
          event.eventId,
          event.part,
          event.lot,
          event.revision,
          event.site,
          event.quantity,
          event.disposition,
          event.version,
          outcome,
        ],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    if (outcome === 'applied' && cache) {
      await cache.invalidate(installationId, event.part);
    }

    return {
      status: outcome,
      lot: outcome === 'applied' ? { ...event } : current,
    };
  }

  return {
    list,
    importSnapshot,
    applyEvent,
  };
}
