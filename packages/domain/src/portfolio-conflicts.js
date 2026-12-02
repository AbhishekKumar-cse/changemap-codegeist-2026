const DAY_MS = 24 * 60 * 60 * 1000;

function dateEpoch(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const epoch = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === value
    ? epoch
    : null;
}

function normalized(value) {
  return String(value ?? '').trim().toUpperCase();
}

/** Coordination alerts between visible change records, not automatic release blockers. */
export function detectPortfolioConflicts(changes, { windowDays = 14 } = {}) {
  if (!Array.isArray(changes)) throw new Error('changes must be an array');
  if (!Number.isInteger(windowDays) || windowDays < 0 || windowDays > 90) {
    throw new Error('windowDays must be an integer from 0 to 90');
  }

  const entries = changes
    .map((change) => ({
      ...change,
      issueKey: normalized(change?.issueKey),
      partKey: normalized(change?.part),
      targetKey: normalized(change?.toRevision),
      dateEpoch: dateEpoch(change?.effectiveDate),
      sitesByKey: new Map((Array.isArray(change?.sites) ? change.sites : [])
        .filter((site) => normalized(site))
        .map((site) => [normalized(site), String(site).trim()])),
    }))
    .filter((change) => change.issueKey && change.partKey && change.targetKey && change.dateEpoch !== null);

  const alerts = [];
  for (let left = 0; left < entries.length; left += 1) {
    for (let right = left + 1; right < entries.length; right += 1) {
      const a = entries[left];
      const b = entries[right];
      if (a.issueKey === b.issueKey || a.partKey !== b.partKey) continue;

      const daysApart = Math.abs(a.dateEpoch - b.dateEpoch) / DAY_MS;
      if (daysApart > windowDays) continue;
      const sites = [...a.sitesByKey]
        .filter(([key]) => b.sitesByKey.has(key))
        .map(([, label]) => label)
        .sort((x, y) => x.localeCompare(y));
      if (sites.length === 0) continue;

      let kind;
      let severity;
      if (a.targetKey !== b.targetKey) {
        kind = daysApart === 0 ? 'revision-collision' : 'rollout-overlap';
        severity = daysApart === 0 ? 'high' : 'review';
      } else if (daysApart === 0) {
        kind = 'duplicate-rollout';
        severity = 'review';
      } else {
        continue;
      }

      const ordered = [a, b].sort((x, y) => x.issueKey.localeCompare(y.issueKey));
      alerts.push({
        id: `${ordered[0].issueKey}:${ordered[1].issueKey}:${kind}`,
        kind,
        severity,
        part: a.part,
        sites,
        daysApart,
        changes: ordered.map((item) => ({
          issueKey: item.issueKey,
          summary: item.summary || '',
          fromRevision: item.fromRevision,
          toRevision: item.toRevision,
          effectiveDate: item.effectiveDate,
          verdict: item.verdict,
        })),
      });
    }
  }
  return alerts.sort((a, b) =>
    (a.severity === 'high' ? -1 : 0) - (b.severity === 'high' ? -1 : 0)
    || a.part.localeCompare(b.part)
    || a.id.localeCompare(b.id));
}
