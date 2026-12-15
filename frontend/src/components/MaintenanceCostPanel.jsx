import { useMemo, useState } from 'react';
import { FileText, IndianRupee, Layers, MapPin, Train, Wrench } from 'lucide-react';
import { formatRepairCost } from '../lib/faultText';

/**
 * Railway Board — what maintenance has cost, and where it went.
 *
 * Every figure here comes from the repair report a Maintenance Engineer filed
 * when submitting the finished job, so a ticket only carries a cost once the
 * engineer reported one. Tickets still in the workflow, or closed without a
 * figure, are counted separately rather than being treated as free work.
 */

const PERIODS = [
  { key: 'ALL', label: 'All time', days: null },
  { key: '30', label: 'Last 30 days', days: 30 },
  { key: '90', label: 'Last 90 days', days: 90 },
  { key: '365', label: 'Last 12 months', days: 365 },
];

const rupees = (n) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;

/** When the money was spent: the repair submission, else the last update. */
function costDate(ticket) {
  const raw = ticket?.repairReport?.completedAt || ticket?.updatedAt || ticket?.createdAt;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function hasCost(ticket) {
  const c = ticket?.repairReport?.repairCost;
  return typeof c === 'number' && !Number.isNaN(c);
}

/** Groups costed tickets by one key and sorts the heaviest spend first. */
function groupSpend(tickets, keyFn, labelFn) {
  const map = new Map();
  for (const t of tickets) {
    const key = keyFn(t) || '—';
    if (!map.has(key)) {
      map.set(key, { key, label: labelFn ? labelFn(t) : key, total: 0, jobs: 0 });
    }
    const row = map.get(key);
    row.total += t.repairReport.repairCost;
    row.jobs += 1;
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

export default function MaintenanceCostPanel({ user, config, requests = [] }) {
  const [zone, setZone] = useState('ALL');
  const [depot, setDepot] = useState('ALL');
  const [subsystem, setSubsystem] = useState('ALL');
  const [period, setPeriod] = useState('ALL');
  const [search, setSearch] = useState('');

  const register = config?.parameterRegister || {};
  const subsystemLabel = (key) => register[key]?.label || key;

  // Filter option lists come from the records themselves, so a depot only
  // appears once it has actually handled a job.
  const zoneOptions = useMemo(
    () =>
      [...new Set(requests.map((r) => `${r.state}__${r.zoneCode}`))]
        .filter(Boolean)
        .sort()
        .map((k) => {
          const [state, zoneCode] = k.split('__');
          return { key: k, label: `${state} (${zoneCode})` };
        }),
    [requests]
  );

  const depotOptions = useMemo(
    () => [...new Set(requests.map((r) => r.workshopDepot).filter(Boolean))].sort(),
    [requests]
  );

  const subsystemOptions = useMemo(
    () => [...new Set(requests.map((r) => r.subsystem).filter(Boolean))].sort(),
    [requests]
  );

  const filtered = useMemo(() => {
    const days = PERIODS.find((p) => p.key === period)?.days;
    const cutoff = days ? Date.now() - days * 24 * 3600 * 1000 : null;
    const needle = search.trim().toLowerCase();

    return requests.filter((r) => {
      if (zone !== 'ALL' && `${r.state}__${r.zoneCode}` !== zone) return false;
      if (depot !== 'ALL' && r.workshopDepot !== depot) return false;
      if (subsystem !== 'ALL' && r.subsystem !== subsystem) return false;
      if (cutoff) {
        const d = costDate(r);
        if (!d || d.getTime() < cutoff) return false;
      }
      if (needle) {
        const hay = [r.ticketCode, r.nodeId, r.locomotiveName, r.workshopDepot, r.state]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [requests, zone, depot, subsystem, period, search]);

  const costed = useMemo(() => filtered.filter(hasCost), [filtered]);

  const totals = useMemo(() => {
    const total = costed.reduce((sum, r) => sum + r.repairReport.repairCost, 0);
    return {
      total,
      jobs: costed.length,
      average: costed.length ? total / costed.length : 0,
      awaiting: filtered.length - costed.length,
    };
  }, [costed, filtered]);

  const byZone = useMemo(
    () => groupSpend(costed, (t) => `${t.state}__${t.zoneCode}`, (t) => `${t.state} (${t.zoneCode})`),
    [costed]
  );
  const byDepot = useMemo(() => groupSpend(costed, (t) => t.workshopDepot), [costed]);
  const byTrain = useMemo(
    () => groupSpend(costed, (t) => t.nodeId, (t) => `${t.nodeId} — ${t.locomotiveName}`),
    [costed]
  );
  const bySubsystem = useMemo(
    () => groupSpend(costed, (t) => t.subsystem, (t) => subsystemLabel(t.subsystem)),
    [costed] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const ledger = useMemo(
    () =>
      [...costed].sort((a, b) => {
        const da = costDate(a)?.getTime() || 0;
        const db = costDate(b)?.getTime() || 0;
        return db - da;
      }),
    [costed]
  );

  const filterSummary = [
    zone === 'ALL' ? 'All zones' : zoneOptions.find((z) => z.key === zone)?.label,
    depot === 'ALL' ? 'All depots' : depot,
    subsystem === 'ALL' ? 'All subsystems' : subsystemLabel(subsystem),
    PERIODS.find((p) => p.key === period)?.label,
    search.trim() ? `Search: "${search.trim()}"` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  function handleDownloadPdf() {
    const rows = (list, head) => `
      <table>
        <thead><tr><th>${head}</th><th>Jobs</th><th>Total Spend</th><th>Average</th></tr></thead>
        <tbody>
          ${
            list.length
              ? list
                  .map(
                    (r) =>
                      `<tr><td>${r.label}</td><td>${r.jobs}</td><td>${rupees(r.total)}</td><td>${rupees(
                        r.total / r.jobs
                      )}</td></tr>`
                  )
                  .join('')
              : '<tr><td colspan="4">No reported costs for this selection.</td></tr>'
          }
        </tbody>
      </table>`;

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>LocoPulse — Maintenance Cost Report</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 26px; }
  h1 { font-size: 19px; margin: 0 0 4px; color: #0e294b; }
  h2 { font-size: 14px; margin: 22px 0 8px; color: #0e294b; }
  .meta { font-size: 11px; color: #64748b; margin-bottom: 14px; }
  .kpis { display: flex; gap: 10px; margin-bottom: 8px; }
  .kpi { flex: 1; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; font-size: 11px; color: #64748b; }
  .kpi b { display: block; font-size: 17px; color: #0e294b; margin-top: 3px; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; }
  th { background: #f1f5f9; }
  tfoot td { font-weight: bold; background: #f8fafc; }
</style>
</head>
<body>
  <h1>LocoPulse — Maintenance Cost Report</h1>
  <div class="meta">
    ${filterSummary}<br/>
    Generated ${new Date().toLocaleString()} by ${user?.name || 'Railway Board Management'}
  </div>
  <div class="kpis">
    <div class="kpi">Total Maintenance Spend<b>${rupees(totals.total)}</b></div>
    <div class="kpi">Costed Repairs<b>${totals.jobs}</b></div>
    <div class="kpi">Average per Repair<b>${rupees(totals.average)}</b></div>
    <div class="kpi">Awaiting Cost Report<b>${totals.awaiting}</b></div>
  </div>

  <h2>1. Spend by Zone / State</h2>
  ${rows(byZone, 'Zone / State')}

  <h2>2. Spend by Maintenance Depot</h2>
  ${rows(byDepot, 'Workshop Depot')}

  <h2>3. Spend by Locomotive</h2>
  ${rows(byTrain, 'Locomotive')}

  <h2>4. Spend by Subsystem</h2>
  ${rows(bySubsystem, 'Subsystem')}

  <h2>5. Ticket-Wise Cost Ledger (${ledger.length} records)</h2>
  <table>
    <thead>
      <tr>
        <th>Ticket</th><th>Locomotive</th><th>Zone</th><th>Depot</th><th>Subsystem</th>
        <th>Parts Changed</th><th>Completed</th><th>Cost</th>
      </tr>
    </thead>
    <tbody>
      ${
        ledger.length
          ? ledger
              .map(
                (r) => `<tr>
                  <td>${r.ticketCode}</td>
                  <td>${r.nodeId} — ${r.locomotiveName}</td>
                  <td>${r.state} (${r.zoneCode})</td>
                  <td>${r.workshopDepot}</td>
                  <td>${subsystemLabel(r.subsystem)}</td>
                  <td>${r.repairReport.partsReplaced || 'None'}</td>
                  <td>${costDate(r)?.toLocaleString() || '—'}</td>
                  <td>${rupees(r.repairReport.repairCost)}</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="8">No reported costs for this selection.</td></tr>'
      }
    </tbody>
    <tfoot>
      <tr><td colspan="7">Total</td><td>${rupees(totals.total)}</td></tr>
    </tfoot>
  </table>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=1050,height=780');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      setTimeout(() => win.print(), 300);
    } else {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `locopulse-maintenance-cost-${Date.now()}.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }

  function BreakdownCard({ icon, title, rows: list, headLabel }) {
    const max = list[0]?.total || 1;
    return (
      <div className="card animate-in">
        <h3 style={{ margin: '0 0 12px', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8, fontSize: '1rem' }}>
          {icon} {title}
        </h3>
        {list.length === 0 ? (
          <div style={{ color: 'var(--muted)', fontSize: '0.84rem' }}>
            No reported costs for this selection.
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>{headLabel}</th>
                <th style={{ width: 70 }}>Jobs</th>
                <th style={{ width: 120 }}>Total Spend</th>
                <th style={{ width: 150 }}>Share</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.key}>
                  <td style={{ fontWeight: 600 }}>{r.label}</td>
                  <td>{r.jobs}</td>
                  <td className="mono" style={{ fontWeight: 700 }}>{rupees(r.total)}</td>
                  <td>
                    <div className="progress-bar-track">
                      <div
                        className="progress-bar-fill"
                        style={{ width: `${Math.max(4, (r.total / max) * 100)}%`, background: 'var(--blue)' }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* ---- Filters ---- */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <IndianRupee size={19} /> Maintenance Cost Analysis
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 3 }}>
              Repair spend reported by maintenance engineers — by zone, depot, locomotive and subsystem.
            </div>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleDownloadPdf}>
            <FileText size={14} /> Download Cost Report (PDF)
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          <select className="form-control" style={{ width: 'auto', padding: '7px 10px', fontSize: '0.82rem' }} value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="ALL">All Zones / States</option>
            {zoneOptions.map((z) => (
              <option key={z.key} value={z.key}>{z.label}</option>
            ))}
          </select>

          <select className="form-control" style={{ width: 'auto', padding: '7px 10px', fontSize: '0.82rem' }} value={depot} onChange={(e) => setDepot(e.target.value)}>
            <option value="ALL">All Depots</option>
            {depotOptions.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <select className="form-control" style={{ width: 'auto', padding: '7px 10px', fontSize: '0.82rem' }} value={subsystem} onChange={(e) => setSubsystem(e.target.value)}>
            <option value="ALL">All Subsystems</option>
            {subsystemOptions.map((s) => (
              <option key={s} value={s}>{subsystemLabel(s)}</option>
            ))}
          </select>

          <select className="form-control" style={{ width: 'auto', padding: '7px 10px', fontSize: '0.82rem' }} value={period} onChange={(e) => setPeriod(e.target.value)}>
            {PERIODS.map((p) => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </select>

          <input
            className="form-control"
            style={{ width: 210, padding: '7px 10px', fontSize: '0.82rem' }}
            placeholder="Search ticket, train, depot..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* ---- Headline numbers ---- */}
      <div className="grid-4">
        <div className="kpi-card animate-in">
          <div>
            <div className="kpi-value" style={{ color: 'var(--navy)' }}>{rupees(totals.total)}</div>
            <div className="kpi-label">Total Maintenance Spend</div>
          </div>
          <div className="kpi-icon" style={{ background: '#e0edff', color: 'var(--blue)' }}>
            <IndianRupee size={20} />
          </div>
        </div>
        <div className="kpi-card animate-in">
          <div>
            <div className="kpi-value" style={{ color: 'var(--green)' }}>{totals.jobs}</div>
            <div className="kpi-label">Repairs With Reported Cost</div>
          </div>
          <div className="kpi-icon" style={{ background: '#dcfce7', color: 'var(--green)' }}>
            <Wrench size={20} />
          </div>
        </div>
        <div className="kpi-card animate-in">
          <div>
            <div className="kpi-value" style={{ color: 'var(--navy)' }}>{rupees(totals.average)}</div>
            <div className="kpi-label">Average Cost Per Repair</div>
          </div>
          <div className="kpi-icon" style={{ background: '#e0edff', color: 'var(--blue)' }}>
            <Layers size={20} />
          </div>
        </div>
        <div className="kpi-card animate-in">
          <div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>{totals.awaiting}</div>
            <div className="kpi-label">Tickets Without a Cost Report</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fef3c7', color: 'var(--amber)' }}>
            <FileText size={20} />
          </div>
        </div>
      </div>

      {/* ---- Breakdowns ---- */}
      <BreakdownCard icon={<MapPin size={17} />} title="Spend by Zone / State" rows={byZone} headLabel="Zone / State" />
      <BreakdownCard icon={<Wrench size={17} />} title="Spend by Maintenance Depot" rows={byDepot} headLabel="Workshop Depot" />
      <BreakdownCard icon={<Train size={17} />} title="Spend by Locomotive" rows={byTrain} headLabel="Locomotive" />
      <BreakdownCard icon={<Layers size={17} />} title="Spend by Subsystem" rows={bySubsystem} headLabel="Subsystem" />

      {/* ---- Ticket ledger ---- */}
      <div className="card animate-in">
        <h3 style={{ margin: '0 0 12px', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8, fontSize: '1rem' }}>
          <FileText size={17} /> Ticket-Wise Cost Ledger ({ledger.length})
        </h3>
        {ledger.length === 0 ? (
          <div style={{ color: 'var(--muted)', fontSize: '0.84rem' }}>
            No engineer has reported a repair cost for this selection yet.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Locomotive</th>
                  <th>Zone &amp; Depot</th>
                  <th>Subsystem</th>
                  <th>Parts Changed</th>
                  <th>Completed</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((r) => (
                  <tr key={r._id}>
                    <td className="mono"><strong>{r.ticketCode}</strong></td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{r.nodeId}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{r.locomotiveName}</div>
                    </td>
                    <td>
                      <div><strong>{r.state}</strong> ({r.zoneCode})</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{r.workshopDepot}</div>
                    </td>
                    <td>{subsystemLabel(r.subsystem)}</td>
                    <td style={{ maxWidth: 220, fontSize: '0.78rem' }}>
                      {r.repairReport.partsReplaced || 'None'}
                    </td>
                    <td style={{ fontSize: '0.78rem' }}>{costDate(r)?.toLocaleString() || '—'}</td>
                    <td className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>
                      {formatRepairCost(r.repairReport.repairCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6} style={{ fontWeight: 800, textAlign: 'right' }}>Total</td>
                  <td className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>{rupees(totals.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
