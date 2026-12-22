import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getForgeContext, invokeBridge, isLocalPreview } from './preview-bridge.js';

const VERDICT_META = {
  'needs-information': {
    label: 'Needs Info',
    tone: 'neutral',
    hint: 'Configure part transitions and attach source evidence to compute cutover readiness.',
  },
  blocked: {
    label: 'Blocked',
    tone: 'danger',
    hint: 'Resolve available old-revision stock or open Jira dependencies before release approval.',
  },
  'review-in-progress': {
    label: 'In Review',
    tone: 'warning',
    hint: 'No blockers remain; awaiting final human role attestations or document reviews.',
  },
  'ready-for-human-approval': {
    label: 'Ready for Human',
    tone: 'success',
    hint: 'All automated checks and role signatures are current. Human release decision required.',
  },
};

const ROLE_META = {
  production: { label: 'Manufacturing Eng', initials: 'ME' },
  quality: { label: 'Quality Assurance', initials: 'QA' },
  documentation: { label: 'Supply Chain / Docs', initials: 'SC' },
};

const REVIEW_STATUS_LABELS = {
  valid: 'Signed & Current',
  'needs-review': 'Evidence changed — re-sign',
  missing: 'Needs signature',
  'blocked-missing-evidence': 'Evidence unavailable',
};

const SAMPLE_CSVS = {
  'SNS-400': 'part,revision,lot,site,quantity,disposition,unitCost,dailyBurnRate\nSNS-400,A,LOT-101,Plant-1,12,available,48,1.5\nSNS-400,B,LOT-102,Plant-2,50,available,52,0',
  'VLV-210': 'part,revision,lot,site,quantity,disposition,unitCost,dailyBurnRate\nVLV-210,R1,LOT-21,Plant-1,8,available,95,0.5\nVLV-210,R2,LOT-22,Plant-2,20,available,102,0',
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
  return ROLE_META[role]?.label || role;
}

function roleInitials(role) {
  return ROLE_META[role]?.initials || String(role || '?').slice(0, 2).toUpperCase();
}

function StatusPill({ tone = 'neutral', children }) {
  return (
    <span className={`pill pill-${tone}`}>
      <span className={`dot dot-${tone}`} />
      {children}
    </span>
  );
}

const Icons = {
  studio: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2L14 5.5L8 9L2 5.5L8 2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M2 8.5L8 12L14 8.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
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
  bolt: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8l1-5.5z" stroke="#0C66E4" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  ),
  stamp: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="#216E4E" strokeWidth="1.4" />
      <path d="M5.5 8.2l1.8 1.8 3.2-3.6" stroke="#216E4E" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  close: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  chevron: (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
};

function WorkspaceSkeleton() {
  return (
    <div className="skeleton-wrap" aria-label="Loading workspace">
      <div className="hero-grid">
        <div className="skeleton-box" style={{ height: 174 }} />
        <div className="skeleton-box" style={{ height: 174 }} />
      </div>
      <div className="skeleton-box" style={{ height: 220 }} />
      <div className="split-main">
        <div className="skeleton-box" style={{ height: 240 }} />
        <div className="skeleton-box" style={{ height: 240 }} />
      </div>
    </div>
  );
}

function ReadinessGauge({ cutover, lots, issue, documents, evaluation, validSignoffs, totalRoles, oldAvailableLots, simPreview }) {
  const simFindings = simPreview?.evaluation?.findings;
  const activeEval = simPreview ? simPreview.evaluation : evaluation;
  const simStockClear = simPreview && simFindings
    ? !simFindings.some((f) => f.type.includes('stock') && f.severity === 'blocker')
    : false;

  const openIssues = simPreview && simFindings
    ? simFindings.filter((f) => f.type === 'open-work').length
    : (issue?.linkedIssues ?? []).filter((l) => !l.resolved).length;
  const pendingDocs = simPreview && simFindings
    ? simFindings.filter((f) => f.type === 'document-review').length
    : documents.filter((d) => d.unavailable || d.reviewedRevision !== cutover.change.toRevision).length;
  const stockScore = simStockClear || oldAvailableLots === 0 ? 2 : lots.some((l) => l.disposition === 'quarantined') ? 1 : 0;
  const issueScore = openIssues === 0 ? 1 : 0;
  const docScore = documents.length === 0 || pendingDocs === 0 ? 1 : 0;
  const signScore = totalRoles > 0 ? Math.round((validSignoffs / totalRoles) * 2) : 0;
  const earned = Math.min(6, stockScore + issueScore + docScore + signScore);
  const pct = Math.round((earned / 6) * 100);

  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct / 100);
  const strokeColor =
    activeEval?.verdict === 'ready-for-human-approval'
      ? '#22a06b'
      : activeEval?.verdict === 'blocked'
        ? '#e2483d'
        : '#0c66e4';

  const oldUnits = simStockClear
    ? 0
    : lots
        .filter((l) => l.revision === cutover.change.fromRevision && l.quantity > 0 && l.disposition === 'available')
        .reduce((s, l) => s + Number(l.quantity || 0), 0);

  return (
    <div className="card gauge-card">
      <div className="gauge-ring-wrap">
        <svg className="gauge-ring-svg" width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
          <circle cx="48" cy="48" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="9" />
          <circle
            className="gauge-ring-progress"
            cx="48"
            cy="48"
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="9"
            strokeDasharray={simPreview ? '6 4' : circumference}
            strokeLinecap="round"
            strokeDashoffset={simPreview ? 0 : offset}
          />
        </svg>
        <div className="gauge-center">
          <span className="gauge-pct">{pct}%</span>
          <span className="gauge-frac">{simPreview ? 'Sim' : `${earned} of 6`}</span>
        </div>
      </div>

      <div className="gauge-breakdown">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <h2 className="gauge-heading">Cutover Readiness Score</h2>
          {simPreview && <StatusPill tone="brand">Simulated</StatusPill>}
        </div>
        <div className="gauge-row">
          <span style={{ color: 'var(--ink-muted)' }}>Old-rev stock cleared</span>
          <strong style={{ color: oldUnits > 0 ? 'var(--danger)' : 'var(--ok)' }}>
            {oldUnits > 0 ? `${oldUnits}u blocked` : 'Clear'}
          </strong>
        </div>
        <div className="gauge-row">
          <span style={{ color: 'var(--ink-muted)' }}>Jira dependencies</span>
          <strong style={{ color: openIssues > 0 ? 'var(--danger)' : 'var(--ok)' }}>
            {openIssues > 0 ? `${openIssues} open` : 'All resolved'}
          </strong>
        </div>
        <div className="gauge-row">
          <span style={{ color: 'var(--ink-muted)' }}>Role attestations</span>
          <strong style={{ color: validSignoffs === totalRoles ? 'var(--ok)' : 'var(--cobalt)' }}>
            {validSignoffs} / {totalRoles} signed
          </strong>
        </div>
      </div>
    </div>
  );
}

