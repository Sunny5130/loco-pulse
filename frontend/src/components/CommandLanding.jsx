import { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  IndianRupee,
  LayoutDashboard,
  ShieldCheck,
  Train,
  Wrench,
} from 'lucide-react';
import { formatRepairCost } from '../lib/faultText';
import IndiaRouteMap from './IndiaRouteMap';

/**
 * The screen the Board lands on after signing in: how the national fleet is
 * standing, what it has cost, and where its trains run. Nothing here is a new
 * source of truth — each panel is a reading of the same fleet and ticket data
 * the Board Command and Maintenance Cost screens work from, with a way through
 * to those screens when a number needs acting on.
 */

function worstStatus(loco) {
  const subs = Object.values(loco?.subsystems || {});
  if (subs.some((s) => s?.status === 'CRITICAL')) return 'CRITICAL';
  if (subs.some((s) => s?.status === 'WARNING')) return 'WARNING';
  if (subs.some((s) => s?.status === 'UNKNOWN')) return 'UNKNOWN';
  return 'NORMAL';
}

const IN_MAINTENANCE = ['MAINTENANCE_REQUIRED', 'IN_WORKSHOP'];

export default function CommandLanding({
  user,
  config,
  locomotives = [],
  requests = [],
  analytics,
  onNavigateTab,
}) {
  const register = config?.parameterRegister || {};

  const zoneRows = useMemo(() => {
    const map = new Map();
    for (const loco of locomotives) {
      const key = `${loco.state}__${loco.zoneCode}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          state: loco.state,
          zoneCode: loco.zoneCode,
          total: 0,
          critical: 0,
          warning: 0,
          inMaintenance: 0,
          ready: 0,
        });
      }
      const row = map.get(key);
      const status = worstStatus(loco);
      row.total += 1;
      if (status === 'CRITICAL') row.critical += 1;
      if (status === 'WARNING') row.warning += 1;
      if (IN_MAINTENANCE.includes(loco.operationalStatus)) row.inMaintenance += 1;
      if (loco.operationalStatus === 'READY_FOR_SCHEDULING') row.ready += 1;
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [locomotives]);

  const summary = useMemo(() => {
    if (analytics?.summary) return analytics.summary;
    return zoneRows.reduce(
      (acc, z) => ({
        totalTrains: acc.totalTrains + z.total,
        criticalTrains: acc.criticalTrains + z.critical,
        warningTrains: acc.warningTrains + z.warning,
        inMaintenanceTrains: acc.inMaintenanceTrains + z.inMaintenance,
        readyToScheduleTrains: acc.readyToScheduleTrains + z.ready,
      }),
      { totalTrains: 0, criticalTrains: 0, warningTrains: 0, inMaintenanceTrains: 0, readyToScheduleTrains: 0 }
    );
  }, [analytics, zoneRows]);

  const openTickets = useMemo(
    () => requests.filter((r) => r.status !== 'SCHEDULED' && r.status !== 'CLOSED'),
    [requests]
  );
  const awaitingScheduling = useMemo(
    () => requests.filter((r) => r.status === 'SUPERVISOR_ACCEPTED'),
    [requests]
  );

  /** Spend is only counted once an engineer has filed a costed repair report. */
  const cost = useMemo(() => {
    const costed = requests.filter(
      (r) => typeof r?.repairReport?.repairCost === 'number' && !Number.isNaN(r.repairReport.repairCost)
    );
    const total = costed.reduce((sum, r) => sum + r.repairReport.repairCost, 0);

    const bySubsystem = new Map();
    for (const r of costed) {
      const key = r.subsystem || '—';
      bySubsystem.set(key, (bySubsystem.get(key) || 0) + r.repairReport.repairCost);
    }

    return {
      total,
      jobs: costed.length,
      average: costed.length ? total / costed.length : 0,
      awaiting: requests.length - costed.length,
      top: [...bySubsystem.entries()]
        .map(([key, value]) => ({ key, label: register[key]?.label || key, value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 4),
    };
  }, [requests, register]);

  return (
    <div className="animate-in" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Masthead */}
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, color: 'var(--navy)', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <LayoutDashboard size={19} /> National Control Dashboard
          </h2>
          <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 3 }}>
            {user?.name ? `${user.name} — ` : ''}fleet health, maintenance spend and the live route network on one screen.
          </div>
        </div>
        <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
          {new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid-5">
        <div className="kpi-card animate-in stagger-1">
          <div>
            <div className="kpi-value">{summary.totalTrains}</div>
            <div className="kpi-label">Total Locomotives</div>
          </div>
          <div className="kpi-icon" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
            <Train size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-2">
          <div>
            <div className="kpi-value" style={{ color: 'var(--red)' }}>{summary.criticalTrains}</div>
            <div className="kpi-label">Critical State</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fee2e2', color: '#b91c1c' }}>
            <AlertTriangle size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-3">
          <div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>{summary.inMaintenanceTrains}</div>
            <div className="kpi-label">In Maintenance</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
            <Wrench size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-4">
          <div>
            <div className="kpi-value" style={{ color: 'var(--blue)' }}>{openTickets.length}</div>
            <div className="kpi-label">Open Requests</div>
          </div>
          <div className="kpi-icon" style={{ background: '#dbeafe', color: '#1d4ed8' }}>
            <Activity size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-5">
          <div>
            <div className="kpi-value" style={{ color: 'var(--green)' }}>{awaitingScheduling.length}</div>
            <div className="kpi-label">Ready to Schedule</div>
          </div>
          <div className="kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
            <ShieldCheck size={22} />
          </div>
        </div>
      </div>

      {/* Board Command + Maintenance Cost, side by side */}
      <div className="landing-split">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <LayoutDashboard size={16} /> Board Command
            </h3>
            {onNavigateTab && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('board')}>
                Open Board Command <ArrowRight size={13} />
              </button>
            )}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            Zone-wise standing of the fleet the Board is answerable for.
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Zone / State</th>
                  <th>Fleet</th>
                  <th>Critical</th>
                  <th>Warning</th>
                  <th>In Maint.</th>
                  <th>Ready</th>
                </tr>
              </thead>
              <tbody>
                {zoneRows.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--muted)' }}>No locomotives posted yet.</td>
                  </tr>
                )}
                {zoneRows.map((z) => (
                  <tr key={z.key}>
                    <td>
                      <strong>{z.state}</strong>{' '}
                      <span className="status-badge status-INFO">{z.zoneCode}</span>
                    </td>
                    <td>{z.total}</td>
                    <td>
                      <span className={`status-badge status-${z.critical ? 'CRITICAL' : 'NORMAL'}`}>{z.critical}</span>
                    </td>
                    <td>
                      <span className={`status-badge status-${z.warning ? 'WARNING' : 'NORMAL'}`}>{z.warning}</span>
                    </td>
                    <td>{z.inMaintenance}</td>
                    <td>{z.ready}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <IndianRupee size={16} /> Maintenance Cost
            </h3>
            {onNavigateTab && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('costs')}>
                Open Cost Ledger <ArrowRight size={13} />
              </button>
            )}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            Counted from filed repair reports only — jobs still open are not billed here.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
            <div className="mini-stat">
              <div className="mini-stat-value">{formatRepairCost(cost.total)}</div>
              <div className="mini-stat-label">Total Spend</div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-value">{cost.jobs}</div>
              <div className="mini-stat-label">Costed Jobs</div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-value">{formatRepairCost(Math.round(cost.average))}</div>
              <div className="mini-stat-label">Average / Job</div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-value">{cost.awaiting}</div>
              <div className="mini-stat-label">Awaiting Costing</div>
            </div>
          </div>

          <div>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', margin: '4px 0 6px' }}>
              Heaviest Subsystems
            </div>
            {cost.top.length === 0 && (
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                No costed repairs yet. Spend appears as soon as an engineer files a repair report.
              </div>
            )}
            {cost.top.map((row) => {
              const pct = cost.total ? Math.round((row.value / cost.total) * 100) : 0;
              return (
                <div key={row.key} style={{ marginBottom: 7 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: 3 }}>
                    <span style={{ fontWeight: 600 }}>{row.label}</span>
                    <span className="mono" style={{ color: 'var(--navy)', fontWeight: 700 }}>
                      {formatRepairCost(row.value)}
                    </span>
                  </div>
                  <div style={{ height: 7, borderRadius: 999, background: '#e2e8f0', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: 'var(--navy)' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Route network */}
      <IndiaRouteMap locomotives={locomotives} />
    </div>
  );
}
