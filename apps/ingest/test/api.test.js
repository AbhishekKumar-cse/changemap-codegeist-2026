import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

const csv = 'part,revision,lot,site,quantity,disposition\nSENSOR-42,A,LOT-1,Pune,12,available';
const event = {
  eventId: 'event-1', part: 'SENSOR-42', lot: 'LOT-1', revision: 'A',
  site: 'Pune', quantity: 0, disposition: 'consumed', version: 1,
};

function appWithFakes() {
  const calls = [];
  const app = createApp({
    verifyFit: async (token) => {
      if (token !== 'valid') throw new Error('bad token');
      return { installationId: 'installation-1' };
    },
    inventory: {
      list: async (tenant, part) => { calls.push(['list', tenant, part]); return []; },
      importSnapshot: async (tenant, records) => { calls.push(['import', tenant, records]); return { inserted: records.length, skipped: 0 }; },
    },
    publisher: { publish: async (tenant, value) => { calls.push(['publish', tenant, value]); } },
  });
  return { app, calls };
}

test('requires a valid Forge token before reading tenant inventory', async (t) => {
  const { app, calls } = appWithFakes();
  t.after(() => app.close());
  const unauthenticated = await app.inject('/v1/inventory?part=SENSOR-42');
  assert.equal(unauthenticated.statusCode, 401);
  const authorized = await app.inject({ url: '/v1/inventory?part=SENSOR-42', headers: { authorization: 'Bearer valid' } });
  assert.equal(authorized.statusCode, 200);
  assert.deepEqual(calls, [['list', 'installation-1', 'SENSOR-42']]);
});

test('rejects bad CSV and imports a valid baseline for the installation', async (t) => {
  const { app, calls } = appWithFakes();
  t.after(() => app.close());
  const bad = await app.inject({ method: 'POST', url: '/v1/inventory/import', headers: { authorization: 'Bearer valid' }, payload: { csv: 'part,lot\nA,B' } });
  assert.equal(bad.statusCode, 422);
  const good = await app.inject({ method: 'POST', url: '/v1/inventory/import', headers: { authorization: 'Bearer valid' }, payload: { csv } });
  assert.equal(good.statusCode, 201);
  assert.equal(calls[0][0], 'import');
  assert.equal(calls[0][1], 'installation-1');
  assert.equal(calls[0][2][0].quantity, 12);
});

test('publishes only validated events with server-derived tenancy', async (t) => {
  const { app, calls } = appWithFakes();
  t.after(() => app.close());
  const invalid = await app.inject({ method: 'POST', url: '/v1/inventory/events', headers: { authorization: 'Bearer valid' }, payload: { ...event, quantity: -1 } });
  assert.equal(invalid.statusCode, 422);
  const accepted = await app.inject({ method: 'POST', url: '/v1/inventory/events', headers: { authorization: 'Bearer valid' }, payload: { ...event, installationId: 'attacker-selected' } });
  assert.equal(accepted.statusCode, 202);
  assert.equal(calls[0][1], 'installation-1');
  assert.equal(calls[0][2].installationId, undefined);
});
