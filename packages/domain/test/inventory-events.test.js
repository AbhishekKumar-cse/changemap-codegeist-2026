import test from 'node:test';
import assert from 'node:assert/strict';
import { applyInventoryEvent } from '../src/index.js';

const first = {
  eventId: 'event-1',
  part: 'SENSOR-42',
  lot: 'LOT-1',
  revision: 'A',
  site: 'Pune',
  quantity: 12,
  disposition: 'available',
  version: 1,
};

test('applies an event once and protects the lot version', () => {
  const initial = { lots: {}, appliedIds: [] };
  const applied = applyInventoryEvent(initial, first);
  assert.equal(applied.result, 'applied');
  assert.equal(applyInventoryEvent(applied.projection, first).result, 'duplicate');
  assert.equal(applyInventoryEvent(applied.projection, { ...first, eventId: 'event-3', version: 3 }).result, 'gap');
  assert.equal(applyInventoryEvent(applied.projection, { ...first, eventId: 'event-0' }).result, 'stale');

  const second = applyInventoryEvent(applied.projection, { ...first, eventId: 'event-2', version: 2, disposition: 'quarantined' });
  assert.equal(second.result, 'applied');
  assert.equal(second.projection.lots['SENSOR-42\u0000LOT-1'].disposition, 'quarantined');
  assert.equal(initial.lots['SENSOR-42\u0000LOT-1'], undefined);
});

test('rejects invalid inventory events', () => {
  assert.throws(() => applyInventoryEvent({ lots: {} }, { ...first, quantity: -2 }), /quantity/);
  assert.throws(() => applyInventoryEvent({ lots: {} }, { ...first, eventId: '' }), /eventId/);
});
