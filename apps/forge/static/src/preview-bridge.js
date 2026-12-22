import { computeCutoverEconomics } from '@changemap/domain/economics';
import { detectPortfolioConflicts } from '@changemap/domain/portfolio-conflicts';

const STREAM_EVENTS = [
  {
    eventId: 'evt-seed-102',
    part: 'SNS-400',
    lot: 'LOT-102',
    revision: 'B',
    site: 'Plant-2',
    quantity: 50,
    disposition: 'available',
    unitCost: 52,
    dailyBurnRate: 0,
    version: 1,
    outcome: 'applied',
    processedAt: '2026-12-01T09:30:00Z',
  },
  {
    eventId: 'evt-seed-101',
    part: 'SNS-400',
    lot: 'LOT-101',
    revision: 'A',
    site: 'Plant-1',
    quantity: 12,
    disposition: 'available',
    unitCost: 48,
    dailyBurnRate: 1.5,
    version: 1,
    outcome: 'applied',
    processedAt: '2026-12-01T09:15:00Z',
  },
];

const SAMPLE_ISSUES = {
  'PLAT-1': {
    issue: {
      key: 'PLAT-1',
      projectKey: 'PLAT',
      summary: 'Sensor Assembly Rev A → Rev B Cutover',
      status: 'In Progress',
      type: 'Engineering Change',
      linkedIssues: [
        { key: 'PLAT-2', summary: 'Calibration drift on rev A sensor', status: 'Open', resolved: false },
        { key: 'PLAT-3', summary: 'Update fixture CAD drawing', status: 'Done', resolved: true },
      ],
    },
    cutover: {
      version: 1,
      change: { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1', 'Plant-2'] },
      documentLinks: [{ id: '3833857', title: 'Assembly & Test SOP', reviewedRevision: 'A' }],
      signoffs: [{ role: 'production', fingerprint: 'stale-fp', signedAt: '2026-12-01T10:00:00Z' }],
      reviewTasks: {},
      waves: [{ site: 'Plant-1', status: 'held', targetDate: '2026-12-20', note: 'Hold until LOT-101 cleared' }],
      passports: [],
      history: [
        { at: '2026-12-01T10:00:00Z', summary: 'production sign-off recorded' },
        { at: '2026-12-01T09:45:00Z', summary: 'Configured SNS-400 (A -> B)' },
      ],
    },
    lots: [
      { part: 'SNS-400', lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 12, disposition: 'available', unitCost: 48, dailyBurnRate: 1.5, version: 0 },
      { part: 'SNS-400', lot: 'LOT-102', revision: 'B', site: 'Plant-2', quantity: 50, disposition: 'available', unitCost: 52, dailyBurnRate: 0, version: 0 },
    ],
    documents: [{ id: '3833857', title: 'Assembly & Test SOP', reviewedRevision: 'A', url: 'https://one-atlas-eati.atlassian.net/wiki' }],
  },
  'PLAT-4': {
    issue: {
      key: 'PLAT-4',
      projectKey: 'PLAT',
      summary: 'Valve Controller Rev R1 → R2 Cutover',
      status: 'To Do',
      type: 'Engineering Change',
      linkedIssues: [],
    },
    cutover: {
      version: 1,
      change: { part: 'VLV-210', fromRevision: 'R1', toRevision: 'R2', effectiveDate: '2026-12-24', sites: ['Plant-2'] },
      documentLinks: [{ id: '3833858', title: 'Valve Pressure Test', reviewedRevision: 'R2' }],
      signoffs: [],
      reviewTasks: {},
      waves: [{ site: 'Plant-2', status: 'planned', targetDate: '2026-12-24', note: '' }],
      passports: [],
      history: [{ at: '2026-12-01T11:00:00Z', summary: 'Configured VLV-210 (R1 -> R2)' }],
    },
    lots: [
      { part: 'VLV-210', lot: 'LOT-21', revision: 'R1', site: 'Plant-2', quantity: 8, disposition: 'quarantined', version: 1 },
    ],
    documents: [{ id: '3833858', title: 'Valve Pressure Test', reviewedRevision: 'R2' }],
  },
  'PLAT-5': {
    issue: {
      key: 'PLAT-5', projectKey: 'PLAT',
      summary: 'Sensor Assembly Rev B → Rev C Ramp', status: 'To Do', type: 'Engineering Change', linkedIssues: [],
    },
    cutover: {
      version: 1,
      change: { part: 'SNS-400', fromRevision: 'B', toRevision: 'C', effectiveDate: '2026-12-20', sites: ['Plant-1'] },
      documentLinks: [], signoffs: [], reviewTasks: {}, waves: [], passports: [],
      history: [{ at: '2026-12-01T12:00:00Z', summary: 'Configured SNS-400 (B -> C)' }],
    },
    lots: [], documents: [],
  },
};

function evalPreview(cutover, lots, linkedIssues, documents, signoffs) {
  if (!cutover) return { policyVersion: '2026-12-01.1', verdict: 'needs-information', findings: [], reviews: [] };
  const findings = [];
  const sites = new Set(cutover.change.sites);
  for (const lot of lots) {
    if (lot.part === cutover.change.part && lot.revision === cutover.change.fromRevision && sites.has(lot.site) && lot.quantity > 0) {
      if (lot.disposition === 'available') {
        findings.push({ type: 'old-revision-stock', severity: 'blocker', role: 'production', source: `lot:${lot.lot}`, site: lot.site, message: `${lot.quantity} units of revision ${lot.revision} remain at ${lot.site}` });
      } else if (lot.disposition === 'quarantined') {
        findings.push({ type: 'quarantined-old-stock', severity: 'review', role: 'production', source: `lot:${lot.lot}`, site: lot.site, message: `${lot.quantity} units of revision ${lot.revision} are quarantined at ${lot.site}; confirm disposition` });
      }
    }
  }
  for (const issue of linkedIssues) {
    if (!issue.resolved) findings.push({ type: 'open-work', severity: 'blocker', role: 'quality', source: issue.key, message: `${issue.key} is unresolved` });
  }
  for (const doc of documents) {
    if (doc.reviewedRevision !== cutover.change.toRevision) {
      findings.push({ type: 'document-review', severity: 'review', role: 'documentation', source: doc.id, message: `${doc.title} needs review for revision ${cutover.change.toRevision}` });
    }
  }
  const fpSeed = `${cutover.change.part}:${cutover.change.fromRevision}:${cutover.change.toRevision}:${cutover.change.effectiveDate}:${lots.map((l) => `${l.lot}:${l.disposition}:${l.version}`).join(',')}`;
  const reviews = ['production', 'quality', 'documentation'].map((role) => {
    const fp = `${role}-${fpSeed.slice(0, 12)}`;
    const match = (signoffs ?? []).find((s) => s.role === role);
    return { role, fingerprint: fp, status: !match ? 'missing' : match.fingerprint === fp ? 'valid' : 'needs-review' };
  });
  const verdict = findings.some((f) => f.severity === 'blocker')
    ? 'blocked'
    : reviews.some((r) => r.status !== 'valid') || findings.length > 0
      ? 'review-in-progress'
      : 'ready-for-human-approval';
  return { policyVersion: '2026-12-01.1', verdict, findings, reviews };
}

export function isLocalPreview() {
  return Boolean(window.parent === window);
}

export async function getForgeContext() {
  if (isLocalPreview()) {
    return { moduleKey: 'changemap-project-page', extension: { project: { key: 'PLAT' } } };
  }
  const { view } = await import('@forge/bridge');
  return view.getContext();
}

export async function invokeBridge(fn, payload = {}) {
  if (isLocalPreview()) {
    const issueKey = payload.issueKey || 'PLAT-1';
    const entry = SAMPLE_ISSUES[issueKey] ?? SAMPLE_ISSUES['PLAT-1'];
    const now = new Date().toISOString();

    if (fn === 'listChangeQueue') {
      const items = Object.values(SAMPLE_ISSUES).map((item) => {
        const ev = evalPreview(item.cutover, item.lots, item.issue.linkedIssues, item.documents, item.cutover.signoffs);
        return {
          issueKey: item.issue.key,
          projectKey: 'PLAT',
          summary: item.issue.summary,
          part: item.cutover.change.part,
          fromRevision: item.cutover.change.fromRevision,
          toRevision: item.cutover.change.toRevision,
          effectiveDate: item.cutover.change.effectiveDate,
          sites: item.cutover.change.sites,
          verdict: ev.verdict,
          blockerCount: ev.findings.filter((f) => f.severity === 'blocker').length,
          openReviews: ev.reviews.filter((r) => r.status !== 'valid').length,
          waveCount: item.cutover.waves.length,
          passportCount: item.cutover.passports.length,
        };
      });
      return { projectKey: 'PLAT', items, nextCursor: null };
    }

    if (fn === 'listPortfolioConflicts') {
      const queue = await invokeBridge('listChangeQueue');
      return {
        projectKey: queue.projectKey,
        analyzedCount: queue.items.length,
        alerts: detectPortfolioConflicts(queue.items),
        truncated: false,
      };
    }

    if (fn === 'listStreamEvents') {
      const part = payload?.part || '';
      const items = part ? STREAM_EVENTS.filter((e) => e.part === part) : STREAM_EVENTS;
      return { part: part || null, events: items.slice(0, payload?.limit ?? 12) };
    }

    if (fn === 'getConnectionsHealth') {
      try {
        const res = await fetch('/ready');
        if (res.ok) {
          const data = await res.json();
          if (data?.status === 'ready') {
            return {
              siteUrl: window.location.origin,
              remoteInventory: {
                ok: true,
                message: `Render Live (Postgres: ${Boolean(data.postgres)}, Redis: ${Boolean(data.redis)})`,
              },
            };
          }
        }
      } catch {
        // Fallback when running via Vite dev server without backend proxy
      }
      return { siteUrl: 'https://one-atlas-eati.atlassian.net', remoteInventory: { ok: true, message: 'Local Preview Mode' } };
    }

    if (fn === 'saveCutover') {
      entry.cutover = {
        ...entry.cutover,
        version: (entry.cutover?.version ?? 0) + 1,
        change: { part: payload.part, fromRevision: payload.fromRevision, toRevision: payload.toRevision, effectiveDate: payload.effectiveDate, sites: payload.sites },
        documentLinks: payload.documentLinks ?? [],
        history: [...(entry.cutover?.history ?? []), { at: now, summary: `Updated ${payload.part} (${payload.fromRevision} -> ${payload.toRevision})` }],
      };
      entry.documents = payload.documentLinks ?? [];
    } else if (fn === 'recordSignoff') {
      const rest = (entry.cutover.signoffs ?? []).filter((s) => s.role !== payload.role);
      entry.cutover.signoffs = [...rest, { role: payload.role, fingerprint: payload.fingerprint, signedAt: now }];
      entry.cutover.history = [...entry.cutover.history, { at: now, summary: `${payload.role} sign-off recorded` }];
    } else if (fn === 'importInventoryCsv') {
      const lines = payload.csv.trim().split(/\r?\n/).filter(Boolean);
      const cols = (lines[0] || '').split(',').map((s) => s.trim().toLowerCase());
      const rows = lines.slice(1);
      entry.lots = rows.map((line) => {
        const parts = line.split(',').map((s) => s.trim());
        const obj = Object.fromEntries(cols.map((c, idx) => [c, parts[idx]]));
        return {
          part: obj.part,
          revision: obj.revision,
          lot: obj.lot,
          site: obj.site,
          quantity: Number(obj.quantity),
          disposition: obj.disposition,
          unitCost: Number(obj.unitcost ?? obj.unit_cost ?? 0) || 0,
          dailyBurnRate: Number(obj.dailyburnrate ?? obj.daily_burn_rate ?? 0) || 0,
          version: 0,
        };
      });
    } else if (fn === 'publishInventoryEvent') {
      const rest = entry.lots.filter((l) => l.lot !== payload.lot);
      const prev = entry.lots.find((l) => l.lot === payload.lot);
      const unitCost = payload.unitCost !== undefined ? Number(payload.unitCost) : (prev?.unitCost ?? 0);
      const dailyBurnRate = payload.dailyBurnRate !== undefined ? Number(payload.dailyBurnRate) : (prev?.dailyBurnRate ?? 0);
      entry.lots = [
        ...rest,
        {
          part: payload.part,
          lot: payload.lot,
          revision: payload.revision,
          site: payload.site,
          quantity: payload.quantity,
          disposition: payload.disposition,
          unitCost,
          dailyBurnRate,
          version: payload.version,
        },
      ];
      STREAM_EVENTS.unshift({
        eventId: payload.eventId || `evt-${Date.now()}`,
        part: payload.part,
        lot: payload.lot,
        revision: payload.revision,
        site: payload.site,
        quantity: payload.quantity,
        disposition: payload.disposition,
        unitCost,
        dailyBurnRate,
        version: payload.version,
        outcome: 'applied',
        processedAt: now,
      });
    } else if (fn === 'runWhatIf') {
      const mut = payload.mutations ?? {};
      const lotMap = new Map((mut.lotUpdates ?? []).map((u) => [u.lot, u]));
      const resSet = new Set(mut.resolvedIssueKeys ?? []);
      const docSet = new Set(mut.reviewedDocIds ?? []);
      const baseEv = evalPreview(entry.cutover, entry.lots, entry.issue.linkedIssues, entry.documents, entry.cutover.signoffs);
      const simLots = entry.lots.map((l) => (lotMap.has(l.lot) ? { ...l, ...lotMap.get(l.lot) } : l));
      const simIssues = entry.issue.linkedIssues.map((i) => (resSet.has(i.key) ? { ...i, resolved: true } : i));
      const simDocs = entry.documents.map((d) => (docSet.has(d.id) ? { ...d, reviewedRevision: entry.cutover.change.toRevision } : d));
      const simEv = evalPreview(entry.cutover, simLots, simIssues, simDocs, entry.cutover.signoffs);
      return {
        simulated: true,
        canSignOff: false,
        policyVersion: '2026-12-01.1',
        baseVerdict: baseEv.verdict,
        simulatedVerdict: simEv.verdict,
        baseBlockerCount: baseEv.findings.filter((f) => f.severity === 'blocker').length,
        simulatedBlockerCount: simEv.findings.filter((f) => f.severity === 'blocker').length,
        evaluation: simEv,
      };
    } else if (fn === 'saveWave') {
      const rest = (entry.cutover.waves ?? []).filter((w) => w.site !== payload.site);
      entry.cutover.waves = [...rest, { site: payload.site, status: payload.status, targetDate: payload.targetDate || '', note: payload.note || '', updatedAt: now }];
      entry.cutover.history = [...entry.cutover.history, { at: now, summary: `Wave ${payload.site} set to ${payload.status}` }];
    } else if (fn === 'capturePassport') {
      const ev = evalPreview(entry.cutover, entry.lots, entry.issue.linkedIssues, entry.documents, entry.cutover.signoffs);
      const snap = {
        passportId: `pp-${Math.random().toString(16).slice(2, 8)}`,
        issueKey: entry.issue.key,
        cutoverVersion: entry.cutover.version,
        policyVersion: ev.policyVersion,
        capturedAt: now,
        verdict: ev.verdict,
        waves: structuredClone(entry.cutover.waves),
        findings: structuredClone(ev.findings),
      };
      entry.cutover.passports = [...(entry.cutover.passports ?? []), snap];
      entry.cutover.history = [...entry.cutover.history, { at: now, summary: `Captured Passport ${snap.passportId} (${snap.verdict})` }];
    } else if (fn === 'createReviewTask') {
      const key = `PLAT-${10 + Object.keys(entry.cutover.reviewTasks ?? {}).length}`;
      entry.cutover.reviewTasks = { ...(entry.cutover.reviewTasks ?? {}), [payload.role]: { key } };
      entry.cutover.history = [...entry.cutover.history, { at: now, summary: `Created ${payload.role} review task ${key}` }];
    } else if (fn === 'postPassportComment') {
      const targetId = payload.passportId || entry.cutover.passports?.[0]?.passportId || 'pp-preview';
      entry.cutover.history = [...entry.cutover.history, { at: now, summary: `Posted Passport ${targetId} summary to ${entry.issue.key}` }];
      return { posted: true, commentId: `cmt-${Date.now()}`, passportId: targetId };
    } else if (fn === 'listConfluenceSpaces') {
      return [
        { id: '3833858', key: 'ENG', name: 'Manufacturing Engineering', type: 'global' },
        { id: '3833859', key: 'QA', name: 'Quality & Compliance', type: 'global' },
      ];
    } else if (fn === 'publishPassportConfluence') {
      const targetId = payload.passportId || entry.cutover.passports?.[0]?.passportId || `pp-${Math.random().toString(16).slice(2, 8)}`;
      const title = `ChangeMap Passport · ${entry.issue.key} · ${entry.cutover.change.part} (${entry.cutover.change.fromRevision} -> ${entry.cutover.change.toRevision})`;
      const url = 'https://one-atlas-eati.atlassian.net/wiki/spaces/ENG/pages/3833857';
      entry.cutover.confluencePassport = {
        pageId: '3833900',
        spaceId: payload.spaceId || '3833858',
        title,
        url,
        passportId: targetId,
        publishedAt: now,
      };
      entry.cutover.history = [
        ...entry.cutover.history,
        { at: now, summary: `Published Passport ${targetId} to Confluence page "${title}"` },
      ];
      const evaluation = evalPreview(entry.cutover, entry.lots, entry.issue.linkedIssues, entry.documents, entry.cutover.signoffs);
      const economics = computeCutoverEconomics({ change: entry.cutover?.change ?? null, lots: entry.lots });
      return {
        published: true,
        pageId: '3833900',
        title,
        url,
        passportId: targetId,
        state: {
          ...entry,
          evaluation,
          economics,
          graph: { available: true, reason: '', connections: [{ kind: 'owner', label: 'Abhishek Kumar', source: 'Teamwork Graph' }] },
          inventoryConnected: true,
          inventoryError: '',
        },
      };
    } else if (fn === 'getMacroConfig') {
      return { issueKey: window.localStorage.getItem('cm_preview_macro_issue') || 'PLAT-1', source: 'preview' };
    } else if (fn === 'saveMacroConfig') {
      window.localStorage.setItem('cm_preview_macro_issue', payload.issueKey);
      return { issueKey: payload.issueKey, updatedAt: now, source: 'preview' };
    } else if (fn === 'searchCutoverIssues') {
      const q = await invokeBridge('listChangeQueue');
      return { items: q.items };
    } else if (fn === 'runDriftCheck') {
      const q = await invokeBridge('listChangeQueue');
      return {
        projectKey: payload.projectKey || 'PLAT',
        scannedAt: now,
        scannedCount: q.items.length,
        regressedCount: q.items.filter((i) => i.verdict === 'blocked').length,
        changedCount: 0,
        results: q.items.map((i) => ({
          issueKey: i.issueKey,
          part: i.part,
          changed: false,
          regressed: false,
          prevVerdict: i.verdict,
          nextVerdict: i.verdict,
          nextBlockers: i.blockerCount,
          commentPosted: false,
          scannedAt: now,
        })),
      };
    }

    const evaluation = evalPreview(entry.cutover, entry.lots, entry.issue.linkedIssues, entry.documents, entry.cutover.signoffs);
    const economics = computeCutoverEconomics({ change: entry.cutover?.change ?? null, lots: entry.lots });
    return {
      ...entry,
      evaluation,
      economics,
      graph: { available: true, reason: '', connections: [{ kind: 'owner', label: 'Abhishek Kumar', source: 'Teamwork Graph' }] },
      impactGraph: {
        nodes: [
          { id: 'c', type: 'change', label: `${entry.cutover.change.part} (${entry.cutover.change.fromRevision} → ${entry.cutover.change.toRevision})` },
          ...entry.lots.map((l) => ({ id: l.lot, type: 'lot-site', label: `${l.lot} (${l.site}, ${l.quantity} ${l.disposition})` })),
        ],
        edges: entry.lots.map((l) => ({ from: 'c', to: l.lot, relation: 'stocked-at' })),
      },
      inventoryConnected: true,
      inventoryError: '',
    };
  }

  const { invoke } = await import('@forge/bridge');
  return invoke(fn, payload);
}
