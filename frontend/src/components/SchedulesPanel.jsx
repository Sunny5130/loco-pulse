import { useMemo, useState } from 'react';
import { api } from '../api';
import { CheckCircle2, Send, ShieldCheck, Train } from 'lucide-react';

const IRCTC_TEAMS = [
  'IRCTC Central Scheduling Team',
  'IRCTC Western Zone Operations',
  'IRCTC Northern Zone Operations',
  'IRCTC Eastern Zone Operations',
  'IRCTC Southern Zone Operations',
];

export default function SchedulesPanel({ user, config, requests = [], schedules = [], onRefresh }) {
  const [formByTicket, setFormByTicket] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Only trains whose maintenance is fully completed and accepted by State Maintenance Supervisor
  const maintenanceCompletedQueue = useMemo(
    () => requests.filter((r) => r.status === 'SUPERVISOR_ACCEPTED'),
    [requests]
  );

  // Only maintenance-completed dispatches sent to IRCTC
  const irctcDispatches = useMemo(
    () => schedules.filter((s) => Boolean(s.linkedRequestId)),
    [schedules]
  );

  function getForm(ticket) {
    return (
      formByTicket[ticket._id] || {
        irctcTeam: IRCTC_TEAMS[0],
        trainNumber: `12${Math.floor(100 + (ticket.nodeId?.charCodeAt(5) || 1) * 7)}`,
        trainName: 'LocoPulse Express',
        originStation: ticket.workshopDepot?.split(' ')[0] || 'Origin',
        destinationStation: 'New Delhi',
        departureTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
        priority: 'EXPRESS',
        remarks: 'Maintenance completed & supervisor cleared — forward to IRCTC team',
      }
    );
  }

  async function handleSendToIrctc(e, ticket) {
    e.preventDefault();
    setBusyId(ticket._id);
    setError('');
    setFeedback('');
    try {
      const payload = getForm(ticket);
      await api.scheduleTrain(ticket._id, payload);
      setFeedback(
        `${ticket.locomotiveName} (${ticket.ticketCode}) sent to ${payload.irctcTeam} for Train ${payload.trainNumber} scheduling.`
      );
      onRefresh?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  const register = config?.parameterRegister || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Section 1: Maintenance-Completed Trains Ready to Send to IRCTC */}
      <div className="card animate-in" style={{ borderLeft: '5px solid var(--green)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={19} color="var(--green)" />
              Maintenance Completed — Send for Scheduling (IRCTC Team) ({maintenanceCompletedQueue.length})
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
              Only locomotives whose maintenance is completed and cleared by the Maintenance Supervisor appear here for Railway Board forwarding to IRCTC.
            </div>
          </div>
          <span className="status-badge status-SUPERVISOR_ACCEPTED">
            Post-Maintenance Only
          </span>
        </div>

        {error && <div className="alert-banner alert-error">{error}</div>}
        {feedback && <div className="alert-banner alert-info">{feedback}</div>}

        {maintenanceCompletedQueue.length === 0 ? (
          <div style={{ padding: 22, background: '#f8fafc', borderRadius: 10, color: 'var(--muted)', fontSize: '0.85rem', textAlign: 'center' }}>
            No maintenance-completed locomotives are currently waiting to be sent to the IRCTC Team.
            Once a Maintenance Supervisor accepts a completed repair, it will appear here automatically.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {maintenanceCompletedQueue.map((ticket) => {
              const form = getForm(ticket);
              return (
                <div
                  key={ticket._id}
                  style={{
                    padding: 16,
                    borderRadius: 10,
                    border: '1px solid #bbf7d0',
                    background: '#f7fef9',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>
                          {ticket.ticketCode}
                        </span>
                        <span className="status-badge status-SUPERVISOR_ACCEPTED">
                          MAINTENANCE COMPLETED
                        </span>
                        <span className="status-badge status-INFO">
                          {ticket.state} ({ticket.zoneCode})
                        </span>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: '1rem', marginTop: 6 }}>
                        {ticket.locomotiveName} — {register[ticket.subsystem]?.label || ticket.subsystem}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
                        Workshop Depot: <strong>{ticket.workshopDepot}</strong> • Accepted by:{' '}
                        <strong>{ticket.supervisorId?.name || 'State Supervisor'}</strong>
                      </div>
                      {ticket.repairReport?.actionTaken && (
                        <div style={{ fontSize: '0.8rem', color: '#166534', marginTop: 6 }}>
                          <strong>Repair Summary:</strong> {ticket.repairReport.rootCause} →{' '}
                          {ticket.repairReport.actionTaken} (Parts: {ticket.repairReport.partsReplaced || 'None'})
                        </div>
                      )}
                    </div>
                  </div>

                  {user.role === 'RAILWAY_BOARD' ? (
                    <form
                      onSubmit={(e) => handleSendToIrctc(e, ticket)}
                      style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid #bbf7d0' }}
                    >
                      <div style={{ fontWeight: 700, fontSize: '0.83rem', color: 'var(--navy)', marginBottom: 10 }}>
                        Forward Cleared Locomotive to IRCTC Scheduling Team
                      </div>
                      <div className="grid-3" style={{ gap: 10 }}>
                        <div className="form-group" style={{ marginBottom: 4 }}>
                          <label>IRCTC Team / Division</label>
                          <select
                            className="form-control"
                            value={form.irctcTeam}
                            onChange={(e) =>
                              setFormByTicket({
                                ...formByTicket,
                                [ticket._id]: { ...form, irctcTeam: e.target.value },
                              })
                            }
                          >
                            {IRCTC_TEAMS.map((team) => (
                              <option key={team} value={team}>{team}</option>
                            ))}
                          </select>
                        </div>

                        <div className="form-group" style={{ marginBottom: 4 }}>
                          <label>Suggested Train Number</label>
                          <input
                            className="form-control"
                            required
                            value={form.trainNumber}
                            onChange={(e) =>
                              setFormByTicket({
                                ...formByTicket,
                                [ticket._id]: { ...form, trainNumber: e.target.value },
                              })
                            }
                          />
                        </div>

                        <div className="form-group" style={{ marginBottom: 4 }}>
                          <label>Train Service Name</label>
                          <input
                            className="form-control"
                            required
                            value={form.trainName}
                            onChange={(e) =>
                              setFormByTicket({
                                ...formByTicket,
                                [ticket._id]: { ...form, trainName: e.target.value },
                              })
                            }
                          />
                        </div>

                        <div className="form-group" style={{ marginBottom: 4 }}>
                          <label>Origin Station</label>
                          <input
                            className="form-control"
                            required
                            value={form.originStation}
                            onChange={(e) =>
                              setFormByTicket({
                                ...formByTicket,
                                [ticket._id]: { ...form, originStation: e.target.value },
                              })
                            }
                          />
                        </div>

                        <div className="form-group" style={{ marginBottom: 4 }}>
                          <label>Destination Station</label>
                          <input
                            className="form-control"
                            required
                            value={form.destinationStation}
                            onChange={(e) =>
                              setFormByTicket({
                                ...formByTicket,
                                [ticket._id]: { ...form, destinationStation: e.target.value },
                              })
                            }
                          />
                        </div>

                        <div className="form-group" style={{ marginBottom: 4 }}>
                          <label>Proposed Departure</label>
                          <input
                            type="datetime-local"
                            className="form-control"
                            required
                            value={form.departureTime}
                            onChange={(e) =>
                              setFormByTicket({
                                ...formByTicket,
                                [ticket._id]: { ...form, departureTime: e.target.value },
                              })
                            }
                          />
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 10 }}>
                        <select
                          className="form-control"
                          style={{ width: 'auto', padding: '7px 10px', fontSize: '0.82rem' }}
                          value={form.priority}
                          onChange={(e) =>
                            setFormByTicket({
                              ...formByTicket,
                              [ticket._id]: { ...form, priority: e.target.value },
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
                          style={{ flex: 1, minWidth: 220, padding: '7px 10px', fontSize: '0.82rem' }}
                          placeholder="Remarks for IRCTC Team"
                          value={form.remarks}
                          onChange={(e) =>
                            setFormByTicket({
                              ...formByTicket,
                              [ticket._id]: { ...form, remarks: e.target.value },
                            })
                          }
                        />

                        <button type="submit" className="btn btn-primary btn-sm" disabled={busyId === ticket._id}>
                          <Send size={14} /> {busyId === ticket._id ? 'Sending...' : 'Send to IRCTC Team'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div style={{ marginTop: 10, fontSize: '0.8rem', color: 'var(--navy)', fontWeight: 600 }}>
                      <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 5, color: 'var(--green)' }} />
                      Maintenance verified — waiting for Railway Board Management to send to IRCTC Team.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: History of Maintenance-Completed Trains Sent to IRCTC */}
      <div className="card animate-in">
        <h3 style={{ margin: '0 0 14px', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <Train size={18} /> Sent to IRCTC Team for Scheduling ({irctcDispatches.length})
        </h3>
        {irctcDispatches.length === 0 ? (
          <div style={{ color: 'var(--muted)', fontSize: '0.86rem', padding: '14px 0' }}>
            No post-maintenance locomotives have been sent to the IRCTC Team yet.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticket &amp; Repaired Subsystem</th>
                  <th>Locomotive</th>
                  <th>Train Proposal</th>
                  <th>Route</th>
                  <th>Departure</th>
                  <th>IRCTC Team</th>
                  <th>Status</th>
                  <th>Sent By</th>
                </tr>
              </thead>
              <tbody>
                {irctcDispatches.map((s) => (
                  <tr key={s._id}>
                    <td>
                      <strong className="mono">{s.linkedRequestId?.ticketCode}</strong>
                      <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                        {register[s.linkedRequestId?.subsystem]?.label || s.linkedRequestId?.subsystem || 'Maintenance'}
                      </div>
                    </td>
                    <td>{s.locomotiveName}</td>
                    <td>
                      <strong className="mono">{s.trainNumber}</strong> — {s.trainName}
                      <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{s.priority}</div>
                    </td>
                    <td>
                      {s.originStation} → {s.destinationStation}
                    </td>
                    <td>{new Date(s.departureTime).toLocaleString()}</td>
                    <td>
                      <span className="status-badge status-INFO">
                        {s.irctcTeam || 'IRCTC Central Scheduling Team'}
                      </span>
                    </td>
                    <td>
                      <span className="status-badge status-SCHEDULED">Sent to IRCTC</span>
                    </td>
                    <td>{s.scheduledBy?.name || 'Railway Board'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
