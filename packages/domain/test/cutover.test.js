import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCutover } from '../src/index.js';

const change = {
  part: 'SENSOR-42',
  fromRevision: 'A',
  toRevision: 'B',
  effectiveDate: '2026-12-15',
  sites: ['Pune'],
};

const evidence = {
  lots: [{ part: 'SENSOR-42', lot: 'LOT-1', revision: 'A', site: 'Pune', quantity: 12, disposition: 'available', version: 1 }],
  issues: [{ key: 'MFG-12', resolved: false, url: 'https://example.atlassian.net/browse/MFG-12' }],
  documents: [{ id: 'page-1', title: 'Test instruction', reviewedRevision: 'A', updatedAt: '2026-11-20' }],
};

test('explains blockers and document reviews with source evidence', () => {
  const result = evaluateCutover(change, evidence);
  assert.equal(result.verdict, 'blocked');
  assert.deepEqual(result.findings.map((finding) => finding.type), ['old-revision-stock', 'open-work', 'document-review']);
  assert.deepEqual(result.reviews.map((review) => review.status), ['missing', 'missing', 'missing']);
});

test('inventory changes invalidate only the production sign-off', () => {
  const initial = evaluateCutover(change, evidence);
  const signoffs = initial.reviews.map(({ role, fingerprint }) => ({ role, fingerprint }));
  const changed = {
    ...evidence,
    lots: [{ ...evidence.lots[0], quantity: 0, disposition: 'consumed', version: 2 }],
  };
  const result = evaluateCutover(change, changed, signoffs);
  assert.equal(result.reviews.find((review) => review.role === 'production').status, 'needs-review');
  assert.equal(result.reviews.find((review) => review.role === 'quality').status, 'valid');
  assert.equal(result.reviews.find((review) => review.role === 'documentation').status, 'valid');
  assert.equal(result.findings.some((finding) => finding.type === 'old-revision-stock'), false);
});

test('effective date changes invalidate every sign-off', () => {
  const initial = evaluateCutover(change, evidence);
  const signoffs = initial.reviews.map(({ role, fingerprint }) => ({ role, fingerprint }));
  const result = evaluateCutover({ ...change, effectiveDate: '2026-12-16' }, evidence, signoffs);
  assert.ok(result.reviews.every((review) => review.status === 'needs-review'));
});

test('unrelated inventory does not invalidate a production sign-off', () => {
  const initial = evaluateCutover(change, evidence);
  const signoffs = initial.reviews.map(({ role, fingerprint }) => ({ role, fingerprint }));
  const changed = {
    ...evidence,
    lots: [...evidence.lots, { part: 'OTHER-9', lot: 'LOT-77', revision: 'A', site: 'Pune', quantity: 4, disposition: 'available', version: 1 }],
  };
  assert.equal(evaluateCutover(change, changed, signoffs).reviews[0].status, 'valid');
});

test('quarantined old stock still needs disposition review', () => {
  const changed = { ...evidence, lots: [{ ...evidence.lots[0], disposition: 'quarantined', version: 2 }] };
  const result = evaluateCutover(change, changed);
  assert.equal(result.findings[0].type, 'quarantined-old-stock');
  assert.equal(result.findings[0].severity, 'review');
});

test('clean evidence with current sign-offs is ready for human approval', () => {
  const clean = {
    lots: [],
    issues: [{ key: 'MFG-12', resolved: true }],
    documents: [{ id: 'page-1', title: 'Test instruction', reviewedRevision: 'B', updatedAt: '2026-12-01' }],
  };
  const initial = evaluateCutover(change, clean);
  const signoffs = initial.reviews.map(({ role, fingerprint }) => ({ role, fingerprint }));
  assert.equal(evaluateCutover(change, clean, signoffs).verdict, 'ready-for-human-approval');
});
