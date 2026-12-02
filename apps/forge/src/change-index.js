function sanitizeSegment(value) {
  return String(value ?? '').trim().replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function changeIndexPrefix(installationId, projectKey) {
  const safeInst = sanitizeSegment(installationId);
  const safeProj = sanitizeSegment(projectKey);
  if (!safeInst || !safeProj) {
    throw new Error('installationId and projectKey are required for change index');
  }
  return `idx:${safeInst}:${safeProj}:`;
}

export function changeIndexKey(installationId, projectKey, issueKey) {
  const safeIssue = sanitizeSegment(issueKey);
  if (!safeIssue) {
    throw new Error('issueKey is required for change index');
  }
  return `${changeIndexPrefix(installationId, projectKey)}${safeIssue}`;
}

export function createChangeIndex({ storage, queryByPrefix, filterVisibleIssues = null }) {
  async function upsertEntry({ installationId, projectKey, issueKey, summary, cutover, evaluation }) {
    if (!projectKey || !cutover?.change) return null;
    const key = changeIndexKey(installationId, projectKey, issueKey);
    const entry = {
      issueKey,
      projectKey,
      summary: summary || '',
      part: cutover.change.part,
      fromRevision: cutover.change.fromRevision,
      toRevision: cutover.change.toRevision,
      effectiveDate: cutover.change.effectiveDate,
      sites: cutover.change.sites,
      verdict: evaluation?.verdict ?? 'needs-information',
      blockerCount: (evaluation?.findings ?? []).filter((f) => f.severity === 'blocker').length,
      openReviews: (evaluation?.reviews ?? []).filter((r) => r.status !== 'valid').length,
      waveCount: (cutover.waves ?? []).length,
      passportCount: (cutover.passports ?? []).length,
      updatedAt: cutover.updatedAt || new Date().toISOString(),
    };
    await storage.set(key, entry);
    return entry;
  }

  async function listQueue({ installationId, projectKey, cursor = undefined, limit = 25 }) {
    const prefix = changeIndexPrefix(installationId, projectKey);
    const page = await queryByPrefix(prefix, { cursor, limit });
    const rawItems = (page?.results ?? []).map((row) => row.value).filter(Boolean);
    if (rawItems.length === 0) {
      return { projectKey, items: [], nextCursor: page?.nextCursor ?? null };
    }

    let items = rawItems;
    if (filterVisibleIssues) {
      const allowedKeys = new Set(await filterVisibleIssues(rawItems.map((item) => item.issueKey)));
      items = rawItems.filter((item) => allowedKeys.has(item.issueKey));
    }

    items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return {
      projectKey,
      items,
      nextCursor: page?.nextCursor ?? null,
    };
  }

  return { upsertEntry, listQueue };
}
