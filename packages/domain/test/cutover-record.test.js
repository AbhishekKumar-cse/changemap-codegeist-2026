import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCutoverRecord,
  cutoverStorageKey,
  evaluateCutover,
  fingerprintForRole,
  recordCutoverSignoff,
  updateCutoverRecord,
  validateCutoverInput,
} from '../src/index.js';

test('validates cutover input and normalizes sites and document links', () => {
  const result = validateCutoverInput({
    part: ' SNS-400 ',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-20',
    sites: ['Plant-1', ' Plant-2 ', 'Plant-1'],
    documentLinks: [
      { id: 'doc-1', title: 'Test SOP', url: 'https://example.atlassian.net/wiki/pages/1', reviewedRevision: 'A' },
    ],
  });

  assert.equal(result.change.part, 'SNS-400');
  assert.deepEqual(result.change.sites, ['Plant-1', 'Plant-2']);
  assert.equal(result.documentLinks.length, 1);
  assert.equal(result.documentLinks[0].reviewedRevision, 'A');

  assert.throws(
    () => validateCutoverInput({ part: 'SNS-400', fromRevision: 'A', toRevision: 'A', effectiveDate: '2026-12-20', sites: ['Plant-1'] }),
    /differ/,
  );
  assert.throws(
    () => validateCutoverInput({ part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-02-30', sites: ['Plant-1'] }),
    /valid calendar date/,
  );
});

test('creates, updates, and signs off a cutover record while preserving invalidation', () => {
  const key = cutoverStorageKey('ari:cloud:ecosystem::installation/inst-1', 'CM-12');
  assert.equal(key, 'cutover:ari_cloud_ecosystem__installation_inst-1:CM-12');
  assert.match(key, /^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/);

  const created = createCutoverRecord({
    installationId: 'inst-1',
    issueKey: 'CM-12',
    actorAccountId: 'user-1',
    now: '2026-12-01T10:00:00Z',
    input: {
      part: 'SNS-400',
      fromRevision: 'A',
      toRevision: 'B',
      effectiveDate: '2026-12-20',
      sites: ['Plant-1'],
      documentLinks: [],
    },
  });

  assert.equal(created.version, 1);
  assert.equal(created.history.length, 1);

  const evidence = { lots: [], issues: [], documents: [] };
  const prodFingerprint = fingerprintForRole(created.change, evidence, 'production');
  const signed = recordCutoverSignoff(created, {
    role: 'production',
    fingerprint: prodFingerprint,
    actorAccountId: 'user-2',
    actorName: 'Priya',
    now: '2026-12-01T11:00:00Z',
  });

  assert.equal(evaluateCutover(signed.change, evidence, signed.signoffs).reviews[0].status, 'valid');

  const updated = updateCutoverRecord(signed, {
    actorAccountId: 'user-1',
    now: '2026-12-01T12:00:00Z',
    input: {
      part: 'SNS-400',
      fromRevision: 'A',
      toRevision: 'B',
      effectiveDate: '2026-12-25',
      sites: ['Plant-1'],
      documentLinks: [],
    },
  });

  assert.equal(updated.version, 2);
  assert.equal(updated.history.length, 3);
  assert.equal(evaluateCutover(updated.change, evidence, updated.signoffs).reviews[0].status, 'needs-review');
});
