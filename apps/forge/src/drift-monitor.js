import {
  cutoverStorageKey,
  evaluateCutover,
} from '@changemap/domain';
import { changeIndexPrefix, installationIndexPrefix } from './change-index.js';
import { extractConfluencePageId } from './cutover-service.js';

/**
 * Computes a deterministic signature for blocker findings + verdict so repeat drift scans
 * do not emit duplicate Jira comments when readiness hasn't changed.
 */
export function buildDriftSignature(evaluation) {
  const verdict = evaluation?.verdict ?? 'needs-information';
  const blockers = (evaluation?.findings ?? [])
    .filter((f) => f.severity === 'blocker')
    .map((f) => `${f.type}:${f.source}:${f.site || ''}`)
    .sort();
  return `${verdict}|${blockers.join(',')}`;
}

export function classifyDrift({ prevVerdict, prevBlockerCount = 0, evaluation }) {
  const nextVerdict = evaluation?.verdict ?? 'needs-information';
  const nextBlockers = (evaluation?.findings ?? []).filter((f) => f.severity === 'blocker').length;
  const rank = {
    'ready-for-human-approval': 3,
    'review-in-progress': 2,
    'needs-information': 1,
    blocked: 0,
  };
  const prevRank = rank[prevVerdict] ?? 1;
  const nextRank = rank[nextVerdict] ?? 1;
  const regressed =
    (prevVerdict && prevVerdict !== nextVerdict && nextRank < prevRank) ||
    nextBlockers > prevBlockerCount;
  const improved =
    (prevVerdict && prevVerdict !== nextVerdict && nextRank > prevRank) ||
    nextBlockers < prevBlockerCount;
  return {
    changed: Boolean(prevVerdict && prevVerdict !== nextVerdict) || nextBlockers !== prevBlockerCount,
    regressed,
    improved,
    prevVerdict: prevVerdict || 'unknown',
    nextVerdict,
    prevBlockerCount,
    nextBlockers,
  };
}

