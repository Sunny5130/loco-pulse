import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { cleanFaultSummary, formatRepairCost } from '../lib/faultText';
import { defaultScheduleForm } from '../lib/trainRoutes';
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

// The Depot AMS only owns the middle of the request's life, so their rail starts
// when the Supervisor hands the request over and ends when it is sent back and
// closed. `covers` lets one stage stand for more than one ticket status.
const AMS_TRACKING_STAGES = [
  {
    key: 'ASSIGNED_TO_AMS',
    short: 'Request Received',
    label: 'Received from Supervisor',
    covers: ['ASSIGNED_TO_AMS'],
  },
  {
    key: 'ASSIGNED_TO_ENGINEER',
    short: 'Engineer Assigned',
    label: 'Assigned to Maintenance Engineer',
    covers: ['ASSIGNED_TO_ENGINEER'],
  },
  {
    key: 'REPAIR_COMPLETED',
    short: 'Repair Done',
    label: 'Repair Completed by Engineer',
    covers: ['IN_REPAIR', 'REPAIR_COMPLETED'],
  },
  {
    key: 'AMS_APPROVED',
    short: 'Sent to Supervisor',
    label: 'Forwarded to Maintenance Supervisor',
    covers: ['AMS_APPROVED'],
  },
  {
    key: 'SUPERVISOR_ACCEPTED',
    short: 'Request Closed',
    label: 'Request Closed by Supervisor',
    covers: ['SUPERVISOR_ACCEPTED', 'SCHEDULED'],
  },
];

function stageCovers(stage) {
  return stage.covers || [stage.key];
}

function formatShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getCustodyHint(ticket, isAmsView = false) {
  // For the Depot AMS the request is over once the Supervisor takes it back.
  if (isAmsView && ['SUPERVISOR_ACCEPTED', 'SCHEDULED'].includes(ticket.status)) {
    return `Request finished — approved by your depot and closed by the ${ticket.state} Maintenance Supervisor.`;
  }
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
  // Splits the tracked list itself into work still running vs work finished
  const [listFilter, setListFilter] = useState('ACTIVE'); // 'ACTIVE' | 'CLOSED'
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

  // The Depot AMS tracks a shorter slice of the request: it reaches them from
  // the Supervisor and is finished once the Supervisor takes it back.
  const isAmsView = user.role === 'ASSISTANT_SUPERVISOR';
  const closedStatuses = isAmsView ? ['SUPERVISOR_ACCEPTED', 'SCHEDULED'] : ['SCHEDULED'];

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
      if (viewFilter === 'COMPLETED' && !closedStatuses.includes(t.status)) return false;
      if (q) {
        const hay = `${t.ticketCode} ${t.nodeId} ${t.locomotiveName} ${t.workshopDepot} ${t.subsystem} ${t.state}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, viewFilter, searchQuery, user]);

  // Work still moving through the workflow, and work that has finished its
  // journey for this role — the two halves of the tracked list.
  const activeRequests = useMemo(
    () => filteredRequests.filter((t) => !closedStatuses.includes(t.status)),
    [filteredRequests, isAmsView]
  );
  const closedRequests = useMemo(
    () => filteredRequests.filter((t) => closedStatuses.includes(t.status)),
    [filteredRequests, isAmsView]
  );
  const listRequests = listFilter === 'CLOSED' ? closedRequests : activeRequests;

  // Keep a valid ticket selected; if actionable queue is empty on initial load, auto-fallback to ALL
  useEffect(() => {
    if (viewFilter === 'ACTIONABLE' && actionableCount === 0 && requests.length > 0 && !selectedTicketId) {
      setViewFilter('ALL');
    }
  }, [actionableCount, requests.length, viewFilter, selectedTicketId]);

  // Never strand the user on an empty half when the other one has tickets
  useEffect(() => {
    if (listFilter === 'ACTIVE' && activeRequests.length === 0 && closedRequests.length > 0) {
      setListFilter('CLOSED');
    } else if (listFilter === 'CLOSED' && closedRequests.length === 0 && activeRequests.length > 0) {
      setListFilter('ACTIVE');
    }
  }, [listFilter, activeRequests.length, closedRequests.length]);

  useEffect(() => {
    if (listRequests.length === 0) {
      setSelectedTicketId(null);
      return;
    }
    if (!listRequests.some((t) => t._id === selectedTicketId)) {
      setSelectedTicketId(listRequests[0]._id);
    }
  }, [listRequests, selectedTicketId]);

  const activeTicket =
    listRequests.find((t) => t._id === selectedTicketId) || listRequests[0] || null;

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

  // Build detail values for activeTicket. The custody strip always reasons on
  // the full 9-stage lifecycle; only the rail is shortened for the Depot AMS.
  const currentStepIdx = activeTicket
    ? TRACKING_STAGES.findIndex((s) => s.key === activeTicket.status)
    : -1;

  const railStages = isAmsView ? AMS_TRACKING_STAGES : TRACKING_STAGES;
  const railStepIdx = activeTicket
    ? railStages.findIndex((s) => stageCovers(s).includes(activeTicket.status))
    : -1;
  const isTicketClosed = activeTicket ? closedStatuses.includes(activeTicket.status) : false;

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

  const blankRepairForm = { rootCause: '', actionTaken: '', partsReplaced: '', repairCost: '' };
  const repairForm = activeTicket
    ? repairFormByTicket[activeTicket._id] || blankRepairForm
    : blankRepairForm;

  const schedForm = activeTicket
    ? scheduleFormByTicket[activeTicket._id] || defaultScheduleForm(activeTicket)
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
            {isAmsView ? 'Finished' : 'Scheduled'} (
            {requests.filter((r) => closedStatuses.includes(r.status)).length})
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
            <div className="tracker-list-head">
              <div className="tracker-list-title">
                Tracked Locomotives ({listRequests.length})
              </div>
              <div className="tracker-seg" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={listFilter === 'ACTIVE'}
                  className={`tracker-seg-btn ${listFilter === 'ACTIVE' ? 'active' : ''}`}
                  onClick={() => setListFilter('ACTIVE')}
                >
                  Active ({activeRequests.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={listFilter === 'CLOSED'}
                  className={`tracker-seg-btn ${listFilter === 'CLOSED' ? 'active' : ''}`}
                  onClick={() => setListFilter('CLOSED')}
                >
                  Closed ({closedRequests.length})
                </button>
              </div>
            </div>
            <div className="tracker-list-scroll">
              {listRequests.length === 0 && (
                <div className="tracker-list-empty">
                  {listFilter === 'CLOSED'
                    ? 'Nothing finished in this view yet.'
                    : 'No locomotives are currently in progress.'}
                </div>
              )}
              {listRequests.map((ticket) => {
                const isSelected = activeTicket?._id === ticket._id;
                const stepIdx = railStages.findIndex((s) => stageCovers(s).includes(ticket.status));
                const pct = Math.max(10, Math.round(((stepIdx + 1) / railStages.length) * 100));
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
                          {railStages[stepIdx]?.short || ticket.status.replace(/_/g, ' ')}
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
                              closedStatuses.includes(ticket.status)
                                ? '#16a34a'
                                : ticket.severity === 'CRITICAL'
                                ? 'var(--red)'
                                : 'var(--navy)',
                          }}
                        />
                      </div>
                      <span className="mono" style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>
                        {stepIdx + 1}/{railStages.length}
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
                  <div>Opened: {new Date(activeTicket.createdAt).toLocaleString()}</div>
                  <div>Last Update: {new Date(activeTicket.updatedAt).toLocaleString()}</div>
                </div>
              </div>

              {/* Connected Horizontal Tracking Rail (shortened for the Depot AMS) */}
              <div className="tracker-rail-wrap">
                <div className="tracker-rail">
                  {railStages.map((stage, idx) => {
                    const isDone = idx < railStepIdx || (idx === railStepIdx && isTicketClosed);
                    const isCurrent = idx === railStepIdx && !isTicketClosed;
                    const ts =
                      stageTimeMap.get(stage.key) ||
                      stageCovers(stage)
                        .map((k) => stageTimeMap.get(k))
                        .find(Boolean);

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
                    {cleanFaultSummary(activeTicket.faultSummary)}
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

                  {/* What the AWS rule engine says about this fault */}
                  {(activeTicket.possibleCauses?.length > 0 || activeTicket.maintenanceRecommendation) && (
                    <div style={{ marginTop: 8, fontSize: '0.8rem', color: 'var(--text-dim)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {activeTicket.possibleCauses?.length > 0 && (
                        <div>
                          <strong>Possible causes:</strong> {activeTicket.possibleCauses.join(', ')}
                        </div>
                      )}
                      {activeTicket.maintenanceRecommendation && (
                        <div>
                          <strong>Recommended check:</strong> {activeTicket.maintenanceRecommendation}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Engineer Repair Report (once logged) */}
                {activeTicket.repairReport?.actionTaken && (
                  <div style={{ padding: 12, borderRadius: 9, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.82rem', color: '#166534', marginBottom: 4 }}>
                      Verified Engineer Repair Report
                    </div>
                    <div className="grid-2" style={{ gap: 8, fontSize: '0.8rem' }}>
                      <div><strong>Root Cause:</strong> {activeTicket.repairReport.rootCause}</div>
                      <div><strong>Action Taken:</strong> {activeTicket.repairReport.actionTaken}</div>
                      <div><strong>Parts Replaced:</strong> {activeTicket.repairReport.partsReplaced || 'None'}</div>
                      <div><strong>Repair Cost:</strong> {formatRepairCost(activeTicket.repairReport.repairCost)}</div>
                    </div>
                  </div>
                )}

                {/* Role Action Panel OR Live Custody Banner */}
                <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)', background: isActionableForMe(activeTicket) ? '#f8fbff' : '#f8fafc' }}>
                  {!isActionableForMe(activeTicket) && (
                    <div style={{ fontSize: '0.83rem', color: 'var(--navy)', fontWeight: 600 }}>
                      Current Status:{' '}
                      <span style={{ fontWeight: 500, color: 'var(--muted)' }}>
                        {getCustodyHint(activeTicket, isAmsView)}
                      </span>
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
                        <div className="grid-2" style={{ gap: 8 }}>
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
                            placeholder="Action taken — what maintenance was done"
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
                            placeholder="Parts replaced (e.g. 2x brake pads, oil seal)"
                            value={repairForm.partsReplaced}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [activeTicket._id]: { ...repairForm, partsReplaced: e.target.value },
                              })
                            }
                          />
                          <input
                            className="form-control"
                            type="number"
                            min="0"
                            step="1"
                            placeholder="Repair cost (₹)"
                            value={repairForm.repairCost}
                            onChange={(e) =>
                              setRepairFormByTicket({
                                ...repairFormByTicket,
                                [activeTicket._id]: { ...repairForm, repairCost: e.target.value },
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
                          className="form-control"
                          placeholder="Via (optional)"
                          value={schedForm.viaStations || ''}
                          onChange={(e) =>
                            setScheduleFormByTicket({
                              ...scheduleFormByTicket,
                              [activeTicket._id]: { ...schedForm, viaStations: e.target.value },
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
