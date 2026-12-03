import assert from 'node:assert/strict';
import test from 'node:test';
import { createCutoverService, extractConfluencePageId } from '../src/cutover-service.js';
import { createTeamworkGraphClient } from '../src/teamwork-graph.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
  };
}

const baseContext = {
  installContext: 'ari:cloud:ecosystem::installation/inst-1',
  accountId: 'user-1',
  extension: { issue: { key: 'CM-42' } },
};

test('returns needs-information when no cutover is configured yet', async () => {
  const service = createCutoverService({
    storage: createMemoryStorage(),
    fetchIssue: async (key) => ({
      key,
      projectKey: 'CM',
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [{ key: 'BUG-9', summary: 'Calibration drift', status: 'Open', resolved: false }],
    }),
  });

  const state = await service.loadCutoverState(baseContext);
  assert.equal(state.cutover, null);
  assert.equal(state.evaluation.verdict, 'needs-information');
  assert.equal(state.inventoryConnected, false);
});

test('persists cutover record, rejects stale sign-off fingerprint, and invalidates on remote inventory change', async () => {
  const storage = createMemoryStorage();
  let lots = [
    { part: 'SNS-400', lot: 'LOT-1', revision: 'B', site: 'Plant-1', quantity: 10, disposition: 'available', version: 1 },
  ];

  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      key,
      projectKey: 'CM',
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [{ key: 'BUG-9', summary: 'Calibration drift', status: 'Done', resolved: true }],
    }),
    fetchConfluencePage: async () => {
      throw new Error('You do not have access to this Confluence page');
    },
    inventoryClient: {
      async listByPart() {
        return { part: 'SNS-400', lots };
      },
      async importCsv() {
        return { imported: 1 };
      },
    },
  });

  const saved = await service.saveCutover(baseContext, {
    part: 'SNS-400',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-20',
    sites: ['Plant-1'],
    documentLinks: [
      { id: '123456', title: 'Assembly SOP', reviewedRevision: 'B' },
    ],
  });

  assert.equal(saved.inventoryConnected, true);
  assert.equal(saved.documents[0].unavailable, true);

  await assert.rejects(
    () => service.submitSignoff(baseContext, { role: 'production', fingerprint: 'stale-fp' }),
    /Evidence changed/,
  );

  const prodReview = saved.evaluation.reviews.find((r) => r.role === 'production');
  const signed = await service.submitSignoff(baseContext, {
    role: 'production',
    fingerprint: prodReview.fingerprint,
  });
  assert.equal(signed.evaluation.reviews.find((r) => r.role === 'production').status, 'valid');

  lots = [
    { part: 'SNS-400', lot: 'LOT-1', revision: 'A', site: 'Plant-1', quantity: 5, disposition: 'available', version: 2 },
  ];
  const afterEvent = await service.loadCutoverState(baseContext);
  assert.equal(afterEvent.evaluation.verdict, 'blocked');
  assert.equal(afterEvent.evaluation.reviews.find((r) => r.role === 'production').status, 'needs-review');
});

test('requires confirmation and avoids duplicate Jira review task creation', async () => {
  const storage = createMemoryStorage();
  let createdCount = 0;

  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      key,
      projectKey: 'CM',
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [],
    }),
    createJiraReviewTask: async ({ role }) => {
      createdCount += 1;
      return { key: `CM-${100 + createdCount}`, url: `https://example.atlassian.net/browse/CM-${100 + createdCount}`, role };
    },
  });

  await service.saveCutover(baseContext, {
    part: 'SNS-400',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-20',
    sites: ['Plant-1'],
    documentLinks: [],
  });

  await assert.rejects(
    () => service.createReviewTask(baseContext, { role: 'quality', confirm: false }),
    /confirmation is required/,
  );

  const first = await service.createReviewTask(baseContext, { role: 'quality', confirm: true });
  const second = await service.createReviewTask(baseContext, { role: 'quality', confirm: true });

  assert.equal(createdCount, 1);
  assert.equal(first.cutover.reviewTasks.quality.key, 'CM-101');
  assert.equal(second.cutover.reviewTasks.quality.key, 'CM-101');
});

test('supports shared action lookup for Rovo and MCP using the same evaluation', async () => {
  const storage = createMemoryStorage();
  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      key,
      projectKey: 'CM',
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [],
    }),
    inventoryClient: {
      async listByPart() {
        return {
          part: 'SNS-400',
          lots: [{ part: 'SNS-400', lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 12, disposition: 'available', version: 0 }],
        };
      },
      async importCsv() {
        return { imported: 1 };
      },
    },
  });

  await service.saveCutover(baseContext, {
    part: 'SNS-400',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-20',
    sites: ['Plant-1'],
    documentLinks: [],
  });

  const state = await service.loadCutoverState(baseContext);
  const openReviews = state.evaluation.reviews.filter((r) => r.status !== 'valid');
  assert.equal(state.evaluation.verdict, 'blocked');
  assert.equal(openReviews.length, 3);
});

