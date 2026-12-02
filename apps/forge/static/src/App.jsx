import React, { useEffect, useState } from 'react';
import { getForgeContext, invokeBridge, isLocalPreview } from './preview-bridge.js';

const VERDICT_META = {
  'needs-information': { label: 'Needs information', tone: 'neutral', hint: 'Required source evidence is missing or cutover is unconfigured.' },
  blocked: { label: 'Blocked', tone: 'danger', hint: 'Resolve old-revision available stock or open Jira blockers before approval.' },
  'review-in-progress': { label: 'Review in progress', tone: 'warning', hint: 'No blockers remain; waiting on role sign-offs or document reviews.' },
  'ready-for-human-approval': { label: 'Ready for human approval', tone: 'success', hint: 'All evidence checks and role sign-offs are current. Human release decision required.' },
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

export default function App() {
  const [forgeCtx, setForgeCtx] = useState(null);
  const [viewMode, setViewMode] = useState('loading'); // queue | coordination | health | workspace
  const [queue, setQueue] = useState({ projectKey: '', items: [], nextCursor: null });
  const [portfolio, setPortfolio] = useState(null);
  const [health, setHealth] = useState(null);
  const [selectedIssueKey, setSelectedIssueKey] = useState('');
  const [openKeyInput, setOpenKeyInput] = useState('');

  const [state, setState] = useState(null);
  const [tab, setTab] = useState('overview');
  const [form, setForm] = useState(() => toFormState(null));
  const [csvText, setCsvText] = useState(SAMPLE_CSVS['SNS-400']);
  const [showImport, setShowImport] = useState(false);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm] = useState({ lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: '0', disposition: 'consumed', version: '1' });

  const [whatIfResult, setWhatIfResult] = useState(null);
  const [simLotId, setSimLotId] = useState('LOT-101');
  const [simLotDisp, setSimLotDisp] = useState('consumed');
  const [simResolveAllIssues, setSimResolveAllIssues] = useState(true);
  const [simReviewAllDocs, setSimReviewAllDocs] = useState(true);

  const [waveForm, setWaveForm] = useState({ site: 'Plant-1', status: 'held', targetDate: '', note: '' });
  const [confirmRole, setConfirmRole] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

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
        }
      } catch (reason) {
        if (active) setError(reason.message ?? 'Unable to initialize ChangeMap');
      }
    }
    init();
    return () => { active = false; };
  }, []);

  function flashToast(message) {
    setToast(message);
    setTimeout(() => setToast(''), 4000);
  }

  async function openWorkspace(issueKey) {
    const clean = issueKey.trim().toUpperCase();
    if (!clean) return;
    setBusy(true);
    setError('');
    setWhatIfResult(null);
    try {
      const res = await invokeBridge('getCutoverState', { issueKey: clean });
      setSelectedIssueKey(clean);
      setState(res);
      setForm(toFormState(res.cutover));
      setEditing(!res.cutover);
      setViewMode('workspace');
      setTab('overview');
    } catch (reason) {
      setError(reason.message ?? `Could not open ${clean}`);
    } finally {
      setBusy(false);
    }
  }

  async function openQueue() {
    setBusy(true);
    setError('');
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
      const next = await invokeBridge('recordSignoff', { issueKey: selectedIssueKey, role: review.role, fingerprint: review.fingerprint });
      setState(next);
      flashToast(`Recorded ${review.role} sign-off`);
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
      setShowImport(false);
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
      setShowEventForm(false);
      flashToast(`Kafka event projected for ${eventForm.lot} (v${eventForm.version})`);
    } catch (reason) {
      setError(reason.message ?? 'Could not publish inventory event');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunWhatIf(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const mutations = {
        lotUpdates: simLotId ? [{ lot: simLotId, disposition: simLotDisp, quantity: simLotDisp === 'consumed' ? 0 : undefined }] : [],
        resolvedIssueKeys: simResolveAllIssues ? (issue?.linkedIssues ?? []).map((i) => i.key) : [],
        reviewedDocIds: simReviewAllDocs ? (documents ?? []).map((d) => d.id) : [],
      };
      const sim = await invokeBridge('runWhatIf', { issueKey: selectedIssueKey, mutations });
      setWhatIfResult(sim);
      flashToast('What-if simulation complete (no data modified)');
    } catch (reason) {
      setError(reason.message ?? 'What-if simulation failed');
    } finally {
      setBusy(false);
    }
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
      flashToast(`Created Jira review task for ${role}`);
    } catch (reason) {
      setError(reason.message ?? 'Could not create review task');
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

  const blockersCount = (evaluation?.findings ?? []).filter((f) => f.severity === 'blocker').length;
  const reviewsCount = (evaluation?.findings ?? []).filter((f) => f.severity === 'review').length;
  const validSignoffs = (evaluation?.reviews ?? []).filter((r) => r.status === 'valid').length;
  const totalRoles = evaluation?.reviews?.length || 3;
  const oldAvailableLots = cutover
    ? lots.filter((l) => l.revision === cutover.change.fromRevision && l.quantity > 0 && l.disposition === 'available').length
    : 0;

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">CHANGEMAP · REVISION CUTOVER CONTROL</span>
          <h1>
            {viewMode === 'queue'
              ? `Project Change Queue (${queue.projectKey || 'Jira'})`
              : viewMode === 'coordination'
                ? `Portfolio Coordination (${portfolio?.projectKey || 'Jira'})`
              : viewMode === 'health'
                ? 'Connections & Health'
                : issue
                  ? `${issue.key}: ${issue.summary}`
                  : 'ChangeMap'}
          </h1>
        </div>
        <div className="topbar-actions">
          {isLocalPreview() && <span className="preview-pill">Local Interactive Preview</span>}
          {forgeCtx?.moduleKey === 'changemap-project-page' && (
            <>
              <button type="button" className={viewMode === 'queue' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={openQueue} disabled={busy}>
                Change Queue
              </button>
              <button type="button" className={viewMode === 'coordination' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={openCoordination} disabled={busy}>
                Coordination
              </button>
              <button type="button" className={viewMode === 'health' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={openHealth} disabled={busy}>
                Connections
              </button>
            </>
          )}
          {viewMode === 'workspace' && issue && (
            <button type="button" className="btn btn-secondary" onClick={handleRefresh} disabled={busy}>
              {busy ? 'Syncing…' : 'Sync Evidence'}
            </button>
          )}
        </div>
      </header>

      {error && <div className="banner banner-error" role="alert">{error}</div>}
      {toast && <div className="banner banner-info" role="status">{toast}</div>}

      {viewMode === 'queue' && (
        <section className="card">
          <div className="card-head">
            <h2>Active Engineering Changes ({queue.items.length})</h2>
            <form
              className="form-actions"
              onSubmit={(e) => { e.preventDefault(); openWorkspace(openKeyInput); }}
            >
              <input
                placeholder="Open Jira key (e.g. PLAT-1)"
                value={openKeyInput}
                onChange={(e) => setOpenKeyInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={busy}>Open Issue</button>
            </form>
          </div>
          {queue.items.length === 0 ? (
            <p className="empty">No cutovers configured in this project yet. Open any Jira issue key above to configure one.</p>
          ) : (
            <div className="table-wrap">
              <table className="lot-table">
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>Part</th>
                    <th>Revision</th>
                    <th>Effective</th>
                    <th>Sites</th>
                    <th>Verdict</th>
                    <th>Blockers</th>
                    <th>Open Reviews</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {queue.items.map((item) => (
                    <tr key={item.issueKey}>
                      <td><strong>{item.issueKey}</strong></td>
                      <td>{item.part}</td>
                      <td>{item.fromRevision} → {item.toRevision}</td>
                      <td>{item.effectiveDate}</td>
                      <td>{(item.sites ?? []).join(', ')}</td>
                      <td><span className={`verdict-pill tone-${VERDICT_META[item.verdict]?.tone || 'neutral'}`}>{VERDICT_META[item.verdict]?.label || item.verdict}</span></td>
                      <td>{item.blockerCount}</td>
                      <td>{item.openReviews}</td>
                      <td>
                        <button type="button" className="btn btn-secondary" onClick={() => openWorkspace(item.issueKey)} disabled={busy}>
                          Workspace →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {viewMode === 'coordination' && portfolio && (
        <section className="coordination-page" aria-label="Cross-change coordination alerts">
          <div className="card coordination-intro">
            <div>
              <h2>Changes that need a shared plan</h2>
              <p>Changes to the same part and site can compete for a rollout window. Review both Jira records before committing a site wave.</p>
            </div>
            <div className="coordination-summary">
              <strong>{portfolio.alerts.length}</strong>
              <span>{portfolio.alerts.length === 1 ? 'coordination alert' : 'coordination alerts'}</span>
              <small>Across {portfolio.analyzedCount} visible indexed changes</small>
            </div>
          </div>
          {portfolio.truncated && (
            <div className="banner banner-info" role="status">The project has more than 250 indexed changes. This view covers the first 250; review the remaining changes in Jira.</div>
          )}
          {portfolio.alerts.length === 0 ? (
            <div className="card coordination-empty">
              <h2>No potential clashes found</h2>
              <p>Visible indexed changes have no same-part, same-site rollout dates within 14 days. New or unindexed changes are not included.</p>
            </div>
          ) : (
            <div className="coordination-list">
              {portfolio.alerts.map((alert) => (
                <article className="card coordination-alert" key={alert.id}>
                  <div className="coordination-alert-head">
                    <div>
                      <span className={`sev-pill ${alert.severity === 'high' ? 'sev-blocker' : 'sev-review'}`}>
                        {alert.severity === 'high' ? 'Same-day conflict' : 'Review together'}
                      </span>
                      <h2>{alert.part} · {alert.sites.join(', ')}</h2>
                    </div>
                    <span className="coordination-kind">{alert.kind === 'revision-collision'
                      ? 'Different target revisions on the same date'
                      : alert.kind === 'duplicate-rollout'
                        ? 'Possible duplicate rollout'
                        : `Different target revisions ${alert.daysApart} days apart`}</span>
                  </div>
                  <div className="coordination-pair">
                    {alert.changes.map((change) => (
                      <div className="coordination-change" key={change.issueKey}>
                        <strong>{change.issueKey}</strong>
                        <span>{change.summary || 'Engineering change'}</span>
                        <small>Rev {change.fromRevision} → {change.toRevision} · Effective {change.effectiveDate}</small>
                        <button type="button" className="btn btn-secondary" onClick={() => openWorkspace(change.issueKey)} disabled={busy}>
                          Open change →
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="coordination-guidance">Coordination signal only. Confirm the sequence and site ownership with the change owners; this alert does not change either readiness verdict.</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {viewMode === 'health' && (
        <section className="card">
          <h2>Platform Connections & Health</h2>
          <ul className="item-list">
            <li className="item-row">
              <span className={`sev-pill ${health?.remoteInventory?.ok ? 'sev-neutral' : 'sev-blocker'}`}>
                {health?.remoteInventory?.ok ? 'Online' : 'Offline'}
              </span>
              <div className="item-body">
                <strong>Forge Remote Inventory API (Kafka + PostgreSQL + Redis)</strong>
                <small>{health?.remoteInventory?.message || 'Checking…'}</small>
              </div>
            </li>
            <li className="item-row">
              <span className="sev-pill sev-neutral">Active</span>
              <div className="item-body">
                <strong>Jira Cloud & Forge KVS Storage</strong>
                <small>Permission-checked reads via api.asUser() and tenant-scoped storage.</small>
              </div>
            </li>
            <li className="item-row">
              <span className="sev-pill sev-neutral">Configured</span>
              <div className="item-body">
                <strong>Confluence Cloud, Rovo Agent, rovo:mcp & Teamwork Graph</strong>
                <small>Fail-open source adapters block sign-off when required pages or inventory are inaccessible.</small>
              </div>
            </li>
          </ul>
        </section>
      )}

      {viewMode === 'workspace' && !error && !state && (
        <div className="banner banner-info">Loading Jira, Confluence, and remote inventory context…</div>
      )}

      {viewMode === 'workspace' && issue && (
        <>
          <section className={`verdict-banner tone-${verdictMeta.tone}`}>
            <div className="verdict-main">
              <span className={`verdict-pill tone-${verdictMeta.tone}`}>{verdictMeta.label}</span>
              <p>{verdictMeta.hint}</p>
            </div>
            {cutover && !editing && (
              <div className="cutover-chips">
                <span className="chip"><strong>Part</strong> {cutover.change.part}</span>
                <span className="chip"><strong>Rev</strong> {cutover.change.fromRevision} → {cutover.change.toRevision}</span>
                <span className="chip"><strong>Effective</strong> {cutover.change.effectiveDate}</span>
                <span className="chip"><strong>Sites</strong> {cutover.change.sites.join(', ')}</span>
                <button type="button" className="btn btn-ghost-dark" onClick={() => setEditing(true)} disabled={busy}>
                  Edit v{cutover.version}
                </button>
              </div>
            )}
          </section>

          {cutover && !editing && (
            <>
              <section className="kpi-grid" aria-label="Cutover metrics">
                <div className="kpi-card">
                  <span>Old-Rev Stock Lots</span>
                  <strong className={oldAvailableLots > 0 ? 'text-danger' : 'text-success'}>{oldAvailableLots}</strong>
                  <small>{lots.length} total lots tracked</small>
                </div>
                <div className="kpi-card">
                  <span>Active Blockers</span>
                  <strong className={blockersCount > 0 ? 'text-danger' : 'text-success'}>{blockersCount}</strong>
                  <small>{reviewsCount} review items</small>
                </div>
                <div className="kpi-card">
                  <span>Role Sign-Offs</span>
                  <strong>{validSignoffs} / {totalRoles}</strong>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${(validSignoffs / totalRoles) * 100}%` }} />
                  </div>
                </div>
                <div className="kpi-card">
                  <span>Inventory Stream</span>
                  <strong className={state.inventoryConnected ? 'text-success' : 'text-danger'}>
                    {state.inventoryConnected ? 'Connected' : 'Unavailable'}
                  </strong>
                  <small>{state.inventoryConnected ? 'Kafka → Postgres → FIT' : (state.inventoryError || 'Sign-off blocked')}</small>
                </div>
              </section>

              <nav className="tabs" aria-label="Cutover workspace sections">
                <button type="button" className={tab === 'overview' ? 'tab active' : 'tab'} onClick={() => setTab('overview')}>
                  Overview & Impact ({evaluation.findings.length})
                </button>
                <button type="button" className={tab === 'inventory' ? 'tab active' : 'tab'} onClick={() => setTab('inventory')}>
                  Inventory & What-If ({lots.length})
                </button>
                <button type="button" className={tab === 'signoffs' ? 'tab active' : 'tab'} onClick={() => setTab('signoffs')}>
                  Plan & Sign-Offs ({validSignoffs}/{totalRoles})
                </button>
                <button type="button" className={tab === 'waves' ? 'tab active' : 'tab'} onClick={() => setTab('waves')}>
                  Site Rollout ({waves.length})
                </button>
                <button type="button" className={tab === 'passport' ? 'tab active' : 'tab'} onClick={() => setTab('passport')}>
                  Passport ({passports.length})
                </button>
              </nav>
            </>
          )}

          {editing && (
            <section className="card">
              <form className="cutover-form" onSubmit={handleSave}>
                <div className="card-head">
                  <h2>{cutover ? 'Update Cutover Specification' : 'Configure Revision Cutover'}</h2>
                  {cutover && (
                    <button type="button" className="btn btn-secondary" onClick={() => { setForm(toFormState(cutover)); setEditing(false); }} disabled={busy}>
                      Cancel
                    </button>
                  )}
                </div>
                <div className="form-grid">
                  <label>Part ID <input required value={form.part} onChange={(e) => setForm({ ...form, part: e.target.value })} placeholder="SNS-400" /></label>
                  <label>Effective Date <input required type="date" value={form.effectiveDate} onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })} /></label>
                  <label>Old Revision <input required value={form.fromRevision} onChange={(e) => setForm({ ...form, fromRevision: e.target.value })} placeholder="A" /></label>
                  <label>New Revision <input required value={form.toRevision} onChange={(e) => setForm({ ...form, toRevision: e.target.value })} placeholder="B" /></label>
                </div>
                <label>Affected Sites (comma-separated) <input required value={form.sites} onChange={(e) => setForm({ ...form, sites: e.target.value })} placeholder="Plant-1, Plant-2" /></label>

                <div className="doc-links-section">
                  <div className="card-head">
                    <span>Linked Confluence / Test Instructions</span>
                    <button type="button" className="btn btn-secondary" onClick={() => setForm((p) => ({ ...p, documentLinks: [...p.documentLinks, { id: '', title: '', reviewedRevision: '', url: '' }] }))}>
                      + Add document
                    </button>
                  </div>
                  {form.documentLinks.map((doc, index) => (
                    <div className="doc-row" key={index}>
                      <input placeholder="Page ID or URL" value={doc.id} onChange={(e) => setForm((p) => ({ ...p, documentLinks: p.documentLinks.map((d, i) => (i === index ? { ...d, id: e.target.value } : d)) }))} />
                      <input placeholder="Document title" value={doc.title} onChange={(e) => setForm((p) => ({ ...p, documentLinks: p.documentLinks.map((d, i) => (i === index ? { ...d, title: e.target.value } : d)) }))} />
                      <input placeholder="Reviewed rev" value={doc.reviewedRevision ?? ''} onChange={(e) => setForm((p) => ({ ...p, documentLinks: p.documentLinks.map((d, i) => (i === index ? { ...d, reviewedRevision: e.target.value } : d)) }))} />
                      <button type="button" className="btn btn-danger-text" onClick={() => setForm((p) => ({ ...p, documentLinks: p.documentLinks.filter((_, i) => i !== index) }))}>Remove</button>
                    </div>
                  ))}
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Cutover Specification'}</button>
                </div>
              </form>
            </section>
          )}

          {cutover && !editing && tab === 'overview' && (
            <div className="two-col">
              <section className="card">
                <div className="card-head">
                  <h2>Cutover Findings</h2>
                  <span className="count-badge">{evaluation.findings.length}</span>
                </div>
                {evaluation.findings.length === 0 ? (
                  <p className="empty">No blockers or missing evidence detected.</p>
                ) : (
                  <ul className="item-list">
                    {evaluation.findings.map((finding, index) => (
                      <li className="item-row" key={`${finding.type}-${index}`}>
                        <span className={`sev-pill sev-${finding.severity === 'missing-evidence' ? 'blocker' : finding.severity}`}>{finding.severity}</span>
                        <div className="item-body">
                          <strong>{finding.message}</strong>
                          <small>Owner: {finding.role} · Source: {finding.source}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {state.impactGraph?.nodes?.length > 0 && (
                  <>
                    <div className="divider" />
                    <h3>Dependency Path ({state.impactGraph.nodes.length} nodes)</h3>
                    <ul className="item-list">
                      {state.impactGraph.nodes.slice(0, 6).map((node) => (
                        <li className="item-row" key={node.id}>
                          <span className="key-pill">{node.type}</span>
                          <div className="item-body"><strong>{node.label}</strong></div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              <section className="card">
                <h2>Linked Jira & Confluence</h2>
                {issue.linkedIssues.length === 0 ? (
                  <p className="empty">No linked issues found.</p>
                ) : (
                  <ul className="item-list">
                    {issue.linkedIssues.map((linked) => (
                      <li className="item-row" key={linked.key}>
                        <span className="key-pill">{linked.key}</span>
                        <div className="item-body"><strong>{linked.summary}</strong><small>{linked.status}</small></div>
                      </li>
                    ))}
                  </ul>
                )}

                {documents.length > 0 && (
                  <>
                    <div className="divider" />
                    <h3>Confluence Documents</h3>
                    <ul className="item-list">
                      {documents.map((doc) => (
                        <li className="item-row" key={doc.id}>
                          <span className={`sev-pill ${doc.unavailable ? 'sev-blocker' : 'sev-neutral'}`}>
                            {doc.unavailable ? 'No Access' : `Rev ${doc.reviewedRevision || '—'}`}
                          </span>
                          <div className="item-body">
                            <strong>
                              {doc.unavailable ? 'Unavailable to current user' : doc.url ? <a href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a> : doc.title}
                            </strong>
                            <small>Doc ID: {doc.id}</small>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                <div className="divider" />
                <h3>Connected Context (Teamwork Graph)</h3>
                {state.graph?.connections?.length > 0 ? (
                  <ul className="item-list">
                    {state.graph.connections.map((item, idx) => (
                      <li className="item-row" key={`${item.kind}-${idx}`}>
                        <span className="key-pill">{item.kind}</span>
                        <div className="item-body"><strong>{item.label}</strong><small>{item.source}</small></div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty">{state.graph?.reason || 'No connected Teamwork Graph context available.'}</p>
                )}
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'inventory' && (
            <div className="two-col">
              <section className="card">
                <div className="card-head">
                  <h2>Inventory Projection ({cutover.change.part})</h2>
                  <div className="form-actions">
                    <button type="button" className="btn btn-secondary" onClick={() => { setShowImport((p) => !p); setShowEventForm(false); }} disabled={busy}>
                      {showImport ? 'Close CSV' : 'Import CSV'}
                    </button>
                    <button type="button" className="btn btn-primary" onClick={() => { setShowEventForm((p) => !p); setShowImport(false); }} disabled={busy}>
                      {showEventForm ? 'Close Event' : 'Publish Kafka Event'}
                    </button>
                  </div>
                </div>

                {showImport && (
                  <form className="subpanel" onSubmit={handleImportCsv}>
                    <div className="card-head">
                      <strong>CSV Baseline Import</strong>
                      <div className="form-actions">
                        <button type="button" className="btn btn-secondary" onClick={() => setCsvText(SAMPLE_CSVS['SNS-400'])}>Load SNS-400</button>
                        <button type="button" className="btn btn-secondary" onClick={() => setCsvText(SAMPLE_CSVS['VLV-210'])}>Load VLV-210</button>
                      </div>
                    </div>
                    <textarea rows={4} required value={csvText} onChange={(e) => setCsvText(e.target.value)} />
                    <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Importing…' : 'Upload Baseline'}</button>
                  </form>
                )}

                {showEventForm && (
                  <form className="subpanel" onSubmit={handlePublishEvent}>
                    <strong>Publish Versioned Inventory Event → Apache Kafka</strong>
                    <div className="form-grid-3">
                      <label>Lot <input required value={eventForm.lot} onChange={(e) => setEventForm({ ...eventForm, lot: e.target.value })} /></label>
                      <label>Revision <input required value={eventForm.revision} onChange={(e) => setEventForm({ ...eventForm, revision: e.target.value })} /></label>
                      <label>Site <input required value={eventForm.site} onChange={(e) => setEventForm({ ...eventForm, site: e.target.value })} /></label>
                      <label>Quantity <input required type="number" min="0" value={eventForm.quantity} onChange={(e) => setEventForm({ ...eventForm, quantity: e.target.value })} /></label>
                      <label>
                        Disposition
                        <select value={eventForm.disposition} onChange={(e) => setEventForm({ ...eventForm, disposition: e.target.value })}>
                          <option value="available">available</option>
                          <option value="quarantined">quarantined</option>
                          <option value="consumed">consumed</option>
                          <option value="scrapped">scrapped</option>
                        </select>
                      </label>
                      <label>Version <input required type="number" min="1" value={eventForm.version} onChange={(e) => setEventForm({ ...eventForm, version: e.target.value })} /></label>
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Publishing…' : 'Queue Kafka Event'}</button>
                  </form>
                )}

                {lots.length === 0 ? (
                  <p className="empty">No inventory lots recorded for {cutover.change.part}.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="lot-table">
                      <thead><tr><th>Lot</th><th>Rev</th><th>Site</th><th>Qty</th><th>Disposition</th><th>Ver</th></tr></thead>
                      <tbody>
                        {lots.map((lot) => (
                          <tr key={lot.lot} className={lot.revision === cutover.change.fromRevision && lot.quantity > 0 && lot.disposition === 'available' ? 'row-alert' : ''}>
                            <td><strong>{lot.lot}</strong></td><td>{lot.revision}</td><td>{lot.site}</td><td>{lot.quantity}</td>
                            <td><span className={`disp-pill disp-${lot.disposition}`}>{lot.disposition}</span></td><td><code>v{lot.version}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="card">
                <h2>What-If Preview (No-Write Simulation)</h2>
                <form className="cutover-form" onSubmit={handleRunWhatIf}>
                  <label>Simulate Lot ID <input value={simLotId} onChange={(e) => setSimLotId(e.target.value)} placeholder="LOT-101" /></label>
                  <label>
                    Simulated Disposition
                    <select value={simLotDisp} onChange={(e) => setSimLotDisp(e.target.value)}>
                      <option value="consumed">consumed (qty 0)</option>
                      <option value="quarantined">quarantined</option>
                      <option value="scrapped">scrapped</option>
                    </select>
                  </label>
                  <label className="check-row"><input type="checkbox" checked={simResolveAllIssues} onChange={(e) => setSimResolveAllIssues(e.target.checked)} /> Assume linked Jira issues resolved</label>
                  <label className="check-row"><input type="checkbox" checked={simReviewAllDocs} onChange={(e) => setSimReviewAllDocs(e.target.checked)} /> Assume accessible Confluence docs reviewed</label>
                  <button type="submit" className="btn btn-secondary" disabled={busy}>Run What-If Simulation</button>
                </form>

                {whatIfResult && (
                  <div className="subpanel" style={{ marginTop: 12 }}>
                    <strong>Simulation Result (Read-Only · Cannot Sign Off)</strong>
                    <p style={{ fontSize: 13 }}>
                      Verdict: <code>{whatIfResult.baseVerdict}</code> → <code>{whatIfResult.simulatedVerdict}</code>
                    </p>
                    <p style={{ fontSize: 13 }}>
                      Blockers: <strong>{whatIfResult.baseBlockerCount}</strong> → <strong>{whatIfResult.simulatedBlockerCount}</strong>
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'signoffs' && (
            <div className="two-col">
              <section className="card">
                <h2>Action Plan & Role Sign-Offs</h2>
                <ul className="role-list">
                  {evaluation.reviews.map((review) => {
                    const existingTask = cutover.reviewTasks?.[review.role];
                    const blockedMissing = review.status === 'blocked-missing-evidence';
                    return (
                      <li className="role-card" key={review.role}>
                        <div className="role-info">
                          <div className="role-title">
                            <strong>{review.role}</strong>
                            <span className={`review-pill review-${review.status === 'blocked-missing-evidence' ? 'needs-review' : review.status}`}>{review.status}</span>
                          </div>
                          <small className="fp-text">Fingerprint: <code>{review.fingerprint.slice(0, 14)}…</code></small>
                          {existingTask && <small className="task-badge">Linked Jira Task: {existingTask.key}</small>}
                        </div>
                        <div className="form-actions">
                          {!existingTask && (
                            confirmRole === review.role ? (
                              <>
                                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => handleCreateTask(review.role)}>Confirm</button>
                                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirmRole('')}>Cancel</button>
                              </>
                            ) : (
                              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirmRole(review.role)}>Create task</button>
                            )
                          )}
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={busy || review.status === 'valid' || blockedMissing}
                            onClick={() => handleSignoff(review)}
                          >
                            {review.status === 'valid' ? 'Signed ✓' : blockedMissing ? 'Evidence Missing' : 'Sign off'}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="card">
                <h2>Audit Trail</h2>
                {cutover.history?.length > 0 ? (
                  <ul className="timeline">
                    {[...cutover.history].reverse().slice(0, 10).map((entry, idx) => (
                      <li key={`${entry.at}-${idx}`}><strong>{entry.summary}</strong><small>{entry.at}</small></li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty">No audit events recorded yet.</p>
                )}
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'waves' && (
            <div className="two-col">
              <section className="card">
                <h2>Site Rollout Waves ({waves.length})</h2>
                {waves.length === 0 ? (
                  <p className="empty">No site rollout waves recorded yet.</p>
                ) : (
                  <ul className="item-list">
                    {waves.map((wave) => (
                      <li className="item-row" key={wave.site}>
                        <span className={`sev-pill ${wave.status === 'held' ? 'sev-blocker' : 'sev-neutral'}`}>{wave.status}</span>
                        <div className="item-body">
                          <strong>{wave.site} {wave.targetDate ? `· Target ${wave.targetDate}` : ''}</strong>
                          <small>{wave.note || 'No exception note'}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <h2>Update / Hold Site Wave</h2>
                <form className="cutover-form" onSubmit={handleSaveWave}>
                  <label>Site <input required value={waveForm.site} onChange={(e) => setWaveForm({ ...waveForm, site: e.target.value })} placeholder="Plant-1" /></label>
                  <label>
                    Wave Status
                    <select value={waveForm.status} onChange={(e) => setWaveForm({ ...waveForm, status: e.target.value })}>
                      <option value="planned">planned</option>
                      <option value="held">held</option>
                      <option value="in-progress">in-progress</option>
                      <option value="completed">completed</option>
                    </select>
                  </label>
                  <label>Target Date <input type="date" value={waveForm.targetDate} onChange={(e) => setWaveForm({ ...waveForm, targetDate: e.target.value })} /></label>
                  <label>Exception / Decision Note <input value={waveForm.note} onChange={(e) => setWaveForm({ ...waveForm, note: e.target.value })} placeholder="Hold until rev A stock cleared" /></label>
                  <button type="submit" className="btn btn-primary" disabled={busy}>Save Wave Decision</button>
                </form>
              </section>
            </div>
          )}

          {cutover && !editing && tab === 'passport' && (
            <section className="card">
              <div className="card-head">
                <h2>Immutable Change Passports ({passports.length})</h2>
                <button type="button" className="btn btn-primary" onClick={handleCapturePassport} disabled={busy}>
                  Capture Immutable Passport
                </button>
              </div>
              {passports.length === 0 ? (
                <p className="empty">No Change Passport snapshots captured yet. Capture one to preserve an immutable record of evidence, policy version, and waves.</p>
              ) : (
                <ul className="timeline">
                  {[...passports].reverse().map((pp) => (
                    <li key={pp.passportId}>
                      <strong>{pp.passportId} · Verdict: {pp.verdict} (Cutover v{pp.cutoverVersion}, Policy {pp.policyVersion})</strong>
                      <small>Captured {pp.capturedAt} · Findings: {pp.findings?.length ?? 0} · Waves: {pp.waves?.length ?? 0}</small>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </main>
  );
}
