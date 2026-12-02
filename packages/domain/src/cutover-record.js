const ROLES = ['production', 'quality', 'documentation'];

function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}

function validateIsoDate(value) {
  const date = requireText(value, 'effectiveDate');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('effectiveDate must be YYYY-MM-DD');
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('effectiveDate must be a valid calendar date');
  }
  return date;
}

function normalizeSites(sites) {
  const raw = Array.isArray(sites)
    ? sites
    : typeof sites === 'string'
      ? sites.split(',')
      : [];
  const unique = [...new Set(raw.map((site) => (typeof site === 'string' ? site.trim() : '')).filter(Boolean))];
  if (unique.length === 0) {
    throw new Error('At least one site is required');
  }
  return unique;
}

function normalizeDocumentLinks(documentLinks) {
  if (documentLinks === undefined || documentLinks === null) return [];
  if (!Array.isArray(documentLinks)) {
    throw new Error('documentLinks must be an array');
  }
  const seen = new Set();
  return documentLinks.map((doc, index) => {
    if (!doc || typeof doc !== 'object') {
      throw new Error(`documentLinks[${index}] must be an object`);
    }
    const id = requireText(doc.id ?? doc.url, `documentLinks[${index}].id`);
    if (seen.has(id)) {
      throw new Error(`Duplicate document link ${id}`);
    }
    seen.add(id);
    const title = requireText(doc.title, `documentLinks[${index}].title`);
    const url = typeof doc.url === 'string' && doc.url.trim() ? doc.url.trim() : undefined;
    const reviewedRevision = typeof doc.reviewedRevision === 'string' && doc.reviewedRevision.trim()
      ? doc.reviewedRevision.trim()
      : '';
    const updatedAt = typeof doc.updatedAt === 'string' && doc.updatedAt.trim()
      ? doc.updatedAt.trim()
      : '';
    return {
      id,
      title,
      ...(url ? { url } : {}),
      reviewedRevision,
      updatedAt,
    };
  });
}

function normalizeRoleOwners(roleOwners) {
  if (!roleOwners || typeof roleOwners !== 'object') return {};
  const clean = {};
  for (const role of ROLES) {
    if (typeof roleOwners[role] === 'string' && roleOwners[role].trim()) {
      clean[role] = roleOwners[role].trim();
    }
  }
  return clean;
}

export function validateCutoverInput(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Cutover input must be an object');
  }
  const part = requireText(input.part, 'part');
  const fromRevision = requireText(input.fromRevision, 'fromRevision');
  const toRevision = requireText(input.toRevision, 'toRevision');
  if (fromRevision === toRevision) {
    throw new Error('Old and new revisions must differ');
  }
  const effectiveDate = validateIsoDate(input.effectiveDate);
  const sites = normalizeSites(input.sites);
  const documentLinks = normalizeDocumentLinks(input.documentLinks);
  const roleOwners = normalizeRoleOwners(input.roleOwners);

  return {
    change: {
      part,
      fromRevision,
      toRevision,
      effectiveDate,
      sites,
    },
    documentLinks,
    roleOwners,
  };
}

function sanitizeKeySegment(value) {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function cutoverStorageKey(installationId, issueKey) {
  const safeInstallation = sanitizeKeySegment(requireText(installationId, 'installationId'));
  const safeIssue = sanitizeKeySegment(requireText(issueKey, 'issueKey'));
  return `cutover:${safeInstallation}:${safeIssue}`;
}

export function createCutoverRecord({ installationId, issueKey, input, actorAccountId, now = new Date().toISOString() }) {
  const safeInstallation = requireText(installationId, 'installationId');
  const safeIssue = requireText(issueKey, 'issueKey');
  const safeActor = requireText(actorAccountId, 'actorAccountId');
  const normalized = validateCutoverInput(input);

  return {
    installationId: safeInstallation,
    issueKey: safeIssue,
    version: 1,
    createdAt: now,
    updatedAt: now,
    updatedBy: safeActor,
    change: normalized.change,
    documentLinks: normalized.documentLinks,
    roleOwners: normalized.roleOwners,
    roleOwners: normalized.roleOwners,
    roles: [...ROLES],
    signoffs: [],
    waves: [],
    passports: [],
    history: [
      {
        type: 'cutover-configured',
        version: 1,
        at: now,
        actorAccountId: safeActor,
        summary: `Configured ${normalized.change.part} (${normalized.change.fromRevision} -> ${normalized.change.toRevision})`,
      },
    ],
  };
}

export function updateCutoverRecord(existing, { input, actorAccountId, now = new Date().toISOString() }) {
  if (!existing || typeof existing !== 'object') {
    throw new Error('Existing cutover record is required');
  }
  const safeActor = requireText(actorAccountId, 'actorAccountId');
  const normalized = validateCutoverInput(input);
  const nextVersion = Number.isInteger(existing.version) && existing.version > 0 ? existing.version + 1 : 1;

  return {
    ...existing,
    version: nextVersion,
    updatedAt: now,
    updatedBy: safeActor,
    change: normalized.change,
    documentLinks: normalized.documentLinks,
    roleOwners: normalized.roleOwners,
    history: [
      ...(Array.isArray(existing.history) ? existing.history : []),
      {
        type: 'cutover-updated',
        version: nextVersion,
        at: now,
        actorAccountId: safeActor,
        summary: `Updated ${normalized.change.part} (${normalized.change.fromRevision} -> ${normalized.change.toRevision}, effective ${normalized.change.effectiveDate})`,
      },
    ],
  };
}

export function recordCutoverSignoff(existing, { role, fingerprint, actorAccountId, actorName = '', note = '', now = new Date().toISOString() }) {
  if (!existing || typeof existing !== 'object') {
    throw new Error('Existing cutover record is required');
  }
  if (!ROLES.includes(role)) {
    throw new Error(`Unknown reviewer role ${role}`);
  }
  const safeFingerprint = requireText(fingerprint, 'fingerprint');
  const safeActor = requireText(actorAccountId, 'actorAccountId');
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  const cleanName = typeof actorName === 'string' ? actorName.trim() : '';

  const entry = {
    role,
    fingerprint: safeFingerprint,
    signedAt: now,
    actorAccountId: safeActor,
    ...(cleanName ? { actorName: cleanName } : {}),
    ...(cleanNote ? { note: cleanNote } : {}),
  };

  const remainingSignoffs = (Array.isArray(existing.signoffs) ? existing.signoffs : []).filter(
    (item) => item.role !== role,
  );

  return {
    ...existing,
    updatedAt: now,
    updatedBy: safeActor,
    signoffs: [...remainingSignoffs, entry],
    history: [
      ...(Array.isArray(existing.history) ? existing.history : []),
      {
        type: 'role-signed-off',
        role,
        fingerprint: safeFingerprint,
        at: now,
        actorAccountId: safeActor,
        ...(cleanName ? { actorName: cleanName } : {}),
        summary: `${role} sign-off recorded`,
      },
    ],
  };
}
