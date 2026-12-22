import { AlertTriangle, CalendarClock, CheckCircle2, Database, HelpCircle, Layers, Settings, TrainFront, Wrench } from 'lucide-react';

/**
 * Unified Health API (contract 2.1.1) assessment for one locomotive.
 *
 * Display rules come straight from the contract: one index out of 100 from
 * the latest valid observations, a null score shows as N/A and never as 0,
 * PARTIAL coverage is spelled out, STALE data neither erases the score nor
 * changes the priority, and last_updated is shown in IST.
 */

const STATUS_TONE = {
  CRITICAL: { cls: 'crit', label: 'CRITICAL' },
  WARNING: { cls: 'warn', label: 'WARNING' },
  HEALTHY: { cls: 'ok', label: 'HEALTHY' },
  NORMAL: { cls: 'ok', label: 'HEALTHY' },
  UNKNOWN: { cls: 'unknown', label: 'UNKNOWN' },
};

// P-levels as the contract defines them, not as severity words.
const PRIORITY_TEXT = {
  P1: { label: 'P1 · Urgent', cls: 'crit' },
  P2: { label: 'P2 · Prioritized', cls: 'warn' },
  P3: { label: 'P3 · Preventive', cls: 'info' },
  P4: { label: 'P4 · Routine', cls: 'ok' },
  MONITORING_REQUIRED: { label: 'Monitoring Required', cls: 'unknown' },
};

const RING = { size: 104, stroke: 11 };

function tone(status) {
  return STATUS_TONE[String(status || '').toUpperCase()] || STATUS_TONE.UNKNOWN;
}

/** "vibration — CRITICAL" on the gearbox reads as "Critical gearbox vibration". */
function humanizeIssue(issue, subsystem) {
  if (!issue) return null;
  const match = /^(.*?)\s*[—–-]\s*(CRITICAL|WARNING|HEALTHY|NORMAL|UNKNOWN)\s*$/i.exec(issue);
  if (!match) return issue;
  const [, rawText, rawStatus] = match;
  const text = rawText.trim().toLowerCase().replace(/_/g, ' ');
  const sub = String(subsystem || '').replace(/_/g, ' ').toLowerCase();
  const status = rawStatus.toUpperCase();
  const word = status === 'CRITICAL' ? 'Critical' : status === 'WARNING' ? 'Warning' : 'Normal';
  const body = sub && !text.includes(sub) ? `${sub} ${text}` : text;
  return `${word} ${body}`;
}

