import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInventoryCsv } from '../src/index.js';

test('imports quoted lots and validates each row', () => {
  const csv = [
    'part,revision,lot,site,quantity,disposition',
    'SENSOR-42,A,"LOT,001",Pune,12,available',
    'SENSOR-42,A,LOT-002,Chennai,-1,available',
    'SENSOR-42,A,"LOT,001",Pune,3,quarantined',
  ].join('\r\n');
  const result = parseInventoryCsv(csv);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].lot, 'LOT,001');
  assert.equal(result.records[0].quantity, 12);
  assert.match(result.errors[0], /quantity/);
  assert.match(result.errors[1], /duplicate lot/);
});

test('rejects a missing column and malformed quotes', () => {
  assert.deepEqual(parseInventoryCsv('part,lot\nP-1,L-1').records, []);
  assert.match(parseInventoryCsv('part,lot\nP-1,L-1').errors[0], /Missing columns/);
  assert.throws(() => parseInventoryCsv('part,revision,lot,site,quantity,disposition\nP,A,"L-1,X,1,available'), /Unclosed/);
});
