import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildImpactGraph,
  capturePassportSnapshot,
  evaluateCutover,
  fingerprintForRole,
  simulateWhatIf,
  upsertWave,
} from '../src/index.js';

const change = {
  part: 'SNS-400',
  fromRevision: 'A',
  toRevision: 'B',
  effectiveDate: '2026-12-20',
  sites: ['Plant-1', 'Plant-2'],
};

test('blocks sign-off and emits needs-information when remote inventory or Confluence doc is unavailable', () => {
  const prodFp = fingerprintForRole(change, { lots: [], issues: [], documents: [] }, 'production');
  const docFp = fingerprintForRole(change, { lots: [], issues: [], documents: [{ id: '1', reviewedRevision: 'B', updatedAt: '' }] }, 'documentation');

  const invDown = evaluateCutover(
    change,
    {
      lots: [],
      issues: [],
      documents: [{ id: '1', title: 'SOP', reviewedRevision: 'B', updatedAt: '' }],
      sources: { inventory: { available: false, error: 'Remote timeout' } },
    },
    [{ role: 'production', fingerprint: prodFp }, { role: 'documentation', fingerprint: docFp }],
  );

  assert.equal(invDown.verdict, 'needs-information');
  assert.equal(invDown.reviews.find((r) => r.role === 'production').status, 'blocked-missing-evidence');

  const docDenied = evaluateCutover(
    change,
    {
      lots: [],
      issues: [],
      documents: [{ id: '1', title: 'SOP', reviewedRevision: 'B', unavailable: true }],
    },
    [{ role: 'documentation', fingerprint: docFp }],
  );

  assert.equal(docDenied.verdict, 'needs-information');
  assert.equal(docDenied.reviews.find((r) => r.role === 'documentation').status, 'blocked-missing-evidence');
});

test('simulateWhatIf evaluates proposed changes without mutating evidence and forbids sign-off', () => {
  const evidence = {
    lots: [{ part: 'SNS-400', lot: 'L1', revision: 'A', site: 'Plant-1', quantity: 10, disposition: 'available', version: 0 }],
    issues: [{ key: 'PLAT-2', resolved: false }],
    documents: [{ id: '1', title: 'SOP', reviewedRevision: 'A', updatedAt: '' }],
  };

  const sim = simulateWhatIf(change, evidence, [], {
    lotUpdates: [{ lot: 'L1', disposition: 'consumed', quantity: 0 }],
    resolvedIssueKeys: ['PLAT-2'],
    reviewedDocIds: ['1'],
  });

  assert.equal(sim.simulated, true);
  assert.equal(sim.canSignOff, false);
  assert.equal(sim.baseVerdict, 'blocked');
  assert.equal(sim.baseBlockerCount, 2);
  assert.equal(sim.simulatedBlockerCount, 0);
  assert.equal(sim.simulatedVerdict, 'review-in-progress');
  assert.equal(evidence.lots[0].disposition, 'available');
});

test('builds typed impact graph, manages site waves, and captures immutable Passport snapshots', () => {
  const lots = [{ part: 'SNS-400', lot: 'L1', revision: 'A', site: 'Plant-1', quantity: 5, disposition: 'available', version: 0 }];
  const graph = buildImpactGraph({
    change,
    lots,
    issues: [{ key: 'PLAT-2', resolved: false }],
    documents: [{ id: '1', title: 'SOP' }],
    graphConnections: [{ kind: 'owner', label: 'Priya' }],
  });
  assert.ok(graph.nodes.some((n) => n.type === 'lot-site'));
  assert.ok(graph.edges.some((e) => e.relation === 'stocked-at'));

  let waves = upsertWave([], { site: 'Plant-1', status: 'held', note: 'Old rev A stock remains' }, { actorAccountId: 'u1' });
  waves = upsertWave(waves, { site: 'Plant-2', status: 'planned' }, { actorAccountId: 'u1' });
  assert.equal(waves.length, 2);

  const eval1 = evaluateCutover(change, { lots, issues: [], documents: [] }, []);
  const passport1 = capturePassportSnapshot({
    cutover: { issueKey: 'PLAT-1', version: 1, change, signoffs: [] },
    evaluation: eval1,
    waves,
    actorAccountId: 'u1',
  });

  lots[0].disposition = 'consumed';
  lots[0].quantity = 0;
  assert.equal(passport1.verdict, 'blocked');
  assert.equal(passport1.waves[0].status, 'held');
});
