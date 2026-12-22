import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  findTicketForAlert,
  formatReading,
  selectPredictiveAlerts,
} from '../lib/predictiveAlerts';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  LineChart,
  Loader2,
  Wrench,
} from 'lucide-react';

/** The cloud closes a window every 10s, so a slower refresh would miss one. */
const REFRESH_MS = 10_000;

const CONDITION_LABELS = {
  NORMAL: 'Healthy',
  WARNING: 'Warning',
  CRITICAL: 'Critical',
  UNKNOWN: 'Not assessed',
};

/**
 * How the locomotive is reading *now*, next to what is predicted for it.
 *
 * A predictive alert is shown whatever this says — that is the point of it —
 * so the card states the current condition plainly instead of filtering on it.
 */
function currentCondition(locomotive, subsystemKey) {
  const sub = locomotive?.subsystems?.[subsystemKey];
  if (!locomotive) return 'UNKNOWN';
  if (!sub || sub.dataStatus === 'NO_DATA') return 'UNKNOWN';
  return sub.status || 'UNKNOWN';
}

function ForecastRow({ label, value }) {
  // An unavailable forecast is left out entirely rather than printed as zero.
  if (value === null || value === undefined) return null;
  return (
    <div className="pa-row">
      <span className="pa-row-label">{label}</span>
      <span className="pa-row-value">{value}</span>
    </div>
  );
}

function PredictiveAlertCard({
  alert,
  locomotive,
  ticket,
  canCreateTicket,
  onCreateTicket,
  onViewTrend,
  busy,
  result,
}) {
  const condition = currentCondition(locomotive, alert.subsystemKey);
  const conditionLabel = CONDITION_LABELS[condition] || CONDITION_LABELS.UNKNOWN;
  // Once the request exists there is nothing left to raise: the card shows the
  // work order instead of an invitation to open a second one.
  const showCreate = canCreateTicket && !ticket;

  return (
    <article className="pa-card">
      <header className="pa-card-head">
        <span className="status-badge status-PREDICTIVE">
          <BellRing size={12} /> PREDICTIVE ALERT
        </span>
        {alert.predictionSource && (
          <span className="pa-source" title="Prediction source">
            {alert.predictionSource.replace(/_/g, ' ')}
          </span>
        )}
      </header>

      <div className="pa-identity">
        {alert.nodeId} <span className="pa-sep">|</span> {alert.subsystemLabel}
      </div>
      <div className="pa-headline">{alert.headline}</div>

      <div className="pa-rows">
        <ForecastRow
          label={`Current ${alert.parameterLabel.toLowerCase()}`}
          value={formatReading(alert.currentValue, alert.unit)}
        />
        <ForecastRow
          label={`Predicted ${alert.parameterLabel.toLowerCase()}`}
          value={formatReading(alert.predictedValue, alert.unit)}
        />
        {/* Named by whichever limit the cloud actually sent — a critical one
            must never read as a warning. */}
        <ForecastRow
          label={alert.thresholdLabel || 'Threshold'}
          value={formatReading(alert.threshold, alert.unit)}
        />
        <ForecastRow label="Estimated crossing" value={alert.etaText} />
      </div>

      <div className={`pa-condition pa-condition-${condition}`}>
        {condition === 'NORMAL' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
        Current condition — {conditionLabel}
      </div>

      {alert.recommendation && (
        <div className="pa-recommendation">
          <div className="pa-rec-title">Recommended action</div>
          <div>{alert.recommendation}</div>
        </div>
      )}

      {ticket && (
        <div className="pa-ticket">
          <ClipboardCheck size={14} />
          <div>
            <span className="pa-ticket-code">{ticket.ticketCode}</span>{' '}
            <span className="pa-ticket-state">
              {String(ticket.status || '').replace(/_/g, ' ').toLowerCase()}
            </span>
            <div className="pa-ticket-note">
              {ticket.autoFiled === false
                ? 'Raised by hand from this alert.'
                : 'Raised automatically — the forecast held for 60 seconds.'}
              {ticket.alertLifecycleStatus === 'RECOVERED' &&
                ' Readings have since recovered; the request stays open for inspection.'}
            </div>
          </div>
        </div>
      )}

      {result && (
        <div className={`pa-result ${result.error ? 'pa-result-error' : ''}`}>{result.text}</div>
      )}

      <footer className="pa-actions">
        {onViewTrend && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => onViewTrend(alert.nodeId, alert.subsystemKey)}
          >
            <LineChart size={14} /> View Trend
          </button>
        )}
        {showCreate && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || result?.done}
            onClick={() => onCreateTicket(alert)}
          >
            {busy ? <Loader2 size={14} className="spin" /> : <Wrench size={14} />}
            {busy ? 'Raising…' : result?.done ? 'Ticket Raised' : 'Create Maintenance Ticket'}
          </button>
        )}
      </footer>
    </article>
  );
}

