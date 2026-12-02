import assert from 'node:assert/strict';
import test from 'node:test';
import { detectPortfolioConflicts } from '../src/portfolio-conflicts.js';

const base = {
  issueKey: 'PLAT-1', part: 'SNS-400', fromRevision: 'A', toRevision: 'B',
  effectiveDate: '2026-12-20', sites: ['Plant-1', 'Plant-2'], verdict: 'blocked',
};

test('finds cross-change revision collisions and overlapping rollouts without declaring release blocked', () => {
  const alerts = detectPortfolioConflicts([
    base,
    { ...base, issueKey: 'PLAT-2', fromRevision: 'B', toRevision: 'C', sites: ['plant-1'], verdict: 'review-in-progress' },
    { ...base, issueKey: 'PLAT-3', fromRevision: 'B', toRevision: 'D', effectiveDate: '2026-12-27', sites: ['Plant-2'] },
  ]);

  assert.equal(alerts.length, 2);
  assert.deepEqual(alerts[0].changes.map((item) => item.issueKey), ['PLAT-1', 'PLAT-2']);
  assert.equal(alerts[0].kind, 'revision-collision');
  assert.equal(alerts[0].severity, 'high');
  assert.deepEqual(alerts[0].sites, ['Plant-1']);
  assert.equal(alerts[1].kind, 'rollout-overlap');
  assert.equal(alerts[1].daysApart, 7);
});

test('distinguishes duplicate rollout and ignores unrelated sites, parts, and distant dates', () => {
  const alerts = detectPortfolioConflicts([
    base,
    { ...base, issueKey: 'PLAT-2', sites: ['Plant-2'] },
    { ...base, issueKey: 'PLAT-3', toRevision: 'C', sites: ['Plant-3'] },
    { ...base, issueKey: 'PLAT-4', part: 'VLV-210', toRevision: 'C' },
    { ...base, issueKey: 'PLAT-5', toRevision: 'C', effectiveDate: '2027-01-20' },
    { ...base, issueKey: 'PLAT-6', toRevision: 'C', effectiveDate: '2026-13-20' },
  ]);

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'duplicate-rollout');
  assert.deepEqual(alerts[0].changes.map((item) => item.issueKey), ['PLAT-1', 'PLAT-2']);
});
