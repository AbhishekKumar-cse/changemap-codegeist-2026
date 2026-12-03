import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getForgeContext, invokeBridge, isLocalPreview } from './preview-bridge.js';

const VERDICT_META = {
  'needs-information': {
    label: 'NEEDS INFO',
    tone: 'neutral',
    hint: 'Required source evidence is missing or cutover specification is unconfigured.',
  },
  blocked: {
    label: 'BLOCKED',
    tone: 'danger',
    hint: 'Resolve old-revision available stock or open Jira dependencies before approval.',
  },
  'review-in-progress': {
    label: 'IN REVIEW',
    tone: 'warning',
    hint: 'No stock blockers remain; awaiting role sign-offs or document reviews.',
  },
  'ready-for-human-approval': {
    label: 'READY FOR HUMAN',
    tone: 'success',
    hint: 'All automated evidence checks and role attestations are current. Human release sign-off required.',
  },
};

const ROLE_LABELS = {
  production: 'Manufacturing Eng',
  quality: 'Quality Assurance',
  documentation: 'Supply Chain / Docs',
};

const REVIEW_STATUS_LABELS = {
  valid: 'SIGNED',
  'needs-review': 'RE-SIGN (STALE)',
  missing: 'MISSING',
  'blocked-missing-evidence': 'BLOCKED',
};

const SAMPLE_CSVS = {
  'SNS-400': 'part,revision,lot,site,quantity,disposition\nSNS-400,A,LOT-101,Plant-1,12,available\nSNS-400,B,LOT-102,Plant-2,50,available',
  'VLV-210': 'part,revision,lot,site,quantity,disposition\nVLV-210,R1,LOT-21,Plant-1,8,available\nVLV-210,R2,LOT-22,Plant-2,20,available',
};

function toFormState(cutover) {
  if (!cutover) {
    return { part: '', fromRevision: 'A', toRevision: 'B', effectiveDate: '', sites: '', documentLinks: [] };
  }
  return {
    part: cutover.change.part,
    fromRevision: cutover.change.fromRevision,
    toRevision: cutover.change.toRevision,
    effectiveDate: cutover.change.effectiveDate,
    sites: cutover.change.sites.join(', '),
    documentLinks: cutover.documentLinks ?? [],
  };
}

function formatRole(role) {
  return ROLE_LABELS[role] || role;
}

function StatusBadge({ tone = 'neutral', children }) {
  return (
    <span className={`badge badge-${tone}`}>
      <span className={`led led-${tone}`} />
      {children}
    </span>
  );
}

const Icons = {
  queue: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4h11M2.5 8h11M2.5 12h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
  grid: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  ),
  layers: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2L14 5.5L8 9L2 5.5L8 2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M2 8.5L8 12L14 8.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  pulse: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M1.5 8h3l2-4.5 3 9 2-4.5h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  search: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
  arrowRight: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" stroke="#94a3b8" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  shield: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 1.8L13 3.8v3.7c0 3.2-2.1 5.6-5 6.7-2.9-1.1-5-3.5-5-6.7V3.8L8 1.8z" stroke="#0052cc" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M5.8 8.2l1.5 1.5 3-3.2" stroke="#0052cc" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  bolt: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8l1-5.5z" stroke="#0052cc" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  ),
  stamp: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="#059669" strokeWidth="1.4" />
      <path d="M5.5 8.2l1.8 1.8 3.2-3.6" stroke="#059669" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  close: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
};

function WorkspaceSkeleton() {
  return (
    <div className="skeleton-wrap" aria-label="Loading workspace">
      <div className="skeleton-box" style={{ height: 84 }} />
      <div className="skeleton-box" style={{ height: 112 }} />
      <div className="split-grid">
        <div className="skeleton-box" style={{ height: 260 }} />
        <div className="skeleton-box" style={{ height: 260 }} />
      </div>
    </div>
  );
}

