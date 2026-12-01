import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

export default function App() {
  const [issue, setIssue] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    invoke('getIssue')
      .then((result) => { if (active) setIssue(result); })
      .catch((reason) => { if (active) setError(reason.message ?? 'Unable to load this issue'); });
    return () => { active = false; };
  }, []);

  return (
    <main className="panel">
      <header className="panel-header">
        <span className="eyebrow">REVISION CUTOVER</span>
        <h1>ChangeMap</h1>
        <p>Trace the work and evidence behind an engineering change.</p>
      </header>

      {error && <div className="message error" role="alert">{error}</div>}
      {!error && !issue && <div className="message">Loading Jira context…</div>}

      {issue && (
        <section className="issue-card" aria-label="Current Jira issue">
          <div className="issue-meta">
            <span className="issue-key">{issue.key}</span>
            <span className="status">{issue.status}</span>
          </div>
          <h2>{issue.summary}</h2>
          <p className="issue-type">{issue.type}</p>
          <div className="divider" />
          <h3>Linked work</h3>
          {issue.linkedIssues.length === 0
            ? <p className="empty">No linked issues found. Connect relevant defects and review tasks in Jira.</p>
            : <ul className="linked-list">{issue.linkedIssues.map((linked) => (
              <li key={linked.key}>
                <strong>{linked.key}</strong>
                <span>{linked.summary}</span>
                <small>{linked.status}</small>
              </li>
            ))}</ul>}
        </section>
      )}

      <p className="footnote">Inventory impact and sign-offs will appear here once a cutover is configured.</p>
    </main>
  );
}
