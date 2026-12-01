import React, { useEffect, useState } from 'react';

const VERDICT_META = {
  'needs-information': { label: 'Needs information', tone: 'neutral', hint: 'Configure part, revisions, effective date, and sites to evaluate cutover.' },
  blocked: { label: 'Blocked', tone: 'danger', hint: 'Resolve old-revision available stock or open Jira blockers before approval.' },
  'review-in-progress': { label: 'Review in progress', tone: 'warning', hint: 'No blockers remain; waiting on role sign-offs or document reviews.' },
  'ready-for-human-approval': { label: 'Ready for human approval', tone: 'success', hint: 'All evidence checks and role sign-offs are current. Human release decision required.' },
};

const SAMPLE_CSVS = {
  'SNS-400': 'part,revision,lot,site,quantity,disposition\nSNS-400,A,LOT-101,Plant-1,12,available\nSNS-400,B,LOT-102,Plant-1,50,available',
  'VLV-210': 'part,revision,lot,site,quantity,disposition\nVLV-210,R1,LOT-21,Plant-1,8,available\nVLV-210,R2,LOT-22,Plant-2,20,available',
};

function computePreviewEvaluation(cutover, lots, linkedIssues, documents, signoffs) {
  if (!cutover) return { verdict: 'needs-information', findings: [], reviews: [] };
  const findings = [];
  const sites = new Set(cutover.change.sites);
  for (const lot of lots) {
    if (lot.part === cutover.change.part && lot.revision === cutover.change.fromRevision && sites.has(lot.site) && lot.quantity > 0) {
      if (lot.disposition === 'available') {
        findings.push({ type: 'old-revision-stock', severity: 'blocker', role: 'production', source: `lot:${lot.lot}`, message: `${lot.quantity} units of revision ${lot.revision} remain at ${lot.site}` });
      } else if (lot.disposition === 'quarantined') {
        findings.push({ type: 'quarantined-old-stock', severity: 'review', role: 'production', source: `lot:${lot.lot}`, message: `${lot.quantity} units of revision ${lot.revision} are quarantined at ${lot.site}; confirm disposition` });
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
    const match = signoffs.find((s) => s.role === role);
    return {
      role,
      fingerprint: fp,
      status: !match ? 'missing' : match.fingerprint === fp ? 'valid' : 'needs-review',
    };
  });
  const verdict = findings.some((f) => f.severity === 'blocker')
    ? 'blocked'
    : reviews.some((r) => r.status !== 'valid') || findings.length > 0
      ? 'review-in-progress'
      : 'ready-for-human-approval';
  return { verdict, findings, reviews };
}

let previewStore = {
  issue: {
    key: 'PLAT-1',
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
    change: { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1'] },
    documentLinks: [{ id: '1042', title: 'Assembly & Test SOP', reviewedRevision: 'A' }],
    signoffs: [{ role: 'production', fingerprint: 'stale-fp', signedAt: '2026-12-01T10:00:00Z' }],
    reviewTasks: {},
    history: [
      { at: '2026-12-01T10:00:00Z', summary: 'production sign-off recorded' },
      { at: '2026-12-01T09:45:00Z', summary: 'Configured SNS-400 (A -> B)' },
    ],
  },
  lots: [
    { part: 'SNS-400', lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 12, disposition: 'available', version: 0 },
    { part: 'SNS-400', lot: 'LOT-102', revision: 'B', site: 'Plant-1', quantity: 50, disposition: 'available', version: 0 },
  ],
  documents: [{ id: '1042', title: 'Assembly & Test SOP', reviewedRevision: 'A', url: 'https://one-atlas-eati.atlassian.net/wiki' }],
  graph: {
    available: true,
    reason: '',
    connections: [
      { kind: 'owner', label: 'Abhishek Kumar', source: 'Teamwork Graph' },
      { kind: 'project', label: 'Platform Manufacturing', source: 'Teamwork Graph' },
    ],
  },
  inventoryConnected: true,
  inventoryError: '',
};

async function invokeBridge(fn, payload) {
  if (import.meta.env.DEV && window.parent === window) {
    const now = new Date().toISOString();
    if (fn === 'saveCutover') {
      const nextCutover = {
        ...previewStore.cutover,
        version: (previewStore.cutover?.version ?? 0) + 1,
        change: {
          part: payload.part,
          fromRevision: payload.fromRevision,
          toRevision: payload.toRevision,
          effectiveDate: payload.effectiveDate,
          sites: payload.sites,
        },
        documentLinks: payload.documentLinks ?? [],
        history: [...(previewStore.cutover?.history ?? []), { at: now, summary: `Updated ${payload.part} (${payload.fromRevision} -> ${payload.toRevision})` }],
      };
      previewStore = { ...previewStore, cutover: nextCutover, documents: payload.documentLinks ?? [] };
    } else if (fn === 'recordSignoff') {
      const rest = (previewStore.cutover.signoffs ?? []).filter((s) => s.role !== payload.role);
      previewStore = {
        ...previewStore,
        cutover: {
          ...previewStore.cutover,
          signoffs: [...rest, { role: payload.role, fingerprint: payload.fingerprint, signedAt: now }],
          history: [...previewStore.cutover.history, { at: now, summary: `${payload.role} sign-off recorded` }],
        },
      };
    } else if (fn === 'importInventoryCsv') {
      const lines = payload.csv.trim().split(/\r?\n/).slice(1).filter(Boolean);
      const parsed = lines.map((line) => {
        const [part, revision, lot, site, quantity, disposition] = line.split(',').map((s) => s.trim());
        return { part, revision, lot, site, quantity: Number(quantity), disposition, version: 0 };
      });
      previewStore = { ...previewStore, lots: parsed };
    } else if (fn === 'publishInventoryEvent') {
      const rest = previewStore.lots.filter((l) => l.lot !== payload.lot);
      previewStore = {
        ...previewStore,
        lots: [...rest, { part: payload.part, lot: payload.lot, revision: payload.revision, site: payload.site, quantity: payload.quantity, disposition: payload.disposition, version: payload.version }],
      };
    } else if (fn === 'createReviewTask') {
      const num = 10 + Object.keys(previewStore.cutover.reviewTasks ?? {}).length;
      const taskKey = `PLAT-${num}`;
      previewStore = {
        ...previewStore,
        cutover: {
          ...previewStore.cutover,
          reviewTasks: { ...(previewStore.cutover.reviewTasks ?? {}), [payload.role]: { key: taskKey } },
          history: [...previewStore.cutover.history, { at: now, summary: `Created ${payload.role} review task ${taskKey}` }],
        },
      };
    }
    const evaluation = computePreviewEvaluation(previewStore.cutover, previewStore.lots, previewStore.issue.linkedIssues, previewStore.documents, previewStore.cutover?.signoffs ?? []);
    return { ...previewStore, evaluation };
  }
  const { invoke } = await import('@forge/bridge');
  return invoke(fn, payload);
}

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
  const [state, setState] = useState(null);
  const [tab, setTab] = useState('overview');
  const [form, setForm] = useState(() => toFormState(null));
  const [csvText, setCsvText] = useState(SAMPLE_CSVS['SNS-400']);
  const [showImport, setShowImport] = useState(false);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm] = useState({ lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: '0', disposition: 'consumed', version: '1' });
  const [confirmRole, setConfirmRole] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    invokeBridge('getCutoverState')
      .then((result) => {
        if (!active) return;
        setState(result);
        setForm(toFormState(result.cutover));
        setEditing(!result.cutover);
      })
      .catch((reason) => {
        if (active) setError(reason.message ?? 'Unable to load cutover state');
      });
    return () => { active = false; };
  }, []);

  function flashToast(message) {
    setToast(message);
    setTimeout(() => setToast(''), 4000);
  }

  async function handleSave(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('saveCutover', {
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
      const next = await invokeBridge('recordSignoff', { role: review.role, fingerprint: review.fingerprint });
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
      const next = await invokeBridge('importInventoryCsv', { csv: csvText });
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
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('getCutoverState');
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
      const refreshed = await invokeBridge('getCutoverState');
      setState(refreshed);
      setShowEventForm(false);
      flashToast(`Kafka event projected for ${eventForm.lot} (v${eventForm.version})`);
    } catch (reason) {
      setError(reason.message ?? 'Could not publish inventory event');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTask(role) {
    setBusy(true);
    setError('');
    try {
      const next = await invokeBridge('createReviewTask', { role, confirm: true });
      setState(next);
      setConfirmRole('');
      flashToast(`Created Jira review task for ${role}`);
    } catch (reason) {
      setError(reason.message ?? 'Could not create review task');
    } finally {
      setBusy(false);
    }
  }

  function addDocumentRow() {
    setForm((prev) => ({ ...prev, documentLinks: [...prev.documentLinks, { id: '', title: '', reviewedRevision: '', url: '' }] }));
  }

  function updateDocumentRow(index, field, value) {
    setForm((prev) => ({
      ...prev,
      documentLinks: prev.documentLinks.map((doc, idx) => (idx === index ? { ...doc, [field]: value } : doc)),
    }));
  }

  function removeDocumentRow(index) {
    setForm((prev) => ({ ...prev, documentLinks: prev.documentLinks.filter((_, idx) => idx !== index) }));
  }

  const issue = state?.issue;
  const cutover = state?.cutover;
  const evaluation = state?.evaluation;
  const lots = state?.lots ?? [];
  const documents = state?.documents ?? [];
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
          <h1>{issue ? `${issue.key}: ${issue.summary}` : 'ChangeMap'}</h1>
        </div>
        <div className="topbar-actions">
          {import.meta.env.DEV && window.parent === window && (
            <span className="preview-pill">Local Interactive Preview</span>
          )}
          {issue && (
            <button type="button" className="btn btn-secondary" onClick={handleRefresh} disabled={busy}>
              {busy ? 'Syncing…' : 'Sync Evidence'}
            </button>
          )}
        </div>
      </header>

      {error && <div className="banner banner-error" role="alert">{error}</div>}
      {toast && <div className="banner banner-info" role="status">{toast}</div>}
      {!error && !state && <div className="banner banner-info">Loading Jira, Confluence, and remote inventory context…</div>}

      {issue && (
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
                  <strong className={state.inventoryConnected ? 'text-success' : 'text-warn'}>
                    {state.inventoryConnected ? 'Connected' : 'Offline'}
                  </strong>
                  <small>{state.inventoryConnected ? 'Kafka → Postgres → FIT' : (state.inventoryError || 'Remote unavailable')}</small>
                </div>
              </section>

              <section className="pipeline-strip" aria-label="Change propagation chain">
                <div className={`pipe-step ${state.inventoryConnected ? 'done' : 'warn'}`}>
                  <span>1. Inventory Stream</span>
                  <small>{lots.length} lots in Postgres</small>
                </div>
                <div className="pipe-arrow">→</div>
                <div className={`pipe-step ${blockersCount === 0 ? 'done' : 'blocked'}`}>
                  <span>2. Evidence Check</span>
                  <small>{blockersCount} blockers · {reviewsCount} reviews</small>
                </div>
                <div className="pipe-arrow">→</div>
                <div className="pipe-step done">
                  <span>3. Role Fingerprints</span>
                  <small>SHA-256 bound to v{cutover.version}</small>
                </div>
                <div className="pipe-arrow">→</div>
                <div className={`pipe-step ${validSignoffs === totalRoles ? 'done' : 'pending'}`}>
                  <span>4. Human Sign-Offs</span>
                  <small>{validSignoffs}/{totalRoles} valid</small>
                </div>
              </section>

              <nav className="tabs" aria-label="Cutover sections">
                <button type="button" className={tab === 'overview' ? 'tab active' : 'tab'} onClick={() => setTab('overview')}>
                  Overview & Findings ({evaluation.findings.length})
                </button>
                <button type="button" className={tab === 'inventory' ? 'tab active' : 'tab'} onClick={() => setTab('inventory')}>
                  Inventory & Kafka ({lots.length})
                </button>
                <button type="button" className={tab === 'signoffs' ? 'tab active' : 'tab'} onClick={() => setTab('signoffs')}>
                  Sign-Offs & Audit ({validSignoffs}/{totalRoles})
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
                  <label>
                    Part ID
                    <input required value={form.part} onChange={(e) => setForm({ ...form, part: e.target.value })} placeholder="SNS-400" />
                  </label>
                  <label>
                    Effective Date
                    <input required type="date" value={form.effectiveDate} onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })} />
                  </label>
                  <label>
                    Old Revision
                    <input required value={form.fromRevision} onChange={(e) => setForm({ ...form, fromRevision: e.target.value })} placeholder="A" />
                  </label>
                  <label>
                    New Revision
                    <input required value={form.toRevision} onChange={(e) => setForm({ ...form, toRevision: e.target.value })} placeholder="B" />
                  </label>
                </div>
                <label>
                  Affected Sites (comma-separated)
                  <input required value={form.sites} onChange={(e) => setForm({ ...form, sites: e.target.value })} placeholder="Plant-1, Plant-2" />
                </label>

                <div className="doc-links-section">
                  <div className="card-head">
                    <span>Linked Confluence / Test Instructions</span>
                    <button type="button" className="btn btn-secondary" onClick={addDocumentRow}>+ Add document</button>
                  </div>
                  {form.documentLinks.map((doc, index) => (
                    <div className="doc-row" key={index}>
                      <input placeholder="Page ID or URL" value={doc.id} onChange={(e) => updateDocumentRow(index, 'id', e.target.value)} />
                      <input placeholder="Document title" value={doc.title} onChange={(e) => updateDocumentRow(index, 'title', e.target.value)} />
                      <input placeholder="Reviewed rev" value={doc.reviewedRevision ?? ''} onChange={(e) => updateDocumentRow(index, 'reviewedRevision', e.target.value)} />
                      <button type="button" className="btn btn-danger-text" onClick={() => removeDocumentRow(index)}>Remove</button>
                    </div>
                  ))}
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Save Cutover Specification'}
                  </button>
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
                  <p className="empty">No blockers or document review findings detected.</p>
                ) : (
                  <ul className="item-list">
                    {evaluation.findings.map((finding, index) => (
                      <li className="item-row" key={`${finding.type}-${index}`}>
                        <span className={`sev-pill sev-${finding.severity}`}>{finding.severity}</span>
                        <div className="item-body">
                          <strong>{finding.message}</strong>
                          <small>Owner: {finding.role} · Source: {finding.source}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {documents.length > 0 && (
                  <>
                    <div className="divider" />
                    <h3>Confluence & Work Instructions</h3>
                    <ul className="item-list">
                      {documents.map((doc) => (
                        <li className="item-row" key={doc.id}>
                          <span className={`sev-pill ${doc.unavailable ? 'sev-blocker' : 'sev-neutral'}`}>
                            {doc.unavailable ? 'No Access' : `Rev ${doc.reviewedRevision || '—'}`}
                          </span>
                          <div className="item-body">
                            <strong>
                              {doc.unavailable
                                ? 'Unavailable to current user'
                                : doc.url
                                  ? <a href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a>
                                  : doc.title}
                            </strong>
                            <small>Doc ID: {doc.id}</small>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              <section className="card">
                <h2>Linked Jira Work</h2>
                {issue.linkedIssues.length === 0 ? (
                  <p className="empty">No linked issues found. Link blocking defects in Jira.</p>
                ) : (
                  <ul className="item-list">
                    {issue.linkedIssues.map((linked) => (
                      <li className="item-row" key={linked.key}>
                        <span className="key-pill">{linked.key}</span>
                        <div className="item-body">
                          <strong>{linked.summary}</strong>
                          <small>{linked.status}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="divider" />
                <h3>Connected Context (Teamwork Graph)</h3>
                {state.graph?.connections?.length > 0 ? (
                  <ul className="item-list">
                    {state.graph.connections.map((item, idx) => (
                      <li className="item-row" key={`${item.kind}-${idx}`}>
                        <span className="key-pill">{item.kind}</span>
                        <div className="item-body">
                          <strong>{item.label}</strong>
                          <small>{item.source}</small>
                        </div>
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
            <section className="card">
              <div className="card-head">
                <h2>Inventory Projection ({cutover.change.part})</h2>
                <div className="form-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => { setShowImport((p) => !p); setShowEventForm(false); }} disabled={busy}>
                    {showImport ? 'Close CSV' : 'Import Baseline CSV'}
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
                  <div className="form-actions">
                    <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Importing…' : 'Upload Baseline'}</button>
                  </div>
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
                  <div className="form-actions">
                    <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Publishing…' : 'Queue Kafka Event'}</button>
                  </div>
                </form>
              )}

              {lots.length === 0 ? (
                <p className="empty">No inventory lots recorded for {cutover.change.part}. Import a CSV baseline above.</p>
              ) : (
                <div className="table-wrap">
                  <table className="lot-table">
                    <thead>
                      <tr>
                        <th>Lot</th>
                        <th>Rev</th>
                        <th>Site</th>
                        <th>Qty</th>
                        <th>Disposition</th>
                        <th>Version</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lots.map((lot) => {
                        const isOldBlock = lot.revision === cutover.change.fromRevision && lot.quantity > 0 && lot.disposition === 'available';
                        return (
                          <tr key={lot.lot} className={isOldBlock ? 'row-alert' : ''}>
                            <td><strong>{lot.lot}</strong></td>
                            <td>{lot.revision}</td>
                            <td>{lot.site}</td>
                            <td>{lot.quantity}</td>
                            <td><span className={`disp-pill disp-${lot.disposition}`}>{lot.disposition}</span></td>
                            <td><code>v{lot.version}</code></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {cutover && !editing && tab === 'signoffs' && (
            <div className="two-col">
              <section className="card">
                <h2>Human Role Sign-Offs</h2>
                <ul className="role-list">
                  {evaluation.reviews.map((review) => {
                    const existingTask = cutover.reviewTasks?.[review.role];
                    return (
                      <li className="role-card" key={review.role}>
                        <div className="role-info">
                          <div className="role-title">
                            <strong>{review.role}</strong>
                            <span className={`review-pill review-${review.status}`}>{review.status}</span>
                          </div>
                          <small className="fp-text">Evidence fingerprint: <code>{review.fingerprint.slice(0, 14)}…</code></small>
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
                            disabled={busy || review.status === 'valid'}
                            onClick={() => handleSignoff(review)}
                          >
                            {review.status === 'valid' ? 'Signed ✓' : 'Sign off'}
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
                      <li key={`${entry.at}-${idx}`}>
                        <strong>{entry.summary}</strong>
                        <small>{entry.at}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty">No audit events recorded yet.</p>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </main>
  );
}