function titleCase(text) {
  return String(text || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The contract asks for IST, whatever zone the browser sits in. */
function formatIst(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })} IST`;
}

/**
 * The assessment for one subsystem, pulled out of the locomotive's.
 *
 * A ticket is raised against a gearbox, not against a train. Showing the
 * locomotive's roll-up on it produced the thing the depot kept complaining
 * about: a HEALTHY 98.5/100 card sitting on top of a WARNING gearbox fault.
 * When the snapshot carries the faulted subsystem's own row, that row is what
 * the card shows; the locomotive-wide figures are the fallback and are
 * labelled as such.
 */
function subsystemView(health, subsystemKey) {
  const detail = health?.subsystem_detail;
  const key = subsystemKey || health?.subsystem_key || null;
  if (!detail || !key) return null;

  const guidance = detail.maintenance_guidance || {};
  const finding = (detail.condition_findings || [])[0] || null;

  return {
    scope: 'subsystem',
    subsystemKey: key,
    current_status: detail.current_status || detail.status || 'UNKNOWN',
    health_score: typeof detail.health_score === 'number' ? detail.health_score : null,
    score_status:
      typeof detail.health_score === 'number' ? detail.score_status || 'AVAILABLE' : 'UNAVAILABLE',
    maintenance_priority: guidance.priority || health?.maintenance_priority || 'MONITORING_REQUIRED',
    primary_issue:
      finding?.code ||
      detail.primary_issue ||
      (detail.parameters || []).find((p) =>
        ['CRITICAL', 'WARNING'].includes(String(p.status).toUpperCase())
      )?.name ||
      null,
    affected_subsystem: key,
    recommended_action:
      guidance.urgency ||
      (detail.recommended_actions || [])[0] ||
      finding?.maintenance_recommendation ||
      null,
    responsible_team: guidance.responsible_team || null,
    data_status: detail.data_status || 'UNKNOWN',
    last_updated: detail.last_updated || health?.last_updated || null,
    assessment_coverage_percent: detail.assessment_coverage_percent ?? null,
  };
}

/**
 * `subsystem` names the subsystem a ticket was raised against. Given one, the
 * card reports that subsystem's condition rather than the whole locomotive's.
 */
export default function HealthAssessmentCard({ health, nodeId, subsystem: subsystemKey = '', compact = false }) {
  if (!health) return null;

  const sub = subsystemView(health, subsystemKey);
  const view = sub || health;
  const scoped = Boolean(sub);

  // Why there is no assessment, when the cloud could not produce one.
  const reason = health.unavailable_reason || null;

  const status = view.current_status || health.health?.status;
  const t = tone(status);

  const rawScore = view.health_score ?? health.health?.score;
  const scoreStatus = view.score_status || health.health?.score_status;
  const hasScore = typeof rawScore === 'number' && !Number.isNaN(rawScore) && scoreStatus !== 'UNAVAILABLE';
  // One decimal is as fine as the ring can show; whole scores stay whole.
  const score = hasScore ? Math.round(rawScore * 10) / 10 : null;
  const scoreText = hasScore ? String(score) : 'N/A';

  const coverage =
    view.assessment_coverage_percent ?? health.health?.assessment_coverage_percent;
  const isPartial = scoreStatus === 'PARTIAL' || view.data_status === 'PARTIAL';

  const priorityKey = view.maintenance_priority || health.maintenance?.priority || 'MONITORING_REQUIRED';
  const priority = PRIORITY_TEXT[priorityKey] || { label: titleCase(priorityKey), cls: 'unknown' };

  const subsystem = view.affected_subsystem || health.maintenance?.affected_subsystem;
  const issue = humanizeIssue(view.primary_issue, subsystem);
  const action =
    view.recommended_action || health.maintenance?.recommended_actions?.[0] || null;

  const dataStatus = (view.data_status || health.health?.data_status || 'UNKNOWN').toUpperCase();
  const lastUpdated = view.last_updated || health.health?.last_updated;

  // Ring geometry: the arc fills to the score, and sits empty when there is none.
  const radius = (RING.size - RING.stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = hasScore ? (Math.max(0, Math.min(100, score)) / 100) * circumference : 0;

  const StatusIcon =
    t.cls === 'crit' ? AlertTriangle : t.cls === 'warn' ? AlertTriangle : t.cls === 'ok' ? CheckCircle2 : HelpCircle;

  return (
    <div className={`uha-card ${t.cls} ${compact ? 'compact' : ''}`}>
      <div className="uha-head">
        <TrainFront size={17} />
        <span className="uha-head-id">{nodeId || health.nodeId || health.locomotive_id}</span>
        <span className="uha-head-sep" />
        <span className="uha-head-title">
          {scoped ? `${titleCase(sub.subsystemKey)} — Health Assessment` : 'Health Assessment'}
        </span>
        {/* Say plainly whose condition this is. A locomotive-wide roll-up on a
            gearbox ticket is still useful, but it must not be mistaken for the
            gearbox's own. */}
        <span className={`uha-scope ${scoped ? 'sub' : 'loco'}`}>
          {scoped ? 'This subsystem' : 'Locomotive-wide'}
        </span>
        {typeof health.maintenance_rank === 'number' && !scoped && (
          <span className="uha-rank">Fleet rank #{health.maintenance_rank}</span>
        )}
      </div>

      {!scoped && subsystemKey && (
        <div className="uha-reason">
          <HelpCircle size={14} />
          <span>
            No separate assessment was stored for the {titleCase(subsystemKey)} on this request, so
            the locomotive-wide figures are shown.
            {reason?.detail ? ` ${reason.detail}` : ''}
          </span>
        </div>
      )}

      {scoped && String(status).toUpperCase() === 'UNKNOWN' && reason?.detail && (
        <div className="uha-reason">
          <HelpCircle size={14} />
          <span>
            <strong>Why this is unknown:</strong> {reason.detail}
          </span>
        </div>
      )}

      <div className="uha-body">
        {/* Health index */}
        <div className="uha-score">
          <svg width={RING.size} height={RING.size} viewBox={`0 0 ${RING.size} ${RING.size}`} aria-hidden="true">
            <circle
              cx={RING.size / 2}
              cy={RING.size / 2}
              r={radius}
              fill="none"
              stroke="#e2e8f0"
              strokeWidth={RING.stroke}
            />
            {hasScore && (
              <circle
                className="uha-ring-fill"
                cx={RING.size / 2}
                cy={RING.size / 2}
                r={radius}
                fill="none"
                strokeWidth={RING.stroke}
                strokeLinecap="round"
                strokeDasharray={`${filled} ${circumference - filled}`}
                transform={`rotate(-90 ${RING.size / 2} ${RING.size / 2})`}
              />
            )}
          </svg>
          <div className="uha-score-text">
            <div className={`uha-score-value ${scoreText.length > 3 ? 'long' : ''}`}>
              {scoreText}
              {hasScore && <span className="uha-score-max">/100</span>}
            </div>
            <div className="uha-score-label">Health Score</div>
          </div>
        </div>

        <div className="uha-facts">
          <div className="uha-fact-row">
            <div className="uha-fact">
              <div className="uha-fact-label">Equipment Status</div>
              <div className={`uha-pill ${t.cls}`}>
                <StatusIcon size={16} /> {t.label}
              </div>
            </div>
            <div className="uha-fact">
              <div className="uha-fact-label">Maintenance Priority</div>
              <div className={`uha-pill ${priority.cls}`}>
                <CalendarClock size={16} /> {priority.label}
              </div>
            </div>
          </div>

          <div className="uha-fact-row bordered">
            <div className="uha-fact inline">
              <Settings size={17} className="uha-fact-icon" />
              <div>
                <div className="uha-fact-label">Primary Issue</div>
                <div className={`uha-fact-value ${t.cls}`}>{issue || 'No active issue reported'}</div>
              </div>
            </div>
            <div className="uha-fact inline">
              <Layers size={17} className="uha-fact-icon" />
              <div>
                <div className="uha-fact-label">Affected Subsystem</div>
                <div className="uha-fact-value">{subsystem ? titleCase(subsystem) : '—'}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {action && (
        <div className={`uha-action ${t.cls}`}>
          <Wrench size={18} />
          <div>
            <div className="uha-fact-label">Recommended Action</div>
            <div className="uha-action-text">{action}</div>
            {sub?.responsible_team && (
              <div className="uha-fact-label" style={{ marginTop: 4 }}>
                Responsible team: {titleCase(sub.responsible_team)}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="uha-foot">
        <span className="uha-foot-item">
          <Database size={13} /> Data Status:{' '}
          <span className={`uha-chip ${dataStatus === 'FRESH' ? 'ok' : dataStatus === 'STALE' ? 'warn' : 'unknown'}`}>
            {dataStatus}
          </span>
        </span>
        {isPartial && typeof coverage === 'number' && (
          <span className="uha-foot-item">
            Assessment coverage: <strong>{Math.round(coverage * 10) / 10}%</strong>
          </span>
        )}
        <span className="uha-foot-item">
          <CalendarClock size={13} /> Last Updated: <strong>{formatIst(lastUpdated)}</strong>
        </span>
        {/* The assessment was scored in a different cloud run from the alert.
            It still describes the machine, but not this incident's own pass. */}
        {health.assessment?.run_mismatch && (
          <span className="uha-foot-item">
            <HelpCircle size={13} /> Scored in a different cloud run
            {health.assessment.ml_run_id ? ` (${health.assessment.ml_run_id})` : ''}
          </span>
        )}
      </div>
    </div>
  );
}
