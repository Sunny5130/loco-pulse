import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { cleanFaultSummary } from '../lib/faultText';
import DepotWorkQueue from './DepotWorkQueue';
import FleetOverviewList from './FleetOverviewList';
import LocoSchematic from './LocoSchematic';
import SubsystemGaugePanel from './SubsystemGaugePanel';
import {
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Cpu,
  HelpCircle,
  History,
  Train,
  Users,
  Wrench,
} from 'lucide-react';

function specialtyToSubsystem(specialty) {
  const map = {
    TRACTION_MOTOR: 'traction_motor',
    GEARBOX: 'gearbox',
    TRANSFORMER: 'transformer',
    COOLING_SYSTEM: 'cooling_system',
    BRAKING_SYSTEM: 'braking_system',
  };
  return map[specialty] || 'traction_motor';
}

export default function DepotAndEngineerHub({
  user,
  config,
  locomotives,
  requests,
  onNavigateTab,
  onSelectLocoForTelemetry,
  onRefresh,
  onOpenChat,
}) {
  const isAms = user.role === 'ASSISTANT_SUPERVISOR';
  const isEng = user.role === 'MAINTENANCE_ENGINEER';
  // 'dashboard' = depot/fleet hub, 'engineers' = the AMS engineer & repair-history page.
  const [view, setView] = useState('dashboard');

  const [depotEngineers, setDepotEngineers] = useState([]);
  const [expandedEngId, setExpandedEngId] = useState(null);
  // Filters for the depot engineers & repair history panel
  const [specialtyFilter, setSpecialtyFilter] = useState('ALL');
  const [historyFilter, setHistoryFilter] = useState('ALL');
  // When set, the hub drills down into one locomotive's diagnostics
  const [detailNodeId, setDetailNodeId] = useState(null);
  const [detailSubsystem, setDetailSubsystem] = useState(null);

  useEffect(() => {
    if (!user.state || !user.depot) return;
    api
      .getPersonnelWithStats({
        role: 'MAINTENANCE_ENGINEER',
        state: user.state,
        depot: user.depot,
      })
      .then((res) => setDepotEngineers(res.users || []))
      .catch(() => {});
  }, [user.state, user.depot, requests.length]);

  const register = config?.parameterRegister || {};
  const mySubsystemKey = specialtyToSubsystem(user.specialty);

  const depotTickets = useMemo(
    () => requests.filter((r) => r.workshopDepot === user.depot),
    [requests, user.depot]
  );

  const myEngineerTickets = useMemo(
    () =>
      requests.filter(
        (r) => String(r.engineerId?._id || r.engineerId?.id || r.engineerId) === String(user.id)
      ),
    [requests, user.id]
  );

  const detailLoco = useMemo(
    () => locomotives.find((l) => l.nodeId === detailNodeId) || null,
    [locomotives, detailNodeId]
  );

  // Engineers shown in the depot panel, narrowed by the specialty filter.
  const visibleEngineers = useMemo(
    () =>
      depotEngineers.filter((e) => specialtyFilter === 'ALL' || e.specialty === specialtyFilter),
    [depotEngineers, specialtyFilter]
  );

  // One engineer's repair history, narrowed by the repair-status filter.
  function filterHistory(history) {
    const rows = history || [];
    if (historyFilter === 'ALL') return rows;
    const isActive = (h) => ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(h.status);
    return historyFilter === 'ACTIVE' ? rows.filter(isActive) : rows.filter((h) => !isActive(h));
  }

  // Opening a locomotive starts on the engineer's own subsystem (traction
  // motor for the AMS); clicking another callout switches it from there.
  useEffect(() => {
    if (detailNodeId) setDetailSubsystem(isEng ? mySubsystemKey : 'traction_motor');
  }, [detailNodeId, isEng, mySubsystemKey]);

  const visibleFleet = detailLoco ? [detailLoco] : locomotives;

  const amsStats = useMemo(() => {
    const activeAtDepot = depotTickets.filter((t) =>
      ['ASSIGNED_TO_AMS', 'ASSIGNED_TO_ENGINEER', 'IN_REPAIR', 'REPAIR_COMPLETED'].includes(t.status)
    );
    return {
      trainsAtDepot: new Set(activeAtDepot.map((t) => t.nodeId)).size,
      awaitingAssign: depotTickets.filter((t) => t.status === 'ASSIGNED_TO_AMS').length,
      inRepair: depotTickets.filter((t) => ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(t.status)).length,
      awaitingApproval: depotTickets.filter((t) => t.status === 'REPAIR_COMPLETED').length,
      completed: depotTickets.filter((t) =>
        ['AMS_APPROVED', 'SUPERVISOR_ACCEPTED', 'SCHEDULED'].includes(t.status)
      ).length,
    };
  }, [depotTickets]);

  const engStats = useMemo(() => {
    const active = myEngineerTickets.filter((t) =>
      ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(t.status)
    );
    const done = myEngineerTickets.filter((t) =>
      ['REPAIR_COMPLETED', 'AMS_APPROVED', 'SUPERVISOR_ACCEPTED', 'SCHEDULED'].includes(t.status)
    );
    const specialtyAlerts = locomotives.filter(
      (l) => l.subsystems?.[mySubsystemKey]?.status && l.subsystems[mySubsystemKey].status !== 'NORMAL'
    ).length;

    return {
      assignedCount: active.length,
      inRepairCount: myEngineerTickets.filter((t) => t.status === 'IN_REPAIR').length,
      completedCount: done.length,
      specialtyAlerts,
    };
  }, [myEngineerTickets, locomotives, mySubsystemKey]);

  // ---- Drill-down: one locomotive's diagnostics ----
  if (detailLoco) {
    return (
      <div className="fleet-detail-page">
        <button type="button" className="guide-back" onClick={() => setDetailNodeId(null)}>
          <ArrowLeft size={17} /> Back to {isEng ? 'my workbench' : 'depot hub'}
        </button>

        <LocoSchematic
          loco={detailLoco}
          config={config}
          activeKey={detailSubsystem}
          onInspect={(loco, subKey) => {
            // A subsystem callout swaps the gauges below; the header Inspect
            // button opens the full sensor stream on the telemetry page.
            if (subKey) setDetailSubsystem(subKey);
            else onSelectLocoForTelemetry?.(loco.nodeId, detailSubsystem);
          }}
        />

        <SubsystemGaugePanel
          loco={detailLoco}
          subsystem={detailSubsystem}
          config={config}
          onOpenStream={(subKey) => onSelectLocoForTelemetry?.(detailLoco.nodeId, subKey)}
        />
      </div>
    );
  }

  // ── Page 2 (AMS): depot engineers & their repair history ───────────────
  if (isAms && view === 'engineers') {
    return (
      <div className="animate-in" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <button type="button" className="guide-back" onClick={() => setView('dashboard')}>
          <ArrowLeft size={17} /> Back to Depot &amp; Fleet
        </button>

        <div className="card animate-in">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={19} /> My Depot Maintenance Engineers & Repair History (
                {visibleEngineers.length})
              </h3>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Specialists stationed at {user.depot} with active assignments and historical repair logs.
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <select
                className="form-control"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
                value={specialtyFilter}
                onChange={(e) => setSpecialtyFilter(e.target.value)}
              >
                <option value="ALL">All Specialties</option>
                {Object.entries(config?.specialtyLabels || {}).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>

              <select
                className="form-control"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
              >
                <option value="ALL">All Repairs</option>
                <option value="ACTIVE">Active Repairs</option>
                <option value="COMPLETED">Completed Repairs</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {visibleEngineers.length === 0 && (
              <div style={{ padding: 18, textAlign: 'center', color: 'var(--muted)', fontSize: '0.84rem' }}>
                No engineers match this filter at {user.depot}.
              </div>
            )}
            {visibleEngineers.map((eng) => {
              const st = eng.engineerStats || {};
              const hist = filterHistory(st.repairHistory);
              const isOpen = expandedEngId === eng._id;
              return (
                <div key={eng._id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ color: 'var(--navy)' }}>{eng.name}</strong>
                        <span className="status-badge status-INFO">
                          {config?.specialtyLabels?.[eng.specialty] || eng.specialty}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: 2 }}>
                        ID: {eng.employeeId} • {eng.email}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span className="status-badge status-WARNING">{st.activeJobsCount || 0} Active</span>
                      <span className="status-badge status-NORMAL">{st.completedRepairsCount || 0} Completed</span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setExpandedEngId(isOpen ? null : eng._id)}
                      >
                        <History size={14} /> History ({hist.length})
                        {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                      {hist.length === 0 ? (
                        <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                          {historyFilter === 'ALL'
                            ? 'No repairs logged yet.'
                            : 'No repairs match this filter.'}
                        </div>
                      ) : (
                        hist.map((h) => (
                          <div key={h.ticketId} style={{ fontSize: '0.78rem', padding: '6px 0', borderBottom: '1px dashed #e2e8f0' }}>
                            <strong className="mono">{h.ticketCode}</strong> • {h.locomotiveName} •{' '}
                            <span className={`status-badge status-${h.status}`}>{h.status.replace(/_/g, ' ')}</span>
                            {h.repairReport?.actionTaken && (
                              <div style={{ color: 'var(--green)', marginTop: 2 }}>
                                Root Cause: {h.repairReport.rootCause} | Action: {h.repairReport.actionTaken}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* One-line page headline */}
      <div className="page-headline animate-in">
        <h2 className="page-headline-title">
          <Train size={18} /> {isAms ? `${user.depot} — Depot Command` : 'My Repair Workbench'}
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab?.('guide')}>
            <HelpCircle size={15} /> How it works?
          </button>
          {isAms && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setView('engineers')}>
              <Users size={15} /> My Depot Engineers &amp; Repair History
            </button>
          )}
        </div>
      </div>

      {/* Role KPI Cards */}
      {isAms ? (
        <div className="grid-4">
          <div className="kpi-card animate-in stagger-1">
            <div>
              <div className="kpi-value">{amsStats.trainsAtDepot}</div>
              <div className="kpi-label">Trains at My Workshop</div>
            </div>
            <div className="kpi-icon" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
              <Train size={22} />
            </div>
          </div>

          <div className="kpi-card animate-in stagger-2">
            <div>
              <div className="kpi-value" style={{ color: 'var(--amber)' }}>{amsStats.awaitingAssign}</div>
              <div className="kpi-label">Awaiting Engineer Assign</div>
            </div>
            <div className="kpi-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
              <Users size={22} />
            </div>
          </div>

          <div className="kpi-card animate-in stagger-3">
            <div>
              <div className="kpi-value" style={{ color: 'var(--blue)' }}>{amsStats.awaitingApproval}</div>
              <div className="kpi-label">Awaiting My Approval</div>
            </div>
            <div className="kpi-icon" style={{ background: '#dbeafe', color: '#1d4ed8' }}>
              <ClipboardCheck size={22} />
            </div>
          </div>

          <div className="kpi-card animate-in stagger-4">
            <div>
              <div className="kpi-value" style={{ color: 'var(--green)' }}>{amsStats.completed}</div>
              <div className="kpi-label">Approved & Forwarded</div>
            </div>
            <div className="kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
              <CheckCircle2 size={22} />
            </div>
          </div>
        </div>
      ) : (
        <div className="grid-4">
          <div className="kpi-card animate-in stagger-1">
            <div>
              <div className="kpi-value" style={{ color: 'var(--blue)' }}>{engStats.assignedCount}</div>
              <div className="kpi-label">Active Jobs Assigned to Me</div>
            </div>
            <div className="kpi-icon" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
              <Wrench size={22} />
            </div>
          </div>

          <div className="kpi-card animate-in stagger-2">
            <div>
              <div className="kpi-value" style={{ color: 'var(--amber)' }}>{engStats.inRepairCount}</div>
              <div className="kpi-label">Currently In Repair</div>
            </div>
            <div className="kpi-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
              <Cpu size={22} />
            </div>
          </div>

          <div className="kpi-card animate-in stagger-3">
            <div>
              <div className="kpi-value" style={{ color: 'var(--green)' }}>{engStats.completedCount}</div>
              <div className="kpi-label">My Completed Repairs</div>
            </div>
            <div className="kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
              <CheckCircle2 size={22} />
            </div>
          </div>

          <div className={`kpi-card animate-in stagger-4 ${engStats.specialtyAlerts > 0 ? 'pulse-critical' : ''}`}>
            <div>
              <div className="kpi-value" style={{ color: 'var(--red)' }}>{engStats.specialtyAlerts}</div>
              <div className="kpi-label">Fleet {register[mySubsystemKey]?.label || 'Subsystem'} Alerts</div>
            </div>
            <div className="kpi-icon" style={{ background: '#fee2e2', color: '#c92a2a' }}>
              <AlertTriangle size={22} />
            </div>
          </div>
        </div>
      )}

      {/* Action queue — replaces the Board-level tracking console for the AMS.
          Engineers open the same queue from the "My Repair Workbench" tab. */}
      {!isEng && (
        <div id="depot-work-queue">
          <DepotWorkQueue
            user={user}
            config={config}
            requests={requests}
            onRefresh={onRefresh}
            onOpenChat={onOpenChat}
          />
        </div>
      )}

      {/* One locomotive: straight to its schematic. Several: the combined
          overview list first, which opens one loco on selection. */}
      {visibleFleet.length === 1 && (
        <LocoSchematic
          loco={visibleFleet[0]}
          config={config}
          onInspect={(picked) => setDetailNodeId(picked.nodeId)}
        />
      )}

      {visibleFleet.length > 1 && (
        <FleetOverviewList
          title={isEng ? 'My Assigned Fleet Overview' : `${user.depot || 'Depot'} Fleet Overview`}
          locomotives={visibleFleet}
          config={config}
          onSelect={(picked) => setDetailNodeId(picked.nodeId)}
        />
      )}

      {/* Role-Specific Bottom Section: Depot Engineers (for AMS) OR Personal Repair History (for Engineer) */}
      {isEng && (
        <div className="card animate-in">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <History size={19} /> My Maintenance Records
              </h3>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigateTab('repairs')}>
              Open Repair Workbench →
            </button>
          </div>

          {myEngineerTickets.length === 0 ? (
            <div style={{ padding: 18, color: 'var(--muted)', fontSize: '0.84rem', background: '#f8fafc', borderRadius: 8 }}>
              No maintenance tickets have been assigned to you yet. When your depot AMS assigns a{' '}
              <strong>{config?.specialtyLabels?.[user.specialty]}</strong> task, you will receive an instant popup alert.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Locomotive</th>
                    <th>Subsystem</th>
                    <th>Severity</th>
                    <th>Status</th>
                    <th>Fault & Repair Report</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {myEngineerTickets.map((t) => (
                    <tr key={t._id}>
                      <td className="mono"><strong>{t.ticketCode}</strong></td>
                      <td>{t.locomotiveName}</td>
                      <td>{register[t.subsystem]?.label || t.subsystem}</td>
                      <td><span className={`status-badge status-${t.severity}`}>{t.severity}</span></td>
                      <td><span className={`status-badge status-${t.status}`}>{t.status.replace(/_/g, ' ')}</span></td>
                      <td style={{ fontSize: '0.78rem' }}>
                        <div>{cleanFaultSummary(t.faultSummary)}</div>
                        {t.repairReport?.actionTaken && (
                          <div style={{ color: 'var(--green)', marginTop: 2 }}>
                            <strong>Fix:</strong> {t.repairReport.actionTaken} ({t.repairReport.partsReplaced || 'No parts'})
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                        {new Date(t.updatedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
