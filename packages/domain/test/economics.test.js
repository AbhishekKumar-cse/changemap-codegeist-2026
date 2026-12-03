import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCutoverEconomics, parseInventoryCsv, validateInventoryEvent } from '../src/index.js';

test('parses optional unitCost and dailyBurnRate columns in CSV and inventory events', () => {
  const csv = [
    'part,revision,lot,site,quantity,disposition,unitCost,dailyBurnRate',
    'SNS-400,A,LOT-101,Plant-1,12,available,48.5,2.5',
    'SNS-400,B,LOT-102,Plant-2,50,available,52,0',
  ].join('\n');

  const parsed = parseInventoryCsv(csv);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.records[0].unitCost, 48.5);
  assert.equal(parsed.records[0].dailyBurnRate, 2.5);

  const evt = validateInventoryEvent({
    eventId: 'e-cost-1',
    part: 'SNS-400',
    lot: 'LOT-101',
    revision: 'A',
    site: 'Plant-1',
    quantity: 10,
    disposition: 'available',
    unitCost: 45,
    dailyBurnRate: 1.5,
    version: 1,
  });
  assert.equal(evt.unitCost, 45);
  assert.equal(evt.dailyBurnRate, 1.5);
});

test('computes scrap exposure and required burn-down rate against effectiveDate', () => {
  const econ = computeCutoverEconomics({
    change: { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-10', sites: ['Plant-1'] },
    lots: [
      { part: 'SNS-400', lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 20, disposition: 'available', unitCost: 50, dailyBurnRate: 2.5 },
      { part: 'SNS-400', lot: 'LOT-102', revision: 'B', site: 'Plant-1', quantity: 100, disposition: 'available', unitCost: 60, dailyBurnRate: 0 },
    ],
    now: new Date('2026-12-02T10:00:00Z'),
  });

  assert.equal(econ.oldUnitsAtRisk, 20);
  assert.equal(econ.scrapExposureUsd, 1000);
  assert.equal(econ.totalDailyBurnRate, 2.5);
  assert.equal(econ.daysUntilEffective, 8);
  assert.equal(econ.requiredDailyBurn, 2.5);
  assert.equal(econ.onTrack, true);
});
