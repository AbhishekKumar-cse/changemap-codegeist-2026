import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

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
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    invoke('getCutoverState')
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
      const next = await invoke('saveCutover', {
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
      const next = await invoke('recordSignoff', {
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
                  Remote inventory stream is not connected yet; findings below reflect Jira work and linked documents.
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
                    <span>Linked instructions / test docs</span>
                    <button type="button" className="btn-secondary" onClick={addDocumentRow}>
                      + Add document
                    </button>
                  </div>
                  {form.documentLinks.map((doc, index) => (
                    <div className="doc-row" key={index}>
                      <input
                        placeholder="Doc ID"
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

              <div className="divider" />
              <h3>Reviewer sign-offs</h3>
              <ul className="review-list">
                {evaluation.reviews.map((review) => (
                  <li key={review.role}>
                    <div>
                      <strong>{review.role}</strong>
                      <span className={`review-status review-${review.status}`}>{review.status}</span>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy || review.status === 'valid'}
                      onClick={() => handleSignoff(review)}
                    >
                      {review.status === 'valid' ? 'Signed' : 'Sign off'}
                    </button>
                  </li>
                ))}
              </ul>
            </>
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