export function createDriftMonitor({
  storage,
  queryByPrefix,
  fetchIssue,
  fetchConfluencePage = null,
  inventoryClient = null,
  postDriftComment = null,
  onIndexChange = null,
}) {
  async function evaluateAndRecordDrift({
    installationId,
    issueKey,
    prevEntry = null,
    reason = 'scheduled-scan',
    postComments = true,
  }) {
    const key = cutoverStorageKey(installationId, issueKey);
    const record = await storage.get(key);
    if (!record) return null;

    const issue = await fetchIssue(issueKey);
    const links = record.documentLinks ?? [];
    const documents = fetchConfluencePage && links.length > 0
      ? await Promise.all(
          links.map(async (doc) => {
            const pageId = extractConfluencePageId(doc.id) ?? extractConfluencePageId(doc.url);
            if (!pageId) return doc;
            try {
              const page = await fetchConfluencePage(pageId);
              return { ...doc, title: page.title || doc.title, url: page.url || doc.url, unavailable: false };
            } catch {
              return { ...doc, unavailable: true };
            }
          }),
        )
      : links;

    let inventoryConnected = false;
    let lots = [];
    if (inventoryClient) {
      try {
        const res = await inventoryClient.listByPart(record.change.part);
        lots = Array.isArray(res?.lots) ? res.lots : [];
        inventoryConnected = true;
      } catch {
        inventoryConnected = false;
      }
    }

    const evaluation = evaluateCutover(
      record.change,
      {
        lots,
        issues: (issue.linkedIssues ?? []).map((linked) => ({
          key: linked.key,
          resolved: Boolean(linked.resolved),
          url: linked.url,
        })),
        documents,
        sources: {
          inventory: { available: inventoryConnected },
          jira: { available: true },
        },
      },
      record.signoffs,
    );

    const prevVerdict = prevEntry?.verdict ?? record.lastKnownVerdict ?? '';
    const prevBlockerCount = prevEntry?.blockerCount ?? 0;
    const drift = classifyDrift({ prevVerdict, prevBlockerCount, evaluation });
    const signature = buildDriftSignature(evaluation);
    const now = new Date().toISOString();

    let commentPosted = false;
    const shouldAlert =
      drift.regressed &&
      record.lastDriftAlert?.signature !== signature;

    if (shouldAlert && postComments && postDriftComment) {
      const topFinding = evaluation.findings.find((f) => f.severity === 'blocker') ?? evaluation.findings[0];
      try {
        await postDriftComment({
          issueKey,
          part: record.change.part,
          fromRevision: record.change.fromRevision,
          toRevision: record.change.toRevision,
          prevVerdict: drift.prevVerdict,
          nextVerdict: drift.nextVerdict,
          blockerCount: drift.nextBlockers,
          topFindingMessage: topFinding?.message || '',
          reason,
        });
        commentPosted = true;
      } catch {
        commentPosted = false;
      }
    }

    if (drift.changed || shouldAlert || !record.lastKnownVerdict) {
      const nextHistory = drift.changed || shouldAlert
        ? [
            ...(Array.isArray(record.history) ? record.history : []),
            {
              type: 'drift-detected',
              at: now,
              reason,
              fromVerdict: drift.prevVerdict,
              toVerdict: drift.nextVerdict,
              commentPosted,
              summary: drift.regressed
                ? `Drift regression (${reason}): ${drift.prevVerdict} -> ${drift.nextVerdict} (${drift.nextBlockers} blocker(s))`
                : `Readiness shifted (${reason}): ${drift.prevVerdict} -> ${drift.nextVerdict}`,
            },
          ].slice(-40)
        : record.history ?? [];

      const updated = {
        ...record,
        lastKnownVerdict: drift.nextVerdict,
        lastDriftScanAt: now,
        ...(shouldAlert ? { lastDriftAlert: { signature, at: now, fromVerdict: drift.prevVerdict, toVerdict: drift.nextVerdict, commentPosted } } : {}),
        history: nextHistory,
      };
      await storage.set(key, updated);
    }

    if (onIndexChange) {
      await onIndexChange({
        installationId,
        projectKey: issue.projectKey,
        issueKey: issue.key,
        summary: issue.summary,
        cutover: record,
        evaluation,
      });
    }

    return {
      issueKey,
      part: record.change.part,
      ...drift,
      commentPosted,
      scannedAt: now,
    };
  }

  async function scanProject({ installationId, projectKey, reason = 'manual-scan', postComments = true }) {
    const prefix = changeIndexPrefix(installationId, projectKey);
    const page = await queryByPrefix(prefix, { limit: 50 });
    const entries = (page?.results ?? []).map((row) => row.value).filter(Boolean);
    const results = [];
    for (const entry of entries) {
      const outcome = await evaluateAndRecordDrift({
        installationId,
        issueKey: entry.issueKey,
        prevEntry: entry,
        reason,
        postComments,
      });
      if (outcome) results.push(outcome);
    }
    return {
      projectKey,
      scannedAt: new Date().toISOString(),
      scannedCount: results.length,
      regressedCount: results.filter((r) => r.regressed).length,
      changedCount: results.filter((r) => r.changed).length,
      results,
    };
  }

  async function handleJiraIssueUpdated(event, context) {
    const installationId = context?.installContext ?? context?.cloudId;
    const updatedKey = event?.issue?.key;
    const projectKey = event?.issue?.fields?.project?.key ?? (updatedKey ? updatedKey.split('-')[0] : '');
    if (!installationId || !updatedKey || !projectKey) {
      return { skipped: true, reason: 'Missing installation or issue key' };
    }

    const prefix = changeIndexPrefix(installationId, projectKey);
    const page = await queryByPrefix(prefix, { limit: 50 });
    const entries = (page?.results ?? []).map((row) => row.value).filter(Boolean);

    const evaluated = [];
    for (const entry of entries) {
      const isSameIssue = entry.issueKey === updatedKey;
      const issue = await fetchIssue(entry.issueKey);
      const linksUpdated = (issue.linkedIssues ?? []).some((link) => link.key === updatedKey);
      if (!isSameIssue && !linksUpdated) continue;
      const outcome = await evaluateAndRecordDrift({
        installationId,
        issueKey: entry.issueKey,
        prevEntry: entry,
        reason: isSameIssue ? `jira-update:${updatedKey}` : `linked-issue-update:${updatedKey}`,
        postComments: true,
      });
      if (outcome) evaluated.push(outcome);
    }

    return { triggerIssueKey: updatedKey, evaluatedCount: evaluated.length, results: evaluated };
  }

  async function handleScheduledScan(event, context) {
    const installationId = context?.installContext ?? context?.cloudId;
    if (!installationId || !queryByPrefix) {
      return { scannedCount: 0, results: [] };
    }
    const page = await queryByPrefix(installationIndexPrefix(installationId), { limit: 50 });
    const entries = (page?.results ?? []).map((row) => row.value).filter(Boolean);
    const results = [];
    for (const entry of entries) {
      if (!entry?.issueKey) continue;
      const outcome = await evaluateAndRecordDrift({
        installationId,
        issueKey: entry.issueKey,
        prevEntry: entry,
        reason: 'scheduled-hourly-scan',
        postComments: true,
      });
      if (outcome) results.push(outcome);
    }
    return {
      scannedAt: new Date().toISOString(),
      scannedCount: results.length,
      regressedCount: results.filter((r) => r.regressed).length,
      results,
    };
  }

  return {
    scanProject,
    handleJiraIssueUpdated,
    handleScheduledScan,
  };
}
