import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Cpu,
  History,
  MapPin,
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
}) {
  const isAms = user.role === 'ASSISTANT_SUPERVISOR';
  const isEng = user.role === 'MAINTENANCE_ENGINEER';

  const [depotEngineers, setDepotEngineers] = useState([]);
  const [expandedEngId, setExpandedEngId] = useState(null);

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

  const visibleFleet = locomotives;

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Role-Specific Hero */}
      <div className={`role-hero role-${user.role} animate-in`}>
        <div>
          <div style={{ fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.85 }}>
            {isAms
              ? `Assistant Maintenance Supervisor • ${user.depot}`
              : `${config?.specialtyLabels?.[user.specialty] || 'Maintenance Engineer'} • ${user.depot}`}
          </div>
          <h2 style={{ margin: '4px 0 4px', fontSize: '1.4rem' }}>{user.name}</h2>
          <div style={{ fontSize: '0.84rem', opacity: 0.9 }}>
            {isAms
              ? 'View live locomotive fleet health, manage trains arriving at your depot workshop, assign specialty engineers, and approve repairs.'
              : `Monitor live fleet & ${register[mySubsystemKey]?.label || ''} subsystem health, execute assigned repairs, and track your repair history.`}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('workflow')}>
            <ClipboardCheck size={15} />{' '}
            {isAms
              ? `Depot Action Queue (${amsStats.awaitingAssign + amsStats.awaitingApproval})`
              : `My Repair Queue (${engStats.assignedCount})`}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('telemetry')}>
            <Activity size={15} /> Detailed Sensor Streams
          </button>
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

      {/* Fleet Details Section */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Train size={19} />{' '}
              {isEng
                ? `My Assigned Train Fleet Details (${visibleFleet.length})`
                : `Assigned Depot Train Fleet Details (${visibleFleet.length})`}
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              {isEng
                ? `Showing only the locomotive(s) currently assigned to you with live ${register[mySubsystemKey]?.label || 'specialty'} readings.`
                : `Showing only locomotives dispatched by the State Maintenance Supervisor to ${user.depot}.`}
            </div>
          </div>
        </div>

        {visibleFleet.length === 0 ? (
          <div style={{ padding: 24, color: 'var(--muted)', fontSize: '0.86rem', background: '#f8fafc', borderRadius: 10, textAlign: 'center' }}>
            {isEng
              ? 'No train is currently assigned to you. When your Depot Assistant Maintenance Supervisor assigns a locomotive for repair, its fleet details and live readings will appear here.'
              : 'No trains are currently dispatched to your depot by the Maintenance Supervisor. Once a locomotive is assigned to you, its fleet details and live readings will appear here.'}
          </div>
        ) : (
          <div className={visibleFleet.length === 1 ? '' : 'grid-2'}>
            {visibleFleet.map((loco) => {
              const subs = Object.entries(loco.subsystems || {});
              const worst = subs.some(([, s]) => s?.status === 'CRITICAL')
                ? 'CRITICAL'
                : subs.some(([, s]) => s?.status === 'WARNING')
                ? 'WARNING'
                : subs.some(([, s]) => s?.status === 'UNKNOWN')
                ? 'UNKNOWN'
                : 'NORMAL';
              const isAtMyDepot = loco.nearestDepot === user.depot;
              const focusSubKey = isEng ? mySubsystemKey : 'traction_motor';
              const focusSpec = register[focusSubKey];
              const focusValues = loco.subsystems?.[focusSubKey]?.latestValues || {};

              return (
                <div
                  key={loco.nodeId}
                  className="card card-hover"
                  style={{
                    padding: 16,
                    borderLeft: `5px solid ${
                      worst === 'CRITICAL' ? 'var(--red)' : worst === 'WARNING' ? 'var(--amber)' : 'var(--green)'
                    }`,
                    background: isAtMyDepot ? '#f8fbff' : '#fff',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>{loco.nodeId}</span>
                        <span className={`status-badge status-${worst}`}>{worst}</span>
                        {isAtMyDepot && <span className="status-badge status-INFO">My Depot</span>}
                      </div>
                      <div style={{ fontWeight: 700, fontSize: '1rem', marginTop: 6 }}>{loco.name}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        Model: {loco.model}
                      </div>
                    </div>
                  </div>

                  <div style={{ fontSize: '0.79rem', color: 'var(--muted)', marginTop: 8, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <MapPin size={13} />
                    <span><strong>{loco.currentLocation}</strong> • Depot: <strong>{loco.nearestDepot}</strong> ({loco.state})</span>
                  </div>

                  {/* 5 Subsystem Health Pills */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                    {Object.entries(register).map(([subKey, spec]) => {
                      const st = loco.subsystems?.[subKey]?.status || 'NORMAL';
                      const isMySpec = isEng && subKey === mySubsystemKey;
                      return (
                        <span
                          key={subKey}
                          className={`status-badge status-${st}`}
                          style={{
                            fontSize: '0.7rem',
                            boxShadow: isMySpec ? '0 0 0 1.5px var(--navy)' : 'none',
                          }}
                        >
                          {isMySpec ? `★ ${spec.label}` : spec.label}: {st}
                        </span>
                      );
                    })}
                  </div>

                  {/* Key Live Readings Mini Grid */}
                  {focusSpec && (
                    <div style={{ marginTop: 12 }}>
                      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--navy)' }}>
                        Live {focusSpec.label} Sensor Readings
                      </div>
                      <div className="sensor-mini-grid">
                        {focusSpec.parameters.map((p) => (
                          <div key={p.key} className="sensor-mini-cell">
                            <div className="sensor-mini-label">{p.label}</div>
                            <div className="sensor-mini-val mono">
                              {focusValues[p.key] !== undefined && focusValues[p.key] !== null
                                ? `${focusValues[p.key]} ${p.unit}`
                                : '—'}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    {isEng && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onNavigateTab('workflow')}
                      >
                        <Wrench size={14} /> Open Repair Form
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => onSelectLocoForTelemetry(loco.nodeId, isEng ? mySubsystemKey : 'traction_motor')}
                    >
                      <Activity size={14} /> Inspect Live Telemetry →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Role-Specific Bottom Section: Depot Engineers (for AMS) OR Personal Repair History (for Engineer) */}
      {isAms && (
        <div className="card animate-in">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={19} /> My Depot Maintenance Engineers & Repair History ({depotEngineers.length})
              </h3>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Specialists stationed at {user.depot} with active assignments and historical repair logs.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {depotEngineers.map((eng) => {
              const st = eng.engineerStats || {};
              const hist = st.repairHistory || [];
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
                        <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>No repairs logged yet.</div>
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
      )}

      {isEng && (
        <div className="card animate-in">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <History size={19} /> My Repair History & Assigned Jobs ({myEngineerTickets.length})
              </h3>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Track your active repair assignments and every completed locomotive repair report.
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigateTab('workflow')}>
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
                        <div>{t.faultSummary}</div>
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
