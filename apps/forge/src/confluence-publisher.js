import { cutoverStorageKey } from '@changemap/domain';
import { extractConfluencePageId } from './cutover-service.js';

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusMacro(verdict) {
  const map = {
    'ready-for-human-approval': { title: 'READY FOR HUMAN APPROVAL', colour: 'Green' },
    blocked: { title: 'BLOCKED', colour: 'Red' },
    'review-in-progress': { title: 'REVIEW IN PROGRESS', colour: 'Yellow' },
    'needs-information': { title: 'NEEDS INFORMATION', colour: 'Grey' },
  };
  const meta = map[verdict] ?? { title: String(verdict || 'UNKNOWN').toUpperCase(), colour: 'Grey' };
  return `<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">${escapeXml(meta.title)}</ac:parameter><ac:parameter ac:name="colour">${meta.colour}</ac:parameter></ac:structured-macro>`;
}

export function renderConfluencePassportStorage({ issue, cutover, passport, lots = [], evaluation, economics }) {
  const change = cutover?.change ?? {};
  const lotRows = (lots ?? []).length > 0
    ? lots.map((lot) => (
        `<tr><td><code>${escapeXml(lot.lot)}</code></td><td><code>${escapeXml(lot.revision)}</code></td><td>${escapeXml(lot.site)}</td><td>${escapeXml(lot.quantity)}</td><td>${escapeXml(lot.disposition)}</td><td>v${escapeXml(lot.version ?? 0)}</td></tr>`
      )).join('')
    : '<tr><td colspan="6">No live lots recorded at capture time.</td></tr>';

  const reviewRows = (evaluation?.reviews ?? []).map((rev) => (
    `<tr><td>${escapeXml(rev.role)}</td><td>${escapeXml(rev.status)}</td><td><code>${escapeXml(String(rev.fingerprint || '').slice(0, 18))}</code></td></tr>`
  )).join('');

  const waveRows = (passport?.waves ?? []).length > 0
    ? passport.waves.map((w) => (
        `<tr><td>${escapeXml(w.site)}</td><td>${escapeXml(w.status)}</td><td>${escapeXml(w.targetDate || '—')}</td><td>${escapeXml(w.note || '—')}</td></tr>`
      )).join('')
    : '<tr><td colspan="4">No site waves configured.</td></tr>';

  const findingItems = (passport?.findings ?? []).length > 0
    ? `<ul>${passport.findings.map((f) => `<li><strong>[${escapeXml(f.severity)}]</strong> ${escapeXml(f.message)}</li>`).join('')}</ul>`
    : '<p>Zero open blockers or policy warnings at snapshot time.</p>';

  return [
    `<ac:structured-macro ac:name="info"><ac:rich-text-body>`,
    `<p><strong>ChangeMap Immutable Release Passport</strong> · <code>${escapeXml(passport.passportId)}</code> · Verdict: ${statusMacro(passport.verdict)}</p>`,
    `<p><strong>Jira ECO:</strong> <code>${escapeXml(issue?.key)}</code> — ${escapeXml(issue?.summary)}<br/>`,
    `<strong>Part Transition:</strong> <code>${escapeXml(change.part)}</code> (Rev <code>${escapeXml(change.fromRevision)}</code> &#8594; Rev <code>${escapeXml(change.toRevision)}</code>) · <strong>Effective Date:</strong> ${escapeXml(change.effectiveDate || '—')}<br/>`,
    `<strong>Captured At:</strong> <code>${escapeXml(passport.capturedAt)}</code> · <strong>Cutover v${escapeXml(passport.cutoverVersion)}</strong> · <strong>Policy:</strong> <code>${escapeXml(passport.policyVersion)}</code></p>`,
    `</ac:rich-text-body></ac:structured-macro>`,
    `<h2>Financial Exposure &amp; Burn-Down</h2>`,
    `<table><thead><tr><th>Scrap Exposure ($)</th><th>Legacy Units</th><th>Daily Burn (units/day)</th><th>Days Until Cutover</th><th>Required Burn Rate</th></tr></thead>`,
    `<tbody><tr><td>$${escapeXml(economics?.scrapExposureUsd ?? 0)}</td><td>${escapeXml(economics?.legacyUnits ?? 0)}</td><td>${escapeXml(economics?.totalDailyBurn ?? 0)}</td><td>${escapeXml(economics?.daysUntilCutover ?? '—')}</td><td>${escapeXml(economics?.requiredBurnPerDay ?? '—')}</td></tr></tbody></table>`,
    `<h2>Policy Findings (${escapeXml((passport?.findings ?? []).length)})</h2>`,
    findingItems,
    `<h2>Factory Inventory Snapshot (${escapeXml((lots ?? []).length)} Lots)</h2>`,
    `<table><thead><tr><th>Lot ID</th><th>Revision</th><th>Site</th><th>Qty</th><th>Disposition</th><th>Version</th></tr></thead><tbody>${lotRows}</tbody></table>`,
    `<h2>Human Role Sign-Offs</h2>`,
    `<table><thead><tr><th>Role</th><th>Status</th><th>Evidence Fingerprint</th></tr></thead><tbody>${reviewRows}</tbody></table>`,
    `<h2>Site Rollout Waves</h2>`,
    `<table><thead><tr><th>Site</th><th>Status</th><th>Target Date</th><th>Note</th></tr></thead><tbody>${waveRows}</tbody></table>`,
  ].join('');
}

