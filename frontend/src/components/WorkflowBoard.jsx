import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  MapPin,
  Search,
  Send,
  Train,
  UserCheck,
  Wrench,
} from 'lucide-react';

const TRACKING_STAGES = [
  { key: 'DETECTED', short: 'Detected', label: 'Issue Detected' },
  { key: 'RESERVED_BY_SUPERVISOR', short: 'Reserved', label: 'Supervisor Reserved' },
  { key: 'ASSIGNED_TO_AMS', short: 'At Depot AMS', label: 'Dispatched to AMS' },
  { key: 'ASSIGNED_TO_ENGINEER', short: 'Eng. Assigned', label: 'Engineer Assigned' },
  { key: 'IN_REPAIR', short: 'In Repair', label: 'Repair In Progress' },
  { key: 'REPAIR_COMPLETED', short: 'Repair Logged', label: 'Repair Submitted' },
  { key: 'AMS_APPROVED', short: 'AMS Approved', label: 'AMS Verified' },
  { key: 'SUPERVISOR_ACCEPTED', short: 'Sup. Accepted', label: 'Supervisor Cleared' },
  { key: 'SCHEDULED', short: 'Sent to IRCTC', label: 'Sent for Scheduling' },
];

function formatShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getCustodyHint(ticket) {
  switch (ticket.status) {
    case 'DETECTED':
      return `Waiting on ${ticket.state} Maintenance Supervisor to reserve and dispatch to a depot.`;
    case 'RESERVED_BY_SUPERVISOR':
      return `Reserved by ${ticket.supervisorId?.name || 'State Supervisor'}. Ready to dispatch to Depot AMS.`;
    case 'ASSIGNED_TO_AMS':
      return `With ${ticket.assistantSupervisorId?.name || 'Depot AMS'} at ${ticket.workshopDepot} for engineer assignment.`;
    case 'ASSIGNED_TO_ENGINEER':
      return `Assigned to ${ticket.engineerId?.name || 'Specialty Engineer'}. Waiting to start repair work.`;
    case 'IN_REPAIR':
      return `${ticket.engineerId?.name || 'Engineer'} is actively repairing the subsystem at ${ticket.workshopDepot}.`;
    case 'REPAIR_COMPLETED':
      return `Repair report submitted. Waiting on ${ticket.assistantSupervisorId?.name || 'Depot AMS'} to inspect and approve.`;
    case 'AMS_APPROVED':
      return `Approved by Depot AMS. Waiting on ${ticket.state} Maintenance Supervisor for final clearance.`;
    case 'SUPERVISOR_ACCEPTED':
      return `Maintenance completed & cleared by State Supervisor. Ready for Railway Board to send to IRCTC Team.`;
    case 'SCHEDULED':
      return `Completed — Sent to ${ticket.trainScheduleId?.irctcTeam || 'IRCTC Team'} for scheduling (Train ${ticket.trainScheduleId?.trainNumber || ''}).`;
    default:
      return '';
  }
}

