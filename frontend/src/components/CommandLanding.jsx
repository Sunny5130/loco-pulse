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

/**
 * Categorical slots in fixed order, so a subsystem keeps its colour however
 * the ranking moves. Validated as a set for the light surface: worst adjacent
 * CVD ΔE 11.8, worst adjacent normal-vision ΔE 20.5. Four of the six sit under
 * 3:1 against white, so every block carries a visible label and the legend
 * repeats the name and the amount — colour is never the only channel.
 */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#6a4ce2'];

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

    // Up to six parts, heaviest first, and any tail folded into one block —
    // past that the segments get too thin to read or to label.
    const ranked = [...bySubsystem.entries()]
      .map(([key, value]) => ({ key, label: register[key]?.label || key, value }))
      .sort((a, b) => b.value - a.value);
    const head = ranked.slice(0, 5);
    const tail = ranked.slice(5);
    if (tail.length) {
      head.push({ key: 'OTHER', label: 'Other', value: tail.reduce((s, r) => s + r.value, 0) });
    }

    return {
      total,
      jobs: costed.length,
      average: costed.length ? total / costed.length : 0,
      awaiting: requests.length - costed.length,
      parts: head.map((part, i) => ({
        ...part,
        color: SERIES[i % SERIES.length],
        share: total ? part.value / total : 0,
      })),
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
          <div className="spend-total">
            <div className="spend-total-value">{formatRepairCost(cost.total)}</div>
            <div className="spend-total-label">
              Total spend · {cost.jobs} costed {cost.jobs === 1 ? 'job' : 'jobs'}
            </div>
          </div>

          {cost.parts.length === 0 ? (
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              No costed repairs yet. Spend appears as soon as an engineer files a repair report.
            </div>
          ) : (
            <>
              {/* One whole split by subsystem: widths are the shares, and each
                  block prints its own, so the split survives in grayscale. */}
              <div
                className="spend-bar"
                role="img"
                aria-label={`Maintenance spend by subsystem: ${cost.parts
                  .map((p) => `${p.label} ${formatRepairCost(p.value)}, ${Math.round(p.share * 100)} per cent`)
                  .join('; ')}`}
              >
                {cost.parts.map((part) => (
                  <div
                    key={part.key}
                    className="spend-seg"
                    style={{ flexGrow: Math.max(part.share, 0.001), background: part.color }}
                    title={`${part.label} — ${formatRepairCost(part.value)} (${Math.round(part.share * 100)}%)`}
                  >
                    {part.share >= 0.1 && <span>{Math.round(part.share * 100)}%</span>}
                  </div>
                ))}
              </div>

              <ul className="spend-legend">
                {cost.parts.map((part) => (
                  <li key={part.key}>
                    <span className="spend-dot" style={{ background: part.color }} aria-hidden="true" />
                    <span className="spend-name">{part.label}</span>
                    {/* The block already prints the share; the legend carries
                        the amount instead of repeating it. */}
                    <span className="spend-value mono">{formatRepairCost(part.value)}</span>
                    {part.share < 0.1 && <span className="spend-share">{Math.round(part.share * 100)}%</span>}
                  </li>
                ))}
              </ul>

            </>
          )}
        </div>

        {/* Route network, rightmost, opening out to full screen on demand */}
        <IndiaRouteMap locomotives={locomotives} height={318} />
      </div>
    </div>
  );
}