export function createConfluencePublisher({ confluenceApi, storage }) {
  async function listSpaces() {
    return confluenceApi.listSpaces();
  }

  async function resolveSpaceId(record, requestedSpaceId) {
    if (requestedSpaceId) return String(requestedSpaceId);
    for (const doc of record?.documentLinks ?? []) {
      const pageId = extractConfluencePageId(doc.id) ?? extractConfluencePageId(doc.url);
      if (!pageId) continue;
      try {
        const page = await confluenceApi.getPage(pageId);
        if (page?.spaceId) return String(page.spaceId);
      } catch {
        // continue checking next document or fallback spaces list
      }
    }
    const spaces = await listSpaces();
    if (spaces.length === 0) {
      throw new Error('No accessible Confluence space found to publish the Change Passport');
    }
    return spaces[0].id;
  }

  async function publishPassportPage({ state, installationId, spaceId = '', passportId = '', actorAccountId = '' }) {
    const issue = state.issue;
    const cutover = state.cutover;
    if (!issue?.key || !cutover) {
      throw new Error('Configure a cutover record before publishing a Confluence Passport page');
    }
    const passports = cutover.passports ?? [];
    const target = passportId
      ? passports.find((p) => p.passportId === passportId)
      : passports[passports.length - 1];
    if (!target) {
      throw new Error('Capture a Change Passport snapshot before publishing to Confluence');
    }

    const storageHtml = renderConfluencePassportStorage({
      issue,
      cutover,
      passport: target,
      lots: state.lots ?? [],
      evaluation: state.evaluation,
      economics: state.economics,
    });

    const title = `ChangeMap Passport · ${issue.key} · ${cutover.change.part} (${cutover.change.fromRevision} -> ${cutover.change.toRevision})`;
    const existingPageId = cutover.confluencePassport?.pageId;

    let savedPage = null;
    if (existingPageId) {
      try {
        const current = await confluenceApi.getPage(existingPageId);
        if (current) {
          const nextVersion = (current.version?.number ?? 1) + 1;
          savedPage = await confluenceApi.updatePage(existingPageId, {
            id: String(existingPageId),
            status: 'current',
            title,
            body: { representation: 'storage', value: storageHtml },
            version: { number: nextVersion, message: `Updated ChangeMap Passport ${target.passportId}` },
          });
        }
      } catch {
        savedPage = null;
      }
    }

    if (!savedPage) {
      const targetSpaceId = await resolveSpaceId(cutover, spaceId);
      savedPage = await confluenceApi.createPage({
        spaceId: targetSpaceId,
        status: 'current',
        title,
        body: { representation: 'storage', value: storageHtml },
      });
    }

    const pageUrl = savedPage?._links?.base && savedPage?._links?.webui
      ? `${savedPage._links.base}${savedPage._links.webui}`
      : '';
    const now = new Date().toISOString();

    const key = cutoverStorageKey(installationId, issue.key);
    const stored = (await storage.get(key)) ?? cutover;
    const updatedRecord = {
      ...stored,
      updatedAt: now,
      updatedBy: actorAccountId || stored.updatedBy,
      confluencePassport: {
        pageId: String(savedPage.id),
        spaceId: String(savedPage.spaceId ?? spaceId ?? ''),
        title: savedPage.title || title,
        url: pageUrl,
        passportId: target.passportId,
        publishedAt: now,
      },
      history: [
        ...(Array.isArray(stored.history) ? stored.history : []),
        {
          type: 'confluence-passport-published',
          passportId: target.passportId,
          pageId: String(savedPage.id),
          at: now,
          actorAccountId,
          summary: `Published Passport ${target.passportId} to Confluence page "${savedPage.title || title}"`,
        },
      ],
    };
    await storage.set(key, updatedRecord);

    return {
      published: true,
      pageId: String(savedPage.id),
      title: savedPage.title || title,
      url: pageUrl,
      passportId: target.passportId,
    };
  }

  return {
    listSpaces,
    publishPassportPage,
  };
}