test('extracts Confluence page IDs from URLs and publishes validated inventory events', async () => {
  assert.equal(extractConfluencePageId('987654'), '987654');
  assert.equal(
    extractConfluencePageId('https://one-atlas-eati.atlassian.net/wiki/spaces/ENG/pages/987654/Assembly+SOP'),
    '987654',
  );
  assert.equal(extractConfluencePageId('doc-custom-1'), null);

  const storage = createMemoryStorage();
  const published = [];
  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      key,
      projectKey: 'CM',
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [],
    }),
    inventoryClient: {
      async listByPart() { return { part: 'SNS-400', lots: [] }; },
      async importCsv() { return { imported: 0 }; },
      async publishEvent(event) {
        published.push(event);
        return { eventId: event.eventId, status: 'queued' };
      },
    },
  });

  const res = await service.publishInventoryEvent(baseContext, {
    eventId: 'evt-ui-1',
    part: 'SNS-400',
    lot: 'LOT-101',
    revision: 'A',
    site: 'Plant-1',
    quantity: 0,
    disposition: 'consumed',
    version: 1,
  });

  assert.equal(res.lastEvent.status, 'queued');
  assert.equal(published.length, 1);
  assert.equal(published[0].disposition, 'consumed');
});

test('blocks sign-off on missing inventory or unauthorized role owner, and supports what-if, waves, and passport', async () => {
  const storage = createMemoryStorage();
  let inventoryOnline = false;
  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      id: '10001',
      key,
      projectKey: 'PLAT',
      summary: 'Valve rev R2 cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [],
    }),
    inventoryClient: {
      async listByPart() {
        if (!inventoryOnline) throw new Error('Timeout');
        return {
          part: 'VLV-210',
          lots: [{ part: 'VLV-210', lot: 'LOT-21', revision: 'R1', site: 'Plant-1', quantity: 8, disposition: 'available', version: 0 }],
        };
      },
    },
  });

  const savedOffline = await service.saveCutover(baseContext, {
    part: 'VLV-210',
    fromRevision: 'R1',
    toRevision: 'R2',
    effectiveDate: '2026-12-22',
    sites: ['Plant-1', 'Plant-2'],
    roleOwners: { production: 'owner-prod-99' },
  });
  assert.equal(savedOffline.evaluation.verdict, 'needs-information');

  await assert.rejects(
    () => service.submitSignoff(baseContext, { role: 'production', fingerprint: 'any' }),
    /assigned production owner/,
  );

  await assert.rejects(
    () => service.submitSignoff({ ...baseContext, accountId: 'owner-prod-99' }, { role: 'production', fingerprint: 'any' }),
    /source evidence is unavailable/,
  );

  inventoryOnline = true;
  const sim = await service.runWhatIf(baseContext, {
    lotUpdates: [{ lot: 'LOT-21', disposition: 'consumed', quantity: 0 }],
  });
  assert.equal(sim.baseVerdict, 'blocked');
  assert.equal(sim.simulatedVerdict, 'review-in-progress');
  assert.equal(sim.canSignOff, false);

  const waved = await service.saveWave(baseContext, { site: 'Plant-1', status: 'held', note: 'Hold for LOT-21' });
  assert.equal(waved.cutover.waves[0].status, 'held');

  const passported = await service.capturePassport(baseContext);
  assert.equal(passported.cutover.passports.length, 1);
  assert.equal(passported.cutover.passports[0].verdict, 'blocked');
});

test('Teamwork Graph client enriches issue context and fails open when scopes are missing', async () => {
  const okClient = createTeamworkGraphClient({
    requestGraph: async () => ({
      ok: true,
      async json() {
        return {
          data: {
            teamworkGraph: {
              jiraWorkItem: {
                id: 'ari:cloud:jira:c1:issue/10001',
                assignedTo: { id: 'u1', name: 'Priya Sharma' },
                belongsToProject: { id: 'p1', name: 'Platform Cutovers' },
              },
            },
          },
        };
      },
    }),
  });
  const okResult = await okClient({ cloudId: 'c1', issueId: '10001' });
  assert.equal(okResult.available, true);
  assert.equal(okResult.connections.length, 2);

  const deniedClient = createTeamworkGraphClient({
    requestGraph: async () => ({ ok: false, status: 403 }),
  });
  const deniedResult = await deniedClient({ cloudId: 'c1', issueId: '10001' });
  assert.equal(deniedResult.available, false);
  assert.match(deniedResult.reason, /scopes not granted/);

  // Enriched query extracts creator and blocks edges, and falls back to core query on schema error
  let callCount = 0;
  const enrichedFallbackClient = createTeamworkGraphClient({
    requestGraph: async (query) => {
      callCount += 1;
      if (query.includes('isBlockedBy')) {
        return {
          ok: true,
          async json() {
            return { errors: [{ message: 'Cannot query field isBlockedBy' }] };
          },
        };
      }
      return {
        ok: true,
        async json() {
          return {
            data: {
              teamworkGraph: {
                jiraWorkItem: {
                  id: 'ari:cloud:jira:c1:issue/10001',
                  assignedTo: { id: 'u1', name: 'Priya Sharma' },
                  createdBy: { id: 'u2', name: 'Arjun Nair' },
                  belongsToProject: { id: 'p1', name: 'Platform Cutovers' },
                  blocks: { edges: [{ node: { id: 'i2', summary: 'Stop Rev A shipping' } }] },
                },
              },
            },
          };
        },
      };
    },
  });
  const fallbackResult = await enrichedFallbackClient({ cloudId: 'c1', issueId: '10001' });
  assert.equal(callCount, 2);
  assert.equal(fallbackResult.available, true);
  assert.equal(fallbackResult.mode, 'core');
  assert.ok(fallbackResult.connections.some((c) => c.kind === 'author' && c.label === 'Arjun Nair'));
  assert.ok(fallbackResult.connections.some((c) => c.kind === 'blocks' && c.label === 'Stop Rev A shipping'));
});