/**
 * The fleet's open predictive alerts.
 *
 * The cloud publishes predictive, warning and critical alerts through one feed;
 * this panel renders the predictive ones on their own, because they are the
 * category that is still only a forecast — nothing has broken a limit yet. One
 * card per incident id: a refresh updates the card in place, and an alert the
 * cloud has resolved, expired or superseded drops out of the list.
 *
 * A forecast the cloud holds for a minute raises a maintenance request by
 * itself. `requests` is the ticket list this console already has, and a card
 * whose request has been raised shows its number instead of the button.
 *
 * `nodeIds` scopes the list to the locomotives this user is responsible for.
 * Nothing is filtered on health — a healthy locomotive with a prediction
 * against it is exactly the one worth showing.
 */
export default function PredictiveAlertPanel({
  config,
  locomotives = [],
  requests = [],
  nodeIds = null,
  canCreateTicket = false,
  onViewTrend = null,
  onTicketCreated = null,
}) {
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyIncident, setBusyIncident] = useState(null);
  const [results, setResults] = useState({});

  const register = config?.parameterRegister || {};
  const scopeKey = nodeIds ? [...nodeIds].sort().join(',') : '';

  useEffect(() => {
    let mounted = true;

    const load = () =>
      api
        .getAwsAlerts({ limit: 60 })
        .then((res) => {
          if (!mounted) return;
          setPayload(res);
          setError('');
        })
        .catch((err) => {
          if (!mounted) return;
          // Keep the last good page on screen: a forecast that is still open is
          // better read a cycle late than blanked by one failed poll.
          setError(err?.message || 'Could not read the cloud alert feed.');
        })
        .finally(() => {
          if (mounted) setLoading(false);
        });

    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const alerts = useMemo(() => {
    const scope = scopeKey ? new Set(scopeKey.split(',')) : null;
    return selectPredictiveAlerts(payload, { register, nodeIds: scope });
  }, [payload, register, scopeKey]);

  // A note on a raised ticket is kept only while its alert is still on screen.
  const liveIds = alerts.map((a) => a.incidentId).join(',');
  useEffect(() => {
    const live = new Set(liveIds ? liveIds.split(',') : []);
    setResults((prev) => {
      const stale = Object.keys(prev).filter((id) => !live.has(id));
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const id of stale) delete next[id];
      return next;
    });
  }, [liveIds]);

  const locoByNode = useMemo(() => {
    const map = new Map();
    for (const loco of locomotives) map.set(loco.nodeId, loco);
    return map;
  }, [locomotives]);

  const handleCreateTicket = useCallback(
    async (alert) => {
      setBusyIncident(alert.incidentId);
      try {
        const res = await api.createTicketFromAlert(alert.incidentId);
        const code = res?.request?.ticketCode || 'the existing request';
        setResults((prev) => ({
          ...prev,
          [alert.incidentId]: {
            done: true,
            text: res?.alreadyFiled
              ? `Already tracked as ${code}.`
              : `Maintenance request ${code} raised for ${alert.nodeId} — ${alert.subsystemLabel}.`,
          },
        }));
        onTicketCreated?.();
      } catch (err) {
        setResults((prev) => ({
          ...prev,
          [alert.incidentId]: { error: true, text: err?.message || 'Could not raise the request.' },
        }));
      } finally {
        setBusyIncident(null);
      }
    },
    [onTicketCreated]
  );

  // Nothing to say while the cloud is quiet and nothing has gone wrong.
  if (!loading && !error && alerts.length === 0) return null;

  return (
    <section className="card animate-in pa-panel">
      <div className="pa-panel-head">
        <div>
          <h3 className="pa-panel-title">
            <BellRing size={18} /> Predictive Alerts
            {alerts.length > 0 && <span className="badge-count">{alerts.length}</span>}
          </h3>
          <div className="pa-panel-sub">
            Faults the cloud expects before any threshold is crossed. A forecast that
            holds for 60 seconds raises a maintenance request on its own — raise one
            sooner if the train cannot wait.
          </div>
        </div>
        <div className="pa-legend">
          <span className="pa-legend-item"><i className="pa-dot pa-dot-predictive" /> Predictive</span>
          <span className="pa-legend-item"><i className="pa-dot pa-dot-warning" /> Warning</span>
          <span className="pa-legend-item"><i className="pa-dot pa-dot-critical" /> Critical</span>
        </div>
      </div>

      {error && <div className="alert-banner alert-error" style={{ margin: 0 }}>{error}</div>}

      {loading && alerts.length === 0 && !error && (
        <div className="pa-empty">Reading the cloud alert feed…</div>
      )}

      <div className="pa-grid">
        {alerts.map((alert) => (
          <PredictiveAlertCard
            key={alert.incidentId}
            alert={alert}
            locomotive={locoByNode.get(alert.nodeId)}
            ticket={findTicketForAlert(alert, requests)}
            canCreateTicket={canCreateTicket}
            onCreateTicket={handleCreateTicket}
            onViewTrend={onViewTrend}
            busy={busyIncident === alert.incidentId}
            result={results[alert.incidentId]}
          />
        ))}
      </div>
    </section>
  );
}
