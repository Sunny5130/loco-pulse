import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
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
  onSelectLocoForTelemetry,
}) {
  const [amsList, setAmsList] = useState([]);
  const [loadingAms, setLoadingAms] = useState(true);
  const [selectedAmsByTicket, setSelectedAmsByTicket] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [actionFeedback, setActionFeedback] = useState('');
  const [depotFilter, setDepotFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [expandedTicketId, setExpandedTicketId] = useState(null);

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

  const zoneTickets = useMemo(
    () => requests.filter((t) => t.state === user.state),
    [requests, user.state]
  );

  const actionableTickets = useMemo(
    () =>
      zoneTickets.filter((t) =>
        ['DETECTED', 'RESERVED_BY_SUPERVISOR', 'AMS_APPROVED'].includes(t.status)
      ),
    [zoneTickets]
  );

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

  function handleExportZoneCsv() {
    const headers = [
      'Ticket Code',
      'Locomotive',
      'Workshop Depot',
      'Subsystem',
      'Severity',
      'Status',
      'Fault Summary',
      'Depot AMS',
      'Repair Action',
      'Updated At',
    ];
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredZoneHistory.map((r) =>
      [
        r.ticketCode,
        `${r.nodeId} - ${r.locomotiveName}`,
        r.workshopDepot,
        config?.parameterRegister?.[r.subsystem]?.label || r.subsystem,
        r.severity,
        r.status,
        r.faultSummary,
        r.assistantSupervisorId?.name || 'Pending',
        r.repairReport?.actionTaken || '',
        new Date(r.updatedAt).toLocaleString(),
      ]
        .map(escape)
        .join(',')
    );

    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LocoPulse_${user.state.replace(/\s+/g, '_')}_Zone_History.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Hero Banner */}
      <div className="role-hero role-MAINTENANCE_SUPERVISOR animate-in">
        <div>
          <div style={{ fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.85 }}>
            State Maintenance Supervisor • {user.state} ({user.zoneCode})
          </div>
          <h2 style={{ margin: '4px 0 4px', fontSize: '1.4rem' }}>{user.name}</h2>
          <div style={{ fontSize: '0.84rem', opacity: 0.9 }}>
            Oversee zone locomotives, balance Assistant Supervisor workshop loads, dispatch zone faults, and approve repaired trains for Railway Board scheduling.
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('telemetry')}>
            <Train size={15} /> Zone Fleet ({zoneLocos.length})
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('workflow')}>
            <ClipboardCheck size={15} /> Request Status ({actionableTickets.length})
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

      {/* Zone Action & Decision Desk */}
      <div className="card animate-in" style={{ borderLeft: '5px solid var(--navy)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ClipboardCheck size={19} /> Supervisor Decision Desk ({actionableTickets.length} Actionable)
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Reserve new zone faults, dispatch them to the right Depot Assistant Supervisor, or sign off AMS-approved repairs for Railway Board.
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {pipelineSummary.map((stage) => (
              <span key={stage.label} className={`status-badge ${stage.badgeClass}`}>
                {stage.label}: {stage.count}
              </span>
            ))}
          </div>
        </div>

        {actionFeedback && <div className="alert-banner alert-info">{actionFeedback}</div>}

        {actionableTickets.length === 0 ? (
          <div style={{ padding: 16, borderRadius: 8, background: '#f8fafc', color: 'var(--muted)', fontSize: '0.84rem' }}>
            No requests are waiting for your immediate decision in {user.state}. Active depot repairs are being handled by your Assistant Maintenance Supervisors.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {actionableTickets.map((ticket) => {
              const matchingAmsId =
                selectedAmsByTicket[ticket._id] ||
                amsList.find((a) => a.depot === ticket.workshopDepot)?._id ||
                amsList[0]?._id ||
                '';
              const selectedAmsObj = amsList.find((a) => a._id === matchingAmsId);

              return (
                <div
                  key={ticket._id}
                  style={{
                    padding: 13,
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    background: ticket.status === 'AMS_APPROVED' ? '#f7fef9' : '#fcfdff',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>{ticket.ticketCode}</span>
                        <span className={`status-badge status-${ticket.severity}`}>{ticket.severity}</span>
                        <span className={`status-badge status-${ticket.status}`}>{ticket.status.replace(/_/g, ' ')}</span>
                      </div>
                      <div style={{ fontWeight: 700, marginTop: 4 }}>
                        {ticket.locomotiveName} — {config?.parameterRegister?.[ticket.subsystem]?.label || ticket.subsystem}
                      </div>
                      <div style={{ fontSize: '0.79rem', color: 'var(--muted)', marginTop: 2 }}>
                        Location: <strong>{ticket.trainLocation}</strong> • Nearest Depot: <strong>{ticket.workshopDepot}</strong>
                      </div>
                      <div style={{ fontSize: '0.79rem', marginTop: 4 }}>{ticket.faultSummary}</div>
                    </div>
                  </div>

                  {ticket.status === 'AMS_APPROVED' && ticket.repairReport?.actionTaken && (
                    <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#dcfce7', fontSize: '0.8rem', color: '#166534' }}>
                      <strong>AMS Approved Repair:</strong> Root Cause: {ticket.repairReport.rootCause} | Action:{' '}
                      {ticket.repairReport.actionTaken} | Parts: {ticket.repairReport.partsReplaced || 'None'}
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
                            `Reserved ${ticket.ticketCode}.`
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

      {/* Assistant Maintenance Supervisors & Depot Workshop Load */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Building2 size={19} /> Assistant Maintenance Supervisors &amp; Depot Workshop Load ({amsList.length})
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              View each Assistant Supervisor&apos;s contact details and how many trains are currently at their workshop depot before assigning requests.
            </div>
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

      {/* Zone Maintenance Log by Depot & Locomotive */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <History size={19} /> {user.state} Zone Maintenance &amp; Depot Audit Log ({filteredZoneHistory.length})
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Track every fault ticket, depot workshop turnaround, and AMS sign-off across {user.state}.
            </div>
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

            <button type="button" className="btn btn-outline btn-sm" onClick={handleExportZoneCsv}>
              <Download size={14} /> Export Zone CSV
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
                        <div>{r.faultSummary}</div>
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
                  Location: {loco.currentLocation} • Depot: {loco.nearestDepot}
                </div>
                {onSelectLocoForTelemetry && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ marginTop: 10 }}
                    onClick={() => onSelectLocoForTelemetry(loco.nodeId)}
                  >
                    View State Fleet Telemetry →
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