function SidebarRail({
  projectKey,
  viewMode,
  queueItems,
  selectedIssueKey,
  portfolioCount,
  health,
  inventoryConnected,
  openKeyInput,
  setOpenKeyInput,
  busy,
  onSelectQueue,
  onSelectCoordination,
  onSelectHealth,
  onOpenWorkspace,
}) {
  const activeKey = selectedIssueKey || queueItems[0]?.issueKey || `${projectKey || 'PLAT'}-1`;
  const streamLive = health ? health.remoteInventory?.ok : inventoryConnected !== false;

  return (
    <aside className="sidebar-rail" aria-label="ChangeMap navigation">
      <div className="brand-lockup">
        <div className="logo-mark">CM</div>
        <div className="brand-meta">
          <span className="brand-name">ChangeMap</span>
          <span className="brand-sub">REV CUTOVER · {projectKey || 'PLAT'}</span>
        </div>
      </div>

      <form
        className="rail-jump-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (openKeyInput.trim()) onOpenWorkspace(openKeyInput);
        }}
      >
        <div className="rail-jump-input-wrap">
          {Icons.search}
          <input
            className="rail-jump-input"
            aria-label="Jump to Jira issue key"
            placeholder="Open key (e.g. PLAT-1)"
            value={openKeyInput}
            onChange={(e) => setOpenKeyInput(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-neutral btn-sm" disabled={busy || !openKeyInput.trim()}>
          Go
        </button>
      </form>

      <div className="rail-section">
        <span className="rail-heading">Control Tower</span>
        <button
          type="button"
          className={`rail-item ${viewMode === 'queue' ? 'active' : ''}`}
          onClick={onSelectQueue}
          disabled={busy}
        >
          {Icons.queue}
          <span className="rail-item-label">Change Queue</span>
          <span className="rail-count">{queueItems.length}</span>
        </button>

        <button
          type="button"
          className={`rail-item ${viewMode === 'coordination' ? 'active' : ''}`}
          onClick={onSelectCoordination}
          disabled={busy}
        >
          {Icons.grid}
          <span className="rail-item-label">Coordination</span>
          <span className="rail-count">{portfolioCount ?? '—'}</span>
        </button>

        <button
          type="button"
          className={`rail-item ${viewMode === 'workspace' ? 'active' : ''}`}
          onClick={() => onOpenWorkspace(activeKey)}
          disabled={busy}
        >
          {Icons.layers}
          <span className="rail-item-label">Workspace · {activeKey}</span>
        </button>

        <button
          type="button"
          className={`rail-item ${viewMode === 'health' ? 'active' : ''}`}
          onClick={onSelectHealth}
          disabled={busy}
        >
          {Icons.pulse}
          <span className="rail-item-label">Connections</span>
          <span className="rail-count">{streamLive ? 'OK' : 'WARN'}</span>
        </button>
      </div>

      {queueItems.length > 0 && (
        <div className="rail-section">
          <span className="rail-heading">Open Records</span>
          {queueItems.slice(0, 6).map((item) => {
            const tone = VERDICT_META[item.verdict]?.tone || 'neutral';
            const isSelected = viewMode === 'workspace' && selectedIssueKey === item.issueKey;
            return (
              <button
                key={item.issueKey}
                type="button"
                className={`rail-record ${isSelected ? 'active' : ''}`}
                onClick={() => onOpenWorkspace(item.issueKey)}
                disabled={busy}
              >
                <span className={`led led-${tone}`} />
                <div className="rail-record-meta">
                  <span className="rail-record-key">{item.issueKey}</span>
                  <span className="rail-record-part">
                    {item.part} · {item.fromRevision}→{item.toRevision}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="rail-spacer" />

      <div className="rail-footer">
        <div className="rail-footer-title">
          <span className={`led ${streamLive ? 'led-success' : 'led-danger'}`} />
          <span>{streamLive ? 'REDPANDA STREAM · LIVE' : 'REDPANDA STREAM · OFFLINE'}</span>
        </div>
        <span className="rail-footer-sub">
          {isLocalPreview() ? 'preview-bridge · interactive' : 'changemap-ingest · telemetry'}
        </span>
      </div>
    </aside>
  );
}

export default function App() {
  const [forgeCtx, setForgeCtx] = useState(null);
  const [viewMode, setViewMode] = useState('loading'); // queue | coordination | health | workspace
  const [queue, setQueue] = useState({ projectKey: 'PLAT', items: [], nextCursor: null });
  const [portfolio, setPortfolio] = useState(null);
  const [health, setHealth] = useState(null);
  const [selectedIssueKey, setSelectedIssueKey] = useState('');
  const [openKeyInput, setOpenKeyInput] = useState('');
  const [queueFilter, setQueueFilter] = useState('');
  const [queueVerdictFilter, setQueueVerdictFilter] = useState('all');

  const [state, setState] = useState(null);
  const [tab, setTab] = useState('overview');
  const [form, setForm] = useState(() => toFormState(null));
  const [csvText, setCsvText] = useState(SAMPLE_CSVS['SNS-400']);
  const [drawerTab, setDrawerTab] = useState(null); // null | 'event' | 'csv'
  const [eventForm, setEventForm] = useState({
    lot: 'LOT-101',
    revision: 'A',
    site: 'Plant-1',
    quantity: '0',
    disposition: 'consumed',
    version: '1',
  });

  const [whatIfResult, setWhatIfResult] = useState(null);
  const [simLotId, setSimLotId] = useState('LOT-101');
  const [simLotDisp, setSimLotDisp] = useState('consumed');
  const [simResolveAllIssues, setSimResolveAllIssues] = useState(true);
  const [simReviewAllDocs, setSimReviewAllDocs] = useState(true);

  const [waveForm, setWaveForm] = useState({ site: 'Plant-1', status: 'held', targetDate: '', note: '' });
  const [confirmRole, setConfirmRole] = useState('');
  const [confirmPassportCommentId, setConfirmPassportCommentId] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [panelExpanded, setPanelExpanded] = useState(false);

  const toastTimerRef = useRef(null);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const ctx = await getForgeContext();
        if (!active) return;
        setForgeCtx(ctx);
        if (ctx?.moduleKey === 'changemap-project-page') {
          setViewMode('queue');
          const q = await invokeBridge('listChangeQueue', { projectKey: ctx.extension?.project?.key });
          if (active) setQueue(q);
        } else {
          const ik = ctx?.extension?.issue?.key || '';
          setSelectedIssueKey(ik);
          setViewMode('workspace');
          const res = await invokeBridge('getCutoverState', { issueKey: ik });
          if (!active) return;
          setState(res);
          setForm(toFormState(res.cutover));
          setEditing(!res.cutover);
          if (res.lots?.[0]?.lot) setSimLotId(res.lots[0].lot);
        }
      } catch (reason) {
        if (active) setError(reason.message ?? 'Unable to initialize ChangeMap');
      }
    }
    init();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && drawerTab) {
        setDrawerTab(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerTab]);

  function flashToast(message) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(message);
    toastTimerRef.current = setTimeout(() => setToast(''), 4200);
  }

  async function openWorkspace(issueKey, initialTab = 'overview') {
    const clean = issueKey.trim().toUpperCase();
    if (!clean) return;
    setBusy(true);
    setError('');
    setWhatIfResult(null);
    setDrawerTab(null);
    try {
      const res = await invokeBridge('getCutoverState', { issueKey: clean });
      setSelectedIssueKey(clean);
      setState(res);
      setForm(toFormState(res.cutover));
      setEditing(!res.cutover);
      if (res.lots?.[0]) {
        setSimLotId(res.lots[0].lot);
        setEventForm((ef) => ({
          ...ef,
          lot: res.lots[0].lot,
          revision: res.lots[0].revision,
          site: res.lots[0].site,
          version: String((res.lots[0].version ?? 0) + 1),
        }));
      }
      if (res.cutover?.change?.sites?.[0]) {
        setWaveForm((w) => ({ ...w, site: res.cutover.change.sites[0] }));
      }
      setViewMode('workspace');
      setTab(initialTab);
    } catch (reason) {
      setError(reason.message ?? `Could not open ${clean}`);
    } finally {
      setBusy(false);
    }
  }

  async function openQueue() {
    setBusy(true);
    setError('');
    setDrawerTab(null);
    try {
      const q = await invokeBridge('listChangeQueue', { projectKey: forgeCtx?.extension?.project?.key || 'PLAT' });
      setQueue(q);
      setViewMode('queue');
    } catch (reason) {
      setError(reason.message ?? 'Could not load Change Queue');
    } finally {
      setBusy(false);
    }
  }

  async function openHealth() {
    setBusy(true);
    setError('');
    setDrawerTab(null);
    try {
      const h = await invokeBridge('getConnectionsHealth');
      setHealth(h);
      setViewMode('health');
    } catch (reason) {
      setError(reason.message ?? 'Could not check connections');
    } finally {
      setBusy(false);
    }
  }

  async function openCoordination() {
    setBusy(true);
    setError('');
    setDrawerTab(null);
    try {
      const result = await invokeBridge('listPortfolioConflicts', {
        projectKey: forgeCtx?.extension?.project?.key,
      });
      setPortfolio(result);
      setViewMode('coordination');
    } catch (reason) {
      setError(reason.message ?? 'Could not check changes for conflicts');
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('saveCutover', {
        issueKey: selectedIssueKey,
        part: form.part,
        fromRevision: form.fromRevision,
        toRevision: form.toRevision,
        effectiveDate: form.effectiveDate,
        sites: form.sites.split(',').map((s) => s.trim()).filter(Boolean),
        documentLinks: form.documentLinks.filter((d) => d.id.trim() && d.title.trim()),
      });
      setState(next);
      setForm(toFormState(next.cutover));
      setEditing(false);
      flashToast(`Saved cutover v${next.cutover.version}`);
    } catch (reason) {
      setError(reason.message ?? 'Could not save cutover configuration');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignoff(review) {
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('recordSignoff', {
        issueKey: selectedIssueKey,
        role: review.role,
        fingerprint: review.fingerprint,
      });
      setState(next);
      flashToast(`Recorded ${formatRole(review.role)} sign-off`);
    } catch (reason) {
      setError(reason.message ?? 'Could not record sign-off');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportCsv(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('importInventoryCsv', { issueKey: selectedIssueKey, csv: csvText });
      setState(next);
      setDrawerTab(null);
      if (next.lots?.[0]?.lot) setSimLotId(next.lots[0].lot);
      flashToast('Baseline CSV imported to PostgreSQL');
    } catch (reason) {
      setError(reason.message ?? 'CSV import failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh() {
    if (!selectedIssueKey) return openQueue();
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('getCutoverState', { issueKey: selectedIssueKey });
      setState(next);
      flashToast('Synced latest evidence');
    } catch (reason) {
      setError(reason.message ?? 'Could not refresh cutover state');
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishEvent(event) {
    event.preventDefault();
    if (!cutover) return;
    setBusy(true);
    setError('');
    try {
      await invokeBridge('publishInventoryEvent', {
        issueKey: selectedIssueKey,
        eventId: `evt-${Date.now()}`,
        part: cutover.change.part,
        lot: eventForm.lot.trim(),
        revision: eventForm.revision.trim(),
        site: eventForm.site.trim(),
        quantity: Number(eventForm.quantity),
        disposition: eventForm.disposition,
        version: Number(eventForm.version),
      });
      await new Promise((resolve) => setTimeout(resolve, 450));
      const refreshed = await invokeBridge('getCutoverState', { issueKey: selectedIssueKey });
      setState(refreshed);
      setDrawerTab(null);
      flashToast(`Kafka event projected for ${eventForm.lot} (v${eventForm.version})`);
    } catch (reason) {
      setError(reason.message ?? 'Could not publish inventory event');
    } finally {
      setBusy(false);
    }
  }

  async function executeWhatIf(overrides = {}) {
    setBusy(true);
    setError('');
    const targetLot = overrides.lotId ?? simLotId;
    const targetDisp = overrides.disposition ?? simLotDisp;
    const resolveIssues = overrides.resolveIssues ?? simResolveAllIssues;
    const reviewDocs = overrides.reviewDocs ?? simReviewAllDocs;
    try {
      const mutations = {
        lotUpdates: targetLot
          ? [{ lot: targetLot, disposition: targetDisp, quantity: targetDisp === 'consumed' ? 0 : undefined }]
          : [],
        resolvedIssueKeys: resolveIssues ? (issue?.linkedIssues ?? []).map((i) => i.key) : [],
        reviewedDocIds: reviewDocs ? (documents ?? []).map((d) => d.id) : [],
      };
      const sim = await invokeBridge('runWhatIf', { issueKey: selectedIssueKey, mutations });
      setWhatIfResult(sim);
      flashToast('What-if simulation complete (advisory only)');
    } catch (reason) {
      setError(reason.message ?? 'What-if simulation failed');
    } finally {
      setBusy(false);
    }
  }

  function handleRunWhatIf(event) {
    event.preventDefault();
    executeWhatIf();
  }

  async function handleSaveWave(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('saveWave', { issueKey: selectedIssueKey, ...waveForm });
      setState(next);
      flashToast(`Updated rollout wave for ${waveForm.site} (${waveForm.status})`);
    } catch (reason) {
      setError(reason.message ?? 'Could not save rollout wave');
    } finally {
      setBusy(false);
    }
  }

  async function handleCapturePassport() {
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('capturePassport', { issueKey: selectedIssueKey });
      setState(next);
      setTab('passport');
      flashToast('Captured immutable Change Passport snapshot');
    } catch (reason) {
      setError(reason.message ?? 'Could not capture Passport');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTask(role) {
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('createReviewTask', { issueKey: selectedIssueKey, role, confirm: true });
      setState(next);
      setConfirmRole('');
      flashToast(`Created Jira review task for ${formatRole(role)}`);
    } catch (reason) {
      setError(reason.message ?? 'Could not create review task');
    } finally {
      setBusy(false);
    }
  }

  async function handlePostPassportComment(passportId) {
    setBusy(true);
    setError('');
    try {
      const res = await invokeBridge('postPassportComment', { issueKey: selectedIssueKey, passportId, confirm: true });
      setConfirmPassportCommentId('');
      flashToast(`Posted Passport ${res.passportId} summary to ${selectedIssueKey}`);
    } catch (reason) {
      setError(reason.message ?? 'Could not post Passport summary to Jira');
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadPassportJson(pp) {
    const bundle = {
      exportedAt: new Date().toISOString(),
      issueKey: issue?.key || selectedIssueKey,
      part: cutover?.change?.part || '',
      fromRevision: cutover?.change?.fromRevision || '',
      toRevision: cutover?.change?.toRevision || '',
      effectiveDate: cutover?.change?.effectiveDate || '',
      sites: cutover?.change?.sites || [],
      passport: pp,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `changemap-passport-${issue?.key || selectedIssueKey}-${pp.passportId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    flashToast(`Downloaded ${pp.passportId}.json`);
  }

  function handleApplySampleSpec(sampleKey) {
    const presets = {
      'SNS-400': { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: 'Plant-1, Plant-2', documentLinks: [] },
      'VLV-210': { part: 'VLV-210', fromRevision: 'R1', toRevision: 'R2', effectiveDate: '2026-12-24', sites: 'Plant-1, Plant-2', documentLinks: [] },
    };
    const preset = presets[sampleKey];
    if (!preset) return;
    setForm(preset);
    setCsvText(SAMPLE_CSVS[sampleKey] || SAMPLE_CSVS['SNS-400']);
    flashToast(`Filled ${sampleKey} cutover preset`);
  }

  async function handleSaveAndSeedSample(sampleKey = 'SNS-400') {
    const presets = {
      'SNS-400': { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1', 'Plant-2'] },
      'VLV-210': { part: 'VLV-210', fromRevision: 'R1', toRevision: 'R2', effectiveDate: '2026-12-24', sites: ['Plant-1', 'Plant-2'] },
    };
    const spec = presets[sampleKey] || presets['SNS-400'];
    setBusy(true);
    setError('');
    try {
      await invokeBridge('saveCutover', {
        issueKey: selectedIssueKey,
        part: spec.part,
        fromRevision: spec.fromRevision,
        toRevision: spec.toRevision,
        effectiveDate: spec.effectiveDate,
        sites: spec.sites,
        documentLinks: [],
      });
      const seeded = await invokeBridge('importInventoryCsv', {
        issueKey: selectedIssueKey,
        csv: SAMPLE_CSVS[sampleKey] || SAMPLE_CSVS['SNS-400'],
      });
      setState(seeded);
      setForm(toFormState(seeded.cutover));
      setEditing(false);
      setTab('overview');
      if (seeded.lots?.[0]?.lot) setSimLotId(seeded.lots[0].lot);
      flashToast(`Loaded ${spec.part} sample cutover & inventory baseline`);
    } catch (reason) {
      setError(reason.message ?? 'Could not load sample cutover scenario');
    } finally {
      setBusy(false);
    }
  }

  const issue = state?.issue;
  const cutover = state?.cutover;
  const evaluation = state?.evaluation;
  const lots = state?.lots ?? [];
  const documents = state?.documents ?? [];
  const waves = cutover?.waves ?? [];
  const passports = cutover?.passports ?? [];
  const verdictMeta = VERDICT_META[evaluation?.verdict] ?? VERDICT_META['needs-information'];

  const blockersCount = (evaluation?.findings ?? []).filter((f) => f.severity === 'blocker' || f.severity === 'missing-evidence').length;
  const reviewsCount = (evaluation?.findings ?? []).filter((f) => f.severity === 'review').length;
  const validSignoffs = (evaluation?.reviews ?? []).filter((r) => r.status === 'valid').length;
  const totalRoles = evaluation?.reviews?.length || 3;
  const oldAvailableUnits = cutover
    ? lots
        .filter((l) => l.revision === cutover.change.fromRevision && l.quantity > 0 && l.disposition === 'available')
        .reduce((sum, l) => sum + Number(l.quantity || 0), 0)
    : 0;
  const oldAvailableLots = cutover
    ? lots.filter((l) => l.revision === cutover.change.fromRevision && l.quantity > 0 && l.disposition === 'available').length
    : 0;

  const queueCounts = useMemo(() => {
    const all = queue.items || [];
    return {
      total: all.length,
      blocked: all.filter((i) => i.verdict === 'blocked').length,
      review: all.filter((i) => i.verdict === 'review-in-progress').length,
      ready: all.filter((i) => i.verdict === 'ready-for-human-approval').length,
    };
  }, [queue.items]);

  const filteredQueueItems = useMemo(() => {
    const q = queueFilter.trim().toLowerCase();
    return (queue.items || []).filter((item) => {
      if (queueVerdictFilter !== 'all' && item.verdict !== queueVerdictFilter) return false;
      if (!q) return true;
      return (
        item.issueKey.toLowerCase().includes(q) ||
        item.part.toLowerCase().includes(q) ||
        (item.summary || '').toLowerCase().includes(q) ||
        (item.sites || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [queue.items, queueFilter, queueVerdictFilter]);

  const isProjectPage = forgeCtx?.moduleKey === 'changemap-project-page';
  const projectKey = queue.projectKey || forgeCtx?.extension?.project?.key || issue?.projectKey || 'PLAT';

  const latestPassport = passports.length > 0 ? passports[passports.length - 1] : null;
  const primaryStampFp = evaluation?.reviews?.[0]?.fingerprint || 'pending-evaluation';

  const blastStages = useMemo(() => {
    if (!cutover) return [];
    const oldLotsList = lots.filter((l) => l.revision === cutover.change.fromRevision && l.quantity > 0);
    const newLotsList = lots.filter((l) => l.revision === cutover.change.toRevision);
    const openJira = (issue?.linkedIssues ?? []).filter((li) => !li.resolved);
    const pendingDocs = documents.filter((d) => d.unavailable || d.reviewedRevision !== cutover.change.toRevision);

    return [
      {
        step: '01 · OLD-REV STOCK',
        title: oldLotsList.length > 0 ? `${oldLotsList[0].lot} · ${oldLotsList[0].quantity}u ${oldLotsList[0].disposition}` : `No ${cutover.change.fromRevision} stock`,
        sub: oldLotsList.length > 0 ? `${oldLotsList[0].site} · ${cutover.change.part} Rev ${cutover.change.fromRevision}` : `Rev ${cutover.change.fromRevision} clear`,
        tone: oldAvailableLots > 0 ? 'danger' : oldLotsList.length > 0 ? 'warning' : 'success',
        pill: oldAvailableLots > 0 ? 'BLOCKER' : oldLotsList.length > 0 ? 'CHECK' : 'CLEAR',
        targetTab: 'inventory',
      },
      {
        step: '02 · TARGET SITES & BOM',
        title: `${cutover.change.sites.join(' · ') || 'No sites'}`,
        sub: newLotsList.length > 0 ? `${newLotsList[0].lot} (${newLotsList[0].quantity}u Rev ${cutover.change.toRevision}) staged` : `${waves.length} wave(s) tracked`,
        tone: waves.some((w) => w.status === 'held') ? 'warning' : 'neutral',
        pill: waves.some((w) => w.status === 'held') ? 'HELD WAVE' : 'COORDINATE',
        targetTab: 'waves',
      },
      {
        step: '03 · CONFLUENCE DOCS',
        title: documents[0] ? documents[0].title : 'No linked specs',
        sub: documents.length > 0 ? `${documents.length} linked · Rev target ${cutover.change.toRevision}` : 'Attach SOP or test spec',
        tone: pendingDocs.length > 0 ? 'warning' : documents.length > 0 ? 'success' : 'neutral',
        pill: pendingDocs.length > 0 ? `${pendingDocs.length} REVIEW` : documents.length > 0 ? 'VERIFIED' : 'NONE',
        targetTab: 'signoffs',
      },
      {
        step: '04 · JIRA RELEASE GATE',
        title: `${issue?.key || selectedIssueKey} · Sign-Offs`,
        sub: `${validSignoffs}/${totalRoles} signed · ${openJira.length} open dep(s)`,
        tone: blockersCount > 0 || validSignoffs < totalRoles ? 'danger' : 'success',
        pill: validSignoffs === totalRoles && blockersCount === 0 ? 'READY' : `${totalRoles - validSignoffs} PENDING`,
        targetTab: 'signoffs',
      },
    ];
  }, [cutover, lots, documents, issue, waves, validSignoffs, totalRoles, blockersCount, oldAvailableLots, selectedIssueKey]);

  function openFindingTarget(finding) {
    if (finding.type.includes('stock')) {
      const lotId = String(finding.source || '').replace(/^lot:/i, '').trim();
      if (lotId) setSimLotId(lotId);
      setSimLotDisp('consumed');
      setTab('inventory');
    } else {
      setTab('signoffs');
    }
  }

  function renderDrawer() {
    if (!drawerTab || !cutover) return null;
    const oldLot = lots.find((l) => l.revision === cutover.change.fromRevision && l.quantity > 0);
    return (
      <div className="drawer-backdrop" onClick={() => setDrawerTab(null)} role="presentation">
        <aside
          className="drawer-sheet"
          aria-label="Inventory stream and CSV drawer"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="drawer-head">
            <div>
              <h2 className="panel-title">Inventory Stream · {cutover.change.part}</h2>
              <span className="ledger-detail">Updates evaluate readiness immediately after ingest.</span>
            </div>
            <button type="button" className="btn btn-subtle btn-icon" aria-label="Close drawer" onClick={() => setDrawerTab(null)}>
              {Icons.close}
            </button>
          </div>

          <div className="drawer-tabs">
            <button
              type="button"
              className={`seg-btn ${drawerTab === 'event' ? 'active' : ''}`}
              onClick={() => setDrawerTab('event')}
            >
              Publish Kafka Event
            </button>
            <button
              type="button"
              className={`seg-btn ${drawerTab === 'csv' ? 'active' : ''}`}
              onClick={() => setDrawerTab('csv')}
            >
              Import CSV Baseline
            </button>
          </div>

          <div className="drawer-body">
            {drawerTab === 'event' && (
              <form className="form-stack" onSubmit={handlePublishEvent}>
                {oldLot && (
                  <div className="panel" style={{ background: 'var(--bg-subtle)' }}>
                    <div className="panel-body" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="ledger-detail">
                        Quick fill: consume <strong className="mono">{oldLot.lot}</strong> ({oldLot.quantity}u)
                      </span>
                      <button
                        type="button"
                        className="btn btn-neutral btn-sm"
                        onClick={() => setEventForm({
                          lot: oldLot.lot,
                          revision: oldLot.revision,
                          site: oldLot.site,
                          quantity: '0',
                          disposition: 'consumed',
                          version: String((oldLot.version ?? 0) + 1),
                        })}
                      >
                        Prefill Consume
                      </button>
                    </div>
                  </div>
                )}

                <div className="field-grid-2">
                  <label className="field">
                    <span className="field-label">Lot ID</span>
                    <input className="input mono" required value={eventForm.lot} onChange={(e) => setEventForm({ ...eventForm, lot: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Revision</span>
                    <input className="input mono" required value={eventForm.revision} onChange={(e) => setEventForm({ ...eventForm, revision: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Plant / Site</span>
                    <input className="input" required value={eventForm.site} onChange={(e) => setEventForm({ ...eventForm, site: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Quantity</span>
                    <input className="input mono" required type="number" min="0" value={eventForm.quantity} onChange={(e) => setEventForm({ ...eventForm, quantity: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Disposition</span>
                    <select className="select mono" value={eventForm.disposition} onChange={(e) => setEventForm({ ...eventForm, disposition: e.target.value })}>
                      <option value="available">available</option>
                      <option value="quarantined">quarantined</option>
                      <option value="consumed">consumed</option>
                      <option value="scrapped">scrapped</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Monotonic Version</span>
                    <input className="input mono" required type="number" min="1" value={eventForm.version} onChange={(e) => setEventForm({ ...eventForm, version: e.target.value })} />
                  </label>
                </div>

                <div className="btn-row" style={{ marginTop: 6 }}>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Publishing…' : 'Publish Kafka Event'}
                  </button>
                  <button type="button" className="btn btn-subtle" onClick={() => setDrawerTab(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {drawerTab === 'csv' && (
              <form className="form-stack" onSubmit={handleImportCsv}>
                <div className="btn-row">
                  <button type="button" className="btn btn-neutral btn-sm" onClick={() => setCsvText(SAMPLE_CSVS['SNS-400'])}>Load SNS-400</button>
                  <button type="button" className="btn btn-neutral btn-sm" onClick={() => setCsvText(SAMPLE_CSVS['VLV-210'])}>Load VLV-210</button>
                </div>
                <label className="field">
                  <span className="field-label">Inventory CSV Payload</span>
                  <textarea className="textarea" rows={7} required value={csvText} onChange={(e) => setCsvText(e.target.value)} />
                </label>
                <div className="btn-row">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Importing…' : 'Import Baseline'}
                  </button>
                  <button type="button" className="btn btn-subtle" onClick={() => setDrawerTab(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </aside>
      </div>
    );
  }

  function renderWorkspaceBody() {
    if (!error && !state) {
      return <WorkspaceSkeleton />;
    }
    if (!issue) return null;

    return (
      <>
        {/* Spec Header Strip */}
        <section className="spec-header">
          <div className="spec-title-row">
            <div className="spec-title-block">
              <div className="spec-status-line">
                <StatusBadge tone={verdictMeta.tone}>
                  {verdictMeta.label}
                  {blockersCount > 0 ? ` · ${blockersCount} GATE${blockersCount > 1 ? 'S' : ''}` : ''}
                </StatusBadge>
                {evaluation?.policyVersion && (
                  <span className="spec-meta-note">Policy {evaluation.policyVersion}</span>
                )}
                {isLocalPreview() && (
                  <span className="badge badge-brand">Interactive Preview</span>
                )}
              </div>
              <h1 className="spec-title">
                {cutover ? `${cutover.change.part} · ${issue.summary}` : `${issue.key}: ${issue.summary}`}
              </h1>
            </div>

            {cutover && !editing && (
              <div className="spec-grid">
                <div className="spec-cell">
                  <span className="spec-cell-k">Revision Delta</span>
                  <span className="spec-cell-v">
                    {cutover.change.fromRevision} → {cutover.change.toRevision}
                  </span>
                </div>
                <div className="spec-cell">
                  <span className="spec-cell-k">Effective Date</span>
                  <span className="spec-cell-v">{cutover.change.effectiveDate || 'TBD'}</span>
                </div>
                <div className="spec-cell">
                  <span className="spec-cell-k">Target Plants</span>
                  <span className="spec-cell-v">{cutover.change.sites.join(' · ') || '—'}</span>
                </div>
                <div className="spec-cell">
                  <span className="spec-cell-k">Sign-Offs</span>
                  <span className="spec-cell-v">
                    {validSignoffs} / {totalRoles}
                  </span>
                </div>
                <div className="spec-cell-action">
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => setEditing(true)}
                    disabled={busy}
                  >
                    Edit v{cutover.version}
                  </button>
                </div>
              </div>
            )}
          </div>

          {cutover && !editing && (
            <nav className="workspace-tabs" aria-label="Cutover workspace sections">
              <button type="button" className={`w-tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>
                Overview &amp; Trace
              </button>
              <button type="button" className={`w-tab ${tab === 'inventory' ? 'active' : ''}`} onClick={() => setTab('inventory')}>
                Inventory &amp; What-If ({lots.length})
              </button>
              <button type="button" className={`w-tab ${tab === 'signoffs' ? 'active' : ''}`} onClick={() => setTab('signoffs')}>
                Plan &amp; Sign-Offs ({validSignoffs}/{totalRoles})
              </button>
              <button type="button" className={`w-tab ${tab === 'waves' ? 'active' : ''}`} onClick={() => setTab('waves')}>
                Site Rollout ({waves.length})
              </button>
              <button type="button" className={`w-tab ${tab === 'passport' ? 'active' : ''}`} onClick={() => setTab('passport')}>
                Change Passport ({passports.length})
              </button>
            </nav>
          )}
        </section>

        <div className="canvas">
          {editing && (
            <section className="panel">
              <div className="panel-head">
                <h2 className="panel-title">{cutover ? 'Update Cutover Specification' : 'Configure Revision Cutover'}</h2>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => handleApplySampleSpec('SNS-400')}
                    disabled={busy}
                  >
                    Fill SNS-400
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => handleApplySampleSpec('VLV-210')}
                    disabled={busy}
                  >
                    Fill VLV-210
                  </button>
                  <button
                    type="button"
                    className="btn btn-cobalt btn-sm"
                    onClick={() => handleSaveAndSeedSample('SNS-400')}
                    disabled={busy}
                  >
                    Save &amp; Import Sample Stock
                  </button>
                  {cutover && (
                    <button
                      type="button"
                      className="btn btn-neutral btn-sm"
                      onClick={() => { setForm(toFormState(cutover)); setEditing(false); }}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
              <form className="panel-body form-stack" onSubmit={handleSave}>
                <div className="field-grid-2">
                  <label className="field">
                    <span className="field-label">Part ID</span>
                    <input className="input mono" required value={form.part} onChange={(e) => setForm({ ...form, part: e.target.value })} placeholder="SNS-400" />
                  </label>
                  <label className="field">
                    <span className="field-label">Effective Date</span>
                    <input className="input mono" required type="date" value={form.effectiveDate} onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Old Revision</span>
                    <input className="input mono" required value={form.fromRevision} onChange={(e) => setForm({ ...form, fromRevision: e.target.value })} placeholder="A" />
                  </label>
                  <label className="field">
                    <span className="field-label">New Revision</span>
                    <input className="input mono" required value={form.toRevision} onChange={(e) => setForm({ ...form, toRevision: e.target.value })} placeholder="B" />
                  </label>
                </div>

                <label className="field">
                  <span className="field-label">Affected Plants / Sites (comma-separated)</span>
                  <input className="input" required value={form.sites} onChange={(e) => setForm({ ...form, sites: e.target.value })} placeholder="Plant-1, Plant-2" />
                </label>

                <div className="panel" style={{ background: 'var(--bg-subtle)' }}>
                  <div className="panel-head">
                    <span className="panel-title">Linked Confluence / Test Instructions</span>
                    <button
                      type="button"
                      className="btn btn-neutral btn-sm"
                      onClick={() => setForm((p) => ({ ...p, documentLinks: [...p.documentLinks, { id: '', title: '', reviewedRevision: '', url: '' }] }))}
                    >
                      + Add document
                    </button>
                  </div>
                  <div className="panel-body form-stack">
                    {form.documentLinks.length === 0 && (
                      <span className="spec-meta-note">No linked Confluence specifications yet.</span>
                    )}
                    {form.documentLinks.map((doc, index) => (
                      <div className="doc-edit-row" key={index}>
                        <input className="input mono" placeholder="Page ID" value={doc.id} onChange={(e) => setForm((p) => ({ ...p, documentLinks: p.documentLinks.map((d, i) => (i === index ? { ...d, id: e.target.value } : d)) }))} />
                        <input className="input" placeholder="Document title" value={doc.title} onChange={(e) => setForm((p) => ({ ...p, documentLinks: p.documentLinks.map((d, i) => (i === index ? { ...d, title: e.target.value } : d)) }))} />
                        <input className="input mono" placeholder="Rev" value={doc.reviewedRevision ?? ''} onChange={(e) => setForm((p) => ({ ...p, documentLinks: p.documentLinks.map((d, i) => (i === index ? { ...d, reviewedRevision: e.target.value } : d)) }))} />
                        <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => setForm((p) => ({ ...p, documentLinks: p.documentLinks.filter((_, i) => i !== index) }))}>Remove</button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="btn-row">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Save Cutover Specification'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {cutover && !editing && tab === 'overview' && (
            <>
              {/* Clickable 4-Stage Blast Radius Trace */}
              <section className="trace-panel" aria-label="Change blast-radius trace">
                <div className="trace-head">
                  <span className="panel-title">Change Blast-Radius Trace · {issue.key}</span>
                  <span className="panel-sub" style={{ color: blockersCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                    Click any stage to inspect · {blockersCount} blocker(s)
                  </span>
                </div>
                <div className="trace-grid">
                  {blastStages.map((st, idx) => (
                    <React.Fragment key={st.step}>
                      <button
                        type="button"
                        className={`trace-node tone-${st.tone}`}
                        onClick={() => setTab(st.targetTab)}
                      >
                        <div className="trace-node-top">
                          <span className="trace-step">{st.step}</span>
                          <span className={`trace-pill ${st.tone}`}>{st.pill}</span>
                        </div>
                        <span className="trace-title">{st.title}</span>
                        <span className="trace-sub">{st.sub}</span>
                      </button>
                      {idx < blastStages.length - 1 && (
                        <div className="trace-arrow">{Icons.arrowRight}</div>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              </section>

              {/* 65 / 35 Split */}
              <div className="split-grid">
                <div className="col-stack">
                  <section className="panel">
                    <div className="panel-head">
                      <h2 className="panel-title">Policy Findings &amp; Release Gates</h2>
                      <span className="panel-sub" style={{ color: blockersCount > 0 ? 'var(--danger)' : 'var(--ink-subtle)' }}>
                        {blockersCount} BLOCKING · {reviewsCount} REVIEW
                      </span>
                    </div>
                    {evaluation.findings.length === 0 ? (
                      <p className="empty-note">All automated release checks passed. Ready for role sign-offs.</p>
                    ) : (
                      evaluation.findings.map((finding, index) => {
                        const tone = finding.severity === 'review' ? 'warning' : 'danger';
                        const sevLabel = finding.severity === 'missing-evidence' ? 'BLOCKER' : finding.severity.toUpperCase();
                        return (
                          <div className="ledger-row" key={`${finding.type}-${index}`}>
                            <div className="ledger-row-main">
                              <div className="ledger-code-line">
                                <StatusBadge tone={tone}>{sevLabel}</StatusBadge>
                                <span className="ledger-code">{finding.type.toUpperCase()}</span>
                                <span className="ledger-code">· {finding.source}</span>
                              </div>
                              <span className="ledger-title">{finding.message}</span>
                              <span className="ledger-detail">Owner: {formatRole(finding.role)}</span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-neutral btn-sm"
                              onClick={() => openFindingTarget(finding)}
                            >
                              {finding.type.includes('stock') ? 'Simulate Fix →' : 'Inspect →'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </section>

                  <section className="panel">
                    <div className="panel-head">
                      <h2 className="panel-title">Live Inventory Snapshot</h2>
                      <div className="btn-row">
                        <span className="panel-sub">{lots.length} active lot(s) · {cutover.change.part}</span>
                        <button type="button" className="btn btn-neutral btn-sm" onClick={() => setDrawerTab('event')} disabled={busy}>
                          Stream Event
                        </button>
                        <button type="button" className="btn btn-subtle btn-sm" onClick={() => setTab('inventory')}>
                          What-If →
                        </button>
                      </div>
                    </div>
                    {lots.length === 0 ? (
                      <p className="empty-note">No inventory lots streamed yet for {cutover.change.part}. Use Stream Event to publish or import CSV.</p>
                    ) : (
                      <div className="table-scroll">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Lot ID</th>
                              <th>Revision</th>
                              <th>Plant / Site</th>
                              <th>Qty</th>
                              <th>Disposition</th>
                              <th>Cutover Impact</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lots.map((lot) => {
                              const isBlocker = lot.revision === cutover.change.fromRevision && lot.quantity > 0 && lot.disposition === 'available';
                              return (
                                <tr key={lot.lot} className={isBlocker ? 'tr-alert' : ''}>
                                  <td className="mono"><strong>{lot.lot}</strong></td>
                                  <td className="mono">{lot.revision}</td>
                                  <td>{lot.site}</td>
                                  <td className="mono">{lot.quantity}</td>
                                  <td className="mono">{lot.disposition.toUpperCase()}</td>
                                  <td>
                                    <span style={{ fontWeight: 600, color: isBlocker ? 'var(--danger)' : 'var(--ok)' }}>
                                      {isBlocker ? `Blocks Rev ${cutover.change.toRevision}` : 'Staged / Clear'}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  <section className="panel">
                    <div className="panel-head">
                      <h2 className="panel-title">Connected Context (Jira, Confluence &amp; Teamwork Graph)</h2>
                      <span className="panel-sub">
                        {issue.linkedIssues.length} Jira · {documents.length} Docs
                      </span>
                    </div>
                    {issue.linkedIssues.length === 0 && documents.length === 0 && !(state.graph?.connections?.length > 0) ? (
                      <p className="empty-note">{state.graph?.reason || 'No linked dependencies or Confluence specs attached.'}</p>
                    ) : (
                      <div>
                        {issue.linkedIssues.map((linked) => (
                          <div className="ledger-row" key={linked.key}>
                            <div className="ledger-row-main">
                              <div className="ledger-code-line">
                                <span className="badge">{linked.key}</span>
                                <span className="ledger-title">{linked.summary}</span>
                              </div>
                              <span className="ledger-detail">Status: {linked.status}</span>
                            </div>
                          </div>
                        ))}
                        {documents.map((doc) => (
                          <div className="ledger-row" key={doc.id}>
                            <div className="ledger-row-main">
                              <div className="ledger-code-line">
                                <StatusBadge tone={doc.unavailable ? 'danger' : doc.reviewedRevision === cutover.change.toRevision ? 'success' : 'warning'}>
                                  {doc.unavailable ? 'No Access' : `Rev ${doc.reviewedRevision || '—'}`}
                                </StatusBadge>
                                <span className="ledger-title">
                                  {doc.unavailable ? 'Unavailable to current user' : doc.url ? <a href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a> : doc.title}
                                </span>
                              </div>
                              <span className="ledger-detail mono">Confluence Doc {doc.id}</span>
                            </div>
                          </div>
                        ))}
                        {(state.graph?.connections ?? []).map((item, idx) => (
                          <div className="ledger-row" key={`${item.kind}-${idx}`}>
                            <div className="ledger-row-main">
                              <div className="ledger-code-line">
                                <span className="badge">{item.kind}</span>
                                <span className="ledger-title">{item.label}</span>
                              </div>
                              <span className="ledger-detail">{item.source}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                {/* Right Column: Human Approval Gate & Stamp */}
                <div className="col-stack">
                  <section className="panel">
                    <div className="panel-head" style={{ borderBottom: 'none' }}>
                      <h2 className="panel-title">{Icons.shield} Human Approval Gate</h2>
                      <span className="mono" style={{ fontWeight: 600, color: 'var(--cobalt)' }}>
                        {validSignoffs} / {totalRoles}
                      </span>
                    </div>
                    <div className="gate-progress-bar" aria-hidden="true">
                      {evaluation.reviews.map((r) => (
                        <div
                          key={r.role}
                          className={`gate-seg ${r.status === 'valid' ? 'ok' : r.status === 'blocked-missing-evidence' ? 'danger' : 'warn'}`}
                        />
                      ))}
                    </div>

                    {evaluation.reviews.map((review) => {
                      const isSigned = review.status === 'valid';
                      const blockedMissing = review.status === 'blocked-missing-evidence';
                      const label = REVIEW_STATUS_LABELS[review.status] || review.status;
                      return (
                        <div className="ledger-row" key={review.role}>
                          <div className="ledger-row-main">
                            <div className="ledger-code-line">
                              <span className={`led ${isSigned ? 'led-success' : blockedMissing ? 'led-danger' : 'led-warning'}`} />
                              <span className="ledger-title">{formatRole(review.role)}</span>
                            </div>
                            <span className="ledger-detail mono">
                              {isSigned
                                ? `Signed · ${review.fingerprint.slice(0, 12)}…`
                                : review.status === 'needs-review'
                                  ? 'Evidence changed — re-sign required'
                                  : label}
                            </span>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-sm ${isSigned ? 'btn-subtle' : 'btn-neutral'}`}
                            disabled={busy || isSigned || blockedMissing}
                            onClick={() => handleSignoff(review)}
                          >
                            {isSigned ? 'Signed' : blockedMissing ? 'Blocked' : 'Sign Off'}
                          </button>
                        </div>
                      );
                    })}
                    <div className="gate-footer">
                      <p className="gate-footer-note">
                        Human release requires zero old-revision blockers and all {totalRoles} current role attestations.
                      </p>
                      <div className="btn-row">
                        <button type="button" className="btn btn-neutral btn-sm" onClick={() => setTab('signoffs')}>
                          Manage Tasks
                        </button>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('inventory')}>
                          Open What-If
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className="panel">
                    <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span className="spec-cell-k">Change Passport Evidence Stamp</span>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink)', wordBreak: 'break-all' }}>
                        {latestPassport ? `Latest: ${latestPassport.passportId}` : `Digest seed: ${primaryStampFp}`}
                      </span>
                      <span className="ledger-detail">
                        {passports.length} snapshot(s) frozen · Immutable audit dossier
                      </span>
                      <div className="btn-row" style={{ marginTop: 4 }}>
                        <button type="button" className="btn btn-neutral btn-sm" disabled={busy} onClick={handleCapturePassport}>
                          Freeze Snapshot
                        </button>
                        <button type="button" className="btn btn-subtle btn-sm" onClick={() => setTab('passport')}>
                          View Dossier →
                        </button>
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            </>
          )}

          {cutover && !editing && tab === 'inventory' && (
            <div className="split-even">
              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">Live Inventory Projection · {cutover.change.part}</h2>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-neutral btn-sm"
                      onClick={() => setDrawerTab('csv')}
                      disabled={busy}
                    >
                      Import CSV
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setDrawerTab('event')}
                      disabled={busy}
                    >
                      Publish Kafka Event
                    </button>
                  </div>
                </div>

                {lots.length === 0 ? (
                  <p className="empty-note">No inventory lots recorded for {cutover.change.part}. Click Import CSV or Publish Kafka Event to stream lot data.</p>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Lot</th>
                          <th>Rev</th>
                          <th>Site</th>
                          <th>Qty</th>
                          <th>Disposition</th>
                          <th>Ver</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lots.map((lot) => {
                          const isAlert = lot.revision === cutover.change.fromRevision && lot.quantity > 0 && lot.disposition === 'available';
                          return (
                            <tr key={lot.lot} className={isAlert ? 'tr-alert' : ''}>
                              <td className="mono"><strong>{lot.lot}</strong></td>
                              <td className="mono">{lot.revision}</td>
                              <td>{lot.site}</td>
                              <td className="mono">{lot.quantity}</td>
                              <td>
                                <StatusBadge tone={isAlert ? 'danger' : lot.disposition === 'quarantined' ? 'warning' : 'success'}>
                                  {lot.disposition}
                                </StatusBadge>
                              </td>
                              <td className="mono">v{lot.version}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Right: Counterfactual What-If Matrix */}
              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">{Icons.bolt} Counterfactual What-If Matrix</h2>
                  <StatusBadge tone="brand">Dry-Run · Non-Mutating</StatusBadge>
                </div>

                <form className="sim-controls" onSubmit={handleRunWhatIf}>
                  <div className="preset-strip">
                    <span className="spec-cell-k">Quick Hypothesis:</span>
                    <button
                      type="button"
                      className="btn btn-neutral btn-sm"
                      disabled={busy}
                      onClick={() => {
                        const old = lots.find((l) => l.revision === cutover.change.fromRevision) || lots[0];
                        if (old) setSimLotId(old.lot);
                        setSimLotDisp('consumed');
                        setSimResolveAllIssues(true);
                        setSimReviewAllDocs(true);
                        executeWhatIf({ lotId: old?.lot || simLotId, disposition: 'consumed', resolveIssues: true, reviewDocs: true });
                      }}
                    >
                      Clear All Blockers
                    </button>
                  </div>

                  <div className="field-grid-2">
                    <label className="field">
                      <span className="field-label">Target Lot</span>
                      {lots.length > 0 ? (
                        <select className="select mono" value={simLotId} onChange={(e) => setSimLotId(e.target.value)}>
                          {lots.map((l) => (
                            <option key={l.lot} value={l.lot}>
                              {l.lot} (Rev {l.revision} · {l.quantity}u @ {l.site})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          className="input mono"
                          value={simLotId}
                          onChange={(e) => setSimLotId(e.target.value)}
                          placeholder="LOT-101"
                        />
                      )}
                    </label>
                    <label className="field">
                      <span className="field-label">Simulated Disposition</span>
                      <select className="select" value={simLotDisp} onChange={(e) => setSimLotDisp(e.target.value)}>
                        <option value="consumed">consumed (qty 0)</option>
                        <option value="quarantined">quarantined</option>
                        <option value="scrapped">scrapped</option>
                      </select>
                    </label>
                  </div>

                  <div className="btn-row" style={{ justifyContent: 'space-between' }}>
                    <div className="form-stack" style={{ gap: 6 }}>
                      <label className="check-label">
                        <input type="checkbox" checked={simResolveAllIssues} onChange={(e) => setSimResolveAllIssues(e.target.checked)} />
                        Resolve linked Jira dependencies
                      </label>
                      <label className="check-label">
                        <input type="checkbox" checked={simReviewAllDocs} onChange={(e) => setSimReviewAllDocs(e.target.checked)} />
                        Mark accessible Confluence docs reviewed
                      </label>
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={busy}>
                      {busy ? 'Simulating…' : 'Run Simulation'}
                    </button>
                  </div>
                </form>

                {whatIfResult ? (
                  <div className="diff-grid">
                    <div className="diff-col">
                      <span className="spec-cell-k">Current Baseline</span>
                      <div>
                        <StatusBadge tone={VERDICT_META[whatIfResult.baseVerdict]?.tone || 'neutral'}>
                          {VERDICT_META[whatIfResult.baseVerdict]?.label || whatIfResult.baseVerdict}
                        </StatusBadge>
                      </div>
                      <strong>{whatIfResult.baseBlockerCount} open blocker(s)</strong>
                      <span className="ledger-detail">Live operational posture</span>
                    </div>

                    <div className={`diff-col ${whatIfResult.simulatedBlockerCount === 0 ? 'sim-ok' : 'sim-warn'}`}>
                      <span className="spec-cell-k">Simulated Outcome</span>
                      <div>
                        <StatusBadge tone={VERDICT_META[whatIfResult.simulatedVerdict]?.tone || 'neutral'}>
                          {VERDICT_META[whatIfResult.simulatedVerdict]?.label || whatIfResult.simulatedVerdict}
                        </StatusBadge>
                      </div>
                      <strong>{whatIfResult.simulatedBlockerCount} blocker(s) remaining</strong>
                      <span className="ledger-detail">
                        Delta: {whatIfResult.simulatedBlockerCount - whatIfResult.baseBlockerCount} blockers
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="empty-note">
                    Pick a hypothesis or click <strong>Clear All Blockers</strong> above to preview how stock disposition shifts release readiness.
                  </p>
                )}

                <div className="panel-body" style={{ paddingTop: 10, paddingBottom: 10 }}>
                  <span className="spec-meta-note">
                    Advisory only: What-If simulations never authorize sign-off or alter live inventory.
                  </span>
                </div>
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'signoffs' && (
            <div className="split-even">
              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">{Icons.shield} Action Plan &amp; Role Sign-Offs</h2>
                  <span className="panel-sub">{validSignoffs} / {totalRoles} Attested</span>
                </div>
                {evaluation.reviews.map((review) => {
                  const existingTask = cutover.reviewTasks?.[review.role];
                  const isSigned = review.status === 'valid';
                  const blockedMissing = review.status === 'blocked-missing-evidence';
                  const pillLabel = REVIEW_STATUS_LABELS[review.status] || review.status;
                  return (
                    <div className="ledger-row" key={review.role}>
                      <div className="ledger-row-main">
                        <div className="ledger-code-line">
                          <span className={`led ${isSigned ? 'led-success' : blockedMissing ? 'led-danger' : 'led-warning'}`} />
                          <span className="ledger-title">{formatRole(review.role)}</span>
                          <StatusBadge tone={isSigned ? 'success' : blockedMissing ? 'danger' : 'warning'}>
                            {pillLabel}
                          </StatusBadge>
                        </div>
                        <span className="ledger-detail mono">Fingerprint: {review.fingerprint.slice(0, 18)}…</span>
                        {existingTask && <span className="ledger-detail mono">Linked Jira Task: {existingTask.key}</span>}
                      </div>

                      <div className="btn-row">
                        {!existingTask && (
                          confirmRole === review.role ? (
                            <>
                              <button type="button" className="btn btn-cobalt btn-sm" disabled={busy} onClick={() => handleCreateTask(review.role)}>Confirm</button>
                              <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={() => setConfirmRole('')}>Cancel</button>
                            </>
                          ) : (
                            <button type="button" className="btn btn-neutral btn-sm" disabled={busy} onClick={() => setConfirmRole(review.role)}>Create Task</button>
                          )
                        )}
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy || isSigned || blockedMissing}
                          onClick={() => handleSignoff(review)}
                        >
                          {isSigned ? 'Signed ✓' : blockedMissing ? 'Evidence Missing' : 'Sign Off'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">Audit Trail</h2>
                  <span className="panel-sub">{cutover.history?.length || 0} events</span>
                </div>
                {cutover.history?.length > 0 ? (
                  [...cutover.history].reverse().slice(0, 12).map((entry, idx) => (
                    <div className="ledger-row" key={`${entry.at}-${idx}`}>
                      <div className="ledger-row-main">
                        <span className="ledger-title">{entry.summary}</span>
                        <span className="ledger-detail mono">{entry.at}</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="empty-note">No audit events recorded yet.</p>
                )}
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'waves' && (
            <div className="split-even">
              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">Site Rollout Wave Schedule ({waves.length})</h2>
                  <span className="panel-sub">{cutover.change.sites.join(' · ')}</span>
                </div>
                {waves.length === 0 ? (
                  <p className="empty-note">No site rollout waves recorded yet. Add a wave decision on the right.</p>
                ) : (
                  waves.map((wave) => (
                    <div className="ledger-row" key={wave.site}>
                      <div className="ledger-row-main">
                        <span className="ledger-title">{wave.site}{wave.targetDate ? ` · Target ${wave.targetDate}` : ''}</span>
                        <span className="ledger-detail">{wave.note || 'No exception note'}</span>
                      </div>
                      <StatusBadge tone={wave.status === 'held' ? 'danger' : wave.status === 'completed' ? 'success' : 'warning'}>
                        {wave.status}
                      </StatusBadge>
                    </div>
                  ))
                )}
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">Update / Hold Site Wave</h2>
                </div>
                <form className="panel-body form-stack" onSubmit={handleSaveWave}>
                  <div className="field-grid-2">
                    <label className="field">
                      <span className="field-label">Plant / Site</span>
                      <input className="input" required value={waveForm.site} onChange={(e) => setWaveForm({ ...waveForm, site: e.target.value })} placeholder="Plant-1" />
                    </label>
                    <label className="field">
                      <span className="field-label">Wave Status</span>
                      <select className="select mono" value={waveForm.status} onChange={(e) => setWaveForm({ ...waveForm, status: e.target.value })}>
                        <option value="planned">planned</option>
                        <option value="held">held</option>
                        <option value="in-progress">in-progress</option>
                        <option value="completed">completed</option>
                      </select>
                    </label>
                  </div>
                  <label className="field">
                    <span className="field-label">Target Date</span>
                    <input className="input mono" type="date" value={waveForm.targetDate} onChange={(e) => setWaveForm({ ...waveForm, targetDate: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Exception / Decision Note</span>
                    <input className="input" value={waveForm.note} onChange={(e) => setWaveForm({ ...waveForm, note: e.target.value })} placeholder="Hold until Rev A stock cleared" />
                  </label>
                  <div className="btn-row">
                    <button type="submit" className="btn btn-primary" disabled={busy}>Save Wave Decision</button>
                  </div>
                </form>
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'passport' && (
            <div className="split-even">
              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">Release Evidence Passport Dossiers ({passports.length})</h2>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-neutral btn-sm"
                      onClick={() => window.print()}
                      disabled={busy || passports.length === 0}
                    >
                      Print / Save PDF
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={handleCapturePassport} disabled={busy}>
                      Capture Immutable Passport
                    </button>
                  </div>
                </div>
                {passports.length === 0 ? (
                  <p className="empty-note">
                    No Change Passport snapshots captured yet. Capture one to freeze a verifiable audit record of stock lots, policy version, sign-offs, and plant waves.
                  </p>
                ) : (
                  [...passports].reverse().map((pp) => (
                    <div key={pp.passportId} className="cert-kv-list">
                      <div className="cert-kv" style={{ marginBottom: 4 }}>
                        <span className="ledger-title">Passport Certificate · {pp.passportId}</span>
                        {Icons.stamp}
                      </div>
                      <div className="cert-kv">
                        <span className="cert-k">Issue / Part</span>
                        <span className="cert-v">{issue.key} · {cutover.change.part} ({cutover.change.fromRevision} → {cutover.change.toRevision})</span>
                      </div>
                      <div className="cert-kv">
                        <span className="cert-k">Captured At</span>
                        <span className="cert-v">{pp.capturedAt}</span>
                      </div>
                      <div className="cert-kv">
                        <span className="cert-k">Policy / Verdict</span>
                        <span className="cert-v">{pp.policyVersion} · {pp.verdict} (v{pp.cutoverVersion})</span>
                      </div>
                      <div className="cert-kv">
                        <span className="cert-k">Coverage</span>
                        <span className="cert-v">{pp.findings?.length ?? 0} finding(s) · {pp.waves?.length ?? 0} wave(s)</span>
                      </div>
                      <div className="btn-row print-hide" style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          className="btn btn-neutral btn-sm"
                          onClick={() => handleDownloadPassportJson(pp)}
                          disabled={busy}
                        >
                          Download JSON
                        </button>
                        {confirmPassportCommentId === pp.passportId ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-cobalt btn-sm"
                              disabled={busy}
                              onClick={() => handlePostPassportComment(pp.passportId)}
                            >
                              Confirm Jira Comment
                            </button>
                            <button
                              type="button"
                              className="btn btn-subtle btn-sm"
                              disabled={busy}
                              onClick={() => setConfirmPassportCommentId('')}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-subtle btn-sm"
                            disabled={busy}
                            onClick={() => setConfirmPassportCommentId(pp.passportId)}
                          >
                            Post Summary to Jira
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title">Plant Wave Summary</h2>
                </div>
                {waves.length === 0 ? (
                  <p className="empty-note">No plant waves configured yet.</p>
                ) : (
                  waves.map((w) => (
                    <div className="ledger-row" key={w.site}>
                      <div className="ledger-row-main">
                        <span className="ledger-title">{w.site}</span>
                        <span className="ledger-detail">{w.note || 'Standard rollout'}</span>
                      </div>
                      <StatusBadge tone={w.status === 'held' ? 'warning' : 'success'}>{w.status}</StatusBadge>
                    </div>
                  ))
                )}
              </section>
            </div>
          )}
        </div>
      </>
    );
  }

  // =========================================================================
  // COMPACT JIRA ISSUE PANEL MODE
  // =========================================================================
  if (forgeCtx && !isProjectPage && viewMode === 'workspace') {
    const topFinding = evaluation?.findings?.[0];
    return (
      <main className="issue-panel-shell">
        {error && (
          <div className="alert-strip alert-error" role="alert" style={{ margin: '10px 12px 0' }}>
            <span>{error}</span>
            <button type="button" className="btn btn-subtle btn-icon" aria-label="Dismiss error" onClick={() => setError('')}>{Icons.close}</button>
          </div>
        )}

        <div className="panel-header-compact">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span className="mono" style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-subtle)', letterSpacing: '0.04em' }}>
              CHANGEMAP · {issue?.key || selectedIssueKey}
            </span>
            <StatusBadge tone={verdictMeta.tone}>{verdictMeta.label}</StatusBadge>
          </div>
          <strong style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.02em' }}>
            {cutover ? `${cutover.change.part} · REV ${cutover.change.fromRevision} → ${cutover.change.toRevision}` : (issue?.summary || 'Configure Cutover')}
          </strong>
          {cutover && (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              Effective {cutover.change.effectiveDate} · {cutover.change.sites.join(', ')}
            </span>
          )}
        </div>

        {cutover && (
          <div className="panel-spec-bar">
            <div className="panel-spec-cell">
              <span className="spec-cell-k">Blockers</span>
              <span className="spec-cell-v" style={{ color: blockersCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                {blockersCount} Open
              </span>
            </div>
            <div className="panel-spec-cell">
              <span className="spec-cell-k">Stock Risk</span>
              <span className="spec-cell-v" style={{ color: oldAvailableUnits > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                {oldAvailableUnits} pcs ({cutover.change.fromRevision})
              </span>
            </div>
            <div className="panel-spec-cell">
              <span className="spec-cell-k">Sign-Offs</span>
              <span className="spec-cell-v" style={{ color: 'var(--cobalt)' }}>
                {validSignoffs} / {totalRoles}
              </span>
            </div>
          </div>
        )}

        <div className="panel-compact-body">
          {topFinding && (
            <div className="blocker-callout">
              <span className="mono" style={{ fontSize: 10, fontWeight: 600, color: 'var(--danger)' }}>
                {topFinding.type.toUpperCase()} · {topFinding.source}
              </span>
              <span style={{ fontSize: 12, fontWeight: 500 }}>{topFinding.message}</span>
            </div>
          )}

          {evaluation?.reviews?.length > 0 && (
            <div className="panel">
              <div className="panel-head" style={{ background: 'var(--bg-subtle)', padding: '8px 12px' }}>
                <span className="panel-title" style={{ fontSize: 10 }}>Role Attestations</span>
              </div>
              {evaluation.reviews.map((rl) => {
                const ok = rl.status === 'valid';
                return (
                  <div className="ledger-row" key={rl.role} style={{ padding: '9px 12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span className={`led ${ok ? 'led-success' : 'led-warning'}`} />
                      <span style={{ fontSize: 12, fontWeight: 500 }}>{formatRole(rl.role)}</span>
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, fontWeight: 600, color: ok ? 'var(--ok)' : 'var(--warn)' }}>
                      {REVIEW_STATUS_LABELS[rl.status] || rl.status}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="panel-footer-bar">
          <button type="button" className="btn btn-neutral btn-sm" onClick={() => { setEditing(true); setPanelExpanded(true); }} disabled={busy}>
            Edit Spec
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setPanelExpanded((p) => !p)} disabled={busy}>
            {panelExpanded ? 'Collapse Full Controls' : 'Open Control Tower'}
          </button>
        </div>

        {panelExpanded && renderWorkspaceBody()}
        {renderDrawer()}
        {toast && (
          <div className="toast-floating" role="status">
            <span>{toast}</span>
            <button type="button" className="toast-close" aria-label="Dismiss toast" onClick={() => setToast('')}>×</button>
          </div>
        )}
      </main>
    );
  }

  // =========================================================================
  // DESKTOP CONTROL TOWER SHELL
  // =========================================================================
  return (
    <div className="tower-shell">
      <SidebarRail
        projectKey={projectKey}
        viewMode={viewMode}
        queueItems={queue.items || []}
        selectedIssueKey={selectedIssueKey}
        portfolioCount={portfolio?.alerts?.length}
        health={health}
        inventoryConnected={state?.inventoryConnected}
        openKeyInput={openKeyInput}
        setOpenKeyInput={setOpenKeyInput}
        busy={busy}
        onSelectQueue={openQueue}
        onSelectCoordination={openCoordination}
        onSelectHealth={openHealth}
        onOpenWorkspace={(k) => openWorkspace(k)}
      />

      <main className="tower-main">
        <header className="utility-bar">
          <div className="breadcrumb">
            <button type="button" className="crumb-link" onClick={openQueue}>
              {projectKey}
            </button>
            <span className="crumb-sep">/</span>
            {viewMode === 'workspace' && issue ? (
              <>
                <span className="crumb-key">{issue.key}</span>
                <span className="crumb-sep">—</span>
                <span className="crumb-title">{issue.summary}</span>
              </>
            ) : (
              <span className="crumb-key">
                {viewMode === 'queue'
                  ? 'ENGINEERING CUTOVER QUEUE'
                  : viewMode === 'coordination'
                    ? 'PORTFOLIO COORDINATION'
                    : 'INTEGRATION HEALTH'}
              </span>
            )}
          </div>

          <div className="utility-actions">
            {viewMode === 'workspace' && cutover && !editing && (
              <>
                <button
                  type="button"
                  className="btn btn-neutral btn-sm"
                  onClick={() => setDrawerTab('event')}
                  disabled={busy}
                >
                  Stream Event
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleCapturePassport} disabled={busy}>
                  Capture Passport
                </button>
              </>
            )}

            {viewMode === 'queue' && (
              <button type="button" className="btn btn-neutral btn-sm" onClick={openQueue} disabled={busy}>
                {busy ? 'Syncing…' : 'Sync Queue'}
              </button>
            )}

            {viewMode === 'workspace' && issue && (
              <button type="button" className="btn btn-subtle btn-sm" onClick={handleRefresh} disabled={busy}>
                {busy ? 'Syncing…' : 'Sync'}
              </button>
            )}
          </div>
        </header>

        {error && (
          <div className="alert-strip alert-error" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn-subtle btn-icon" aria-label="Dismiss error" onClick={() => setError('')}>{Icons.close}</button>
          </div>
        )}

        {/* FRAME 2: CHANGE QUEUE & PORTFOLIO VIEW */}
        {viewMode === 'queue' && (
          <>
            <section className="spec-header" style={{ paddingBottom: 18 }}>
              <div className="spec-title-row">
                <div className="spec-title-block">
                  <h1 className="spec-title">Project Cutover Queue · {projectKey}</h1>
                  <span className="ledger-detail">
                    Deterministic release readiness across Jira issues, Redpanda inventory events, and plant waves.
                  </span>
                </div>
                <div className="spec-grid">
                  <div className="spec-cell">
                    <span className="spec-cell-k">Active Cutovers</span>
                    <span className="spec-cell-v">{queueCounts.total}</span>
                  </div>
                  <div className="spec-cell">
                    <span className="spec-cell-k">Blocked</span>
                    <span className="spec-cell-v" style={{ color: 'var(--danger)' }}>{queueCounts.blocked}</span>
                  </div>
                  <div className="spec-cell">
                    <span className="spec-cell-k">In Review</span>
                    <span className="spec-cell-v" style={{ color: 'var(--warn)' }}>{queueCounts.review}</span>
                  </div>
                  <div className="spec-cell">
                    <span className="spec-cell-k">Ready for Human</span>
                    <span className="spec-cell-v" style={{ color: 'var(--ok)' }}>{queueCounts.ready}</span>
                  </div>
                </div>
              </div>
            </section>

            <div className="canvas">
              <section className="panel">
                <div className="filter-bar">
                  <div className="segmented" role="tablist" aria-label="Filter queue by verdict">
                    <button type="button" className={`seg-btn ${queueVerdictFilter === 'all' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('all')}>
                      All ({queueCounts.total})
                    </button>
                    <button type="button" className={`seg-btn ${queueVerdictFilter === 'blocked' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('blocked')}>
                      Blocked ({queueCounts.blocked})
                    </button>
                    <button type="button" className={`seg-btn ${queueVerdictFilter === 'review-in-progress' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('review-in-progress')}>
                      In Review ({queueCounts.review})
                    </button>
                    <button type="button" className={`seg-btn ${queueVerdictFilter === 'ready-for-human-approval' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('ready-for-human-approval')}>
                      Ready ({queueCounts.ready})
                    </button>
                  </div>

                  <div className="search-box">
                    {Icons.search}
                    <input
                      className="search-input"
                      placeholder="Filter part, site, or issue…"
                      value={queueFilter}
                      onChange={(e) => setQueueFilter(e.target.value)}
                    />
                  </div>
                </div>

                {filteredQueueItems.length === 0 ? (
                  <div className="panel-body form-stack">
                    <p className="empty-note" style={{ padding: 0 }}>
                      {queue.items.length === 0
                        ? `No cutovers configured in ${projectKey} yet. Enter any Jira issue key in the sidebar (for example ${projectKey}-1) or click below to configure.`
                        : 'No cutovers match the current filter.'}
                    </p>
                    {queue.items.length === 0 && (
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-cobalt"
                          disabled={busy}
                          onClick={async () => {
                            const key = (openKeyInput || `${projectKey}-1`).trim().toUpperCase();
                            await openWorkspace(key);
                          }}
                        >
                          Configure {openKeyInput ? openKeyInput.trim().toUpperCase() : `${projectKey}-1`} →
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Issue</th>
                          <th>Part &amp; Summary</th>
                          <th>Revision</th>
                          <th>Effective</th>
                          <th>Plants</th>
                          <th>Verdict &amp; Gates</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredQueueItems.map((item) => {
                          const meta = VERDICT_META[item.verdict] ?? VERDICT_META['needs-information'];
                          return (
                            <tr
                              key={item.issueKey}
                              className="tr-clickable"
                              onClick={() => openWorkspace(item.issueKey)}
                            >
                              <td className="mono" style={{ fontWeight: 600, color: 'var(--cobalt)' }}>{item.issueKey}</td>
                              <td>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                                  <strong>{item.part}</strong>
                                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{item.summary || 'Engineering cutover record'}</span>
                                </div>
                              </td>
                              <td className="mono">{item.fromRevision} → {item.toRevision}</td>
                              <td className="mono" style={{ color: 'var(--ink-muted)' }}>{item.effectiveDate || 'TBD'}</td>
                              <td>{(item.sites ?? []).join(', ') || '—'}</td>
                              <td>
                                <StatusBadge tone={meta.tone}>
                                  {meta.label} · {item.blockerCount}
                                </StatusBadge>
                              </td>
                              <td onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className={`btn btn-sm ${item.verdict === 'blocked' ? 'btn-primary' : 'btn-neutral'}`}
                                  onClick={() => openWorkspace(item.issueKey)}
                                  disabled={busy}
                                >
                                  {item.verdict === 'blocked' ? 'Inspect' : item.verdict === 'ready-for-human-approval' ? 'Approve' : 'Open'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel">
                <div className="panel-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span className="panel-title" style={{ color: 'var(--ok)' }}>Integration Bus · Connected</span>
                    <span className="ledger-detail">
                      Redpanda Serverless Kafka + Render Ingest Worker + Jira/Confluence Cloud synchronized via fail-open verification.
                    </span>
                  </div>
                  <button type="button" className="btn btn-neutral btn-sm" onClick={openHealth} disabled={busy}>
                    View Diagnostics
                  </button>
                </div>
              </section>
            </div>
          </>
        )}

        {/* COORDINATION VIEW */}
        {viewMode === 'coordination' && portfolio && (
          <>
            <section className="spec-header" style={{ paddingBottom: 18 }}>
              <div className="spec-title-row">
                <div className="spec-title-block">
                  <h1 className="spec-title">Portfolio Coordination · {portfolio.projectKey || projectKey}</h1>
                  <span className="ledger-detail">
                    Cross-change conflict detection across overlapping parts, plant sites, and 14-day rollout windows.
                  </span>
                </div>
                <div className="spec-grid">
                  <div className="spec-cell">
                    <span className="spec-cell-k">Coordination Alerts</span>
                    <span className="spec-cell-v" style={{ color: portfolio.alerts.length > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                      {portfolio.alerts.length}
                    </span>
                  </div>
                  <div className="spec-cell">
                    <span className="spec-cell-k">Indexed Changes</span>
                    <span className="spec-cell-v">{portfolio.analyzedCount}</span>
                  </div>
                </div>
              </div>
            </section>

            <div className="canvas">
              {portfolio.truncated && (
                <div className="alert-strip alert-error" style={{ margin: 0, background: 'var(--cobalt-tint)', borderColor: 'var(--cobalt-border)', color: 'var(--cobalt)' }}>
                  The project has more than 250 indexed changes; showing the first 250.
                </div>
              )}

              {portfolio.alerts.length === 0 ? (
                <section className="panel">
                  <div className="panel-body">
                    <strong>No potential clashes found</strong>
                    <p className="ledger-detail" style={{ margin: '4px 0 0' }}>
                      Visible indexed changes have no same-part, same-site rollout dates within 14 days.
                    </p>
                  </div>
                </section>
              ) : (
                portfolio.alerts.map((alert) => (
                  <section className="panel" key={alert.id}>
                    <div className="panel-head">
                      <div className="btn-row">
                        <StatusBadge tone={alert.severity === 'high' ? 'danger' : 'warning'}>
                          {alert.severity === 'high' ? 'Same-Day Conflict' : 'Review Together'}
                        </StatusBadge>
                        <strong className="mono">{alert.part} · {alert.sites.join(', ')}</strong>
                      </div>
                      <span className="panel-sub">
                        {alert.kind === 'revision-collision'
                          ? 'Different target revisions on same date'
                          : alert.kind === 'duplicate-rollout'
                            ? 'Possible duplicate rollout'
                            : `Different target revisions ${alert.daysApart} days apart`}
                      </span>
                    </div>
                    <div className="diff-grid">
                      {alert.changes.map((change) => (
                        <div className="diff-col" key={change.issueKey}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong className="mono" style={{ color: 'var(--cobalt)' }}>{change.issueKey}</strong>
                            <button type="button" className="btn btn-neutral btn-sm" onClick={() => openWorkspace(change.issueKey)} disabled={busy}>
                              Open →
                            </button>
                          </div>
                          <strong>{change.summary || 'Engineering change'}</strong>
                          <span className="mono ledger-detail">
                            Rev {change.fromRevision} → {change.toRevision} · Effective {change.effectiveDate}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          </>
        )}

        {/* CONNECTIONS HEALTH VIEW */}
        {viewMode === 'health' && (
          <>
            <section className="spec-header" style={{ paddingBottom: 18 }}>
              <div className="spec-title-row">
                <div className="spec-title-block">
                  <h1 className="spec-title">Platform Connections &amp; Health</h1>
                  <span className="ledger-detail">Live status across Redpanda Cloud, Render compute backend, and Atlassian Forge storage.</span>
                </div>
                <button type="button" className="btn btn-neutral btn-sm" onClick={openHealth} disabled={busy}>
                  {busy ? 'Probing…' : 'Re-check Health'}
                </button>
              </div>
            </section>
            <div className="canvas">
              <section className="panel">
                <div className="ledger-row">
                  <div className="ledger-row-main">
                    <div className="ledger-code-line">
                      <StatusBadge tone={health?.remoteInventory?.ok ? 'success' : 'danger'}>
                        {health?.remoteInventory?.ok ? 'Online' : 'Offline'}
                      </StatusBadge>
                      <span className="ledger-title">Forge Remote Inventory API (Kafka + PostgreSQL + Redis)</span>
                    </div>
                    <span className="ledger-detail mono">{health?.remoteInventory?.message || 'Checking remote endpoint…'}</span>
                  </div>
                </div>
                <div className="ledger-row">
                  <div className="ledger-row-main">
                    <div className="ledger-code-line">
                      <StatusBadge tone="success">Active</StatusBadge>
                      <span className="ledger-title">Jira Cloud &amp; Forge KVS Storage</span>
                    </div>
                    <span className="ledger-detail">Permission-checked reads via api.asUser() and tenant-scoped KVS storage.</span>
                  </div>
                </div>
                <div className="ledger-row">
                  <div className="ledger-row-main">
                    <div className="ledger-code-line">
                      <StatusBadge tone="brand">Configured</StatusBadge>
                      <span className="ledger-title">Confluence Cloud, Rovo Agent &amp; Teamwork Graph</span>
                    </div>
                    <span className="ledger-detail">Fail-open source adapters block release sign-off whenever required evidence is inaccessible.</span>
                  </div>
                </div>
              </section>
            </div>
          </>
        )}

        {viewMode === 'workspace' && renderWorkspaceBody()}
      </main>

      {renderDrawer()}

      {toast && (
        <div className="toast-floating" role="status">
          <span>{toast}</span>
          <button type="button" className="toast-close" aria-label="Dismiss toast" onClick={() => setToast('')}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