export default function WorkflowBoard({ user, config, requests, onRefresh }) {
  const [viewFilter, setViewFilter] = useState('ACTIONABLE'); // 'ACTIONABLE' | 'ALL' | 'COMPLETED'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState(null);

  const [amsList, setAmsList] = useState([]);
  const [engineersList, setEngineersList] = useState([]);
  const [selectedAmsByTicket, setSelectedAmsByTicket] = useState({});
  const [selectedEngByTicket, setSelectedEngByTicket] = useState({});
  const [repairFormByTicket, setRepairFormByTicket] = useState({});
  const [scheduleFormByTicket, setScheduleFormByTicket] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user.role === 'MAINTENANCE_SUPERVISOR') {
      api
        .getPersonnelWithStats({ role: 'ASSISTANT_SUPERVISOR', state: user.state })
        .then((res) => setAmsList(res.users || []))
        .catch(() => {});
    }
    if (user.role === 'ASSISTANT_SUPERVISOR') {
      api
        .getPersonnelWithStats({ role: 'MAINTENANCE_ENGINEER', state: user.state, depot: user.depot })
        .then((res) => setEngineersList(res.users || []))
        .catch(() => {});
    }
  }, [user, requests]);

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

  const actionableCount = useMemo(
    () => requests.filter(isActionableForMe).length,
    [requests, user]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((t) => {
      if (viewFilter === 'ACTIONABLE' && !isActionableForMe(t)) return false;
      if (viewFilter === 'COMPLETED' && t.status !== 'SCHEDULED') return false;
      if (q) {
        const hay = `${t.ticketCode} ${t.nodeId} ${t.locomotiveName} ${t.workshopDepot} ${t.subsystem} ${t.state}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, viewFilter, searchQuery, user]);

  // Keep a valid ticket selected; if actionable queue is empty on initial load, auto-fallback to ALL
  useEffect(() => {
    if (viewFilter === 'ACTIONABLE' && actionableCount === 0 && requests.length > 0 && !selectedTicketId) {
      setViewFilter('ALL');
    }
  }, [actionableCount, requests.length, viewFilter, selectedTicketId]);

  useEffect(() => {
    if (filteredRequests.length === 0) {
      setSelectedTicketId(null);
      return;
    }
    if (!filteredRequests.some((t) => t._id === selectedTicketId)) {
      setSelectedTicketId(filteredRequests[0]._id);
    }
  }, [filteredRequests, selectedTicketId]);

  const activeTicket =
    filteredRequests.find((t) => t._id === selectedTicketId) || filteredRequests[0] || null;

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

  const register = config?.parameterRegister || {};

  // Build detail values for activeTicket
  const currentStepIdx = activeTicket
    ? TRACKING_STAGES.findIndex((s) => s.key === activeTicket.status)
    : -1;

  const stageTimeMap = useMemo(() => {
    const map = new Map();
    if (!activeTicket?.history) return map;
    for (const h of activeTicket.history) {
      map.set(h.status, h.timestamp);
    }
    return map;
  }, [activeTicket]);

  const matchingAms = activeTicket
    ? selectedAmsByTicket[activeTicket._id] ||
      amsList.find((a) => a.depot === activeTicket.workshopDepot)?._id ||
      amsList[0]?._id ||
      ''
    : '';
  const selectedAmsObj = amsList.find((a) => a._id === matchingAms);

  const matchingEngineers = activeTicket
    ? engineersList.filter((e) => e.specialty === activeTicket.requiredSpecialty)
    : [];
  const selectedEng = activeTicket
    ? selectedEngByTicket[activeTicket._id] || matchingEngineers[0]?._id || ''
    : '';

  const repairForm = activeTicket
    ? repairFormByTicket[activeTicket._id] || {
        rootCause: '',
        actionTaken: '',
        partsReplaced: '',
      }
    : { rootCause: '', actionTaken: '', partsReplaced: '' };

  const schedForm = activeTicket
    ? scheduleFormByTicket[activeTicket._id] || {
        trainNumber: `12${Math.floor(100 + (activeTicket.nodeId?.charCodeAt(5) || 1) * 7)}`,
        trainName: 'LocoPulse Express',
        originStation: activeTicket.workshopDepot?.split(' ')[0] || 'Origin',
        destinationStation: 'New Delhi',
        departureTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
        priority: 'EXPRESS',
        remarks: 'Post-maintenance verified clearance',
      }
    : {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top Tracking Toolbar */}
      <div className="tracker-toolbar animate-in">
        <div>
          <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: '1.08rem' }}>
            Maintenance Tracking &amp; Dispatch Console
          </h3>
          <div style={{ fontSize: '0.79rem', color: 'var(--muted)', marginTop: 2 }}>
            {config?.roleLabels?.[user.role]}
            {user.state ? ` • ${user.state} (${user.zoneCode})` : ' • National Jurisdiction'}
            {user.depot ? ` • ${user.depot}` : ''}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={14}
              color="var(--muted)"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              className="form-control"
              style={{ width: 200, padding: '6px 10px 6px 30px', fontSize: '0.8rem' }}
              placeholder="Track ID, train, depot..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <button
            type="button"
            className={`btn btn-sm ${viewFilter === 'ACTIONABLE' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewFilter('ACTIONABLE')}
          >
            My Queue ({actionableCount})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewFilter === 'ALL' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewFilter('ALL')}
          >
            All Tracked ({requests.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewFilter === 'COMPLETED' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewFilter('COMPLETED')}
          >
            Scheduled ({requests.filter((r) => r.status === 'SCHEDULED').length})
          </button>
        </div>
      </div>

      {error && <div className="alert-banner alert-error">{error}</div>}

      {filteredRequests.length === 0 ? (
        <div className="card animate-in" style={{ textAlign: 'center', padding: 42, color: 'var(--muted)' }}>
          <div style={{ fontWeight: 700, color: 'var(--navy)', marginBottom: 6 }}>
            No maintenance tickets in this view
          </div>
          <div style={{ fontSize: '0.84rem' }}>
            Switch to <strong>All Tracked</strong> to inspect historical or in-progress locomotives across your jurisdiction.
          </div>
        </div>
      ) : (
        <div className="tracker-split animate-in">
          {/* Left Panel: Tracked Requests Queue */}
          <div className="tracker-list">
            <div
              style={{
                padding: '10px 14px',
                borderBottom: '1px solid var(--border)',
                background: '#f8fafc',
                fontSize: '0.75rem',
                fontWeight: 700,
                color: 'var(--muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              Tracked Locomotives ({filteredRequests.length})
            </div>
            <div className="tracker-list-scroll">
              {filteredRequests.map((ticket) => {
                const isSelected = activeTicket?._id === ticket._id;
                const stepIdx = TRACKING_STAGES.findIndex((s) => s.key === ticket.status);
                const pct = Math.max(10, Math.round(((stepIdx + 1) / TRACKING_STAGES.length) * 100));
                const needsMe = isActionableForMe(ticket);

                return (
                  <button
                    key={ticket._id}
                    type="button"
                    className={`tracker-item sev-${ticket.severity} ${isSelected ? 'active' : ''}`}
                    onClick={() => setSelectedTicketId(ticket._id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                      <span className="mono" style={{ fontWeight: 800, fontSize: '0.84rem', color: 'var(--navy)' }}>
                        {ticket.ticketCode}
                      </span>
                      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                        {needsMe && (
                          <span className="status-badge status-CRITICAL" style={{ fontSize: '0.64rem', padding: '1px 6px' }}>
                            Action
                          </span>
                        )}
                        <span className={`status-badge status-${ticket.status}`} style={{ fontSize: '0.64rem', padding: '1px 7px' }}>
                          {TRACKING_STAGES[stepIdx]?.short || ticket.status}
                        </span>
                      </div>
                    </div>

                    <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--text)' }}>
                      {ticket.nodeId} — {register[ticket.subsystem]?.label || ticket.subsystem}
                    </div>

                    <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                      {ticket.workshopDepot} • {ticket.state}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', marginTop: 2 }}>
                      <div className="progress-bar-track" style={{ height: 5, flex: 1 }}>
                        <div
                          className="progress-bar-fill"
                          style={{
                            width: `${pct}%`,
                            background:
                              ticket.status === 'SCHEDULED'
                                ? '#16a34a'
                                : ticket.severity === 'CRITICAL'
                                ? 'var(--red)'
                                : 'var(--navy)',
                          }}
                        />
                      </div>
                      <span className="mono" style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>
                        {stepIdx + 1}/9
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Panel: Live Tracking Console */}
          {activeTicket && (
            <div key={activeTicket._id} className="tracker-detail animate-in">
              {/* Console Header */}
              <div className="tracker-detail-head">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--navy)' }}>
                      {activeTicket.ticketCode}
                    </span>
                    <span className={`status-badge status-${activeTicket.severity}`}>{activeTicket.severity}</span>
                    <span className={`status-badge status-${activeTicket.status}`}>
                      {activeTicket.status.replace(/_/g, ' ')}
                    </span>
                    <span className="status-badge status-INFO">
                      {config?.specialtyLabels?.[activeTicket.requiredSpecialty] || activeTicket.requiredSpecialty}
                    </span>
                  </div>

                  <h3 style={{ margin: '7px 0 4px', fontSize: '1.12rem', color: 'var(--text)' }}>
                    {activeTicket.locomotiveName} — {register[activeTicket.subsystem]?.label || activeTicket.subsystem}
                  </h3>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.8rem', color: 'var(--muted)' }}>
                    <MapPin size={14} />
                    <span>
                      <strong>{activeTicket.trainLocation}</strong> <ArrowRight size={12} style={{ verticalAlign: 'middle' }} />{' '}
                      <strong>{activeTicket.workshopDepot}</strong> ({activeTicket.state} • {activeTicket.zoneCode})
                    </span>
                  </div>
                </div>

                <div style={{ textAlign: 'right', fontSize: '0.76rem', color: 'var(--muted)' }}>
                  <div>Source: <strong>{activeTicket.source === 'PHYSICAL_ESP32' ? 'Physical ESP32' : 'Simulated Node'}</strong></div>
                  <div>Opened: {new Date(activeTicket.createdAt).toLocaleString()}</div>
                  <div>Last Update: {new Date(activeTicket.updatedAt).toLocaleString()}</div>
                </div>
              </div>

              {/* Connected 9-Stage Horizontal Tracking Rail */}
              <div className="tracker-rail-wrap">
                <div className="tracker-rail">
                  {TRACKING_STAGES.map((stage, idx) => {
                    const isDone = idx < currentStepIdx || (idx === currentStepIdx && activeTicket.status === 'SCHEDULED');
                    const isCurrent = idx === currentStepIdx && activeTicket.status !== 'SCHEDULED';
                    const ts = stageTimeMap.get(stage.key);

                    return (
                      <div
                        key={stage.key}
                        className={`tracker-node ${isDone ? 'done' : isCurrent ? 'current' : ''}`}
                      >
                        <div className="tracker-dot">
                          {isDone ? <Check size={14} strokeWidth={3} /> : idx + 1}
                        </div>
                        <div className="tracker-node-title">{stage.short}</div>
                        <div className="tracker-node-time mono">
                          {ts ? formatShortTime(ts) : isCurrent ? 'Active' : '—'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 4-Tier Chain of Custody */}
              <div className="custody-strip">
                <div
                  className={`custody-box ${
                    ['DETECTED', 'RESERVED_BY_SUPERVISOR', 'AMS_APPROVED'].includes(activeTicket.status)
                      ? 'active'
                      : currentStepIdx >= 2
                      ? 'done'
                      : ''
                  }`}
                >
                  <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>
                    1. State Supervisor
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem', marginTop: 2, color: 'var(--navy)' }}>
                    {activeTicket.supervisorId?.name || `${activeTicket.state} Supervisor`}
                  </div>
                </div>

                <div
                  className={`custody-box ${
                    ['ASSIGNED_TO_AMS', 'REPAIR_COMPLETED'].includes(activeTicket.status)
                      ? 'active'
                      : currentStepIdx >= 6
                      ? 'done'
                      : ''
                  }`}
                >
                  <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>
                    2. Depot AMS
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem', marginTop: 2, color: 'var(--navy)' }}>
                    {activeTicket.assistantSupervisorId?.name || 'Awaiting Dispatch'}
                  </div>
                </div>

                <div
                  className={`custody-box ${
                    ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(activeTicket.status)
                      ? 'active'
                      : currentStepIdx >= 5
                      ? 'done'
                      : ''
                  }`}
                >
                  <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>
                    3. Specialty Engineer
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem', marginTop: 2, color: 'var(--navy)' }}>
                    {activeTicket.engineerId?.name || 'Awaiting Assignment'}
                  </div>
                </div>

                <div
                  className={`custody-box ${
                    activeTicket.status === 'SUPERVISOR_ACCEPTED'
                      ? 'active'
                      : activeTicket.status === 'SCHEDULED'
                      ? 'done'
                      : ''
                  }`}
                >
                  <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>
                    4. Railway Board
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem', marginTop: 2, color: 'var(--navy)' }}>
                    {activeTicket.trainScheduleId?.trainNumber
                      ? `Train ${activeTicket.trainScheduleId.trainNumber}`
                      : activeTicket.status === 'SUPERVISOR_ACCEPTED'
                      ? 'Ready to Schedule'
                      : 'Pending Clearance'}
                  </div>
                </div>
              </div>

              {/* Body: Diagnostics + Role Action + Vertical Tracking Timeline */}
              <div style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* Diagnostics & Trigger Snapshot */}
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--navy)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertTriangle size={14} color={activeTicket.severity === 'CRITICAL' ? 'var(--red)' : 'var(--amber)'} />
                    Detected Fault &amp; Trigger Snapshot
                  </div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text)', background: '#f8fafc', padding: '10px 12px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                    {activeTicket.faultSummary}
                  </div>

                  {activeTicket.triggerReadings && Object.keys(activeTicket.triggerReadings).length > 0 && (
                    <div className="sensor-mini-grid">
                      {Object.entries(activeTicket.triggerReadings).map(([key, val]) => {
                        const paramDef = register[activeTicket.subsystem]?.parameters?.find((p) => p.key === key);
                        return (
                          <div key={key} className="sensor-mini-cell">
                            <div className="sensor-mini-label">{paramDef?.label || key.replace(/_/g, ' ')}</div>
                            <div className="sensor-mini-val mono">
                              {val} {paramDef?.unit || ''}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Engineer Repair Report (once logged) */}
                {activeTicket.repairReport?.actionTaken && (
                  <div style={{ padding: 12, borderRadius: 9, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.82rem', color: '#166534', marginBottom: 4 }}>
                      Verified Engineer Repair Report
                    </div>
                    <div className="grid-3" style={{ gap: 8, fontSize: '0.8rem' }}>
                      <div><strong>Root Cause:</strong> {activeTicket.repairReport.rootCause}</div>
                      <div><strong>Action Taken:</strong> {activeTicket.repairReport.actionTaken}</div>
                      <div><strong>Parts Replaced:</strong> {activeTicket.repairReport.partsReplaced || 'None'}</div>
                    </div>
                  </div>
                )}

                {/* Role Action Panel OR Live Custody Banner */}
                <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)', background: isActionableForMe(activeTicket) ? '#f8fbff' : '#f8fafc' }}>
                  {!isActionableForMe(activeTicket) && (
                    <div style={{ fontSize: '0.83rem', color: 'var(--navy)', fontWeight: 600 }}>
                      Current Status: <span style={{ fontWeight: 500, color: 'var(--muted)' }}>{getCustodyHint(activeTicket)}</span>
                    </div>
                  )}

                  {user.role === 'MAINTENANCE_SUPERVISOR' && activeTicket.state === user.state && isActionableForMe(activeTicket) && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--navy)' }}>
                        Supervisor Action Required
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        {activeTicket.status === 'DETECTED' && (
                          <button
                            type="button"
                            className="btn btn-warning btn-sm"
                            disabled={busyId === activeTicket._id}
                            onClick={() => runAction(activeTicket._id, () => api.reserveRequest(activeTicket._id))}
                          >
                            <Clock size={14} /> Reserve Request
                          </button>
                        )}

                        {(activeTicket.status === 'RESERVED_BY_SUPERVISOR' || activeTicket.status === 'DETECTED') && (
                          <>
                            <select
                              className="form-control"
                              style={{ width: 'auto', minWidth: 300, padding: '6px 10px', fontSize: '0.82rem' }}
                              value={matchingAms}
                              onChange={(e) =>
                                setSelectedAmsByTicket({ ...selectedAmsByTicket, [activeTicket._id]: e.target.value })
                              }
                            >
                              {amsList.map((a) => (
                                <option key={a._id} value={a._id}>
                                  {a.name} — {a.depot} ({a.depotStats?.trainsAtDepotCount ?? 0} trains at depot)
                                  {a.depot === activeTicket.workshopDepot ? ' ★ Nearest' : ''}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyId === activeTicket._id || !matchingAms}
                              onClick={() =>
                                runAction(activeTicket._id, () =>
                                  api.dispatchToAms(activeTicket._id, {
                                    assistantSupervisorId: matchingAms,
                                    workshopDepot: selectedAmsObj?.depot,
                                  })
                                )
                              }
                            >
                              <Send size={14} /> Dispatch to Depot AMS
                            </button>
                          </>
                        )}

                        {activeTicket.status === 'AMS_APPROVED' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              disabled={busyId === activeTicket._id}
                              onClick={() =>
                                runAction(activeTicket._id, () => api.supervisorAccept(activeTicket._id, { accepted: true }))
                              }
                            >
                              <CheckCircle2 size={14} /> Accept &amp; Send to Railway Board
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              disabled={busyId === activeTicket._id}
                              onClick={() =>
                                runAction(activeTicket._id, () => api.supervisorAccept(activeTicket._id, { accepted: false }))
                              }
                            >
                              Return to AMS
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {user.role === 'ASSISTANT_SUPERVISOR' && activeTicket.workshopDepot === user.depot && isActionableForMe(activeTicket) && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--navy)' }}>
                        Depot AMS Action Required
                      </div>
                      {activeTicket.status === 'ASSIGNED_TO_AMS' && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                          {matchingEngineers.length === 0 ? (
                            <span style={{ fontSize: '0.8rem', color: 'var(--red)' }}>
                              No {config?.specialtyLabels?.[activeTicket.requiredSpecialty]} registered at {user.depot}.
                            </span>
                          ) : (
                            <>
                              <select
                                className="form-control"
                                style={{ width: 'auto', minWidth: 280, padding: '6px 10px', fontSize: '0.82rem' }}
                                value={selectedEng}
                                onChange={(e) =>
                                  setSelectedEngByTicket({ ...selectedEngByTicket, [activeTicket._id]: e.target.value })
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
                                disabled={busyId === activeTicket._id || !selectedEng}
                                onClick={() =>
                                  runAction(activeTicket._id, () =>
                                    api.assignEngineer(activeTicket._id, { engineerId: selectedEng })
                                  )
                                }
                              >
                                <UserCheck size={14} /> Assign to Specialty Engineer
                              </button>
                            </>
                          )}
                        </div>
                      )}

                      {activeTicket.status === 'REPAIR_COMPLETED' && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            disabled={busyId === activeTicket._id}
                            onClick={() =>
                              runAction(activeTicket._id, () => api.amsApprove(activeTicket._id, { approved: true }))
                            }
                          >
                            <ClipboardCheck size={14} /> Approve &amp; Send to State Supervisor
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyId === activeTicket._id}
                            onClick={() =>
                              runAction(activeTicket._id, () => api.amsApprove(activeTicket._id, { approved: false }))
                            }
                          >
                            Return to Engineer
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {user.role === 'MAINTENANCE_ENGINEER' && isActionableForMe(activeTicket) && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--navy)' }}>
                        Engineer Repair Workbench
                      </div>
                      {activeTicket.status === 'ASSIGNED_TO_ENGINEER' && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-warning btn-sm"
                            disabled={busyId === activeTicket._id}
                            onClick={() => runAction(activeTicket._id, () => api.startRepair(activeTicket._id))}
                          >
                            <Wrench size={14} /> Start Repair Work
                          </button>
                        </div>
                      )}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          runAction(activeTicket._id, () => api.completeRepair(activeTicket._id, repairForm));
                        }}
                      >
                        <div className="grid-3" style={{ gap: 8 }}>
                          <input
                            className="form-control"
                            required
                            placeholder="Root cause"
                            value={repairForm.rootCause}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [activeTicket._id]: { ...repairForm, rootCause: e.target.value },
                              })
                            }
                          />
                          <input
                            className="form-control"
                            required
                            placeholder="Action taken"
                            value={repairForm.actionTaken}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [activeTicket._id]: { ...repairForm, actionTaken: e.target.value },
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
                                [activeTicket._id]: { ...repairForm, partsReplaced: e.target.value },
                              })
                            }
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn btn-success btn-sm"
                          style={{ marginTop: 8 }}
                          disabled={busyId === activeTicket._id}
                        >
                          <CheckCircle2 size={14} /> Submit Completed Repair to AMS
                        </button>
                      </form>
                    </div>
                  )}

                  {user.role === 'RAILWAY_BOARD' && activeTicket.status === 'SUPERVISOR_ACCEPTED' && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        runAction(activeTicket._id, () => api.scheduleTrain(activeTicket._id, schedForm));
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--navy)', marginBottom: 8 }}>
                        Railway Board — Send Cleared Locomotive to IRCTC Scheduling Team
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
                              [activeTicket._id]: { ...schedForm, trainNumber: e.target.value },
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
                              [activeTicket._id]: { ...schedForm, trainName: e.target.value },
                            })
                          }
                        />
                        <select
                          className="form-control"
                          value={schedForm.priority}
                          onChange={(e) =>
                            setScheduleFormByTicket({
                              ...scheduleFormByTicket,
                              [activeTicket._id]: { ...schedForm, priority: e.target.value },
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
                              [activeTicket._id]: { ...schedForm, originStation: e.target.value },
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
                              [activeTicket._id]: { ...schedForm, destinationStation: e.target.value },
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
                              [activeTicket._id]: { ...schedForm, departureTime: e.target.value },
                            })
                          }
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-primary btn-sm"
                        style={{ marginTop: 8 }}
                        disabled={busyId === activeTicket._id}
                      >
                        <Train size={14} /> Send to IRCTC Team for Scheduling
                      </button>
                    </form>
                  )}
                </div>

                {/* Live Tracking Activity Log (Vertical Timeline) */}
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--navy)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Tracking Activity Log ({activeTicket.history?.length || 0} Events)
                  </div>
                  <div className="timeline-feed">
                    {[...(activeTicket.history || [])].reverse().map((h, idx) => (
                      <div key={idx} className={`timeline-entry ${idx === 0 ? 'latest' : ''}`}>
                        <div className="timeline-entry-dot" />
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                          <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--navy)' }}>
                            {h.status.replace(/_/g, ' ')}{' '}
                            <span style={{ fontWeight: 500, color: 'var(--muted)', fontSize: '0.76rem' }}>
                              • {h.actorName} ({h.actorRole})
                            </span>
                          </div>
                          <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                            {new Date(h.timestamp).toLocaleString()}
                          </div>
                        </div>
                        <div style={{ fontSize: '0.79rem', color: 'var(--text)', marginTop: 2 }}>
                          {h.note}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
