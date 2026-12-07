import { useEffect, useState } from 'react';
import { api } from '../api';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Send,
  Train,
  Wrench,
  UserCheck,
} from 'lucide-react';

const PIPELINE_STEPS = [
  { key: 'DETECTED', label: '1. Issue Detected' },
  { key: 'RESERVED_BY_SUPERVISOR', label: '2. Supervisor Reserved' },
  { key: 'ASSIGNED_TO_AMS', label: '3. Sent to Depot AMS' },
  { key: 'ASSIGNED_TO_ENGINEER', label: '4. Engineer Assigned' },
  { key: 'IN_REPAIR', label: '5. In Repair' },
  { key: 'REPAIR_COMPLETED', label: '6. Repair Logged' },
  { key: 'AMS_APPROVED', label: '7. AMS Approved' },
  { key: 'SUPERVISOR_ACCEPTED', label: '8. Supervisor Accepted' },
  { key: 'SCHEDULED', label: '9. Train Scheduled' },
];

export default function WorkflowBoard({ user, config, requests, onRefresh }) {
  const [viewFilter, setViewFilter] = useState('ACTIONABLE'); // 'ACTIONABLE' | 'ALL' | 'COMPLETED'
  const [amsList, setAmsList] = useState([]);
  const [engineersList, setEngineersList] = useState([]);
  const [selectedAmsByTicket, setSelectedAmsByTicket] = useState({});
  const [selectedEngByTicket, setSelectedEngByTicket] = useState({});
  const [repairFormByTicket, setRepairFormByTicket] = useState({});
  const [scheduleFormByTicket, setScheduleFormByTicket] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [expandedHistory, setExpandedHistory] = useState({});

  useEffect(() => {
    if (user.role === 'MAINTENANCE_SUPERVISOR') {
      api
        .getPersonnel({ role: 'ASSISTANT_SUPERVISOR', state: user.state })
        .then((res) => setAmsList(res.users || []))
        .catch(() => {});
    }
    if (user.role === 'ASSISTANT_SUPERVISOR') {
      api
        .getPersonnel({ role: 'MAINTENANCE_ENGINEER', state: user.state, depot: user.depot })
        .then((res) => setEngineersList(res.users || []))
        .catch(() => {});
    }
  }, [user]);

  function isActionableForMe(t) {
    if (user.role === 'MAINTENANCE_SUPERVISOR') {
      return (
        t.state === user.state &&
        ['DETECTED', 'RESERVED_BY_SUPERVISOR', 'AMS_APPROVED'].includes(t.status)
      );
    }
    if (user.role === 'ASSISTANT_SUPERVISOR') {
      return (
        t.workshopDepot === user.depot &&
        ['ASSIGNED_TO_AMS', 'REPAIR_COMPLETED'].includes(t.status)
      );
    }
    if (user.role === 'MAINTENANCE_ENGINEER') {
      const assignedId = t.engineerId?._id || t.engineerId?.id || t.engineerId;
      return (
        String(assignedId) === String(user.id) &&
        ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(t.status)
      );
    }
    if (user.role === 'RAILWAY_BOARD') {
      return t.status === 'SUPERVISOR_ACCEPTED';
    }
    return false;
  }

  const filteredRequests = requests.filter((t) => {
    if (viewFilter === 'ACTIONABLE') return isActionableForMe(t);
    if (viewFilter === 'COMPLETED') return t.status === 'SCHEDULED';
    return true;
  });

  async function runAction(ticketId, fn) {
    setBusyId(ticketId);
    setError('');
    try {
      await fn();
      onRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, color: 'var(--navy)' }}>Maintenance & Dispatch Workflow</h3>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
            Logged in as <strong>{config?.roleLabels?.[user.role]}</strong>
            {user.state ? ` • Zone: ${user.state} (${user.zoneCode})` : ''}
            {user.depot ? ` • Depot: ${user.depot}` : ''}
            {user.specialty ? ` • Specialty: ${config?.specialtyLabels?.[user.specialty]}` : ''}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={`btn btn-sm ${viewFilter === 'ACTIONABLE' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewFilter('ACTIONABLE')}
          >
            My Action Queue ({requests.filter(isActionableForMe).length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewFilter === 'ALL' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewFilter('ALL')}
          >
            All In Jurisdiction ({requests.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewFilter === 'COMPLETED' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewFilter('COMPLETED')}
          >
            Scheduled / Closed ({requests.filter((r) => r.status === 'SCHEDULED').length})
          </button>
        </div>
      </div>

      {error && <div className="alert-banner alert-error">{error}</div>}

      {filteredRequests.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--muted)' }}>
          No maintenance requests in this view. Use <strong>Simulate Fault Alert</strong> on the Telemetry tab (or send an anomalous ESP32 packet) to start a live workflow!
        </div>
      ) : (
        filteredRequests.map((ticket) => {
          const currentStepIdx = PIPELINE_STEPS.findIndex((s) => s.key === ticket.status);
          const matchingAms =
            selectedAmsByTicket[ticket._id] ||
            amsList.find((a) => a.depot === ticket.workshopDepot)?._id ||
            amsList[0]?._id ||
            '';

          const matchingEngineers = engineersList.filter(
            (e) => e.specialty === ticket.requiredSpecialty
          );
          const selectedEng =
            selectedEngByTicket[ticket._id] || matchingEngineers[0]?._id || '';

          const repairForm = repairFormByTicket[ticket._id] || {
            rootCause: '',
            actionTaken: '',
            partsReplaced: '',
          };

          const schedForm = scheduleFormByTicket[ticket._id] || {
            trainNumber: `12${Math.floor(100 + (ticket.nodeId.charCodeAt(5) || 1) * 7)}`,
            trainName: 'LocoPulse Express',
            originStation: ticket.workshopDepot.split(' ')[0],
            destinationStation: 'New Delhi',
            departureTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
            priority: 'EXPRESS',
            remarks: 'Post-maintenance verified clearance',
          };

          return (
            <div key={ticket._id} className="card" style={{ borderLeft: `5px solid ${ticket.severity === 'CRITICAL' ? 'var(--red)' : 'var(--amber)'}` }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--navy)' }}>
                      {ticket.ticketCode}
                    </span>
                    <span className={`status-badge status-${ticket.severity}`}>{ticket.severity}</span>
                    <span className={`status-badge status-${ticket.status}`}>
                      {ticket.status.replace(/_/g, ' ')}
                    </span>
                    <span className="status-badge status-INFO">
                      {config?.specialtyLabels?.[ticket.requiredSpecialty] || ticket.requiredSpecialty}
                    </span>
                  </div>
                  <h4 style={{ margin: '6px 0 3px', color: 'var(--text)' }}>
                    {ticket.locomotiveName} — {config?.parameterRegister?.[ticket.subsystem]?.label || ticket.subsystem}
                  </h4>
                  <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                    Zone: <strong>{ticket.state} ({ticket.zoneCode})</strong> • Train Location:{' '}
                    <strong>{ticket.trainLocation}</strong> • Workshop Depot:{' '}
                    <strong>{ticket.workshopDepot}</strong>
                  </div>
                </div>

                <div style={{ textAlign: 'right', fontSize: '0.78rem', color: 'var(--muted)' }}>
                  <div>Source: {ticket.source}</div>
                  <div>Created: {new Date(ticket.createdAt).toLocaleString()}</div>
                </div>
              </div>

              <div
                style={{
                  marginTop: 10,
                  padding: '9px 12px',
                  background: '#f8fafc',
                  borderRadius: 8,
                  border: '1px solid #e2e8f0',
                  fontSize: '0.83rem',
                }}
              >
                <strong>Fault Details:</strong> {ticket.faultSummary}
              </div>

              {/* 9-Step Pipeline Visualizer */}
              <div className="workflow-stepper">
                {PIPELINE_STEPS.map((step, idx) => (
                  <span
                    key={step.key}
                    className={`step-chip ${
                      idx < currentStepIdx ? 'done' : idx === currentStepIdx ? 'current' : ''
                    }`}
                  >
                    {step.label}
                  </span>
                ))}
              </div>

              {/* Role-Specific Action Panels */}
              {user.role === 'MAINTENANCE_SUPERVISOR' && ticket.state === user.state && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 8 }}>
                  {ticket.status === 'DETECTED' && (
                    <button
                      type="button"
                      className="btn btn-warning btn-sm"
                      disabled={busyId === ticket._id}
                      onClick={() => runAction(ticket._id, () => api.reserveRequest(ticket._id))}
                    >
                      <Clock size={14} /> Reserve Request
                    </button>
                  )}

                  {(ticket.status === 'RESERVED_BY_SUPERVISOR' || ticket.status === 'DETECTED') && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <select
                        className="form-control"
                        style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
                        value={matchingAms}
                        onChange={(e) =>
                          setSelectedAmsByTicket({ ...selectedAmsByTicket, [ticket._id]: e.target.value })
                        }
                      >
                        {amsList.map((a) => (
                          <option key={a._id} value={a._id}>
                            {a.name} — {a.depot}
                            {a.depot === ticket.workshopDepot ? ' (Nearest Depot Match)' : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyId === ticket._id || !matchingAms}
                        onClick={() =>
                          runAction(ticket._id, () =>
                            api.dispatchToAms(ticket._id, {
                              assistantSupervisorId: matchingAms,
                              workshopDepot: amsList.find((a) => a._id === matchingAms)?.depot,
                            })
                          )
                        }
                      >
                        <Send size={14} /> Dispatch to Depot AMS
                      </button>
                    </div>
                  )}

                  {ticket.status === 'AMS_APPROVED' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-success btn-sm"
                        disabled={busyId === ticket._id}
                        onClick={() =>
                          runAction(ticket._id, () => api.supervisorAccept(ticket._id, { accepted: true }))
                        }
                      >
                        <CheckCircle2 size={14} /> Accept & Send to Railway Board
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={busyId === ticket._id}
                        onClick={() =>
                          runAction(ticket._id, () => api.supervisorAccept(ticket._id, { accepted: false }))
                        }
                      >
                        Return to AMS
                      </button>
                    </div>
                  )}
                </div>
              )}

              {user.role === 'ASSISTANT_SUPERVISOR' && ticket.workshopDepot === user.depot && (
                <div style={{ marginTop: 8 }}>
                  {ticket.status === 'ASSIGNED_TO_AMS' && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      {matchingEngineers.length === 0 ? (
                        <span style={{ fontSize: '0.8rem', color: 'var(--red)' }}>
                          No {config?.specialtyLabels?.[ticket.requiredSpecialty]} registered at {user.depot}. Sign up an engineer with that specialty for this depot.
                        </span>
                      ) : (
                        <>
                          <select
                            className="form-control"
                            style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
                            value={selectedEng}
                            onChange={(e) =>
                              setSelectedEngByTicket({ ...selectedEngByTicket, [ticket._id]: e.target.value })
                            }
                          >
                            {matchingEngineers.map((eng) => (
                              <option key={eng._id} value={eng._id}>
                                {eng.name} ({config?.specialtyLabels?.[eng.specialty]})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busyId === ticket._id || !selectedEng}
                            onClick={() =>
                              runAction(ticket._id, () =>
                                api.assignEngineer(ticket._id, { engineerId: selectedEng })
                              )
                            }
                          >
                            <UserCheck size={14} /> Assign to Specialty Engineer
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {ticket.status === 'REPAIR_COMPLETED' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: '0.82rem', background: '#f0fdf4', padding: 10, borderRadius: 8, border: '1px solid #bbf7d0' }}>
                        <strong>Engineer Repair Report:</strong> Root Cause: {ticket.repairReport?.rootCause} | Action:{' '}
                        {ticket.repairReport?.actionTaken} | Parts: {ticket.repairReport?.partsReplaced}
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-success btn-sm"
                          disabled={busyId === ticket._id}
                          onClick={() =>
                            runAction(ticket._id, () => api.amsApprove(ticket._id, { approved: true }))
                          }
                        >
                          <ClipboardCheck size={14} /> Approve & Send to State Supervisor
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={busyId === ticket._id}
                          onClick={() =>
                            runAction(ticket._id, () => api.amsApprove(ticket._id, { approved: false }))
                          }
                        >
                          Return to Engineer
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {user.role === 'MAINTENANCE_ENGINEER' &&
                (String(ticket.engineerId?._id || ticket.engineerId) === String(user.id)) && (
                  <div style={{ marginTop: 8 }}>
                    {ticket.status === 'ASSIGNED_TO_ENGINEER' && (
                      <button
                        type="button"
                        className="btn btn-warning btn-sm"
                        disabled={busyId === ticket._id}
                        onClick={() => runAction(ticket._id, () => api.startRepair(ticket._id))}
                      >
                        <Wrench size={14} /> Start Repair Work
                      </button>
                    )}

                    {(ticket.status === 'IN_REPAIR' || ticket.status === 'ASSIGNED_TO_ENGINEER') && (
                      <form
                        style={{ marginTop: 10, padding: 12, background: '#f8fafc', borderRadius: 8, border: '1px solid var(--border)' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          runAction(ticket._id, () => api.completeRepair(ticket._id, repairForm));
                        }}
                      >
                        <div className="grid-3" style={{ gap: 10 }}>
                          <input
                            className="form-control"
                            required
                            placeholder="Root cause (e.g. Winding insulation wear)"
                            value={repairForm.rootCause}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [ticket._id]: { ...repairForm, rootCause: e.target.value },
                              })
                            }
                          />
                          <input
                            className="form-control"
                            required
                            placeholder="Action taken (e.g. Replaced brush & calibrated)"
                            value={repairForm.actionTaken}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [ticket._id]: { ...repairForm, actionTaken: e.target.value },
                              })
                            }
                          />
                          <input
                            className="form-control"
                            placeholder="Parts replaced (optional)"
                            value={repairForm.partsReplaced}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [ticket._id]: { ...repairForm, partsReplaced: e.target.value },
                              })
                            }
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn btn-success btn-sm"
                          style={{ marginTop: 8 }}
                          disabled={busyId === ticket._id}
                        >
                          <CheckCircle2 size={14} /> Submit Completed Repair to AMS
                        </button>
                      </form>
                    )}
                  </div>
                )}

              {user.role === 'RAILWAY_BOARD' && ticket.status === 'SUPERVISOR_ACCEPTED' && (
                <form
                  style={{ marginTop: 10, padding: 12, background: '#eff6ff', borderRadius: 8, border: '1px solid #bfdbfe' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAction(ticket._id, () => api.scheduleTrain(ticket._id, schedForm));
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--navy)', marginBottom: 8 }}>
                    Supervisor Accepted — Schedule Train Deployment (Railway Board Management)
                  </div>
                  <div className="grid-3" style={{ gap: 8 }}>
                    <input
                      className="form-control"
                      required
                      placeholder="Train Number"
                      value={schedForm.trainNumber}
                      onChange={(e) =>
                        setScheduleFormByTicket({
                          ...scheduleFormByTicket,
                          [ticket._id]: { ...schedForm, trainNumber: e.target.value },
                        })
                      }
                    />
                    <input
                      className="form-control"
                      required
                      placeholder="Train Name"
                      value={schedForm.trainName}
                      onChange={(e) =>
                        setScheduleFormByTicket({
                          ...scheduleFormByTicket,
                          [ticket._id]: { ...schedForm, trainName: e.target.value },
                        })
                      }
                    />
                    <select
                      className="form-control"
                      value={schedForm.priority}
                      onChange={(e) =>
                        setScheduleFormByTicket({
                          ...scheduleFormByTicket,
                          [ticket._id]: { ...schedForm, priority: e.target.value },
                        })
                      }
                    >
                      <option value="EXPRESS">EXPRESS</option>
                      <option value="SUPERFAST">SUPERFAST</option>
                      <option value="FREIGHT">FREIGHT</option>
                      <option value="SPECIAL">SPECIAL</option>
                    </select>
                    <input
                      className="form-control"
                      required
                      placeholder="Origin Station"
                      value={schedForm.originStation}
                      onChange={(e) =>
                        setScheduleFormByTicket({
                          ...scheduleFormByTicket,
                          [ticket._id]: { ...schedForm, originStation: e.target.value },
                        })
                      }
                    />
                    <input
                      className="form-control"
                      required
                      placeholder="Destination Station"
                      value={schedForm.destinationStation}
                      onChange={(e) =>
                        setScheduleFormByTicket({
                          ...scheduleFormByTicket,
                          [ticket._id]: { ...schedForm, destinationStation: e.target.value },
                        })
                      }
                    />
                    <input
                      type="datetime-local"
                      className="form-control"
                      required
                      value={schedForm.departureTime}
                      onChange={(e) =>
                        setScheduleFormByTicket({
                          ...scheduleFormByTicket,
                          [ticket._id]: { ...schedForm, departureTime: e.target.value },
                        })
                      }
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    style={{ marginTop: 8 }}
                    disabled={busyId === ticket._id}
                  >
                    <Train size={14} /> Confirm & Schedule Train
                  </button>
                </form>
              )}

              {/* Assignment & Audit History Toggle */}
              <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.77rem', color: 'var(--muted)' }}>
                <div>
                  Supervisor: <strong>{ticket.supervisorId?.name || 'Pending'}</strong> • AMS:{' '}
                  <strong>{ticket.assistantSupervisorId?.name || 'Pending'}</strong> • Engineer:{' '}
                  <strong>{ticket.engineerId?.name || 'Pending'}</strong>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() =>
                    setExpandedHistory({
                      ...expandedHistory,
                      [ticket._id]: !expandedHistory[ticket._id],
                    })
                  }
                >
                  {expandedHistory[ticket._id] ? 'Hide Audit Trail' : `Audit Trail (${ticket.history?.length || 0})`}
                </button>
              </div>

              {expandedHistory[ticket._id] && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: '0.78rem' }}>
                  {(ticket.history || []).map((h, i) => (
                    <div key={i} style={{ marginBottom: 5 }}>
                      <span className="mono" style={{ color: 'var(--muted)' }}>
                        [{new Date(h.timestamp).toLocaleString()}]
                      </span>{' '}
                      <strong>{h.status}</strong> — {h.actorName} ({h.actorRole}): {h.note}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