function BlastRadiusGraph({
  cutover,
  lots,
  documents,
  issue,
  waves,
  validSignoffs,
  totalRoles,
  blockersCount,
  simPreview,
  onExitSimPreview,
  onNavigate,
}) {
  const activeEval = simPreview?.evaluation;
  const simLotsCleared = simPreview && activeEval
    ? !activeEval.findings.some((f) => f.type.includes('stock') && f.severity === 'blocker')
    : false;
  const oldLot = lots.find((l) => l.revision === cutover.change.fromRevision && l.quantity > 0);
  const newLot = lots.find((l) => l.revision === cutover.change.toRevision);
  const heldWave = waves.find((w) => w.status === 'held');
  const effectiveOpenJira = simPreview && activeEval
    ? activeEval.findings.filter((f) => f.type === 'open-work').length
    : (issue?.linkedIssues ?? []).filter((li) => !li.resolved).length;
  const effectiveBlockers = simPreview && activeEval ? simPreview.simulatedBlockerCount : blockersCount;
  const leftTopTone = simLotsCleared
    ? 'success'
    : oldLot
      ? (oldLot.disposition === 'available' ? 'danger' : 'warning')
      : 'success';

  return (
    <section className="card" aria-label="Interactive change impact graph">
      <div className="card-head">
        <div className="btn-row">
          <h2 className="card-title">Interactive Change Impact Graph</h2>
          {simPreview && (
            <StatusPill tone="brand">Simulation Preview Overlay</StatusPill>
          )}
        </div>
        <div className="btn-row">
          {simPreview && (
            <button type="button" className="btn btn-subtle btn-sm" onClick={onExitSimPreview}>
              Exit Sim Preview
            </button>
          )}
          <span className="card-subtitle">Click any node to inspect stock, plant waves, or sign-offs</span>
        </div>
      </div>

      <div className="flow-canvas">
        {/* Left Source Evidence Nodes */}
        <div className="flow-col">
          <button
            type="button"
            className={`flow-node tone-${leftTopTone} ${simPreview ? 'sim-preview' : ''}`}
            onClick={() => onNavigate('inventory', oldLot?.lot)}
          >
            <div>
              <StatusPill tone={leftTopTone}>
                {simLotsCleared
                  ? 'Simulated Clear'
                  : oldLot
                    ? (oldLot.disposition === 'available' ? 'Blocker · Old-Rev Stock' : `Check · ${oldLot.disposition}`)
                    : 'Clear · Old-Rev Stock'}
              </StatusPill>
            </div>
            <span className="flow-node-title">
              {simLotsCleared
                ? `${oldLot?.lot || 'Old-Rev'} simulated consumed`
                : oldLot
                  ? `${oldLot.lot} · ${oldLot.quantity} units Rev ${oldLot.revision}`
                  : `No Rev ${cutover.change.fromRevision} remaining`}
            </span>
            <span className="flow-node-sub">
              {simLotsCleared
                ? 'Dry-run clearance previewed'
                : oldLot
                  ? `${oldLot.disposition} at ${oldLot.site}`
                  : 'Source inventory clear'}
            </span>
          </button>

          <button
            type="button"
            className={`flow-node tone-${newLot ? 'success' : 'neutral'}`}
            onClick={() => onNavigate('inventory', newLot?.lot)}
          >
            <div>
              <StatusPill tone={newLot ? 'success' : 'neutral'}>
                {newLot ? `Staged · New Rev ${cutover.change.toRevision}` : 'Target Stock'}
              </StatusPill>
            </div>
            <span className="flow-node-title">
              {newLot ? `${newLot.lot} · ${newLot.quantity} units Rev ${newLot.revision}` : `No Rev ${cutover.change.toRevision} lots recorded`}
            </span>
            <span className="flow-node-sub">
              {newLot ? `Available at ${newLot.site}` : 'Import CSV or stream Kafka lot'}
            </span>
          </button>
        </div>

        {/* Left SVG Curved Connectors */}
        <svg className="flow-svg-connector" viewBox="0 0 64 136" fill="none" aria-hidden="true">
          <path
            d="M2 30 C 32 30, 32 68, 60 68"
            stroke={leftTopTone === 'danger' ? '#e2483d' : '#22a06b'}
            strokeWidth="2"
            strokeDasharray={leftTopTone === 'danger' ? '4 3' : undefined}
          />
          <path d="M2 106 C 32 106, 32 68, 60 68" stroke="#22a06b" strokeWidth="2" />
          <circle cx="60" cy="68" r="3.5" fill="#0c66e4" />
        </svg>

        {/* Central Hub Cutover Node */}
        <div className="flow-hub">
          <span className="flow-hub-label">Engineering Cutover</span>
          <span className="flow-hub-part">{cutover.change.part}</span>
          <span className="flow-hub-rev">
            Rev {cutover.change.fromRevision} → Rev {cutover.change.toRevision}
          </span>
          <span className="flow-hub-date">Effective {cutover.change.effectiveDate || 'TBD'}</span>
        </div>

        {/* Right SVG Curved Connectors */}
        <svg className="flow-svg-connector" viewBox="0 0 64 136" fill="none" aria-hidden="true">
          <path d="M4 68 C 32 68, 32 30, 62 30" stroke={heldWave ? '#e59500' : '#22a06b'} strokeWidth="2" />
          <path
            d="M4 68 C 32 68, 32 106, 62 106"
            stroke={effectiveBlockers > 0 ? '#e2483d' : '#0c66e4'}
            strokeWidth="2"
            strokeDasharray={effectiveBlockers > 0 ? '4 3' : undefined}
          />
          <circle cx="4" cy="68" r="3.5" fill="#0c66e4" />
        </svg>

        {/* Right Target Wave & Approval Nodes */}
        <div className="flow-col">
          <button
            type="button"
            className={`flow-node tone-${heldWave ? 'warning' : 'success'}`}
            onClick={() => onNavigate('waves')}
          >
            <div>
              <StatusPill tone={heldWave ? 'warning' : 'neutral'}>
                {heldWave ? `Wave Held · ${heldWave.site}` : `${waves.length} Plant Wave(s)`}
              </StatusPill>
            </div>
            <span className="flow-node-title">{cutover.change.sites.join(' & ') || 'Target Plants'}</span>
            <span className="flow-node-sub">
              {heldWave?.note || `${waves.length} rollout wave(s) tracked`}
            </span>
          </button>

          <button
            type="button"
            className={`flow-node tone-${effectiveBlockers > 0 ? 'danger' : validSignoffs === totalRoles ? 'success' : 'brand'} ${simPreview ? 'sim-preview' : ''}`}
            onClick={() => onNavigate('signoffs')}
          >
            <div>
              <StatusPill tone={effectiveBlockers > 0 ? 'danger' : validSignoffs === totalRoles ? 'success' : 'brand'}>
                {simPreview ? 'Simulated Gate · ' : 'Release Gate · '}{validSignoffs}/{totalRoles} Signed
              </StatusPill>
            </div>
            <span className="flow-node-title">
              {validSignoffs === totalRoles ? 'All roles signed' : `${totalRoles - validSignoffs} role signature(s) open`}
            </span>
            <span className="flow-node-sub">
              {effectiveOpenJira} open Jira dep · {documents.length} Confluence doc(s)
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}

function NavySidebar({
  projectKey,
  viewMode,
  queueItems,
  selectedIssueKey,
  portfolioCount,
  health,
  inventoryConnected,
  busy,
  onSelectWorkspace,
  onSelectQueue,
  onSelectCoordination,
  onSelectHealth,
}) {
  const activeKey = selectedIssueKey || queueItems[0]?.issueKey || `${projectKey || 'PLAT'}-1`;
  const streamLive = health ? health.remoteInventory?.ok : inventoryConnected !== false;

  return (
    <aside className="navy-rail" aria-label="ChangeMap navigation">
      <div className="brand-lockup">
        <div className="brand-mark">CM</div>
        <div className="brand-meta">
          <span className="brand-title">ChangeMap</span>
          <span className="brand-sub">Control Tower · {projectKey || 'PLAT'}</span>
        </div>
      </div>

      <div className="rail-section">
        <span className="rail-label">Workspace</span>
        <button
          type="button"
          className={`rail-btn ${viewMode === 'workspace' ? 'active' : ''}`}
          onClick={() => onSelectWorkspace(activeKey)}
          disabled={busy}
        >
          <span className="rail-btn-lhs">
            {Icons.studio}
            <span className="rail-btn-label">Cutover Studio</span>
          </span>
          <span className="rail-badge">{activeKey}</span>
        </button>

        <button
          type="button"
          className={`rail-btn ${viewMode === 'queue' ? 'active' : ''}`}
          onClick={onSelectQueue}
          disabled={busy}
        >
          <span className="rail-btn-lhs">
            {Icons.queue}
            <span className="rail-btn-label">All Changes</span>
          </span>
          <span className="rail-badge">{queueItems.length}</span>
        </button>

        <button
          type="button"
          className={`rail-btn ${viewMode === 'coordination' ? 'active' : ''}`}
          onClick={onSelectCoordination}
          disabled={busy}
        >
          <span className="rail-btn-lhs">
            {Icons.grid}
            <span className="rail-btn-label">Conflicts &amp; Waves</span>
          </span>
          <span className="rail-badge">{portfolioCount ?? '—'}</span>
        </button>

        <button
          type="button"
          className={`rail-btn ${viewMode === 'health' ? 'active' : ''}`}
          onClick={onSelectHealth}
          disabled={busy}
        >
          <span className="rail-btn-lhs">
            {Icons.pulse}
            <span className="rail-btn-label">System Health</span>
          </span>
          <span className="rail-badge">{streamLive ? 'Live' : 'Warn'}</span>
        </button>
      </div>

      {queueItems.length > 0 && (
        <div className="rail-section">
          <span className="rail-label">Recent Cutovers</span>
          {queueItems.slice(0, 6).map((item) => {
            const tone = VERDICT_META[item.verdict]?.tone || 'neutral';
            const isSelected = viewMode === 'workspace' && selectedIssueKey === item.issueKey;
            return (
              <button
                key={item.issueKey}
                type="button"
                className={`rail-rec ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectWorkspace(item.issueKey)}
                disabled={busy}
              >
                <span className={`dot dot-${tone}`} />
                <div className="rail-rec-meta">
                  <span className="rail-rec-key">{item.issueKey}</span>
                  <span className="rail-rec-part">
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
        <div className="rail-footer-row">
          <span className={`dot ${streamLive ? 'dot-success' : 'dot-danger'}`} />
          <span>{streamLive ? 'Kafka Stream Connected' : 'Stream Disconnected'}</span>
        </div>
        <span className="rail-footer-sub">
          {isLocalPreview() ? 'Interactive preview active' : 'Postgres + Redis synced'}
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
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [queueFilter, setQueueFilter] = useState('');
  const [queueVerdictFilter, setQueueVerdictFilter] = useState('all');

  const [state, setState] = useState(null);
  const [tab, setTab] = useState('overview');
  const [form, setForm] = useState(() => toFormState(null));
  const [csvText, setCsvText] = useState(SAMPLE_CSVS['SNS-400']);
  const [drawerTab, setDrawerTab] = useState(null); // null | 'event' | 'csv' | 'stream'
  const [streamEvents, setStreamEvents] = useState([]);
  const [autoSync, setAutoSync] = useState(false);
  const [eventForm, setEventForm] = useState({
    lot: 'LOT-101',
    revision: 'A',
    site: 'Plant-1',
    quantity: '0',
    disposition: 'consumed',
    unitCost: '48',
    dailyBurnRate: '1.5',
    version: '1',
  });

  const [whatIfResult, setWhatIfResult] = useState(null);
  const [previewOnGraph, setPreviewOnGraph] = useState(false);
  const [confirmSimTasks, setConfirmSimTasks] = useState(false);
  const [simLotId, setSimLotId] = useState('LOT-101');
  const [simLotDisp, setSimLotDisp] = useState('consumed');
  const [simResolveAllIssues, setSimResolveAllIssues] = useState(true);
  const [simReviewAllDocs, setSimReviewAllDocs] = useState(true);

  const [waveForm, setWaveForm] = useState({ site: 'Plant-1', status: 'held', targetDate: '', note: '' });
  const [confirmRole, setConfirmRole] = useState('');
  const [confirmPassportCommentId, setConfirmPassportCommentId] = useState('');
  const [confirmConfluencePassportId, setConfirmConfluencePassportId] = useState('');
  const [confluenceSpaces, setConfluenceSpaces] = useState([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState('');
  const [driftReport, setDriftReport] = useState(null);
  const [macroIssues, setMacroIssues] = useState([]);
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
        if (ctx?.moduleKey === 'changemap-cutover-macro' || ctx?.extension?.type === 'macro') {
          const [macroCfg, found] = await Promise.all([
            invokeBridge('getMacroConfig'),
            invokeBridge('searchCutoverIssues'),
          ]);
          if (!active) return;
          const items = found?.items ?? [];
          setMacroIssues(items);
          const targetKey = macroCfg?.issueKey || ctx?.extension?.config?.issueKey || items[0]?.issueKey || '';
          setSelectedIssueKey(targetKey);
          setViewMode('workspace');
          if (targetKey) {
            const res = await invokeBridge('getCutoverState', { issueKey: targetKey });
            if (!active) return;
            setState(res);
            setForm(toFormState(res.cutover));
          }
          return;
        }
        if (ctx?.moduleKey === 'changemap-project-page') {
          const q = await invokeBridge('listChangeQueue', { projectKey: ctx.extension?.project?.key });
          if (!active) return;
          setQueue(q);
          // Land directly on an interactive Cutover Workspace if project has records
          if (q?.items?.length > 0) {
            const firstKey = q.items[0].issueKey;
            setSelectedIssueKey(firstKey);
            setViewMode('workspace');
            const res = await invokeBridge('getCutoverState', { issueKey: firstKey });
            if (!active) return;
            setState(res);
            setForm(toFormState(res.cutover));
            setEditing(!res.cutover);
            syncFormsForCutover(res);
          } else {
            setViewMode('queue');
          }
        } else {
          const ik = ctx?.extension?.issue?.key || '';
          setSelectedIssueKey(ik);
          setViewMode('workspace');
          const res = await invokeBridge('getCutoverState', { issueKey: ik });
          if (!active) return;
          setState(res);
          setForm(toFormState(res.cutover));
          setEditing(!res.cutover);
          syncFormsForCutover(res);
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
      if (e.key === 'Escape') {
        if (drawerTab) setDrawerTab(null);
        if (switcherOpen) setSwitcherOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerTab, switcherOpen]);

  useEffect(() => {
    if (!autoSync || viewMode !== 'workspace' || !selectedIssueKey || editing || busy) return undefined;
    const timer = setInterval(async () => {
      try {
        const next = await invokeBridge('getCutoverState', { issueKey: selectedIssueKey });
        setState(next);
        if (next?.cutover?.change?.part) {
          const ev = await invokeBridge('listStreamEvents', { part: next.cutover.change.part, limit: 12 });
          setStreamEvents(ev?.events ?? []);
        }
      } catch {
        // Silent background poll skip on transient error
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [autoSync, viewMode, selectedIssueKey, editing, busy]);

  async function loadStreamEvents(partName) {
    try {
      const res = await invokeBridge('listStreamEvents', { part: partName || cutover?.change?.part || '', limit: 12 });
      setStreamEvents(res?.events ?? []);
    } catch {
      setStreamEvents([]);
    }
  }

  function flashToast(message) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(message);
    toastTimerRef.current = setTimeout(() => setToast(''), 4000);
  }

  function syncFormsForCutover(res) {
    setStreamEvents([]);
    const firstLot = res?.lots?.[0];
    if (firstLot) {
      setSimLotId(firstLot.lot);
      setEventForm((ef) => ({
        ...ef,
        lot: firstLot.lot,
        revision: firstLot.revision,
        site: firstLot.site,
        quantity: String(firstLot.quantity ?? 0),
        disposition: firstLot.disposition || 'consumed',
        unitCost: String(firstLot.unitCost ?? 48),
        dailyBurnRate: String(firstLot.dailyBurnRate ?? 1.5),
        version: String((firstLot.version ?? 0) + 1),
      }));
    } else {
      setSimLotId('');
      setEventForm({
        lot: 'LOT-NEW',
        revision: res?.cutover?.change?.toRevision || 'A',
        site: res?.cutover?.change?.sites?.[0] || 'Plant-1',
        quantity: '0',
        disposition: 'consumed',
        unitCost: '48',
        dailyBurnRate: '1.5',
        version: '1',
      });
    }
    const firstSite = res?.cutover?.change?.sites?.[0] || 'Plant-1';
    const existingWave = (res?.cutover?.waves ?? []).find((w) => w.site === firstSite);
    setWaveForm({
      site: firstSite,
      status: existingWave?.status || 'held',
      targetDate: existingWave?.targetDate || '',
      note: existingWave?.note || '',
    });
  }

  async function openWorkspace(issueKey, initialTab = 'overview') {
    const clean = issueKey.trim().toUpperCase();
    if (!clean) return;
    setBusy(true);
    setError('');
    setWhatIfResult(null);
    setDrawerTab(null);
    setSwitcherOpen(false);
    try {
      const res = await invokeBridge('getCutoverState', { issueKey: clean });
      setSelectedIssueKey(clean);
      setState(res);
      setForm(toFormState(res.cutover));
      setEditing(!res.cutover);
      syncFormsForCutover(res);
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
    setSwitcherOpen(false);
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
    setSwitcherOpen(false);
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
    setSwitcherOpen(false);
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
        unitCost: Number(eventForm.unitCost || 0),
        dailyBurnRate: Number(eventForm.dailyBurnRate || 0),
        version: Number(eventForm.version),
      });
      await new Promise((resolve) => setTimeout(resolve, 450));
      const refreshed = await invokeBridge('getCutoverState', { issueKey: selectedIssueKey });
      setState(refreshed);
      await loadStreamEvents(cutover.change.part);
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
    const existingWave = (cutover?.waves ?? []).find((w) => w.site === waveForm.site.trim());
    const preservedNote = waveForm.note.trim() ? waveForm.note : (existingWave?.note || '');
    try {
      const next = await invokeBridge('saveWave', {
        issueKey: selectedIssueKey,
        ...waveForm,
        note: preservedNote,
      });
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

  async function handleCreateTasksFromSim() {
    const missingRoles = ['production', 'quality', 'documentation'].filter((r) => !cutover?.reviewTasks?.[r]?.key);
    if (missingRoles.length === 0) {
      setConfirmSimTasks(false);
      flashToast('All reviewer tasks already exist');
      return;
    }
    setBusy(true);
    setError('');
    try {
      let latest = state;
      for (const role of missingRoles) {
        latest = await invokeBridge('createReviewTask', { issueKey: selectedIssueKey, role, confirm: true });
      }
      setState(latest);
      setConfirmSimTasks(false);
      flashToast(`Created ${missingRoles.length} Jira review task(s) from simulation plan`);
    } catch (reason) {
      setError(reason.message ?? 'Could not create review tasks');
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

  async function handleStartConfluencePublish(passportId) {
    setConfirmConfluencePassportId(passportId);
    if (confluenceSpaces.length === 0) {
      try {
        const spaces = await invokeBridge('listConfluenceSpaces');
        if (Array.isArray(spaces) && spaces.length > 0) {
          setConfluenceSpaces(spaces);
          setSelectedSpaceId((prev) => prev || spaces[0].id);
        }
      } catch {
        // Space list optional if linked Confluence document already determines spaceId
      }
    }
  }

  async function handlePublishPassportConfluence(passportId) {
    setBusy(true);
    setError('');
    try {
      const res = await invokeBridge('publishPassportConfluence', {
        issueKey: selectedIssueKey,
        passportId,
        spaceId: selectedSpaceId,
        confirm: true,
      });
      if (res?.state) setState(res.state);
      setConfirmConfluencePassportId('');
      flashToast(`Published Passport ${res.passportId} to Confluence (${res.title})`);
    } catch (reason) {
      setError(reason.message ?? 'Could not publish Passport to Confluence');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunDriftCheck() {
    setBusy(true);
    setError('');
    try {
      const report = await invokeBridge('runDriftCheck', { projectKey });
      setDriftReport(report);
      const q = await invokeBridge('listChangeQueue', { projectKey });
      setQueue(q);
      if (selectedIssueKey) {
        const next = await invokeBridge('getCutoverState', { issueKey: selectedIssueKey });
        setState(next);
      }
      flashToast(`Drift scan checked ${report.scannedCount} cutover(s): ${report.regressedCount} regression(s)`);
    } catch (reason) {
      setError(reason.message ?? 'Could not run drift scan');
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectMacroIssue(nextKey) {
    if (!nextKey) return;
    setBusy(true);
    setError('');
    try {
      await invokeBridge('saveMacroConfig', { issueKey: nextKey });
      setSelectedIssueKey(nextKey);
      const res = await invokeBridge('getCutoverState', { issueKey: nextKey });
      setState(res);
      flashToast(`Macro linked to ${nextKey}`);
    } catch (reason) {
      setError(reason.message ?? 'Could not load linked ECO');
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
              <h2 className="card-title">Stream Inventory · {cutover.change.part}</h2>
              <span className="card-subtitle">Events re-evaluate cutover readiness in real time</span>
            </div>
            <button type="button" className="btn btn-subtle btn-icon" aria-label="Close drawer" onClick={() => setDrawerTab(null)}>
              {Icons.close}
            </button>
          </div>

          <div className="drawer-tabs">
            <div className="pill-tabs">
              <button type="button" className={`pill-tab ${drawerTab === 'event' ? 'active' : ''}`} onClick={() => setDrawerTab('event')}>
                Publish Kafka Event
              </button>
              <button type="button" className={`pill-tab ${drawerTab === 'csv' ? 'active' : ''}`} onClick={() => setDrawerTab('csv')}>
                Import CSV Baseline
              </button>
              <button
                type="button"
                className={`pill-tab ${drawerTab === 'stream' ? 'active' : ''}`}
                onClick={() => {
                  setDrawerTab('stream');
                  loadStreamEvents(cutover.change.part);
                }}
              >
                Recent Stream Events
              </button>
            </div>
          </div>

          <div className="drawer-body">
            {drawerTab === 'event' && (
              <form className="form-stack" onSubmit={handlePublishEvent}>
                {oldLot && (
                  <div className="card" style={{ background: 'var(--bg-subtle)', boxShadow: 'none', border: '1px solid var(--border-soft)' }}>
                    <div className="card-body" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="card-subtitle">
                        Quick action: burn down <strong className="mono">{oldLot.lot}</strong> ({oldLot.quantity}u)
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
                          unitCost: String(oldLot.unitCost ?? 48),
                          dailyBurnRate: String(oldLot.dailyBurnRate ?? 1.5),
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
                  <label className="field">
                    <span className="field-label">Unit Cost (USD)</span>
                    <input className="input mono" type="number" min="0" step="0.01" value={eventForm.unitCost} onChange={(e) => setEventForm({ ...eventForm, unitCost: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-label">Daily Burn Rate (u/day)</span>
                    <input className="input mono" type="number" min="0" step="0.1" value={eventForm.dailyBurnRate} onChange={(e) => setEventForm({ ...eventForm, dailyBurnRate: e.target.value })} />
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

            {drawerTab === 'stream' && (
              <div className="form-stack">
                <div className="btn-row" style={{ justifyContent: 'space-between' }}>
                  <span className="card-subtitle">Recent ingested events for <strong className="mono">{cutover.change.part}</strong></span>
                  <button type="button" className="btn btn-neutral btn-sm" onClick={() => loadStreamEvents(cutover.change.part)} disabled={busy}>
                    Refresh Feed
                  </button>
                </div>
                {streamEvents.length === 0 ? (
                  <p className="empty-note" style={{ paddingLeft: 0 }}>No Kafka inventory events recorded yet for this part.</p>
                ) : (
                  streamEvents.map((ev) => (
                    <div className="card" key={ev.eventId} style={{ boxShadow: 'none', border: '1px solid var(--border-soft)' }}>
                      <div className="card-body" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                        <div className="action-row-main">
                          <span className="action-row-title mono">{ev.lot} · {ev.quantity}u ({ev.disposition})</span>
                          <span className="action-row-sub mono">{ev.eventId} · {ev.site} · v{ev.version}</span>
                        </div>
                        <StatusPill tone={ev.outcome === 'applied' ? 'success' : 'warning'}>{ev.outcome}</StatusPill>
                      </div>
                    </div>
                  ))
                )}
              </div>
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
      <div className="canvas">
        {/* Hero Executive Row: Cutover Overview + Circular Readiness Gauge */}
        <section className="hero-grid">
          <div className="card hero-overview">
            <div className="hero-top">
              <div className="btn-row">
                <StatusPill tone={verdictMeta.tone}>
                  {verdictMeta.label}
                  {blockersCount > 0 ? ` — ${blockersCount} gate${blockersCount > 1 ? 's' : ''} open` : ''}
                </StatusPill>
                {evaluation?.policyVersion && (
                  <span className="card-subtitle">Policy {evaluation.policyVersion}</span>
                )}
              </div>
              {cutover && !editing && (
                <button type="button" className="btn btn-subtle btn-sm" onClick={() => setEditing(true)} disabled={busy}>
                  Edit Spec v{cutover.version}
                </button>
              )}
            </div>

            <div>
              <h1 className="hero-title">{issue.summary || `${issue.key} Engineering Cutover`}</h1>
              <p className="hero-hint" style={{ marginTop: 6 }}>{verdictMeta.hint}</p>
            </div>

            {cutover && (
              <>
                <div className="meta-chip-row">
                  <span className="meta-chip">Part: <strong className="mono">{cutover.change.part}</strong></span>
                  <span className="meta-chip">Transition: <strong>Rev {cutover.change.fromRevision} → {cutover.change.toRevision}</strong></span>
                  <span className="meta-chip">Effective: <strong>{cutover.change.effectiveDate || 'TBD'}</strong></span>
                  <span className="meta-chip">Plants: <strong>{cutover.change.sites.join(', ') || '—'}</strong></span>
                </div>
                {state?.economics && (
                  <div className="econ-strip" aria-label="Scrap exposure and burn-down forecast">
                    <div className="econ-cell">
                      <span className="econ-label">Scrap Exposure at Risk</span>
                      <span className="econ-val mono" style={{ color: state.economics.scrapExposureUsd > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                        ${Number(state.economics.scrapExposureUsd || 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="econ-cell">
                      <span className="econ-label">Old-Rev Units Remaining</span>
                      <span className="econ-val mono">
                        {state.economics.oldUnitsAtRisk}u
                        {state.economics.daysUntilEffective !== null ? ` · ${state.economics.daysUntilEffective}d left` : ''}
                      </span>
                    </div>
                    <div className="econ-cell">
                      <span className="econ-label">Burn Rate vs Target</span>
                      <span className="econ-val mono" style={{ color: state.economics.onTrack ? 'var(--ok)' : 'var(--danger)' }}>
                        {state.economics.totalDailyBurnRate}/d
                        {state.economics.requiredDailyBurn !== null ? ` vs ${state.economics.requiredDailyBurn}/d` : ''}
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {cutover ? (
            <ReadinessGauge
              cutover={cutover}
              lots={lots}
              issue={issue}
              documents={documents}
              evaluation={evaluation}
              validSignoffs={validSignoffs}
              totalRoles={totalRoles}
              oldAvailableLots={oldAvailableLots}
              simPreview={previewOnGraph ? whatIfResult : null}
            />
          ) : (
            <div className="card hero-overview">
              <span className="card-title">Configure this Cutover</span>
              <span className="hero-hint">Set the part transition and affected plants below, or seed sample stock with one click.</span>
            </div>
          )}
        </section>

        {/* Segmented Pill Tabs */}
        {cutover && !editing && (
          <div className="pill-tabs-wrap">
            <nav className="pill-tabs" aria-label="Cutover workspace sections">
              <button type="button" className={`pill-tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>
                Overview &amp; Flow Map
              </button>
              <button type="button" className={`pill-tab ${tab === 'inventory' ? 'active' : ''}`} onClick={() => setTab('inventory')}>
                Inventory &amp; What-If ({lots.length})
              </button>
              <button type="button" className={`pill-tab ${tab === 'signoffs' ? 'active' : ''}`} onClick={() => setTab('signoffs')}>
                Plan &amp; Sign-Offs ({validSignoffs}/{totalRoles})
              </button>
              <button type="button" className={`pill-tab ${tab === 'waves' ? 'active' : ''}`} onClick={() => setTab('waves')}>
                Site Rollout Waves ({waves.length})
              </button>
              <button type="button" className={`pill-tab ${tab === 'passport' ? 'active' : ''}`} onClick={() => setTab('passport')}>
                Change Passport ({passports.length})
              </button>
            </nav>
          </div>
        )}

        {/* Configure / Edit Form */}
        {editing && (
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">{cutover ? 'Update Cutover Specification' : 'Configure Revision Cutover'}</h2>
              <div className="btn-row">
                <button type="button" className="btn btn-subtle btn-sm" onClick={() => handleApplySampleSpec('SNS-400')} disabled={busy}>
                  Fill SNS-400
                </button>
                <button type="button" className="btn btn-subtle btn-sm" onClick={() => handleApplySampleSpec('VLV-210')} disabled={busy}>
                  Fill VLV-210
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleSaveAndSeedSample('SNS-400')} disabled={busy}>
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
            <form className="card-body form-stack" onSubmit={handleSave}>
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

              <div className="card" style={{ background: 'var(--bg-subtle)', boxShadow: 'none', border: '1px solid var(--border-soft)' }}>
                <div className="card-head">
                  <span className="card-title" style={{ fontSize: 13.5 }}>Linked Confluence / Test Instructions</span>
                  <button
                    type="button"
                    className="btn btn-neutral btn-sm"
                    onClick={() => setForm((p) => ({ ...p, documentLinks: [...p.documentLinks, { id: '', title: '', reviewedRevision: '', url: '' }] }))}
                  >
                    + Add document
                  </button>
                </div>
                <div className="card-body form-stack">
                  {form.documentLinks.length === 0 && (
                    <span className="card-subtitle">No linked Confluence specifications yet.</span>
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

        {/* TAB 1: Overview & Interactive SVG Impact Graph */}
        {cutover && !editing && tab === 'overview' && (
          <>
            <BlastRadiusGraph
              cutover={cutover}
              lots={lots}
              documents={documents}
              issue={issue}
              waves={waves}
              validSignoffs={validSignoffs}
              totalRoles={totalRoles}
              blockersCount={blockersCount}
              simPreview={previewOnGraph ? whatIfResult : null}
              onExitSimPreview={() => setPreviewOnGraph(false)}
              onNavigate={(nextTab, lotId) => {
                if (lotId) setSimLotId(lotId);
                setTab(nextTab);
              }}
            />

            <div className="split-main">
              <div className="col-stack">
                <section className="card">
                  <div className="card-head">
                    <h2 className="card-title">What’s blocking this cutover?</h2>
                    <StatusPill tone={blockersCount > 0 ? 'danger' : 'success'}>
                      {evaluation.findings.length === 0 ? 'All Clear' : `${evaluation.findings.length} item(s)`}
                    </StatusPill>
                  </div>
                  {evaluation.findings.length === 0 ? (
                    <p className="empty-note">All automated inventory and Jira checks passed. Collect role sign-offs to proceed.</p>
                  ) : (
                    evaluation.findings.map((finding, index) => {
                      const tone = finding.severity === 'review' ? 'warning' : 'danger';
                      const tagLabel =
                        finding.type.includes('stock')
                          ? 'Stock Blocker'
                          : finding.type === 'open-work'
                            ? 'Linked Issue'
                            : 'Document Review';
                      return (
                        <div className="action-row" key={`${finding.type}-${index}`}>
                          <div className="action-row-main">
                            <div>
                              <StatusPill tone={tone}>{tagLabel}</StatusPill>
                            </div>
                            <span className="action-row-title">{finding.message}</span>
                            <span className="action-row-sub">
                              Owner: {formatRole(finding.role)} · Source: {finding.source}
                            </span>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-sm ${finding.type.includes('stock') ? 'btn-dark' : 'btn-neutral'}`}
                            onClick={() => openFindingTarget(finding)}
                          >
                            {finding.type.includes('stock') ? 'Simulate Fix' : 'Inspect'}
                          </button>
                        </div>
                      );
                    })
                  )}
                </section>

                <section className="card">
                  <div className="card-head">
                    <h2 className="card-title">Connected Context (Jira, Confluence &amp; Teamwork Graph)</h2>
                    <span className="card-subtitle">
                      {issue.linkedIssues.length} linked issue(s) · {documents.length} doc(s)
                    </span>
                  </div>
                  {issue.linkedIssues.length === 0 && documents.length === 0 && !(state.graph?.connections?.length > 0) ? (
                    <p className="empty-note">{state.graph?.reason || 'No linked dependencies or Confluence specs attached.'}</p>
                  ) : (
                    <>
                      {issue.linkedIssues.map((linked) => (
                        <div className="action-row" key={linked.key}>
                          <div className="action-row-main">
                            <span className="action-row-title">
                              <strong className="mono">{linked.key}</strong> · {linked.summary}
                            </span>
                            <span className="action-row-sub">Jira Status: {linked.status}</span>
                          </div>
                          <StatusPill tone={linked.resolved ? 'success' : 'danger'}>
                            {linked.resolved ? 'Resolved' : 'Open'}
                          </StatusPill>
                        </div>
                      ))}
                      {documents.map((doc) => (
                        <div className="action-row" key={doc.id}>
                          <div className="action-row-main">
                            <span className="action-row-title">
                              {doc.unavailable ? 'Confluence document unavailable' : doc.url ? <a href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a> : doc.title}
                            </span>
                            <span className="action-row-sub mono">Confluence Page {doc.id}</span>
                          </div>
                          <StatusPill tone={doc.unavailable ? 'danger' : doc.reviewedRevision === cutover.change.toRevision ? 'success' : 'warning'}>
                            {doc.unavailable ? 'No Access' : `Rev ${doc.reviewedRevision || '—'}`}
                          </StatusPill>
                        </div>
                      ))}
                      {(state.graph?.connections ?? []).map((item, idx) => (
                        <div className="action-row" key={`${item.kind}-${idx}`}>
                          <div className="action-row-main">
                            <span className="action-row-title">{item.label}</span>
                            <span className="action-row-sub">{item.source}</span>
                          </div>
                          <StatusPill tone="brand">{item.kind}</StatusPill>
                        </div>
                      ))}
                    </>
                  )}
                </section>
              </div>

              <div className="col-stack">
                <section className="card">
                  <div className="card-head" style={{ borderBottom: 'none' }}>
                    <h2 className="card-title">{Icons.shield} Human Sign-Offs</h2>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--cobalt)' }}>
                      {validSignoffs} of {totalRoles} Valid
                    </span>
                  </div>
                  <div className="gate-bar" aria-hidden="true">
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
                    return (
                      <div className="action-row" key={review.role}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                          <div className={`avatar-circle ${isSigned ? 'avatar-ok' : blockedMissing ? 'avatar-blocked' : 'avatar-pending'}`}>
                            {roleInitials(review.role)}
                          </div>
                          <div className="action-row-main">
                            <span className="action-row-title">{formatRole(review.role)}</span>
                            <span className="action-row-sub" style={{ color: isSigned ? 'var(--ok)' : undefined }}>
                              {REVIEW_STATUS_LABELS[review.status] || review.status}
                            </span>
                          </div>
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

                  <div className="card-footer-subtle">
                    <button type="button" className="btn btn-neutral btn-sm" onClick={() => setTab('signoffs')}>
                      Manage Review Tasks
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('inventory')}>
                      Open What-If Simulator
                    </button>
                  </div>
                </section>

                <section className="card">
                  <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <span className="card-title" style={{ fontSize: 14 }}>Change Passport Audit Dossier</span>
                    <span className="card-subtitle">
                      {passports.length} frozen snapshot(s) · Export signed JSON or PDF release certificate.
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

        {/* TAB 2: Inventory & Counterfactual What-If */}
        {cutover && !editing && tab === 'inventory' && (
          <div className="split-even">
            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Live Inventory Projection · {cutover.change.part}</h2>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => {
                      setDrawerTab('stream');
                      loadStreamEvents(cutover.change.part);
                    }}
                    disabled={busy}
                  >
                    Stream Feed
                  </button>
                  <button type="button" className="btn btn-neutral btn-sm" onClick={() => setDrawerTab('csv')} disabled={busy}>
                    Import CSV
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setDrawerTab('event')} disabled={busy}>
                    Publish Kafka Event
                  </button>
                </div>
              </div>

              {lots.length === 0 ? (
                <p className="empty-note">No inventory lots recorded yet. Import CSV or stream a Kafka event to populate live stock.</p>
              ) : (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Lot ID</th>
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
                              <StatusPill tone={isAlert ? 'danger' : lot.disposition === 'quarantined' ? 'warning' : 'success'}>
                                {lot.disposition}
                              </StatusPill>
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

            <section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">{Icons.bolt} Counterfactual What-If Simulator</h2>
                  <span className="card-subtitle">Preview how consuming old stock or resolving blockers shifts readiness without altering live inventory</span>
                </div>
                <StatusPill tone="brand">Dry-Run Only</StatusPill>
              </div>

              <form className="sim-controls" onSubmit={handleRunWhatIf}>
                <div className="btn-row">
                  <span className="card-subtitle">Quick hypothesis:</span>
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
                      <input className="input mono" value={simLotId} onChange={(e) => setSimLotId(e.target.value)} placeholder="LOT-101" />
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
                      Mark Confluence specs reviewed
                    </label>
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Simulating…' : 'Run Simulation'}
                  </button>
                </div>
              </form>

              {whatIfResult ? (
                <>
                  <div className="diff-grid">
                    <div className="diff-col">
                      <span className="card-subtitle">Current Baseline</span>
                      <div>
                        <StatusPill tone={VERDICT_META[whatIfResult.baseVerdict]?.tone || 'neutral'}>
                          {VERDICT_META[whatIfResult.baseVerdict]?.label || whatIfResult.baseVerdict}
                        </StatusPill>
                      </div>
                      <strong>{whatIfResult.baseBlockerCount} open blocker(s)</strong>
                      <span className="card-subtitle">Live operational state</span>
                    </div>

                    <div className={`diff-col ${whatIfResult.simulatedBlockerCount === 0 ? 'sim-ok' : 'sim-warn'}`}>
                      <span className="card-subtitle">Simulated Outcome</span>
                      <div>
                        <StatusPill tone={VERDICT_META[whatIfResult.simulatedVerdict]?.tone || 'neutral'}>
                          {VERDICT_META[whatIfResult.simulatedVerdict]?.label || whatIfResult.simulatedVerdict}
                        </StatusPill>
                      </div>
                      <strong>{whatIfResult.simulatedBlockerCount} blocker(s) remaining</strong>
                      <span className="card-subtitle">
                        Delta: {whatIfResult.simulatedBlockerCount - whatIfResult.baseBlockerCount} blocker(s)
                      </span>
                    </div>
                  </div>
                  <div className="card-footer-subtle">
                    <button
                      type="button"
                      className="btn btn-neutral btn-sm"
                      onClick={() => {
                        setPreviewOnGraph(true);
                        setTab('overview');
                      }}
                    >
                      Preview on Flow Map →
                    </button>
                    {confirmSimTasks ? (
                      <div className="btn-row">
                        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={handleCreateTasksFromSim}>
                          Confirm Jira Tasks
                        </button>
                        <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={() => setConfirmSimTasks(false)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="btn btn-dark btn-sm" disabled={busy} onClick={() => setConfirmSimTasks(true)}>
                        Convert Plan to Jira Tasks
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p className="empty-note">
                  Select a lot and disposition or click <strong>Clear All Blockers</strong> above to preview readiness impact without mutating live stock.
                </p>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: Action Plan & Sign-Offs */}
        {cutover && !editing && tab === 'signoffs' && (
          <div className="split-even">
            <section className="card">
              <div className="card-head">
                <h2 className="card-title">{Icons.shield} Role Sign-Offs &amp; Review Tasks</h2>
                <span className="card-subtitle">{validSignoffs} / {totalRoles} Valid</span>
              </div>
              {evaluation.reviews.map((review) => {
                const existingTask = cutover.reviewTasks?.[review.role];
                const isSigned = review.status === 'valid';
                const blockedMissing = review.status === 'blocked-missing-evidence';
                return (
                  <div className="action-row" key={review.role}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 11, flex: 1, minWidth: 0 }}>
                      <div className={`avatar-circle ${isSigned ? 'avatar-ok' : blockedMissing ? 'avatar-blocked' : 'avatar-pending'}`}>
                        {roleInitials(review.role)}
                      </div>
                      <div className="action-row-main">
                        <div className="btn-row">
                          <span className="action-row-title">{formatRole(review.role)}</span>
                          <StatusPill tone={isSigned ? 'success' : blockedMissing ? 'danger' : 'warning'}>
                            {REVIEW_STATUS_LABELS[review.status] || review.status}
                          </StatusPill>
                        </div>
                        <span className="action-row-sub mono">Fingerprint: {review.fingerprint.slice(0, 18)}…</span>
                        {existingTask && <span className="action-row-sub mono">Jira Task: {existingTask.key}</span>}
                      </div>
                    </div>

                    <div className="btn-row">
                      {!existingTask && (
                        confirmRole === review.role ? (
                          <>
                            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => handleCreateTask(review.role)}>Confirm</button>
                            <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={() => setConfirmRole('')}>Cancel</button>
                          </>
                        ) : (
                          <button type="button" className="btn btn-neutral btn-sm" disabled={busy} onClick={() => setConfirmRole(review.role)}>Create Task</button>
                        )
                      )}
                      <button
                        type="button"
                        className="btn btn-dark btn-sm"
                        disabled={busy || isSigned || blockedMissing}
                        onClick={() => handleSignoff(review)}
                      >
                        {isSigned ? 'Signed ✓' : blockedMissing ? 'Missing Evidence' : 'Sign Off'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>

            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Audit Trail</h2>
                <span className="card-subtitle">{cutover.history?.length || 0} recorded events</span>
              </div>
              {cutover.history?.length > 0 ? (
                [...cutover.history].reverse().slice(0, 12).map((entry, idx) => (
                  <div className="action-row" key={`${entry.at}-${idx}`}>
                    <div className="action-row-main">
                      <span className="action-row-title">{entry.summary}</span>
                      <span className="action-row-sub mono">{entry.at}</span>
                    </div>
                  </div>
                ))
              ) : (
                <p className="empty-note">No audit events recorded yet.</p>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: Site Rollout Waves */}
        {cutover && !editing && tab === 'waves' && (
          <div className="split-even">
            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Site Rollout Wave Schedule ({waves.length})</h2>
                <span className="card-subtitle">{cutover.change.sites.join(' · ')}</span>
              </div>
              {waves.length === 0 ? (
                <p className="empty-note">No site rollout waves recorded yet. Add a wave decision on the right.</p>
              ) : (
                waves.map((wave) => (
                  <div className="action-row" key={wave.site}>
                    <div className="action-row-main">
                      <span className="action-row-title">
                        {wave.site}{wave.targetDate ? ` · Target ${wave.targetDate}` : ''}
                      </span>
                      <span className="action-row-sub">{wave.note || 'No exception note'}</span>
                    </div>
                    <StatusPill tone={wave.status === 'held' ? 'danger' : wave.status === 'completed' ? 'success' : 'warning'}>
                      {wave.status}
                    </StatusPill>
                  </div>
                ))
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Update / Hold Site Wave</h2>
              </div>
              <form className="card-body form-stack" onSubmit={handleSaveWave}>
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

        {/* TAB 5: Change Passport Dossiers */}
        {cutover && !editing && tab === 'passport' && (
          <div className="split-even">
            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Release Evidence Passports ({passports.length})</h2>
                <div className="btn-row">
                  <button type="button" className="btn btn-neutral btn-sm" onClick={() => window.print()} disabled={busy || passports.length === 0}>
                    Print / Save PDF
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleCapturePassport} disabled={busy}>
                    Capture Immutable Passport
                  </button>
                </div>
              </div>
              {passports.length === 0 ? (
                <p className="empty-note">
                  No Change Passport snapshots captured yet. Capture one to freeze an immutable release record of stock, policy version, sign-offs, and waves.
                </p>
              ) : (
                [...passports].reverse().map((pp) => (
                  <div key={pp.passportId} className="cert-card-block">
                    <div className="cert-kv" style={{ marginBottom: 4 }}>
                      <span className="card-title" style={{ fontSize: 14 }}>Passport Certificate · {pp.passportId}</span>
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
                      <span className="cert-k">Policy &amp; Verdict</span>
                      <span className="cert-v">{pp.policyVersion} · {pp.verdict} (v{pp.cutoverVersion})</span>
                    </div>
                    <div className="cert-kv">
                      <span className="cert-k">Coverage</span>
                      <span className="cert-v">{pp.findings?.length ?? 0} finding(s) · {pp.waves?.length ?? 0} wave(s)</span>
                    </div>
                    <div className="btn-row print-hide" style={{ marginTop: 6 }}>
                      <button type="button" className="btn btn-neutral btn-sm" onClick={() => handleDownloadPassportJson(pp)} disabled={busy}>
                        Download JSON
                      </button>
                      {confirmPassportCommentId === pp.passportId ? (
                        <>
                          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => handlePostPassportComment(pp.passportId)}>
                            Confirm Jira Comment
                          </button>
                          <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={() => setConfirmPassportCommentId('')}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={() => setConfirmPassportCommentId(pp.passportId)}>
                          Post Summary to Jira
                        </button>
                      )}
                      {confirmConfluencePassportId === pp.passportId ? (
                        <>
                          {confluenceSpaces.length > 0 && (
                            <select
                              className="select"
                              style={{ height: 30, fontSize: 12, width: 'auto' }}
                              value={selectedSpaceId}
                              onChange={(e) => setSelectedSpaceId(e.target.value)}
                              aria-label="Confluence Space"
                            >
                              {confluenceSpaces.map((sp) => (
                                <option key={sp.id} value={sp.id}>{sp.name} ({sp.key})</option>
                              ))}
                            </select>
                          )}
                          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => handlePublishPassportConfluence(pp.passportId)}>
                            Confirm Confluence Page
                          </button>
                          <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={() => setConfirmConfluencePassportId('')}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-neutral btn-sm" disabled={busy} onClick={() => handleStartConfluencePublish(pp.passportId)}>
                          Publish to Confluence
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
              {cutover?.confluencePassport?.title && (
                <div className="action-row" style={{ background: 'var(--bg-subtle)' }}>
                  <div className="action-row-main">
                    <span className="action-row-title">
                      Confluence Passport Page · {cutover.confluencePassport.title}
                    </span>
                    <span className="action-row-sub mono">
                      Published {cutover.confluencePassport.publishedAt} ({cutover.confluencePassport.passportId})
                    </span>
                  </div>
                  {cutover.confluencePassport.url ? (
                    <a className="btn btn-neutral btn-sm" href={cutover.confluencePassport.url} target="_blank" rel="noreferrer">
                      Open Page ↗
                    </a>
                  ) : (
                    <StatusPill tone="success">Published</StatusPill>
                  )}
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Plant Wave Summary</h2>
              </div>
              {waves.length === 0 ? (
                <p className="empty-note">No plant waves configured yet.</p>
              ) : (
                waves.map((w) => (
                  <div className="action-row" key={w.site}>
                    <div className="action-row-main">
                      <span className="action-row-title">{w.site}</span>
                      <span className="action-row-sub">{w.note || 'Standard rollout'}</span>
                    </div>
                    <StatusPill tone={w.status === 'held' ? 'warning' : 'success'}>{w.status}</StatusPill>
                  </div>
                ))
              )}
            </section>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // CONFLUENCE LIVE MACRO CARD
  // =========================================================================
  const isConfluenceMacro = forgeCtx?.moduleKey === 'changemap-cutover-macro' || forgeCtx?.extension?.type === 'macro';
  if (isConfluenceMacro) {
    const econ = state?.economics;
    return (
      <main className="issue-panel-shell" style={{ maxWidth: 880, margin: '0 auto' }}>
        {error && (
          <div className="alert-strip alert-error" role="alert" style={{ margin: 0 }}>
            <span>{error}</span>
            <button type="button" className="btn btn-subtle btn-icon" aria-label="Dismiss error" onClick={() => setError('')}>{Icons.close}</button>
          </div>
        )}
        <section className="card">
          <div className="card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <strong className="card-title">ChangeMap Live Cutover Readiness</strong>
              {state && <StatusPill tone={verdictMeta.tone}>{verdictMeta.label}</StatusPill>}
            </div>
            <div className="btn-row">
              {macroIssues.length > 0 && (
                <select
                  className="select mono"
                  style={{ height: 30, fontSize: 12, width: 'auto' }}
                  value={selectedIssueKey}
                  onChange={(e) => handleSelectMacroIssue(e.target.value)}
                  aria-label="Select linked Jira ECO"
                >
                  {macroIssues.map((item) => (
                    <option key={item.issueKey} value={item.issueKey}>
                      {item.issueKey} · {item.part} ({item.fromRevision}→{item.toRevision})
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="btn btn-neutral btn-sm" onClick={handleRefresh} disabled={busy || !selectedIssueKey}>
                {busy ? 'Syncing…' : 'Refresh'}
              </button>
            </div>
          </div>
          {!cutover ? (
            <p className="empty-note">
              Select a configured ChangeMap Jira ECO above to embed live revision cutover readiness on this Confluence page.
            </p>
          ) : (
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: 16 }}>
                  {issue?.key} · {cutover.change.part} (Rev {cutover.change.fromRevision} → Rev {cutover.change.toRevision})
                </strong>
                <span className="card-subtitle mono">Effective {cutover.change.effectiveDate} · {cutover.change.sites.join(', ')}</span>
              </div>
              <div className="meta-chip-row">
                <span className="meta-chip">Blockers: <strong style={{ color: blockersCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>{blockersCount}</strong></span>
                <span className="meta-chip">Scrap Exposure: <strong>${(econ?.scrapExposureUsd ?? 0).toLocaleString()}</strong></span>
                <span className="meta-chip">Legacy Stock: <strong>{oldAvailableUnits}u</strong></span>
                <span className="meta-chip">Sign-Offs: <strong>{validSignoffs}/{totalRoles}</strong></span>
              </div>
              {lots.length > 0 && (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr><th>Lot</th><th>Rev</th><th>Site</th><th>Qty</th><th>Disposition</th></tr>
                    </thead>
                    <tbody>
                      {lots.slice(0, 6).map((lot) => (
                        <tr key={lot.lot}>
                          <td className="mono">{lot.lot}</td>
                          <td className="mono">{lot.revision}</td>
                          <td>{lot.site}</td>
                          <td className="mono">{lot.quantity}</td>
                          <td><StatusPill tone={lot.disposition === 'available' && lot.revision === cutover.change.fromRevision ? 'danger' : 'success'}>{lot.disposition}</StatusPill></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {cutover?.lastDriftScanAt && (
                <span className="card-subtitle mono">Last autonomous drift scan: {cutover.lastDriftScanAt}</span>
              )}
            </div>
          )}
        </section>
      </main>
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
          <div className="alert-strip alert-error" role="alert" style={{ margin: 0 }}>
            <span>{error}</span>
            <button type="button" className="btn btn-subtle btn-icon" aria-label="Dismiss error" onClick={() => setError('')}>{Icons.close}</button>
          </div>
        )}

        <section className="card">
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-subtle)' }}>
                {issue?.key || selectedIssueKey}
              </span>
              <StatusPill tone={verdictMeta.tone}>{verdictMeta.label}</StatusPill>
            </div>
            <strong style={{ fontSize: 16, letterSpacing: '-0.015em' }}>
              {cutover ? `${cutover.change.part} · Rev ${cutover.change.fromRevision} → ${cutover.change.toRevision}` : (issue?.summary || 'Configure Cutover')}
            </strong>
            {cutover && (
              <div className="meta-chip-row">
                <span className="meta-chip">Blockers: <strong style={{ color: blockersCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>{blockersCount}</strong></span>
                <span className="meta-chip">Risk Stock: <strong style={{ color: oldAvailableUnits > 0 ? 'var(--warn)' : 'var(--ok)' }}>{oldAvailableUnits}u</strong></span>
                <span className="meta-chip">Signed: <strong>{validSignoffs}/{totalRoles}</strong></span>
              </div>
            )}
          </div>
        </section>

        {topFinding && (
          <section className="card" style={{ borderLeft: '3px solid #e2483d' }}>
            <div className="card-body" style={{ padding: '12px 14px' }}>
              <span className="action-row-title" style={{ display: 'block', marginBottom: 2 }}>{topFinding.message}</span>
              <span className="action-row-sub">Owner: {formatRole(topFinding.role)} · {topFinding.source}</span>
            </div>
          </section>
        )}

        {evaluation?.reviews?.length > 0 && (
          <section className="card">
            <div className="card-head" style={{ padding: '10px 14px' }}>
              <span className="card-title" style={{ fontSize: 13 }}>Role Attestations</span>
            </div>
            {evaluation.reviews.map((rl) => {
              const ok = rl.status === 'valid';
              return (
                <div className="action-row" key={rl.role} style={{ padding: '10px 14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div className={`avatar-circle ${ok ? 'avatar-ok' : 'avatar-pending'}`} style={{ width: 26, height: 26, fontSize: 10 }}>
                      {roleInitials(rl.role)}
                    </div>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>{formatRole(rl.role)}</span>
                  </div>
                  <StatusPill tone={ok ? 'success' : 'warning'}>{ok ? 'Signed' : 'Pending'}</StatusPill>
                </div>
              );
            })}
          </section>
        )}

        <div className="btn-row" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-neutral btn-sm" onClick={() => { setEditing(true); setPanelExpanded(true); }} disabled={busy}>
            Edit Spec
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setPanelExpanded((p) => !p)} disabled={busy}>
            {panelExpanded ? 'Collapse Workspace' : 'Open Full Controls'}
          </button>
        </div>

        {panelExpanded && renderWorkspaceBody()}
        {renderDrawer()}
        {toast && (
          <div className="toast-top-right" role="status">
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
    <div className="app-shell">
      <NavySidebar
        projectKey={projectKey}
        viewMode={viewMode}
        queueItems={queue.items || []}
        selectedIssueKey={selectedIssueKey}
        portfolioCount={portfolio?.alerts?.length}
        health={health}
        inventoryConnected={state?.inventoryConnected}
        busy={busy}
        onSelectWorkspace={(k) => openWorkspace(k)}
        onSelectQueue={openQueue}
        onSelectCoordination={openCoordination}
        onSelectHealth={openHealth}
      />

      <main className="app-main">
        <header className="topbar">
          <div className="topbar-lhs">
            <button type="button" className="crumb-btn" onClick={openQueue}>
              Engineering Changes
            </button>
            <span className="crumb-sep">/</span>
            {viewMode === 'workspace' ? (
              <div className="switcher-wrap">
                <button
                  type="button"
                  className="switcher-trigger"
                  aria-expanded={switcherOpen}
                  onClick={() => setSwitcherOpen((o) => !o)}
                >
                  <span>
                    {issue?.key || selectedIssueKey || `${projectKey}-1`}
                    {cutover ? ` · ${cutover.change.part}` : ''}
                  </span>
                  {Icons.chevron}
                </button>
                {switcherOpen && (
                  <div className="switcher-popover" role="dialog" aria-label="Switch cutover issue">
                    <form
                      className="switcher-open-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (openKeyInput.trim()) openWorkspace(openKeyInput);
                      }}
                    >
                      <input
                        className="input mono"
                        style={{ height: 30, fontSize: 12 }}
                        placeholder="Open any Jira key (e.g. PLAT-2)"
                        value={openKeyInput}
                        onChange={(e) => setOpenKeyInput(e.target.value)}
                      />
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !openKeyInput.trim()}>
                        Open
                      </button>
                    </form>
                    <div className="switcher-list">
                      {(queue.items || []).map((item) => (
                        <button
                          key={item.issueKey}
                          type="button"
                          className={`switcher-option ${item.issueKey === selectedIssueKey ? 'active' : ''}`}
                          onClick={() => openWorkspace(item.issueKey)}
                        >
                          <div>
                            <strong className="mono" style={{ fontSize: 12 }}>{item.issueKey}</strong>
                            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-subtle)' }}>
                              {item.part} · Rev {item.fromRevision} → {item.toRevision}
                            </span>
                          </div>
                          <StatusPill tone={VERDICT_META[item.verdict]?.tone || 'neutral'}>
                            {VERDICT_META[item.verdict]?.label || item.verdict}
                          </StatusPill>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
                {viewMode === 'queue'
                  ? `All Changes (${queueCounts.total})`
                  : viewMode === 'coordination'
                    ? 'Conflicts & Waves'
                    : 'System Health'}
              </span>
            )}
          </div>

          <div className="topbar-rhs">
            {viewMode === 'workspace' && issue && (
              <>
                <button
                  type="button"
                  className={`btn btn-neutral btn-sm autosync-btn ${autoSync ? 'active' : ''}`}
                  aria-pressed={autoSync}
                  onClick={() => {
                    setAutoSync((v) => !v);
                    flashToast(!autoSync ? 'Auto-Sync enabled (every 15s)' : 'Auto-Sync paused');
                  }}
                >
                  <span className={`dot ${autoSync ? 'dot-success' : 'dot-neutral'}`} />
                  Auto-Sync (15s)
                </button>
                <button type="button" className="btn btn-subtle btn-sm" onClick={handleRefresh} disabled={busy}>
                  {busy ? 'Syncing…' : 'Sync'}
                </button>
              </>
            )}
            {viewMode === 'workspace' && cutover && !editing && (
              <>
                <button type="button" className="btn btn-neutral btn-sm" onClick={() => setDrawerTab('event')} disabled={busy}>
                  Stream Kafka Event
                </button>
                <button type="button" className="btn btn-dark btn-sm" onClick={handleCapturePassport} disabled={busy}>
                  Capture Passport
                </button>
              </>
            )}
            {viewMode === 'queue' && (
              <button type="button" className="btn btn-neutral btn-sm" onClick={openQueue} disabled={busy}>
                {busy ? 'Syncing…' : 'Refresh Queue'}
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

        {/* QUEUE VIEW */}
        {viewMode === 'queue' && (
          <div className="canvas">
            <section className="card">
              <div className="card-head">
                <div>
                  <h1 className="hero-title" style={{ fontSize: 19 }}>Engineering Cutover Queue · {projectKey}</h1>
                  <span className="card-subtitle">All revision cutovers indexed across Jira issues, Redpanda events, and target plants</span>
                </div>
                <form
                  className="btn-row"
                  onSubmit={(e) => { e.preventDefault(); openWorkspace(openKeyInput || `${projectKey}-1`); }}
                >
                  <input
                    className="input mono"
                    style={{ width: 150, height: 32 }}
                    placeholder={`Open ${projectKey}-1…`}
                    value={openKeyInput}
                    onChange={(e) => setOpenKeyInput(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Open Cutover</button>
                </form>
              </div>

              <div className="filter-bar">
                <div className="pill-tabs" role="tablist" aria-label="Filter cutovers by verdict">
                  <button type="button" className={`pill-tab ${queueVerdictFilter === 'all' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('all')}>
                    All ({queueCounts.total})
                  </button>
                  <button type="button" className={`pill-tab ${queueVerdictFilter === 'blocked' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('blocked')}>
                    Blocked ({queueCounts.blocked})
                  </button>
                  <button type="button" className={`pill-tab ${queueVerdictFilter === 'review-in-progress' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('review-in-progress')}>
                    In Review ({queueCounts.review})
                  </button>
                  <button type="button" className={`pill-tab ${queueVerdictFilter === 'ready-for-human-approval' ? 'active' : ''}`} onClick={() => setQueueVerdictFilter('ready-for-human-approval')}>
                    Ready ({queueCounts.ready})
                  </button>
                </div>

                <div className="search-box">
                  {Icons.search}
                  <input
                    className="search-input"
                    placeholder="Filter part, plant, or issue…"
                    value={queueFilter}
                    onChange={(e) => setQueueFilter(e.target.value)}
                  />
                </div>
              </div>

              {filteredQueueItems.length === 0 ? (
                <div className="card-body form-stack">
                  <p className="empty-note" style={{ padding: 0 }}>
                    {queue.items.length === 0
                      ? `No cutovers configured in ${projectKey} yet. Open ${projectKey}-1 below to seed a sample SNS-400 cutover.`
                      : 'No cutovers match your current filter.'}
                  </p>
                  {queue.items.length === 0 && (
                    <div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() => openWorkspace((openKeyInput || `${projectKey}-1`).trim().toUpperCase())}
                      >
                        Configure {(openKeyInput || `${projectKey}-1`).trim().toUpperCase()} →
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
                        <th>Status</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredQueueItems.map((item) => {
                        const meta = VERDICT_META[item.verdict] ?? VERDICT_META['needs-information'];
                        return (
                          <tr key={item.issueKey} className="tr-clickable" onClick={() => openWorkspace(item.issueKey)}>
                            <td className="mono" style={{ fontWeight: 600, color: 'var(--cobalt)' }}>{item.issueKey}</td>
                            <td>
                              <strong>{item.part}</strong>
                              <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-subtle)' }}>
                                {item.summary || 'Engineering cutover'}
                              </span>
                            </td>
                            <td className="mono">{item.fromRevision} → {item.toRevision}</td>
                            <td className="mono" style={{ color: 'var(--ink-muted)' }}>{item.effectiveDate || 'TBD'}</td>
                            <td>{(item.sites ?? []).join(', ') || '—'}</td>
                            <td>
                              <StatusPill tone={meta.tone}>
                                {meta.label}{item.blockerCount > 0 ? ` (${item.blockerCount})` : ''}
                              </StatusPill>
                            </td>
                            <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'right' }}>
                              <button type="button" className="btn btn-neutral btn-sm" onClick={() => openWorkspace(item.issueKey)} disabled={busy}>
                                Open Studio →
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
          </div>
        )}

        {/* COORDINATION VIEW */}
        {viewMode === 'coordination' && portfolio && (
          <div className="canvas">
            <section className="card">
              <div className="card-head">
                <div>
                  <h1 className="hero-title" style={{ fontSize: 19 }}>Conflicts &amp; Plant Waves · {portfolio.projectKey || projectKey}</h1>
                  <span className="card-subtitle">Detects same-part, same-site revision collisions within a 14-day window</span>
                </div>
                <StatusPill tone={portfolio.alerts.length > 0 ? 'warning' : 'success'}>
                  {portfolio.alerts.length} alert(s) across {portfolio.analyzedCount} changes
                </StatusPill>
              </div>
              {portfolio.alerts.length === 0 && (
                <p className="empty-note">No overlapping part or plant rollout clashes detected across visible changes.</p>
              )}
            </section>

            {portfolio.alerts.map((alert) => (
              <section className="card" key={alert.id}>
                <div className="card-head">
                  <div className="btn-row">
                    <StatusPill tone={alert.severity === 'high' ? 'danger' : 'warning'}>
                      {alert.severity === 'high' ? 'Same-Day Conflict' : 'Review Together'}
                    </StatusPill>
                    <strong className="mono">{alert.part} · {alert.sites.join(', ')}</strong>
                  </div>
                  <span className="card-subtitle">
                    {alert.kind === 'revision-collision'
                      ? 'Different target revisions on same date'
                      : alert.kind === 'duplicate-rollout'
                        ? 'Possible duplicate rollout'
                        : `${alert.daysApart} days apart`}
                  </span>
                </div>
                <div className="diff-grid">
                  {alert.changes.map((change) => (
                    <div className="diff-col" key={change.issueKey}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong className="mono" style={{ color: 'var(--cobalt)' }}>{change.issueKey}</strong>
                        <button type="button" className="btn btn-neutral btn-sm" onClick={() => openWorkspace(change.issueKey)} disabled={busy}>
                          Open Studio →
                        </button>
                      </div>
                      <strong>{change.summary || 'Engineering change'}</strong>
                      <span className="card-subtitle mono">
                        Rev {change.fromRevision} → {change.toRevision} · {change.effectiveDate}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {/* SYSTEM HEALTH VIEW */}
        {viewMode === 'health' && (
          <div className="canvas">
            <section className="card">
              <div className="card-head">
                <div>
                  <h1 className="hero-title" style={{ fontSize: 19 }}>Platform Connections &amp; Telemetry</h1>
                  <span className="card-subtitle">Live status across Redpanda Serverless Kafka, PostgreSQL, Redis, and Atlassian Forge</span>
                </div>
                <button type="button" className="btn btn-neutral btn-sm" onClick={openHealth} disabled={busy}>
                  {busy ? 'Checking…' : 'Re-check Health'}
                </button>
              </div>

              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Forge Remote Inventory API (Kafka + PostgreSQL + Redis)</span>
                  <span className="action-row-sub mono">{health?.remoteInventory?.message || 'Probing remote endpoint…'}</span>
                </div>
                <StatusPill tone={health?.remoteInventory?.ok ? 'success' : 'danger'}>
                  {health?.remoteInventory?.ok ? 'Online' : 'Offline'}
                </StatusPill>
              </div>
              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Jira Cloud &amp; Forge KVS Storage</span>
                  <span className="action-row-sub">Permission-checked reads via api.asUser() and tenant-scoped storage</span>
                </div>
                <StatusPill tone="success">Active</StatusPill>
              </div>
              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Confluence Live Macro &amp; Passport Publisher</span>
                  <span className="action-row-sub">Embeds live cutover cards (macro) and creates audit-ready Confluence Passport pages</span>
                </div>
                <StatusPill tone="brand">Confluence Cloud</StatusPill>
              </div>
              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Rovo Agent, Cutover Skill &amp; MCP Server (rovo:mcp)</span>
                  <span className="action-row-sub">7 tools exposed: 4 diagnostic queries + 3 confirmation-gated write actions + rovo:skill</span>
                </div>
                <StatusPill tone="success">7 Tools</StatusPill>
              </div>
              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Teamwork Graph Multi-Hop Context</span>
                  <span className="action-row-sub">Resolves assignees, creators, project hierarchy, and upstream/downstream Jira issue edges</span>
                </div>
                <StatusPill tone="brand">Active</StatusPill>
              </div>
              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Proactive Drift Triggers (avi:jira:updated:issue + Hourly Cron)</span>
                  <span className="action-row-sub">
                    Re-evaluates tracked cutovers on issue updates &amp; hourly schedules and posts deduplicated Drift Alerts
                  </span>
                </div>
                <div className="btn-row">
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleRunDriftCheck} disabled={busy}>
                    {busy ? 'Scanning…' : 'Run Drift Scan Now'}
                  </button>
                </div>
              </div>
              <div className="action-row">
                <div className="action-row-main">
                  <span className="action-row-title">Jira Workflow Readiness Gate (jira:workflowValidator)</span>
                  <span className="action-row-sub">Blocks releasing configured cutover issues until blockers and all 3 role attestations pass</span>
                </div>
                <StatusPill tone="success">Enforced</StatusPill>
              </div>
            </section>

            {driftReport && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2 className="card-title">Latest Drift Scan · {driftReport.projectKey}</h2>
                    <span className="card-subtitle mono">Scanned at {driftReport.scannedAt}</span>
                  </div>
                  <StatusPill tone={driftReport.regressedCount > 0 ? 'danger' : 'success'}>
                    {driftReport.scannedCount} scanned · {driftReport.regressedCount} regression(s)
                  </StatusPill>
                </div>
                {(driftReport.results ?? []).map((row) => (
                  <div className="action-row" key={row.issueKey}>
                    <div className="action-row-main">
                      <span className="action-row-title mono">{row.issueKey} · {row.part}</span>
                      <span className="action-row-sub">
                        {row.changed ? `${row.prevVerdict} -> ${row.nextVerdict}` : `Steady at ${row.nextVerdict}`} · {row.nextBlockers} blocker(s)
                      </span>
                    </div>
                    <StatusPill tone={row.regressed ? 'danger' : row.nextVerdict === 'ready-for-human-approval' ? 'success' : 'warning'}>
                      {row.regressed ? 'Regression' : VERDICT_META[row.nextVerdict]?.label || row.nextVerdict}
                    </StatusPill>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}

        {viewMode === 'workspace' && renderWorkspaceBody()}
      </main>

      {renderDrawer()}

      {toast && (
        <div className="toast-top-right" role="status">
          <span>{toast}</span>
          <button type="button" className="toast-close" aria-label="Dismiss toast" onClick={() => setToast('')}>×</button>
        </div>
      )}
    </div>
  );
}
