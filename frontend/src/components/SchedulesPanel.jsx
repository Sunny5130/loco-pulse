import { useMemo, useState } from 'react';
import { api } from '../api';
import { formatRepairCost } from '../lib/faultText';
import { CheckCircle2, Send, ShieldCheck, Train } from 'lucide-react';

const IRCTC_TEAMS = [
  'IRCTC Central Scheduling Team',
  'IRCTC Western Zone Operations',
  'IRCTC Northern Zone Operations',
  'IRCTC Eastern Zone Operations',
  'IRCTC Southern Zone Operations',
];

export default function SchedulesPanel({ user, config, requests = [], schedules = [], onRefresh }) {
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

  /**
   * The Board only decides *that* a cleared locomotive goes back into service;
   * the train number, route and timing are the IRCTC team's call. So the
   * handover carries a proposal built from the ticket, and the Board sees one
   * button instead of a form.
   */
  function buildDispatch(ticket) {
    return {
      irctcTeam: IRCTC_TEAMS[0],
      trainNumber: `12${Math.floor(100 + (ticket.nodeId?.charCodeAt(5) || 1) * 7)}`,
      trainName: 'LocoPulse Express',
      originStation: ticket.workshopDepot?.split(' ')[0] || 'Origin',
      destinationStation: 'New Delhi',
      departureTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
      priority: 'EXPRESS',
      remarks: `Maintenance completed at ${ticket.workshopDepot} & supervisor cleared — forward to IRCTC team`,
    };
  }

  async function handleSendToIrctc(ticket) {
    setBusyId(ticket._id);
    setError('');
    setFeedback('');
    try {
      const payload = buildDispatch(ticket);
      await api.scheduleTrain(ticket._id, payload);
      setFeedback(
        `${ticket.locomotiveName} (${ticket.ticketCode}) released from ${ticket.workshopDepot} and sent to ${payload.irctcTeam}.`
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
              Only supervisor-cleared locomotives appear here.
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
                      <div style={{ fontSize: '0.85rem', color: 'var(--navy)', marginTop: 6 }}>
                        Currently standing at: <strong>{ticket.workshopDepot}</strong>
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
                        Cleared by: <strong>{ticket.supervisorId?.name || 'State Supervisor'}</strong>
                      </div>
                      {ticket.repairReport?.actionTaken && (
                        <div style={{ fontSize: '0.8rem', color: '#166534', marginTop: 6 }}>
                          <strong>Repair Summary:</strong> {ticket.repairReport.rootCause} →{' '}
                          {ticket.repairReport.actionTaken} (Parts: {ticket.repairReport.partsReplaced || 'None'} ·
                          Cost: {formatRepairCost(ticket.repairReport.repairCost)})
                        </div>
                      )}
                    </div>
                  </div>

                  {user.role === 'RAILWAY_BOARD' ? (
                    <div
                      style={{
                        marginTop: 14,
                        paddingTop: 14,
                        borderTop: '1px solid #bbf7d0',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                        Release this locomotive from {ticket.workshopDepot} and hand it to the IRCTC
                        scheduling team.
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyId === ticket._id}
                        onClick={() => handleSendToIrctc(ticket)}
                      >
                        <Send size={14} /> {busyId === ticket._id ? 'Sending...' : 'Send to IRCTC Team'}
                      </button>
                    </div>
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
