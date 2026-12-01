import React, { useEffect, useState } from 'react';

const LOCAL_PREVIEW_STATE = {
  issue: {
    key: 'PLAT-1',
    summary: 'Notifications & Sensor Rev B Cutover (Local UI Preview)',
    status: 'In Progress',
    type: 'Task',
    linkedIssues: [{ key: 'PLAT-2', summary: 'Calibration drift on rev A', status: 'Open' }],
  },
  cutover: {
    version: 1,
    change: { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1'] },
    documentLinks: [{ id: '1042', title: 'Assembly SOP', reviewedRevision: 'A' }],
    reviewTasks: {},
    history: [{ at: '2026-12-01T12:00:00Z', summary: 'Configured SNS-400 (A -> B)' }],
  },
  lots: [
    { lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 12, disposition: 'available', version: 0 },
    { lot: 'LOT-102', revision: 'B', site: 'Plant-1', quantity: 50, disposition: 'available', version: 0 },
  ],
  documents: [{ id: '1042', title: 'Assembly SOP', reviewedRevision: 'A', url: 'https://one-atlas-eati.atlassian.net/wiki' }],
  graph: { available: false, reason: 'Local Vite preview (open in Jira for live Teamwork Graph)' },
  evaluation: {
    verdict: 'blocked',
    findings: [
      { type: 'old-revision-stock', severity: 'blocker', role: 'production', message: '12 units of revision A remain at Plant-1' },
      { type: 'open-work', severity: 'blocker', role: 'quality', message: 'PLAT-2 is unresolved' },
      { type: 'document-review', severity: 'review', role: 'documentation', message: 'Assembly SOP needs review for revision B' },
    ],
    reviews: [
      { role: 'production', status: 'needs-review', fingerprint: 'preview-prod' },
      { role: 'quality', status: 'missing', fingerprint: 'preview-qual' },
      { role: 'documentation', status: 'missing', fingerprint: 'preview-doc' },
    ],
  },
  inventoryConnected: true,
  inventoryError: '',
};

async function invokeBridge(fn, payload) {
  if (import.meta.env.DEV && window.parent === window) {
    return LOCAL_PREVIEW_STATE;
  }
  const { invoke } = await import('@forge/bridge');
  return invoke(fn, payload);
}

const VERDICT_LABELS = {
  'needs-information': 'Needs information',
  blocked: 'Blocked',
  'review-in-progress': 'Review in progress',
  'ready-for-human-approval': 'Ready for human approval',
};

function toFormState(cutover) {
  if (!cutover) {
    return {
      part: '',
      fromRevision: 'A',
      toRevision: 'B',
      effectiveDate: '',
      sites: '',
      documentLinks: [],
    };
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
  const [form, setForm] = useState(() => toFormState(null));
  const [csvText, setCsvText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm] = useState({
    lot: 'LOT-101',
    revision: 'A',
    site: 'Plant-1',
    quantity: '0',
    disposition: 'consumed',
    version: '1',
  });
  const [confirmRole, setConfirmRole] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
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
        role: review.role,
        fingerprint: review.fingerprint,
      });
      setState(next);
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
      setCsvText('');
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
      await new Promise((resolve) => setTimeout(resolve, 600));
      const refreshed = await invokeBridge('getCutoverState');
      setState(refreshed);
      setShowEventForm(false);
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
    } catch (reason) {
      setError(reason.message ?? 'Could not create review task');
    } finally {
      setBusy(false);
    }
  }

  function addDocumentRow() {
    setForm((prev) => ({
      ...prev,
      documentLinks: [...prev.documentLinks, { id: '', title: '', reviewedRevision: '', url: '' }],
    }));
  }

  function updateDocumentRow(index, field, value) {
    setForm((prev) => ({
      ...prev,
      documentLinks: prev.documentLinks.map((doc, idx) => (idx === index ? { ...doc, [field]: value } : doc)),
    }));
  }

  function removeDocumentRow(index) {
    setForm((prev) => ({
      ...prev,
      documentLinks: prev.documentLinks.filter((_, idx) => idx !== index),
    }));
  }

  const issue = state?.issue;
  const cutover = state?.cutover;
  const evaluation = state?.evaluation;
  const lots = state?.lots ?? [];
  const documents = state?.documents ?? [];

  return (
    <main className="panel">
      <header className="panel-header">
        <span className="eyebrow">REVISION CUTOVER</span>
        <h1>ChangeMap</h1>
        <p>Trace the work, evidence, and human sign-offs behind an engineering change.</p>
      </header>

      {error && <div className="message error" role="alert">{error}</div>}
      {!error && !state && <div className="message">Loading Jira context…</div>}

      {issue && (
        <section className="issue-card" aria-label="Current Jira issue">
          <div className="issue-meta">
            <span className="issue-key">{issue.key}</span>
            <span className={`verdict verdict-${evaluation.verdict}`}>
              {VERDICT_LABELS[evaluation.verdict] ?? evaluation.verdict}
            </span>
          </div>
          <h2>{issue.summary}</h2>
          <p className="issue-type">{issue.type} · {issue.status}</p>

          {!cutover && (
            <div className="notice">
              No cutover record is configured for this issue yet. Enter part, revisions, effective date, and sites below.
            </div>
          )}

          {cutover && !editing && (
            <>
              <div className="divider" />
              <div className="section-head">
                <h3>Cutover specification (v{cutover.version})</h3>
                <button type="button" className="btn-secondary" onClick={() => setEditing(true)} disabled={busy}>
                  Edit cutover
                </button>
              </div>
              <dl className="spec-grid">
                <div><dt>Part</dt><dd>{cutover.change.part}</dd></div>
                <div><dt>Revisions</dt><dd>{cutover.change.fromRevision} → {cutover.change.toRevision}</dd></div>
                <div><dt>Effective</dt><dd>{cutover.change.effectiveDate}</dd></div>
                <div><dt>Sites</dt><dd>{cutover.change.sites.join(', ')}</dd></div>
              </dl>
              {!state.inventoryConnected && (
                <p className="muted-note">
                  Remote inventory stream unavailable{state.inventoryError ? `: ${state.inventoryError}` : ''}.
                </p>
              )}
            </>
          )}

          {editing && (
            <>
              <div className="divider" />
              <form className="cutover-form" onSubmit={handleSave}>
                <h3>{cutover ? 'Update cutover specification' : 'Configure cutover'}</h3>
                <div className="form-grid">
                  <label>
                    Part ID
                    <input
                      required
                      value={form.part}
                      onChange={(e) => setForm({ ...form, part: e.target.value })}
                      placeholder="SNS-400"
                    />
                  </label>
                  <label>
                    Effective date
                    <input
                      required
                      type="date"
                      value={form.effectiveDate}
                      onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })}
                    />
                  </label>
                  <label>
                    Old revision
                    <input
                      required
                      value={form.fromRevision}
                      onChange={(e) => setForm({ ...form, fromRevision: e.target.value })}
                      placeholder="A"
                    />
                  </label>
                  <label>
                    New revision
                    <input
                      required
                      value={form.toRevision}
                      onChange={(e) => setForm({ ...form, toRevision: e.target.value })}
                      placeholder="B"
                    />
                  </label>
                </div>
                <label>
                  Affected sites (comma-separated)
                  <input
                    required
                    value={form.sites}
                    onChange={(e) => setForm({ ...form, sites: e.target.value })}
                    placeholder="Plant-1, Plant-2"
                  />
                </label>

                <div className="doc-links-section">
                  <div className="section-head">
                    <span>Linked Confluence / test docs</span>
                    <button type="button" className="btn-secondary" onClick={addDocumentRow}>
                      + Add document
                    </button>
                  </div>
                  {form.documentLinks.map((doc, index) => (
                    <div className="doc-row" key={index}>
                      <input
                        placeholder="Page / Doc ID"
                        value={doc.id}
                        onChange={(e) => updateDocumentRow(index, 'id', e.target.value)}
                      />
                      <input
                        placeholder="Title"
                        value={doc.title}
                        onChange={(e) => updateDocumentRow(index, 'title', e.target.value)}
                      />
                      <input
                        placeholder="Reviewed rev"
                        value={doc.reviewedRevision ?? ''}
                        onChange={(e) => updateDocumentRow(index, 'reviewedRevision', e.target.value)}
                      />
                      <button type="button" className="btn-ghost" onClick={() => removeDocumentRow(index)}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Save cutover'}
                  </button>
                  {cutover && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => { setForm(toFormState(cutover)); setEditing(false); }}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </>
          )}

          {cutover && (
            <>
              <div className="divider" />
              <div className="section-head">
                <h3>Inventory projection ({lots.length} lots)</h3>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => { setShowImport((prev) => !prev); setShowEventForm(false); }}
                    disabled={busy}
                  >
                    {showImport ? 'Close CSV' : 'Import CSV'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => { setShowEventForm((prev) => !prev); setShowImport(false); }}
                    disabled={busy}
                  >
                    {showEventForm ? 'Close event' : 'Publish event'}
                  </button>
                  <button type="button" className="btn-secondary" onClick={handleRefresh} disabled={busy}>
                    Refresh
                  </button>
                </div>
              </div>
              {showImport && (
                <form className="cutover-form" onSubmit={handleImportCsv}>
                  <label>
                    Inventory CSV (part,revision,lot,site,quantity,disposition)
                    <textarea
                      rows={4}
                      required
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder="part,revision,lot,site,quantity,disposition&#10;SNS-400,A,LOT-1,Plant-1,12,available"
                    />
                  </label>
                  <div className="form-actions">
                    <button type="submit" className="btn-primary" disabled={busy}>
                      {busy ? 'Importing…' : 'Upload baseline'}
                    </button>
                  </div>
                </form>
              )}
              {showEventForm && (
                <form className="cutover-form" onSubmit={handlePublishEvent}>
                  <div className="form-grid">
                    <label>
                      Lot
                      <input
                        required
                        value={eventForm.lot}
                        onChange={(e) => setEventForm({ ...eventForm, lot: e.target.value })}
                      />
                    </label>
                    <label>
                      Revision
                      <input
                        required
                        value={eventForm.revision}
                        onChange={(e) => setEventForm({ ...eventForm, revision: e.target.value })}
                      />
                    </label>
                    <label>
                      Site
                      <input
                        required
                        value={eventForm.site}
                        onChange={(e) => setEventForm({ ...eventForm, site: e.target.value })}
                      />
                    </label>
                    <label>
                      Quantity
                      <input
                        required
                        type="number"
                        min="0"
                        value={eventForm.quantity}
                        onChange={(e) => setEventForm({ ...eventForm, quantity: e.target.value })}
                      />
                    </label>
                    <label>
                      Disposition
                      <select
                        value={eventForm.disposition}
                        onChange={(e) => setEventForm({ ...eventForm, disposition: e.target.value })}
                      >
                        <option value="available">available</option>
                        <option value="quarantined">quarantined</option>
                        <option value="consumed">consumed</option>
                        <option value="scrapped">scrapped</option>
                      </select>
                    </label>
                    <label>
                      Version
                      <input
                        required
                        type="number"
                        min="1"
                        value={eventForm.version}
                        onChange={(e) => setEventForm({ ...eventForm, version: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="form-actions">
                    <button type="submit" className="btn-primary" disabled={busy}>
                      {busy ? 'Publishing…' : 'Queue Kafka event'}
                    </button>
                  </div>
                </form>
              )}
              {lots.length === 0 ? (
                <p className="empty">No inventory lots recorded for {cutover.change.part}.</p>
              ) : (
                <ul className="linked-list">
                  {lots.map((lot) => (
                    <li key={lot.lot}>
                      <strong>{lot.lot}</strong>
                      <span>Rev {lot.revision} · {lot.site} · Qty {lot.quantity}</span>
                      <small>{lot.disposition} (v{lot.version})</small>
                    </li>
                  ))}
                </ul>
              )}

              <div className="divider" />
              <h3>Findings ({evaluation.findings.length})</h3>
              {evaluation.findings.length === 0 ? (
                <p className="empty">No blockers or document review findings detected.</p>
              ) : (
                <ul className="linked-list">
                  {evaluation.findings.map((finding, index) => (
                    <li key={`${finding.type}-${index}`}>
                      <strong className={`sev-${finding.severity}`}>{finding.severity}</strong>
                      <span>{finding.message}</span>
                      <small>{finding.role}</small>
                    </li>
                  ))}
                </ul>
              )}

              {documents.length > 0 && (
                <>
                  <div className="divider" />
                  <h3>Linked documents</h3>
                  <ul className="linked-list">
                    {documents.map((doc) => (
                      <li key={doc.id}>
                        <strong>{doc.id}</strong>
                        <span>
                          {doc.unavailable
                            ? 'Unavailable to current user'
                            : doc.url
                              ? <a href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a>
                              : doc.title}
                        </span>
                        <small>{doc.unavailable ? 'No access' : `Rev ${doc.reviewedRevision || 'unreviewed'}`}</small>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <div className="divider" />
              <h3>Reviewer sign-offs & tasks</h3>
              <ul className="review-list">
                {evaluation.reviews.map((review) => {
                  const existingTask = cutover.reviewTasks?.[review.role];
                  return (
                    <li key={review.role}>
                      <div>
                        <strong>{review.role}</strong>
                        <span className={`review-status review-${review.status}`}>{review.status}</span>
                        {existingTask && <small className="muted-note"> · Task {existingTask.key}</small>}
                      </div>
                      <div className="form-actions">
                        {!existingTask && (
                          confirmRole === review.role ? (
                            <>
                              <button
                                type="button"
                                className="btn-primary"
                                disabled={busy}
                                onClick={() => handleCreateTask(review.role)}
                              >
                                Confirm task
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                disabled={busy}
                                onClick={() => setConfirmRole('')}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={busy}
                              onClick={() => setConfirmRole(review.role)}
                            >
                              Create task
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={busy || review.status === 'valid'}
                          onClick={() => handleSignoff(review)}
                        >
                          {review.status === 'valid' ? 'Signed' : 'Sign off'}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <div className="divider" />
          <h3>Connected context (Teamwork Graph)</h3>
          {state.graph?.connections?.length > 0 ? (
            <ul className="linked-list">
              {state.graph.connections.map((item, idx) => (
                <li key={`${item.kind}-${idx}`}>
                  <strong>{item.kind}</strong>
                  <span>{item.label}</span>
                  <small>{item.source}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">{state.graph?.reason || 'No connected Teamwork Graph context available.'}</p>
          )}

          <div className="divider" />
          <h3>Linked Jira work</h3>
          {issue.linkedIssues.length === 0 ? (
            <p className="empty">No linked issues found. Connect relevant defects and review tasks in Jira.</p>
          ) : (
            <ul className="linked-list">
              {issue.linkedIssues.map((linked) => (
                <li key={linked.key}>
                  <strong>{linked.key}</strong>
                  <span>{linked.summary}</span>
                  <small>{linked.status}</small>
                </li>
              ))}
            </ul>
          )}

          {cutover?.history?.length > 0 && (
            <>
              <div className="divider" />
              <h3>Audit history</h3>
              <ul className="history-list">
                {[...cutover.history].reverse().slice(0, 8).map((entry, idx) => (
                  <li key={`${entry.at}-${idx}`}>
                    <span>{entry.summary}</span>
                    <small>{entry.at}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </main>
  );
}
