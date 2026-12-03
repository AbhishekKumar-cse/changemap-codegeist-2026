import assert from 'node:assert/strict';
import test from 'node:test';
import { createChangeIndex } from '../src/change-index.js';
import { createCutoverService } from '../src/cutover-service.js';
import { buildDriftSignature, classifyDrift, createDriftMonitor } from '../src/drift-monitor.js';

test('Drift monitor detects regression from linked Jira issue updates and avoids duplicate comments', async () => {
  const map = new Map();
  const storage = {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); },
  };
  const queryByPrefix = async (prefix) => ({
    results: [...map.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([key, value]) => ({ key, value: structuredClone(value) })),
    nextCursor: null,
  });

  let bugResolved = true;
  const driftComments = [];

  const fetchIssue = async (key) => {
    if (key === 'PLAT-2') {
      return { key: 'PLAT-2', projectKey: 'PLAT', summary: 'Fixture bug', status: bugResolved ? 'Done' : 'Open', linkedIssues: [] };
    }
    return {
      key,
      projectKey: 'PLAT',
      summary: 'Sensor cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [{ key: 'PLAT-2', summary: 'Fixture bug', status: bugResolved ? 'Done' : 'Open', resolved: bugResolved }],
    };
  };

  const changeIndex = createChangeIndex({ storage, queryByPrefix });
  const inventoryClient = {
    async listByPart() {
      return { part: 'SNS-400', lots: [{ part: 'SNS-400', lot: 'LOT-102', revision: 'B', site: 'Plant-1', quantity: 20, disposition: 'available', version: 1 }] };
    },
  };

  const service = createCutoverService({
    storage,
    fetchIssue,
    inventoryClient,
    onIndexChange: (entry) => changeIndex.upsertEntry(entry),
  });

  const ctx = {
    installContext: 'ari:cloud:ecosystem::installation/inst-1',
    accountId: 'user-1',
    extension: { issue: { key: 'PLAT-1' } },
  };

  await service.saveCutover(ctx, {
    part: 'SNS-400',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-20',
    sites: ['Plant-1'],
    documentLinks: [],
  });

  // Linked blocker PLAT-2 re-opens -> regression occurs
  bugResolved = false;

  const monitor = createDriftMonitor({
    storage,
    queryByPrefix,
    fetchIssue,
    inventoryClient,
    onIndexChange: (entry) => changeIndex.upsertEntry(entry),
    postDriftComment: async (alert) => {
      driftComments.push(alert);
    },
  });

  const firstRun = await monitor.handleJiraIssueUpdated(
    { issue: { key: 'PLAT-2', fields: { project: { key: 'PLAT' } } } },
    ctx,
  );
  assert.equal(firstRun.evaluatedCount, 1);
  assert.equal(firstRun.results[0].regressed, true);
  assert.equal(firstRun.results[0].nextVerdict, 'blocked');
  assert.equal(firstRun.results[0].commentPosted, true);
  assert.equal(driftComments.length, 1);

  // Repeat scheduled scan with same blocker state must NOT duplicate Jira comments
  const secondRun = await monitor.handleScheduledScan({}, ctx);
  assert.equal(secondRun.scannedCount, 1);
  assert.equal(secondRun.results[0].commentPosted, false);
  assert.equal(driftComments.length, 1);

  const sig = buildDriftSignature({ verdict: 'blocked', findings: [{ severity: 'blocker', type: 'open-work', source: 'PLAT-2' }] });
  assert.match(sig, /^blocked\|open-work:PLAT-2:/);

  const cls = classifyDrift({ prevVerdict: 'review-in-progress', prevBlockerCount: 0, evaluation: { verdict: 'blocked', findings: [{ severity: 'blocker' }] } });
  assert.equal(cls.regressed, true);
});
