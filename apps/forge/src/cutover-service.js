import {
  createCutoverRecord,
  cutoverStorageKey,
  evaluateCutover,
  fingerprintForRole,
  recordCutoverSignoff,
  updateCutoverRecord,
} from '@changemap/domain';

function buildEvidence(issue, record) {
  return {
    lots: [],
    issues: (issue.linkedIssues ?? []).map((linked) => ({
      key: linked.key,
      resolved: Boolean(linked.resolved),
      url: linked.url,
    })),
    documents: (record?.documentLinks ?? []).map((doc) => ({
      id: doc.id,
      title: doc.title,
      url: doc.url,
      reviewedRevision: doc.reviewedRevision ?? '',
      updatedAt: doc.updatedAt ?? '',
    })),
  };
}

function requireIdentity(context) {
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('Open ChangeMap from a Jira issue');
  }
  const installationId = context?.installContext ?? context?.cloudId;
  if (!installationId) {
    throw new Error('Missing Forge installation context');
  }
  const actorAccountId = context?.accountId;
  if (!actorAccountId) {
    throw new Error('Missing Jira user context');
  }
  return { issueKey, installationId, actorAccountId };
}

function buildStateResponse(issue, record) {
  if (!record) {
    return {
      issue,
      cutover: null,
      evaluation: {
        verdict: 'needs-information',
        findings: [],
        reviews: [],
      },
      inventoryConnected: false,
    };
  }
  const evidence = buildEvidence(issue, record);
  const evaluation = evaluateCutover(record.change, evidence, record.signoffs);
  return {
    issue,
    cutover: record,
    evaluation,
    inventoryConnected: false,
  };
}

export function createCutoverService({ storage, fetchIssue }) {
  async function loadCutoverState(context) {
    const { issueKey, installationId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const record = await storage.get(key);
    return buildStateResponse(issue, record ?? null);
  }

  async function saveCutover(context, payload) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    const nextRecord = existing
      ? updateCutoverRecord(existing, { input: payload, actorAccountId })
      : createCutoverRecord({ installationId, issueKey, input: payload, actorAccountId });
    await storage.set(key, nextRecord);
    return buildStateResponse(issue, nextRecord);
  }

  async function submitSignoff(context, payload) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    if (!existing) {
      throw new Error('Configure the cutover record before recording sign-offs');
    }
    const role = payload?.role;
    const evidence = buildEvidence(issue, existing);
    const expectedFingerprint = fingerprintForRole(existing.change, evidence, role);
    if (payload?.fingerprint !== expectedFingerprint) {
      throw new Error('Evidence changed since you loaded this panel; refresh and review before signing off');
    }
    const updated = recordCutoverSignoff(existing, {
      role,
      fingerprint: expectedFingerprint,
      actorAccountId,
      actorName: payload?.actorName ?? '',
      note: payload?.note ?? '',
    });
    await storage.set(key, updated);
    return buildStateResponse(issue, updated);
  }

  return {
    loadCutoverState,
    saveCutover,
    submitSignoff,
  };
}
