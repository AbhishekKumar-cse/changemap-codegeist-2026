import { createHash } from 'node:crypto';

export const POLICY_VERSION = '2026-12-01.1';
const ROLES = ['production', 'quality', 'documentation'];

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function sorted(values, key) {
  return [...values].sort((left, right) => String(left[key]).localeCompare(String(right[key])));
}

export function fingerprintForRole(change, evidence, role) {
  if (!ROLES.includes(role)) throw new Error(`Unknown reviewer role ${role}`);
  const common = {
    policyVersion: POLICY_VERSION,
    part: change.part,
    fromRevision: change.fromRevision,
    toRevision: change.toRevision,
    effectiveDate: change.effectiveDate,
    sites: [...change.sites].sort(),
  };
  if (role === 'production') {
    const relevantLots = evidence.lots.filter((lot) => lot.part === change.part && change.sites.includes(lot.site));
    const inventoryAvailable = evidence.sources?.inventory?.available !== false;
    return hash({
      common,
      inventoryAvailable,
      lots: sorted(relevantLots, 'lot').map(({ part, lot, revision, site, quantity, disposition, version }) => ({
        part,
        lot,
        revision,
        site,
        quantity,
        disposition,
        version,
      })),
    });
  }
  if (role === 'quality') {
    const jiraAvailable = evidence.sources?.jira?.available !== false;
    return hash({
      common,
      jiraAvailable,
      issues: sorted(evidence.issues, 'key').map(({ key, resolved }) => ({ key, resolved })),
    });
  }
  return hash({
    common,
    documents: sorted(evidence.documents, 'id').map(({ id, reviewedRevision, updatedAt, unavailable }) => ({
      id,
      reviewedRevision,
      updatedAt,
      unavailable: Boolean(unavailable),
    })),
  });
}

export function evaluateCutover(change, evidence, signoffs = []) {
  if (!change?.part || !change?.fromRevision || !change?.toRevision || !Array.isArray(change.sites) || change.sites.length === 0) {
    throw new Error('Change requires part, revisions, and at least one site');
  }
  if (change.fromRevision === change.toRevision) throw new Error('Old and new revisions must differ');
  for (const key of ['lots', 'issues', 'documents']) {
    if (!Array.isArray(evidence?.[key])) throw new Error(`Evidence ${key} must be an array`);
  }

  const findings = [];
  const siteSet = new Set(change.sites);
  const inventoryAvailable = evidence.sources?.inventory?.available !== false;
  const jiraAvailable = evidence.sources?.jira?.available !== false;

  if (!inventoryAvailable) {
    findings.push({
      type: 'inventory-unavailable',
      severity: 'missing-evidence',
      role: 'production',
      source: 'remote:inventory',
      message: evidence.sources?.inventory?.error || 'Remote inventory stream is unavailable; production readiness cannot be verified',
    });
  } else {
    for (const lot of evidence.lots) {
      if (lot.part === change.part && lot.revision === change.fromRevision && siteSet.has(lot.site) && lot.quantity > 0) {
        if (lot.disposition === 'available') {
          findings.push({
            type: 'old-revision-stock',
            severity: 'blocker',
            role: 'production',
            source: `lot:${lot.lot}`,
            site: lot.site,
            message: `${lot.quantity} units of revision ${lot.revision} remain at ${lot.site}`,
          });
        } else if (lot.disposition === 'quarantined') {
          findings.push({
            type: 'quarantined-old-stock',
            severity: 'review',
            role: 'production',
            source: `lot:${lot.lot}`,
            site: lot.site,
            message: `${lot.quantity} units of revision ${lot.revision} are quarantined at ${lot.site}; confirm disposition`,
          });
        }
      }
    }
  }

  if (!jiraAvailable) {
    findings.push({
      type: 'jira-unavailable',
      severity: 'missing-evidence',
      role: 'quality',
      source: 'jira:issues',
      message: 'Jira linked work could not be verified',
    });
  } else {
    for (const issue of evidence.issues) {
      if (!issue.resolved) {
        findings.push({
          type: 'open-work',
          severity: 'blocker',
          role: 'quality',
          source: issue.url ?? issue.key,
          message: `${issue.key} is unresolved`,
        });
      }
    }
  }

  for (const document of evidence.documents) {
    if (document.unavailable) {
      findings.push({
        type: 'document-unavailable',
        severity: 'missing-evidence',
        role: 'documentation',
        source: document.url ?? document.id,
        message: `${document.title || document.id} is unavailable to the current user; review cannot be verified`,
      });
    } else if (document.reviewedRevision !== change.toRevision) {
      findings.push({
        type: 'document-review',
        severity: 'review',
        role: 'documentation',
        source: document.url ?? document.id,
        message: `${document.title} needs review for revision ${change.toRevision}`,
      });
    }
  }

  const missingEvidenceRoles = new Set(
    findings.filter((item) => item.severity === 'missing-evidence').map((item) => item.role),
  );

  const reviews = ROLES.map((role) => {
    const fingerprint = fingerprintForRole(change, evidence, role);
    const roleSignoffs = signoffs.filter((item) => item.role === role);
    const blockedByMissing = missingEvidenceRoles.has(role);
    const status = blockedByMissing
      ? 'blocked-missing-evidence'
      : roleSignoffs.length === 0
        ? 'missing'
        : roleSignoffs.some((item) => item.fingerprint === fingerprint)
          ? 'valid'
          : 'needs-review';
    return { role, fingerprint, status };
  });

  const verdict = findings.some((item) => item.severity === 'blocker')
    ? 'blocked'
    : findings.some((item) => item.severity === 'missing-evidence')
      ? 'needs-information'
      : reviews.some((item) => item.status !== 'valid') || findings.length > 0
        ? 'review-in-progress'
        : 'ready-for-human-approval';

  return { policyVersion: POLICY_VERSION, findings, reviews, verdict };
}
