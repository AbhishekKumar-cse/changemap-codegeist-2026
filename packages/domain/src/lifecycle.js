import { randomUUID } from 'node:crypto';
import { evaluateCutover, POLICY_VERSION } from './cutover.js';

const WAVE_STATES = ['planned', 'held', 'in-progress', 'completed'];

export function normalizeSourceObservation({
  kind,
  id,
  available = true,
  version = '',
  observedAt = new Date().toISOString(),
  uri = '',
  summary = '',
}) {
  if (!kind || !id) {
    throw new Error('SourceObservation requires kind and id');
  }
  return {
    kind: String(kind),
    id: String(id),
    available: Boolean(available),
    version: String(version),
    observedAt: String(observedAt),
    ...(uri ? { uri: String(uri) } : {}),
    ...(summary ? { summary: String(summary) } : {}),
  };
}

export function buildImpactGraph({ change, lots = [], issues = [], documents = [], graphConnections = [] }) {
  const nodes = [];
  const edges = [];

  const changeNodeId = `change:${change.part}:${change.fromRevision}->${change.toRevision}`;
  nodes.push({ id: changeNodeId, type: 'change', label: `${change.part} (${change.fromRevision} → ${change.toRevision})` });

  const revNodeId = `rev:${change.part}:${change.fromRevision}`;
  nodes.push({ id: revNodeId, type: 'part-revision', label: `${change.part} Rev ${change.fromRevision}` });
  edges.push({ from: changeNodeId, to: revNodeId, relation: 'replaces' });

  for (const lot of lots) {
    if (lot.part !== change.part) continue;
    const lotNodeId = `lot:${lot.lot}@${lot.site}`;
    nodes.push({
      id: lotNodeId,
      type: 'lot-site',
      label: `${lot.lot} (${lot.site}, ${lot.quantity} ${lot.disposition})`,
      site: lot.site,
      revision: lot.revision,
    });
    edges.push({ from: revNodeId, to: lotNodeId, relation: 'stocked-at' });
  }

  for (const issue of issues) {
    const issueNodeId = `jira:${issue.key}`;
    nodes.push({ id: issueNodeId, type: 'jira-work', label: issue.key, resolved: Boolean(issue.resolved) });
    edges.push({ from: changeNodeId, to: issueNodeId, relation: 'linked-work' });
  }

  for (const doc of documents) {
    const docNodeId = `doc:${doc.id}`;
    nodes.push({
      id: docNodeId,
      type: 'confluence-doc',
      label: doc.unavailable ? `${doc.id} (unavailable)` : doc.title || doc.id,
      unavailable: Boolean(doc.unavailable),
    });
    edges.push({ from: changeNodeId, to: docNodeId, relation: 'requires-review' });
  }

  for (const conn of graphConnections) {
    const personId = `graph:${conn.kind}:${conn.label}`;
    nodes.push({ id: personId, type: 'graph-entity', label: conn.label, kind: conn.kind });
    edges.push({ from: changeNodeId, to: personId, relation: conn.kind });
  }

  return { nodes, edges };
}

export function simulateWhatIf(change, evidence, signoffs = [], mutations = {}) {
  const baseEvaluation = evaluateCutover(change, evidence, signoffs);

  const lotUpdates = new Map((mutations.lotUpdates ?? []).map((u) => [u.lot, u]));
  const resolvedSet = new Set(mutations.resolvedIssueKeys ?? []);
  const reviewedSet = new Set(mutations.reviewedDocIds ?? []);

  const simulatedEvidence = {
    ...evidence,
    lots: evidence.lots.map((lot) => {
      const patch = lotUpdates.get(lot.lot);
      if (!patch) return lot;
      return {
        ...lot,
        ...(patch.disposition ? { disposition: patch.disposition } : {}),
        ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
        ...(patch.revision ? { revision: patch.revision } : {}),
      };
    }),
    issues: evidence.issues.map((issue) => (resolvedSet.has(issue.key) ? { ...issue, resolved: true } : issue)),
    documents: evidence.documents.map((doc) => (
      reviewedSet.has(doc.id) && !doc.unavailable
        ? { ...doc, reviewedRevision: change.toRevision }
        : doc
    )),
  };

  const simEvaluation = evaluateCutover(change, simulatedEvidence, signoffs);
  const baseBlockers = baseEvaluation.findings.filter((f) => f.severity === 'blocker');
  const simulatedBlockers = simEvaluation.findings.filter((f) => f.severity === 'blocker');

  return {
    simulated: true,
    canSignOff: false,
    policyVersion: POLICY_VERSION,
    baseVerdict: baseEvaluation.verdict,
    simulatedVerdict: simEvaluation.verdict,
    baseBlockerCount: baseBlockers.length,
    simulatedBlockerCount: simulatedBlockers.length,
    evaluation: simEvaluation,
  };
}

export function validateWaveInput(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Wave input must be an object');
  }
  const site = typeof input.site === 'string' ? input.site.trim() : '';
  if (!site) throw new Error('Wave site is required');
  const status = input.status ?? 'planned';
  if (!WAVE_STATES.includes(status)) {
    throw new Error(`Wave status must be one of ${WAVE_STATES.join(', ')}`);
  }
  const targetDate = typeof input.targetDate === 'string' ? input.targetDate.trim() : '';
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  return { site, status, targetDate, note };
}

export function upsertWave(waves = [], input, { actorAccountId, now = new Date().toISOString() }) {
  const clean = validateWaveInput(input);
  const nextWave = {
    ...clean,
    updatedAt: now,
    updatedBy: actorAccountId || 'system',
  };
  const rest = (Array.isArray(waves) ? waves : []).filter((w) => w.site !== clean.site);
  return [...rest, nextWave].sort((a, b) => a.site.localeCompare(b.site));
}

export function capturePassportSnapshot({
  cutover,
  evaluation,
  waves = [],
  sourceObservations = [],
  actorAccountId,
  now = new Date().toISOString(),
}) {
  if (!cutover?.change || !evaluation) {
    throw new Error('Cutover and evaluation are required to capture a Passport');
  }
  return Object.freeze({
    passportId: `pp-${randomUUID().slice(0, 8)}`,
    issueKey: cutover.issueKey,
    cutoverVersion: cutover.version,
    policyVersion: evaluation.policyVersion ?? POLICY_VERSION,
    capturedAt: now,
    capturedBy: actorAccountId,
    change: structuredClone(cutover.change),
    verdict: evaluation.verdict,
    findings: structuredClone(evaluation.findings),
    reviews: structuredClone(evaluation.reviews),
    signoffs: structuredClone(cutover.signoffs ?? []),
    reviewTasks: structuredClone(cutover.reviewTasks ?? {}),
    waves: structuredClone(waves),
    sourceObservations: structuredClone(sourceObservations),
  });
}
