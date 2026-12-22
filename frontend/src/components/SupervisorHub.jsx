import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { cleanFaultSummary, formatDetectedAt, formatRepairCost } from '../lib/faultText';
import AlertExplanationPanel from './AlertExplanationPanel';
import HealthAssessmentCard from './HealthAssessmentCard';
import PredictiveAlertPanel from './PredictiveAlertPanel';
import { isAwaitingAssignment } from '../lib/fleet';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSearch,
  FileText,
  HelpCircle,
  History,
  Mail,
  Send,
  Train,
  Wrench,
} from 'lucide-react';

export default function SupervisorHub({
  user,
  config,
  locomotives,
  requests,
  onRefresh,
  onNavigateTab,
}) {
  const [amsList, setAmsList] = useState([]);
  const [loadingAms, setLoadingAms] = useState(true);
  const [selectedAmsByTicket, setSelectedAmsByTicket] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [actionFeedback, setActionFeedback] = useState('');
  const [depotFilter, setDepotFilter] = useState('ALL');
  // 'dashboard' = live zone hub, 'records' = the zone maintenance record page.
  const [view, setView] = useState('dashboard');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [expandedTicketId, setExpandedTicketId] = useState(null);
  // Faults this supervisor has already taken charge of. Off by default: once
  // reserved, a job is out of the decision queue.
  const [showReserved, setShowReserved] = useState(false);
  const [fleetHealth, setFleetHealth] = useState({});
  // The ticket whose "Detailed Explanation" panel is open, if any.
  const [explainTicket, setExplainTicket] = useState(null);
  const [healthError, setHealthError] = useState('');

  // Unified Health API assessment per locomotive, refreshed on its own clock:
  // the cloud rescores independently of our ticket workflow.
  useEffect(() => {
    let mounted = true;

    const load = () =>
      api
        .getFleetHealth()
        .then((res) => {
          if (!mounted) return;
          const byNode = {};
          for (const row of res?.locomotives || []) {
            if (row?.nodeId) byNode[row.nodeId] = row;
          }
          setFleetHealth(byNode);
          setHealthError('');
        })
        .catch((err) => {
          // The assessment is supplementary — a cloud outage must not take the
          // supervisor's decision desk down with it. But say so once, rather
          // than letting the cards vanish without explanation.
          if (!mounted) return;
          setFleetHealth({});
          setHealthError(err?.message || 'Health assessment service unreachable.');
        });

    load();
    const timer = setInterval(load, 60_000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoadingAms(true);
    api
      .getPersonnelWithStats({ role: 'ASSISTANT_SUPERVISOR', state: user.state })
      .then((amsRes) => {
        if (mounted) setAmsList(amsRes.users || []);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoadingAms(false);
      });
    return () => {
      mounted = false;
    };
  }, [user.state, requests.length]);

  const zoneLocos = useMemo(
    () => locomotives.filter((l) => l.state === user.state),
    [locomotives, user.state]
  );

  // The zone's own locomotives, as the set the predictive alert feed is scoped
  // to: a Supervisor is shown forecasts for the trains they are answerable for.
  const zoneNodeIds = useMemo(() => new Set(zoneLocos.map((l) => l.nodeId)), [zoneLocos]);

  const zoneTickets = useMemo(
    () => requests.filter((t) => t.state === user.state),
    [requests, user.state]
  );

  // Reserving a fault is the supervisor saying "this one is mine", so it leaves
  // the desk at that moment: the list then only ever holds what still needs a
  // decision. It is not thrown away — dispatching to a depot is still done from
  // this same card, so the reserved ones sit one click away behind the toggle
  // in the desk header.
  const actionableTickets = useMemo(
    () => zoneTickets.filter((t) => ['DETECTED', 'AMS_APPROVED'].includes(t.status)),
    [zoneTickets]
  );

  const reservedTickets = useMemo(
    () => zoneTickets.filter((t) => t.status === 'RESERVED_BY_SUPERVISOR'),
    [zoneTickets]
  );

  const deskTickets = useMemo(
    () => (showReserved ? [...actionableTickets, ...reservedTickets] : actionableTickets),
    [actionableTickets, reservedTickets, showReserved]
  );

  // What the desk is actually holding, by how bad it is. A predictive request
  // is a real work order — the fault has not happened yet, which is the whole
  // reason it is worth acting on — so it is counted alongside the rest.
  const actionableSeverityCounts = useMemo(() => {
    const counts = { PREDICTIVE: 0, WARNING: 0, CRITICAL: 0, RECOVERED: 0 };
    for (const t of actionableTickets) {
      if (counts[t.severity] !== undefined) counts[t.severity] += 1;
      if (t.alertLifecycleStatus === 'RECOVERED') counts.RECOVERED += 1;
    }
    const text = [
      counts.CRITICAL ? `${counts.CRITICAL} critical` : '',
      counts.WARNING ? `${counts.WARNING} warning` : '',
      counts.PREDICTIVE ? `${counts.PREDICTIVE} predictive` : '',
      counts.RECOVERED ? `${counts.RECOVERED} awaiting inspection after recovery` : '',
    ]
      .filter(Boolean)
      .join(', ');
    return { ...counts, text };
  }, [actionableTickets]);

  const inWorkshopCount = useMemo(
    () =>
      zoneLocos.filter((l) => ['MAINTENANCE_REQUIRED', 'IN_WORKSHOP'].includes(l.operationalStatus))
        .length,
    [zoneLocos]
  );

  const criticalCount = useMemo(
    () =>
      zoneLocos.filter((l) =>
        Object.values(l.subsystems || {}).some((s) => s?.status === 'CRITICAL')
      ).length,
    [zoneLocos]
  );

  // Zone maintenance pipeline counts by stage
  const pipelineSummary = useMemo(() => {
    return [
      {
        label: 'Detected / Reserved',
        count: zoneTickets.filter((t) =>
          ['DETECTED', 'RESERVED_BY_SUPERVISOR'].includes(t.status)
        ).length,
        badgeClass: 'status-CRITICAL',
      },
      {
        label: 'At Depot AMS',
        count: zoneTickets.filter((t) => t.status === 'ASSIGNED_TO_AMS').length,
        badgeClass: 'status-ASSIGNED_TO_AMS',
      },
      {
        label: 'Under Engineer Repair',
        count: zoneTickets.filter((t) =>
          ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR', 'REPAIR_COMPLETED'].includes(t.status)
        ).length,
        badgeClass: 'status-IN_REPAIR',
      },
      {
        label: 'Ready for My Acceptance',
        count: zoneTickets.filter((t) => t.status === 'AMS_APPROVED').length,
        badgeClass: 'status-AMS_APPROVED',
      },
      {
        label: 'Sent to Board / Scheduled',
        count: zoneTickets.filter((t) =>
          ['SUPERVISOR_ACCEPTED', 'SCHEDULED'].includes(t.status)
        ).length,
        badgeClass: 'status-SCHEDULED',
      },
    ];
  }, [zoneTickets]);

  const uniqueDepots = useMemo(
    () => Array.from(new Set(amsList.map((a) => a.depot).filter(Boolean))),
    [amsList]
  );

  const filteredZoneHistory = useMemo(() => {
    return zoneTickets.filter((t) => {
      if (depotFilter !== 'ALL' && t.workshopDepot !== depotFilter) return false;
      if (statusFilter === 'OPEN' && t.status === 'SCHEDULED') return false;
      if (statusFilter === 'CLOSED' && t.status !== 'SCHEDULED') return false;
      return true;
    });
  }, [zoneTickets, depotFilter, statusFilter]);

  async function runTicketAction(ticketId, fn, msg) {
    setBusyId(ticketId);
    setActionFeedback('');
    try {
      await fn();
      setActionFeedback(msg);
      onRefresh?.();
    } catch (err) {
      setActionFeedback(`Error: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  function handleExportZonePdf() {
    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>LocoPulse ${user.state} Zone Maintenance Report</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 28px; }
  h1 { color: #0e294b; margin: 0 0 4px; font-size: 22px; }
  .meta { color: #475569; font-size: 12px; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #0e294b; color: #fff; }
  h2 { color: #0e294b; font-size: 15px; margin: 18px 0 8px; border-bottom: 2px solid #c92a2a; padding-bottom: 4px; }
  @media print { body { margin: 12px; } }
</style>
</head>
<body>
  <h1>LocoPulse — ${user.state} Zone Maintenance &amp; Depot Audit Report</h1>
  <div class="meta">Prepared by: ${user.name} | Zone: <strong>${user.state}</strong> | Generated: ${new Date().toLocaleString()}</div>
  <h2>Maintenance &amp; Depot Audit Log (${filteredZoneHistory.length} records)</h2>
  <table>
    <thead>
      <tr>
        <th>Ticket</th><th>Train</th><th>Workshop Depot</th><th>Subsystem</th><th>Severity</th><th>Status</th><th>Fault &amp; Repair Summary</th><th>Depot AMS</th><th>Updated</th>
      </tr>
    </thead>
    <tbody>
      ${filteredZoneHistory
        .map(
          (r) =>
            `<tr>
              <td>${r.ticketCode}</td>
              <td>${r.nodeId} — ${r.locomotiveName}</td>
              <td>${r.workshopDepot}</td>
              <td>${config?.parameterRegister?.[r.subsystem]?.label || r.subsystem}</td>
              <td>${r.severity}</td>
              <td>${String(r.status).replace(/_/g, ' ')}</td>
              <td>${cleanFaultSummary(r.faultSummary)}${r.repairReport?.actionTaken ? `<br/><i>Action: ${r.repairReport.actionTaken}</i>` : ''}</td>
              <td>${r.assistantSupervisorId?.name || 'Pending'}</td>
              <td>${new Date(r.updatedAt).toLocaleString()}</td>
            </tr>`
        )
        .join('')}
    </tbody>
  </table>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=1050,height=780');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      setTimeout(() => win.print(), 300);
    } else {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `LocoPulse_${user.state.replace(/\s+/g, '_')}_Zone_History.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }

  // ── Page 2: the zone maintenance record book ───────────────────────────
  if (view === 'records') {
    return (
      <div className="animate-in" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <button type="button" className="guide-back" onClick={() => setView('dashboard')}>
          <ArrowLeft size={17} /> Back to Zone Hub
        </button>

      {/* Zone Maintenance Log by Depot & Locomotive */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <History size={19} /> {user.state} Zone Maintenance Records
            </h3>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <select
              className="form-control"
              style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
              value={depotFilter}
              onChange={(e) => setDepotFilter(e.target.value)}
            >
              <option value="ALL">All Zone Depots</option>
              {uniqueDepots.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>

            <select
              className="form-control"
              style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              <option value="OPEN">Open / In Workshop</option>
              <option value="CLOSED">Scheduled / Closed</option>
            </select>

            <button type="button" className="btn btn-outline btn-sm" onClick={handleExportZonePdf}>
              <FileText size={14} /> Export Zone PDF
            </button>
          </div>
        </div>

        {filteredZoneHistory.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', color: 'var(--muted)', fontSize: '0.84rem' }}>
            No maintenance records found for this filter in {user.state}.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Train</th>
                  <th>Depot &amp; AMS</th>
                  <th>Subsystem</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th>Repair Summary</th>
                  <th>Audit</th>
                </tr>
              </thead>
              <tbody>
                {filteredZoneHistory.map((r) => (
                  <Fragment key={r._id}>
                    <tr>
                      <td className="mono"><strong>{r.ticketCode}</strong></td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{r.nodeId}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>{r.locomotiveName}</div>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{r.workshopDepot}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                          AMS: {r.assistantSupervisorId?.name || 'Pending'}
                        </div>
                      </td>
                      <td>{config?.parameterRegister?.[r.subsystem]?.label || r.subsystem}</td>
                      <td><span className={`status-badge status-${r.severity}`}>{r.severity}</span></td>
                      <td><span className={`status-badge status-${r.status}`}>{r.status.replace(/_/g, ' ')}</span></td>
                      <td style={{ maxWidth: 230, fontSize: '0.77rem' }}>
                        <div>{cleanFaultSummary(r.faultSummary)}</div>
                        {r.repairReport?.actionTaken && (
                          <div style={{ color: 'var(--green)', marginTop: 2 }}>
                            <strong>Fix:</strong> {r.repairReport.actionTaken}
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() =>
                            setExpandedTicketId(expandedTicketId === r._id ? null : r._id)
                          }
                        >
                          {expandedTicketId === r._id ? 'Hide' : `Log (${r.history?.length || 0})`}
                        </button>
                      </td>
                    </tr>
                    {expandedTicketId === r._id && (
                      <tr>
                        <td colSpan={8} style={{ background: '#f8fafc', padding: 12 }}>
                          {(r.history || []).map((h, i) => (
                            <div key={i} style={{ fontSize: '0.77rem', marginBottom: 4 }}>
                              <span className="mono" style={{ color: 'var(--muted)' }}>
                                [{new Date(h.timestamp).toLocaleString()}]
                              </span>{' '}
                              <strong>{h.status}</strong> — {h.actorName} ({h.actorRole}): {h.note}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {explainTicket && (
        <AlertExplanationPanel
          ticket={explainTicket}
          config={config}
          // The live locomotive, so the panel can show today's readings beside
          // the incident's own without confusing the two.
          locomotive={locomotives.find((l) => l.nodeId === explainTicket.nodeId) || null}
          onClose={() => setExplainTicket(null)}
        />
      )}

      {/* One-line page headline */}
      <div className="page-headline animate-in">
        <h2 className="page-headline-title">
          <Train size={18} /> {user.state} Zone Maintenance Command
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab?.('guide')}>
            <HelpCircle size={15} /> How it works?
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setView('records')}>
            <History size={15} /> {user.state} Zone Maintenance Records
          </button>
        </div>
      </div>

      {/* Zone KPIs */}
      <div className="grid-4">
        <div className="kpi-card animate-in stagger-1">
          <div>
            <div className="kpi-value">{zoneLocos.length}</div>
            <div className="kpi-label">Zone Locomotives ({user.zoneCode})</div>
          </div>
          <div className="kpi-icon" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
            <Train size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-2">
          <div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>{inWorkshopCount}</div>
            <div className="kpi-label">In Maintenance / Workshop</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
            <Wrench size={22} />
          </div>
        </div>

        <div className={`kpi-card animate-in stagger-3 ${criticalCount > 0 ? 'pulse-critical' : ''}`}>
          <div>
            <div className="kpi-value" style={{ color: 'var(--red)' }}>{criticalCount}</div>
            <div className="kpi-label">Critical State Alerts</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fee2e2', color: '#c92a2a' }}>
            <AlertTriangle size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-4">
          <div>
            <div className="kpi-value" style={{ color: 'var(--green)' }}>{actionableTickets.length}</div>
            <div className="kpi-label">Pending My Decision</div>
          </div>
          <div className="kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
            <CheckCircle2 size={22} />
          </div>
        </div>
      </div>

      {/* Faults the cloud expects on this zone's locomotives but which have not
          happened yet. A forecast the cloud holds for a minute raises its own
          request, and the card then names it; the Supervisor can still raise
          one sooner. Shown whatever the locomotive's current health reads. */}
      <PredictiveAlertPanel
        config={config}
        locomotives={zoneLocos}
        requests={zoneTickets}
        nodeIds={zoneNodeIds}
        canCreateTicket
        onTicketCreated={onRefresh}
      />

      {/* Zone Action & Decision Desk */}
      <div className="card animate-in" style={{ borderLeft: '5px solid var(--navy)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ClipboardCheck size={19} /> Supervisor Decision Desk ({actionableTickets.length} Actionable)
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Reserve faults, dispatch to a depot, or sign off repairs. Predictive,
              warning and critical requests all land here
              {actionableSeverityCounts.text ? ` — ${actionableSeverityCounts.text}.` : '.'}
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {/* Reserving clears a fault off this desk. The jobs that left this
                way are still dispatched from here, so there has to be a way
                back to them. */}
            <button
              type="button"
              className={`btn btn-sm ${showReserved ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setShowReserved((v) => !v)}
            >
              <Clock size={14} /> Reserved by me ({reservedTickets.length})
            </button>
            {pipelineSummary.map((stage) => (
              <span key={stage.label} className={`status-badge ${stage.badgeClass}`}>
                {stage.label}: {stage.count}
              </span>
            ))}
          </div>
        </div>

        {actionFeedback && <div className="alert-banner alert-info">{actionFeedback}</div>}

        {healthError && deskTickets.length > 0 && (
          <div
            style={{
              marginBottom: 10,
              padding: '8px 12px',
              borderRadius: 8,
              background: '#fffbeb',
              border: '1px solid #fde68a',
              color: '#92400e',
              fontSize: '0.78rem',
            }}
          >
            Cloud health assessment unavailable on this server — showing ticket data only. ({healthError})
          </div>
        )}

        {deskTickets.length === 0 ? (
          <div style={{ padding: 16, borderRadius: 8, background: '#f8fafc', color: 'var(--muted)', fontSize: '0.84rem' }}>
            No requests are waiting for your immediate decision in {user.state}.
            {reservedTickets.length > 0
              ? ` ${reservedTickets.length} reserved ${reservedTickets.length === 1 ? 'request is' : 'requests are'} waiting to be dispatched — open "Reserved by me" above.`
              : ' Active depot repairs are being handled by your Assistant Maintenance Supervisors.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {deskTickets.map((ticket) => {
              const matchingAmsId =
                selectedAmsByTicket[ticket._id] ||
                amsList.find((a) => a.depot === ticket.workshopDepot)?._id ||
                amsList[0]?._id ||
                '';
              const selectedAmsObj = amsList.find((a) => a._id === matchingAmsId);

              return (
                <div
                  key={ticket._id}
                  className={`sup-ticket-card ${ticket.status === 'AMS_APPROVED' ? 'approved' : ''}`}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>{ticket.ticketCode}</span>
                        <span className={`status-badge status-${ticket.severity}`}>{ticket.severity}</span>
                        <span className={`status-badge status-${ticket.status}`}>{ticket.status.replace(/_/g, ' ')}</span>
                        {/* The readings came back inside their limits after the
                            alert fired. The job is not finished: equipment that
                            misbehaved and then settled is still due a look. */}
                        {ticket.alertLifecycleStatus === 'RECOVERED' && (
                          <span className="status-badge status-RECOVERED">
                            Recovered — Inspection Pending
                          </span>
                        )}
                        {ticket.autoFiled && (
                          <span className="sup-auto-tag" title="Filed by the AWS rule engine">
                            Auto-raised
                          </span>
                        )}
                      </div>
                      <div style={{ fontWeight: 700, marginTop: 4 }}>
                        {ticket.locomotiveName} — {config?.parameterRegister?.[ticket.subsystem]?.label || ticket.subsystem}
                      </div>
                      <div style={{ fontSize: '0.79rem', color: 'var(--muted)', marginTop: 2 }}>
                        Location: <strong>{ticket.trainLocation}</strong> • Nearest Depot: <strong>{ticket.workshopDepot}</strong>
                      </div>
                      {formatDetectedAt(ticket) && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: '0.79rem',
                            color: 'var(--muted)',
                            marginTop: 2,
                          }}
                        >
                          <Clock size={12} />
                          Fault Detected: <strong>{formatDetectedAt(ticket)}</strong>
                        </div>
                      )}
                      <div style={{ fontSize: '0.79rem', marginTop: 4 }}>
                        {cleanFaultSummary(ticket.faultSummary)}
                      </div>
                    </div>

                    {/* Why this alert exists: the cloud's evidence, limits and
                        model output for the faulted subsystem. */}
                    <button
                      type="button"
                      className="btn btn-danger btn-explain"
                      onClick={() => setExplainTicket(ticket)}
                    >
                      <FileSearch size={18} /> Detailed Explanation
                    </button>
                  </div>

                  {/* Cloud health assessment for this locomotive (UHA 2.1.1).
                      The snapshot taken when the fault was raised is what the
                      ticket is judged on — the live feed keeps rescoring as
                      the simulation runs, and a ticket must not drift with it.
                      Tickets filed before snapshots existed fall back to live. */}
                  <HealthAssessmentCard
                    health={ticket.healthSnapshot || fleetHealth[ticket.nodeId]}
                    nodeId={ticket.nodeId}
                    subsystem={ticket.subsystem}
                  />

                  {ticket.status === 'AMS_APPROVED' && ticket.repairReport?.actionTaken && (
                    <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#dcfce7', fontSize: '0.8rem', color: '#166534' }}>
                      <strong>AMS Approved Repair:</strong> Root Cause: {ticket.repairReport.rootCause} | Action:{' '}
                      {ticket.repairReport.actionTaken} | Parts: {ticket.repairReport.partsReplaced || 'None'} | Cost:{' '}
                      {formatRepairCost(ticket.repairReport.repairCost)}
                    </div>
                  )}

                  <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    {ticket.status === 'DETECTED' && (
                      <button
                        type="button"
                        className="btn btn-warning btn-sm"
                        disabled={busyId === ticket._id}
                        onClick={() =>
                          runTicketAction(
                            ticket._id,
                            () => api.reserveRequest(ticket._id),
                            `Reserved ${ticket.ticketCode} — cleared off the decision desk. Open "Reserved by me" to dispatch it to a depot.`
                          )
                        }
                      >
                        <Clock size={14} /> Reserve
                      </button>
                    )}

                    {(ticket.status === 'DETECTED' || ticket.status === 'RESERVED_BY_SUPERVISOR') && (
                      <>
                        <select
                          className="form-control"
                          style={{ width: 'auto', minWidth: 290, padding: '6px 10px', fontSize: '0.82rem' }}
                          value={matchingAmsId}
                          onChange={(e) =>
                            setSelectedAmsByTicket({ ...selectedAmsByTicket, [ticket._id]: e.target.value })
                          }
                        >
                          {amsList.map((a) => (
                            <option key={a._id} value={a._id}>
                              {a.name} — {a.depot} ({a.depotStats?.trainsAtDepotCount ?? 0} trains at depot)
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyId === ticket._id || !matchingAmsId}
                          onClick={() =>
                            runTicketAction(
                              ticket._id,
                              () =>
                                api.dispatchToAms(ticket._id, {
                                  assistantSupervisorId: matchingAmsId,
                                  workshopDepot: selectedAmsObj?.depot,
                                }),
                              `Dispatched ${ticket.ticketCode} to ${selectedAmsObj?.name || 'Depot AMS'}.`
                            )
                          }
                        >
                          <Send size={14} /> Dispatch to Depot AMS
                        </button>
                      </>
                    )}

                    {ticket.status === 'AMS_APPROVED' && (
                      <>
                        <button
                          type="button"
                          className="btn btn-success btn-sm"
                          disabled={busyId === ticket._id}
                          onClick={() =>
                            runTicketAction(
                              ticket._id,
                              () => api.supervisorAccept(ticket._id, { accepted: true }),
                              `${ticket.ticketCode} accepted and forwarded to Railway Board!`
                            )
                          }
                        >
                          <CheckCircle2 size={14} /> Accept &amp; Send to Railway Board
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={busyId === ticket._id}
                          onClick={() =>
                            runTicketAction(
                              ticket._id,
                              () => api.supervisorAccept(ticket._id, { accepted: false }),
                              `${ticket.ticketCode} returned to Depot AMS.`
                            )
                          }
                        >
                          Return to AMS
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Assistant Maintenance Supervisors record */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Building2 size={19} /> Assistant Maintenance Supervisors record
            </h3>
          </div>
        </div>

        {loadingAms && amsList.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--muted)', fontSize: '0.85rem' }}>Loading depot supervisors...</div>
        ) : amsList.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--muted)', fontSize: '0.85rem' }}>
            No Assistant Maintenance Supervisors registered in {user.state} yet.
          </div>
        ) : (
          <div className="grid-3">
            {amsList.map((ams) => {
              const stats = ams.depotStats || {};
              const activeTrains = stats.activeTrains || [];
              return (
                <div
                  key={ams._id}
                  className="card card-hover"
                  style={{
                    padding: 15,
                    background: '#fcfdff',
                    borderTop: '4px solid var(--navy)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--navy)' }}>{ams.name}</div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: 2 }}>
                        ID: <span className="mono">{ams.employeeId || 'AMS'}</span> • {ams.state} ({ams.zoneCode})
                      </div>
                    </div>
                    <span
                      className={`status-badge ${
                        stats.trainsAtDepotCount > 0 ? 'status-WARNING' : 'status-NORMAL'
                      }`}
                    >
                      {stats.trainsAtDepotCount || 0} Trains at Depot
                    </span>
                  </div>

                  <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text)', marginTop: 10 }}>
                    Depot: {ams.depot}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 5, marginTop: 3 }}>
                    <Mail size={13} /> {ams.email}
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, 1fr)',
                      gap: 6,
                      marginTop: 12,
                      padding: 8,
                      borderRadius: 8,
                      background: '#f1f5f9',
                      textAlign: 'center',
                    }}
                  >
                    <div>
                      <div className="mono" style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--blue)' }}>
                        {stats.activeRequestsCount || 0}
                      </div>
                      <div style={{ fontSize: '0.67rem', color: 'var(--muted)' }}>Active Jobs</div>
                    </div>
                    <div>
                      <div className="mono" style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--green)' }}>
                        {stats.completedTotal || 0}
                      </div>
                      <div style={{ fontSize: '0.67rem', color: 'var(--muted)' }}>Completed</div>
                    </div>
                    <div>
                      <div className="mono" style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--navy)' }}>
                        {stats.engineersCount || 0}
                      </div>
                      <div style={{ fontSize: '0.67rem', color: 'var(--muted)' }}>Engineers</div>
                    </div>
                  </div>

                  {activeTrains.length > 0 ? (
                    <div style={{ marginTop: 10 }}>
                      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--muted)', marginBottom: 4 }}>
                        Trains Currently at Workshop:
                      </div>
                      {activeTrains.map((t) => (
                        <div
                          key={t.ticketId}
                          style={{
                            fontSize: '0.75rem',
                            padding: '5px 8px',
                            background: '#fff',
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                            marginBottom: 4,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <span>
                            <strong className="mono">{t.nodeId}</strong> ({t.ticketCode})
                          </span>
                          <span className={`status-badge status-${t.status}`} style={{ fontSize: '0.65rem' }}>
                            {t.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ marginTop: 10, fontSize: '0.75rem', color: 'var(--green)' }}>
                      Workshop bay clear — ready for immediate assignment.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Zone Locomotives Overview */}
      <div className="card animate-in">
        <h3 style={{ margin: '0 0 12px', color: 'var(--navy)' }}>
          Locomotives in {user.state} ({zoneLocos.length})
        </h3>
        <div className="grid-3">
          {zoneLocos.map((loco) => {
            const subs = Object.values(loco.subsystems || {});
            const worst = subs.some((s) => s?.status === 'CRITICAL')
              ? 'CRITICAL'
              : subs.some((s) => s?.status === 'WARNING')
              ? 'WARNING'
              : subs.some((s) => s?.status === 'UNKNOWN')
              ? 'UNKNOWN'
              : 'NORMAL';
            return (
              <div key={loco.nodeId} className="card card-hover" style={{ padding: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong className="mono" style={{ color: 'var(--navy)' }}>{loco.nodeId}</strong>
                  <span className={`status-badge status-${worst}`}>{worst}</span>
                </div>
                <div style={{ fontWeight: 700, marginTop: 6 }}>{loco.name}</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 2 }}>
                  {isAwaitingAssignment(loco)
                    ? `In service • ${loco.state}`
                    : `Location: ${loco.currentLocation} • Depot: ${loco.nearestDepot}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
