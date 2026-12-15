import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { cleanFaultSummary, formatDetectedAt, formatRepairCost } from '../lib/faultText';
import {
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  MessagesSquare,
  UserCheck,
  Wrench,
} from 'lucide-react';

const STATUS_LABELS = {
  ASSIGNED_TO_AMS: 'Awaiting Engineer Assignment',
  ASSIGNED_TO_ENGINEER: 'Assigned — Not Started',
  IN_REPAIR: 'Repair In Progress',
  REPAIR_COMPLETED: 'Awaiting Your Approval',
};

/**
 * Action-only work queue for Depot AMS and Maintenance Engineers.
 * Replaces the Railway-Board-level tracking console for these two roles:
 * no 9-step stepper, no fleet-wide tracked list — just the jobs they must act on.
 */
export default function DepotWorkQueue({ user, config, requests, onRefresh, onOpenChat }) {
  const isAms = user.role === 'ASSISTANT_SUPERVISOR';
  const isEng = user.role === 'MAINTENANCE_ENGINEER';

  const [engineersList, setEngineersList] = useState([]);
  const [selectedEngByTicket, setSelectedEngByTicket] = useState({});
  const [repairFormByTicket, setRepairFormByTicket] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [okMessage, setOkMessage] = useState('');

  useEffect(() => {
    if (!isAms || !user.state || !user.depot) return;
    api
      .getPersonnelWithStats({
        role: 'MAINTENANCE_ENGINEER',
        state: user.state,
        depot: user.depot,
      })
      .then((res) => setEngineersList(res.users || []))
      .catch(() => {});
  }, [isAms, user.state, user.depot, requests.length]);

  /** Tickets this user must personally act on right now. */
  const actionable = useMemo(() => {
    if (isAms) {
      return requests.filter(
        (t) =>
          t.workshopDepot === user.depot &&
          ['ASSIGNED_TO_AMS', 'REPAIR_COMPLETED'].includes(t.status)
      );
    }
    if (isEng) {
      return requests.filter((t) => {
        const assignedId = t.engineerId?._id || t.engineerId?.id || t.engineerId;
        return (
          String(assignedId) === String(user.id) &&
          ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(t.status)
        );
      });
    }
    return [];
  }, [requests, isAms, isEng, user.depot, user.id]);

  async function runAction(ticketId, fn, successText) {
    setBusyId(ticketId);
    setError('');
    setOkMessage('');
    try {
      await fn();
      setOkMessage(successText || 'Action completed.');
      onRefresh?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  function getRepairForm(ticketId) {
    return (
      repairFormByTicket[ticketId] || { rootCause: '', actionTaken: '', partsReplaced: '', repairCost: '' }
    );
  }

  function setRepairField(ticketId, field, value) {
    setRepairFormByTicket({
      ...repairFormByTicket,
      [ticketId]: { ...getRepairForm(ticketId), [field]: value },
    });
  }

  return (
    <div className="card animate-in stagger-5">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div>
          <h3
            style={{
              margin: '0 0 2px',
              fontSize: '1.05rem',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <ClipboardList size={19} />{' '}
            {isAms ? 'Depot Action Queue' : 'My Repair Workbench'} ({actionable.length})
          </h3>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
            {isAms
              ? `Jobs at ${user.depot} that need you to assign an engineer or approve a completed repair.`
              : 'Fault tickets assigned to you. Start the repair, then log the outcome for AMS approval.'}
          </div>
        </div>
      </div>

      {error && (
        <div className="alert-banner alert-error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      {okMessage && (
        <div className="alert-banner alert-success" style={{ marginBottom: 12 }}>
          {okMessage}
        </div>
      )}

      {actionable.length === 0 ? (
        <div
          style={{
            padding: 24,
            textAlign: 'center',
            color: 'var(--muted)',
            fontSize: '0.86rem',
            border: '1px dashed var(--border)',
            borderRadius: 10,
          }}
        >
          <CheckCircle2 size={22} style={{ color: 'var(--green)', marginBottom: 6 }} />
          <div>
            {isAms
              ? 'Nothing waiting on you. All depot jobs are assigned or already forwarded.'
              : 'No repair jobs assigned to you right now.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {actionable.map((ticket) => {
            const matchingEngineers = engineersList.filter(
              (e) => e.specialty === ticket.requiredSpecialty
            );
            const selectedEng =
              selectedEngByTicket[ticket._id] || matchingEngineers[0]?._id || '';
            const form = getRepairForm(ticket._id);
            const busy = busyId === ticket._id;

            return (
              <div key={ticket._id} className={`depot-job-card sev-${ticket.severity}`}>
                <div className="depot-job-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>
                        {ticket.ticketCode}
                      </span>
                      <span className={`status-badge status-${ticket.severity}`}>
                        {ticket.severity}
                      </span>
                      <span className="depot-job-status">
                        {STATUS_LABELS[ticket.status] || ticket.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', marginTop: 4 }}>
                      {ticket.nodeId} — {ticket.locomotiveName}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      {config?.parameterRegister?.[ticket.subsystem]?.label || ticket.subsystem} •{' '}
                      {ticket.workshopDepot}
                    </div>
                    {formatDetectedAt(ticket) && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 2 }}>
                        Fault Detected: <strong>{formatDetectedAt(ticket)}</strong>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => onOpenChat?.(ticket._id)}
                    title="Discuss this ticket"
                  >
                    <MessagesSquare size={14} /> Messages
                  </button>
                </div>

                <div className="depot-job-fault">{cleanFaultSummary(ticket.faultSummary)}</div>

                {/* ---- AMS: assign a specialty engineer ---- */}
                {isAms && ticket.status === 'ASSIGNED_TO_AMS' && (
                  <div className="depot-job-actions">
                    {matchingEngineers.length === 0 ? (
                      <span style={{ fontSize: '0.8rem', color: 'var(--red)' }}>
                        No {config?.specialtyLabels?.[ticket.requiredSpecialty]} registered at{' '}
                        {user.depot}.
                      </span>
                    ) : (
                      <>
                        <select
                          className="form-control"
                          style={{ width: 'auto', minWidth: 280, padding: '6px 10px', fontSize: '0.82rem' }}
                          value={selectedEng}
                          onChange={(e) =>
                            setSelectedEngByTicket({
                              ...selectedEngByTicket,
                              [ticket._id]: e.target.value,
                            })
                          }
                        >
                          {matchingEngineers.map((eng) => (
                            <option key={eng._id} value={eng._id}>
                              {eng.name} ({config?.specialtyLabels?.[eng.specialty]}) •{' '}
                              {eng.engineerStats?.activeJobsCount ?? 0} active,{' '}
                              {eng.engineerStats?.completedRepairsCount ?? 0} done
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy || !selectedEng}
                          onClick={() =>
                            runAction(
                              ticket._id,
                              () => api.assignEngineer(ticket._id, { engineerId: selectedEng }),
                              'Engineer assigned. A message was posted in the AMS ↔ Engineer channel.'
                            )
                          }
                        >
                          <UserCheck size={14} /> Assign to Specialty Engineer
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* ---- AMS: approve or return a completed repair ---- */}
                {isAms && ticket.status === 'REPAIR_COMPLETED' && (
                  <>
                    {ticket.repairReport?.rootCause && (
                      <div className="depot-job-report">
                        <div>
                          <strong>Root Cause:</strong> {ticket.repairReport.rootCause}
                        </div>
                        <div>
                          <strong>Action Taken:</strong> {ticket.repairReport.actionTaken}
                        </div>
                        <div>
                          <strong>Parts Replaced:</strong>{' '}
                          {ticket.repairReport.partsReplaced || 'None'}
                        </div>
                        <div>
                          <strong>Repair Cost:</strong> {formatRepairCost(ticket.repairReport.repairCost)}
                        </div>
                      </div>
                    )}
                    <div className="depot-job-actions">
                      <button
                        type="button"
                        className="btn btn-success btn-sm"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            ticket._id,
                            () => api.amsApprove(ticket._id, { approved: true }),
                            'Approved and forwarded to the State Maintenance Supervisor.'
                          )
                        }
                      >
                        <ClipboardCheck size={14} /> Approve &amp; Send to State Supervisor
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            ticket._id,
                            () => api.amsApprove(ticket._id, { approved: false }),
                            'Returned to the engineer for rework.'
                          )
                        }
                      >
                        Return to Engineer
                      </button>
                    </div>
                  </>
                )}

                {/* ---- Engineer: start repair ---- */}
                {isEng && ticket.status === 'ASSIGNED_TO_ENGINEER' && (
                  <div className="depot-job-actions">
                    <button
                      type="button"
                      className="btn btn-warning btn-sm"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          ticket._id,
                          () => api.startRepair(ticket._id),
                          'Repair started.'
                        )
                      }
                    >
                      <Wrench size={14} /> Start Repair Work
                    </button>
                  </div>
                )}

                {/* ---- Engineer: log the completed repair ---- */}
                {isEng && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      runAction(
                        ticket._id,
                        () => api.completeRepair(ticket._id, form),
                        'Repair submitted to the Depot AMS for approval.'
                      );
                    }}
                    style={{ marginTop: 10 }}
                  >
                    <div style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--navy)', marginBottom: 6 }}>
                      Log Completed Repair
                    </div>
                    <div className="grid-2" style={{ gap: 8 }}>
                      <input
                        className="form-control"
                        required
                        placeholder="Root cause"
                        value={form.rootCause}
                        onChange={(e) => setRepairField(ticket._id, 'rootCause', e.target.value)}
                      />
                      <input
                        className="form-control"
                        required
                        placeholder="Action taken — what maintenance was done"
                        value={form.actionTaken}
                        onChange={(e) => setRepairField(ticket._id, 'actionTaken', e.target.value)}
                      />
                      <input
                        className="form-control"
                        placeholder="Parts replaced (e.g. 2x brake pads, oil seal)"
                        value={form.partsReplaced}
                        onChange={(e) => setRepairField(ticket._id, 'partsReplaced', e.target.value)}
                      />
                      <input
                        className="form-control"
                        type="number"
                        min="0"
                        step="1"
                        placeholder="Repair cost (₹)"
                        value={form.repairCost}
                        onChange={(e) => setRepairField(ticket._id, 'repairCost', e.target.value)}
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-success btn-sm"
                      style={{ marginTop: 8 }}
                      disabled={busy}
                    >
                      <CheckCircle2 size={14} /> Submit Completed Repair to AMS
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
