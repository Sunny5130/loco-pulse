import { Fragment, useMemo, useState } from 'react';
import { api } from '../api';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  ShieldCheck,
  Train,
  Wrench,
  Clock,
} from 'lucide-react';

function escapeCsv(val) {
  const str = String(val ?? '').replace(/"/g, '""');
  return `"${str}"`;
}

export default function BoardCommandCenter({
  user,
  config,
  locomotives,
  requests,
  analytics,
  onRefresh,
  onNavigateTab,
}) {
  const [selectedZone, setSelectedZone] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchText, setSearchText] = useState('');
  const [schedulingId, setSchedulingId] = useState(null);
  const [schedForms, setSchedForms] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [expandedTicket, setExpandedTicket] = useState(null);

  const zoneBreakdown = useMemo(() => {
    if (analytics?.zoneBreakdown?.length) return analytics.zoneBreakdown;
    // Fallback computation if analytics hasn't loaded yet
    const map = new Map();
    for (const loco of locomotives) {
      const key = `${loco.state}__${loco.zoneCode}`;
      if (!map.has(key)) {
        map.set(key, {
          state: loco.state,
          zoneCode: loco.zoneCode,
          totalTrains: 0,
          runningTrains: 0,
          healthyTrains: 0,
          inMaintenanceTrains: 0,
          criticalTrains: 0,
          warningTrains: 0,
          readyToScheduleTrains: 0,
          openTicketsCount: 0,
          completedTicketsCount: 0,
          locomotives: [],
        });
      }
      const b = map.get(key);
      const subs = Object.values(loco.subsystems || {});
      const hasCritical = subs.some((s) => s?.status === 'CRITICAL');
      const hasWarning = !hasCritical && subs.some((s) => s?.status === 'WARNING');
      const inMaint = ['MAINTENANCE_REQUIRED', 'IN_WORKSHOP'].includes(loco.operationalStatus);
      const isReady = loco.operationalStatus === 'READY_FOR_SCHEDULING';
      b.totalTrains += 1;
      if (!inMaint && !isReady) b.runningTrains += 1;
      if (!hasCritical && !hasWarning && !inMaint) b.healthyTrains += 1;
      if (inMaint) b.inMaintenanceTrains += 1;
      if (hasCritical) b.criticalTrains += 1;
      if (hasWarning) b.warningTrains += 1;
      if (isReady) b.readyToScheduleTrains += 1;
    }
    return Array.from(map.values());
  }, [analytics, locomotives]);

  const summary = useMemo(() => {
    if (analytics?.summary) return analytics.summary;
    return zoneBreakdown.reduce(
      (acc, z) => ({
        totalTrains: acc.totalTrains + z.totalTrains,
        runningTrains: acc.runningTrains + z.runningTrains,
        healthyTrains: acc.healthyTrains + z.healthyTrains,
        inMaintenanceTrains: acc.inMaintenanceTrains + z.inMaintenanceTrains,
        criticalTrains: acc.criticalTrains + z.criticalTrains,
        warningTrains: acc.warningTrains + z.warningTrains,
        readyToScheduleTrains: acc.readyToScheduleTrains + z.readyToScheduleTrains,
      }),
      {
        totalTrains: 0,
        runningTrains: 0,
        healthyTrains: 0,
        inMaintenanceTrains: 0,
        criticalTrains: 0,
        warningTrains: 0,
        readyToScheduleTrains: 0,
      }
    );
  }, [analytics, zoneBreakdown]);

  const readyToSchedule = useMemo(
    () => requests.filter((r) => r.status === 'SUPERVISOR_ACCEPTED'),
    [requests]
  );

  const filteredHistory = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return requests.filter((r) => {
      if (selectedZone !== 'ALL' && r.state !== selectedZone) return false;
      if (statusFilter === 'OPEN' && r.status === 'SCHEDULED') return false;
      if (statusFilter === 'SCHEDULED' && r.status !== 'SCHEDULED') return false;
      if (statusFilter === 'CRITICAL' && r.severity !== 'CRITICAL') return false;
      if (q) {
        const hay = `${r.ticketCode} ${r.nodeId} ${r.locomotiveName} ${r.state} ${r.workshopDepot} ${r.subsystem} ${r.faultSummary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, selectedZone, statusFilter, searchText]);

  const filteredZones = useMemo(() => {
    if (selectedZone === 'ALL') return zoneBreakdown;
    return zoneBreakdown.filter((z) => z.state === selectedZone);
  }, [zoneBreakdown, selectedZone]);

  function getScheduleForm(ticket) {
    return (
      schedForms[ticket._id] || {
        trainNumber: `12${Math.floor(100 + (ticket.nodeId?.charCodeAt(5) || 1) * 7)}`,
        trainName: 'LocoPulse Express',
        originStation: ticket.workshopDepot?.split(' ')[0] || 'Origin',
        destinationStation: 'New Delhi',
        departureTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
        priority: 'EXPRESS',
        remarks: 'Post-maintenance verified clearance',
      }
    );
  }

  async function handleQuickSchedule(e, ticket) {
    e.preventDefault();
    setBusyId(ticket._id);
    setFeedback('');
    try {
      const form = getScheduleForm(ticket);
      await api.scheduleTrain(ticket._id, form);
      setFeedback(`Train ${form.trainNumber} (${form.trainName}) scheduled for ${ticket.nodeId}!`);
      setSchedulingId(null);
      onRefresh();
    } catch (err) {
      setFeedback(`Error: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  function handleDownloadCsv() {
    const scopeLabel = selectedZone === 'ALL' ? 'All_Zones' : selectedZone.replace(/\s+/g, '_');
    const lines = [];

    lines.push('LOCOPULSE RAILWAY BOARD MAINTENANCE & FLEET REPORT');
    lines.push(`Generated At,${escapeCsv(new Date().toLocaleString())}`);
    lines.push(`Generated By,${escapeCsv(`${user.name} (${user.email})`)}`);
    lines.push(`Zone Scope,${escapeCsv(selectedZone === 'ALL' ? 'All Zones (National)' : selectedZone)}`);
    lines.push('');

    lines.push('SECTION 1: ZONE-WISE FLEET SUMMARY');
    lines.push(
      'State,Zone Code,Total Trains,Running Trains,Healthy Trains,In Maintenance,Critical State,Warning State,Ready to Schedule,Open Tickets,Completed Tickets'
    );
    for (const z of filteredZones) {
      lines.push(
        [
          z.state,
          z.zoneCode,
          z.totalTrains,
          z.runningTrains,
          z.healthyTrains,
          z.inMaintenanceTrains,
          z.criticalTrains,
          z.warningTrains,
          z.readyToScheduleTrains,
          z.openTicketsCount,
          z.completedTicketsCount,
        ]
          .map(escapeCsv)
          .join(',')
      );
    }

    lines.push('');
    lines.push('SECTION 2: MAINTENANCE HISTORY');
    lines.push(
      'Ticket Code,Node ID,Locomotive,Zone/State,Zone Code,Workshop Depot,Subsystem,Severity,Status,Fault Summary,Supervisor,Depot AMS,Engineer,Root Cause,Action Taken,Parts Replaced,Created At,Updated At'
    );

    for (const r of filteredHistory) {
      lines.push(
        [
          r.ticketCode,
          r.nodeId,
          r.locomotiveName,
          r.state,
          r.zoneCode,
          r.workshopDepot,
          config?.parameterRegister?.[r.subsystem]?.label || r.subsystem,
          r.severity,
          r.status,
          r.faultSummary,
          r.supervisorId?.name || 'Pending',
          r.assistantSupervisorId?.name || 'Pending',
          r.engineerId?.name || 'Pending',
          r.repairReport?.rootCause || '',
          r.repairReport?.actionTaken || '',
          r.repairReport?.partsReplaced || '',
          new Date(r.createdAt).toLocaleString(),
          new Date(r.updatedAt).toLocaleString(),
        ]
          .map(escapeCsv)
          .join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LocoPulse_Board_Report_${scopeLabel}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadPrintableReport() {
    const scopeTitle = selectedZone === 'ALL' ? 'All Railway Zones (National)' : `${selectedZone} Zone`;
    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>LocoPulse Railway Board Report - ${scopeTitle}</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 28px; }
  h1 { color: #0e294b; margin: 0 0 4px; font-size: 22px; }
  .meta { color: #475569; font-size: 12px; margin-bottom: 18px; }
  .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 20px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc; }
  .kpi b { display: block; font-size: 20px; color: #0e294b; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #0e294b; color: #fff; }
  h2 { color: #0e294b; font-size: 15px; margin: 18px 0 8px; border-bottom: 2px solid #c92a2a; padding-bottom: 4px; }
  @media print { body { margin: 12px; } }
</style>
</head>
<body>
  <h1>LocoPulse — Railway Board Zone Fleet & Maintenance Report</h1>
  <div class="meta">Scope: <strong>${scopeTitle}</strong> | Prepared by: ${user.name} | Generated: ${new Date().toLocaleString()}</div>
  <div class="kpis">
    <div class="kpi">Total Fleet<b>${summary.totalTrains}</b></div>
    <div class="kpi">Running Trains<b>${summary.runningTrains}</b></div>
    <div class="kpi">Healthy State<b>${summary.healthyTrains}</b></div>
    <div class="kpi">In Maintenance<b>${summary.inMaintenanceTrains}</b></div>
    <div class="kpi">Critical State<b>${summary.criticalTrains}</b></div>
  </div>
  <h2>1. Zone-Wise Operational Breakdown</h2>
  <table>
    <thead>
      <tr>
        <th>State / Zone</th><th>Total</th><th>Running</th><th>Healthy</th><th>In Maintenance</th><th>Critical</th><th>Warning</th><th>Ready to Schedule</th>
      </tr>
    </thead>
    <tbody>
      ${filteredZones
        .map(
          (z) =>
            `<tr><td>${z.state} (${z.zoneCode})</td><td>${z.totalTrains}</td><td>${z.runningTrains}</td><td>${z.healthyTrains}</td><td>${z.inMaintenanceTrains}</td><td>${z.criticalTrains}</td><td>${z.warningTrains}</td><td>${z.readyToScheduleTrains}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>
  <h2>2. Maintenance History (${filteredHistory.length} records)</h2>
  <table>
    <thead>
      <tr>
        <th>Ticket</th><th>Train</th><th>Zone / Depot</th><th>Subsystem</th><th>Severity</th><th>Status</th><th>Fault & Repair Summary</th><th>Updated</th>
      </tr>
    </thead>
    <tbody>
      ${filteredHistory
        .map(
          (r) =>
            `<tr>
              <td>${r.ticketCode}</td>
              <td>${r.nodeId} — ${r.locomotiveName}</td>
              <td>${r.state} (${r.zoneCode})<br/>${r.workshopDepot}</td>
              <td>${config?.parameterRegister?.[r.subsystem]?.label || r.subsystem}</td>
              <td>${r.severity}</td>
              <td>${r.status.replace(/_/g, ' ')}</td>
              <td>${r.faultSummary}${r.repairReport?.actionTaken ? `<br/><i>Action: ${r.repairReport.actionTaken}</i>` : ''}</td>
              <td>${new Date(r.updatedAt).toLocaleString()}</td>
            </tr>`
        )
        .join('')}
    </tbody>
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
      a.download = `LocoPulse_Inspection_Report_${new Date().toISOString().slice(0, 10)}.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Hero Header */}
      <div className="role-hero role-RAILWAY_BOARD animate-in">
        <div>
          <div style={{ fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.85 }}>
            National Command Center • Single-Man Railway Board
          </div>
          <h2 style={{ margin: '4px 0 4px', fontSize: '1.45rem' }}>
            Welcome, {user.name}
          </h2>
          <div style={{ fontSize: '0.84rem', opacity: 0.9 }}>
            Real-time visibility across all Indian Railway Zones: running fleets, workshop maintenance load, critical alerts, and post-repair scheduling.
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('telemetry')}>
            <Train size={15} /> All Fleet ({locomotives.length})
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleDownloadCsv}>
            <FileSpreadsheet size={15} /> Download Zone CSV Report
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleDownloadPrintableReport}>
            <FileText size={15} /> Print / Save PDF Report
          </button>
        </div>
      </div>

      {/* National KPI Cards */}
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
            <div className="kpi-value" style={{ color: 'var(--blue)' }}>{summary.runningTrains}</div>
            <div className="kpi-label">Running on Track</div>
          </div>
          <div className="kpi-icon" style={{ background: '#dbeafe', color: '#1d4ed8' }}>
            <Activity size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-3">
          <div>
            <div className="kpi-value" style={{ color: 'var(--green)' }}>{summary.healthyTrains}</div>
            <div className="kpi-label">Healthy State</div>
          </div>
          <div className="kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
            <ShieldCheck size={22} />
          </div>
        </div>

        <div className="kpi-card animate-in stagger-4">
          <div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>{summary.inMaintenanceTrains}</div>
            <div className="kpi-label">In Maintenance</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
            <Wrench size={22} />
          </div>
        </div>

        <div className={`kpi-card animate-in stagger-5 ${summary.criticalTrains > 0 ? 'pulse-critical' : ''}`}>
          <div>
            <div className="kpi-value" style={{ color: 'var(--red)' }}>{summary.criticalTrains}</div>
            <div className="kpi-label">Critical State</div>
          </div>
          <div className="kpi-icon" style={{ background: '#fee2e2', color: '#c92a2a' }}>
            <AlertTriangle size={22} />
          </div>
        </div>
      </div>

      {feedback && <div className="alert-banner alert-info">{feedback}</div>}

      {/* Zone-by-Zone Fleet Breakdown */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)' }}>Zone-Wise Locomotive Fleet Status</h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Click any zone row to filter maintenance history & reports below.
            </div>
          </div>
          {selectedZone !== 'ALL' && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedZone('ALL')}>
              Show All Zones
            </button>
          )}
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Zone / State</th>
                <th>Total</th>
                <th>Running</th>
                <th>Healthy</th>
                <th>In Maintenance</th>
                <th>Critical</th>
                <th>Warning</th>
                <th>Ready to Schedule</th>
                <th>Fleet Health Bar</th>
              </tr>
            </thead>
            <tbody>
              {zoneBreakdown.map((z) => {
                const healthyPct = z.totalTrains > 0 ? Math.round((z.healthyTrains / z.totalTrains) * 100) : 100;
                const isActive = selectedZone === z.state;
                return (
                  <tr
                    key={`${z.state}-${z.zoneCode}`}
                    onClick={() => setSelectedZone(isActive ? 'ALL' : z.state)}
                    style={{
                      cursor: 'pointer',
                      background: isActive ? '#eff6ff' : undefined,
                    }}
                  >
                    <td>
                      <strong style={{ color: 'var(--navy)' }}>{z.state}</strong>{' '}
                      <span className="status-badge status-INFO">{z.zoneCode}</span>
                    </td>
                    <td className="mono"><strong>{z.totalTrains}</strong></td>
                    <td><span className="status-badge status-ACTIVE">{z.runningTrains} Running</span></td>
                    <td><span className="status-badge status-NORMAL">{z.healthyTrains} Healthy</span></td>
                    <td><span className="status-badge status-WARNING">{z.inMaintenanceTrains} Maint.</span></td>
                    <td>
                      <span className={`status-badge ${z.criticalTrains > 0 ? 'status-CRITICAL' : 'status-NORMAL'}`}>
                        {z.criticalTrains} Critical
                      </span>
                    </td>
                    <td>
                      <span className={`status-badge ${z.warningTrains > 0 ? 'status-WARNING' : 'status-NORMAL'}`}>
                        {z.warningTrains} Warn
                      </span>
                    </td>
                    <td>
                      <span className="status-badge status-READY_FOR_SCHEDULING">
                        {z.readyToScheduleTrains} Ready
                      </span>
                    </td>
                    <td style={{ minWidth: 130 }}>
                      <div className="progress-bar-track">
                        <div
                          className="progress-bar-fill"
                          style={{
                            width: `${healthyPct}%`,
                            background: z.criticalTrains > 0 ? 'var(--red)' : healthyPct < 100 ? 'var(--amber)' : 'var(--green)',
                          }}
                        />
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--muted)', marginTop: 3 }}>{healthyPct}% healthy</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Post-Maintenance Train List Ready to Send to IRCTC */}
      <div className="card animate-in" style={{ borderLeft: '5px solid var(--green)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock size={18} color="var(--green)" /> Maintenance Completed — Ready to Send to IRCTC Team ({readyToSchedule.length})
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Repaired locomotives accepted by State Maintenance Supervisors and ready for Railway Board to forward to the IRCTC Scheduling Team.
            </div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigateTab('schedules')}>
            Open Send for Scheduling →
          </button>
        </div>

        {readyToSchedule.length === 0 ? (
          <div style={{ padding: 18, background: '#f8fafc', borderRadius: 8, color: 'var(--muted)', fontSize: '0.84rem' }}>
            No post-maintenance locomotives are waiting for scheduling right now. Once a Maintenance Supervisor accepts a completed repair, it will appear here immediately.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {readyToSchedule.map((ticket) => {
              const form = getScheduleForm(ticket);
              const isFormOpen = schedulingId === ticket._id;
              return (
                <div
                  key={ticket._id}
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid #bbf7d0',
                    background: '#f7fef9',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                    <div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)' }}>{ticket.ticketCode}</span>
                        <span className="status-badge status-SUPERVISOR_ACCEPTED">SUPERVISOR ACCEPTED</span>
                        <span className="status-badge status-INFO">{ticket.state} ({ticket.zoneCode})</span>
                      </div>
                      <div style={{ fontWeight: 700, marginTop: 4 }}>
                        {ticket.locomotiveName} — {config?.parameterRegister?.[ticket.subsystem]?.label || ticket.subsystem}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
                        Depot: <strong>{ticket.workshopDepot}</strong> • Engineer Action:{' '}
                        <strong>{ticket.repairReport?.actionTaken || 'Verified repair'}</strong>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setSchedulingId(isFormOpen ? null : ticket._id)}
                    >
                      <Train size={14} /> {isFormOpen ? 'Cancel' : 'Send to IRCTC Team'}
                    </button>
                  </div>

                  {isFormOpen && (
                    <form onSubmit={(e) => handleQuickSchedule(e, ticket)} style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #bbf7d0' }}>
                      <div className="grid-3" style={{ gap: 8 }}>
                        <input
                          className="form-control"
                          required
                          placeholder="Train Number"
                          value={form.trainNumber}
                          onChange={(e) =>
                            setSchedForms({ ...schedForms, [ticket._id]: { ...form, trainNumber: e.target.value } })
                          }
                        />
                        <input
                          className="form-control"
                          required
                          placeholder="Train Name"
                          value={form.trainName}
                          onChange={(e) =>
                            setSchedForms({ ...schedForms, [ticket._id]: { ...form, trainName: e.target.value } })
                          }
                        />
                        <select
                          className="form-control"
                          value={form.priority}
                          onChange={(e) =>
                            setSchedForms({ ...schedForms, [ticket._id]: { ...form, priority: e.target.value } })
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
                          value={form.originStation}
                          onChange={(e) =>
                            setSchedForms({ ...schedForms, [ticket._id]: { ...form, originStation: e.target.value } })
                          }
                        />
                        <input
                          className="form-control"
                          required
                          placeholder="Destination Station"
                          value={form.destinationStation}
                          onChange={(e) =>
                            setSchedForms({ ...schedForms, [ticket._id]: { ...form, destinationStation: e.target.value } })
                          }
                        />
                        <input
                          type="datetime-local"
                          className="form-control"
                          required
                          value={form.departureTime}
                          onChange={(e) =>
                            setSchedForms({ ...schedForms, [ticket._id]: { ...form, departureTime: e.target.value } })
                          }
                        />
                      </div>
                      <button type="submit" className="btn btn-success btn-sm" style={{ marginTop: 8 }} disabled={busyId === ticket._id}>
                        <CheckCircle2 size={14} /> {busyId === ticket._id ? 'Sending...' : 'Confirm & Send to IRCTC Team'}
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Zone Maintenance History + Report Download */}
      <div className="card animate-in">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)' }}>
              Zone-Wise Maintenance History ({filteredHistory.length})
            </h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Complete audit log of every locomotive fault, engineer repair, supervisor sign-off, and scheduling across zones.
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <Filter size={15} color="var(--muted)" />
            <select
              className="form-control"
              style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
              value={selectedZone}
              onChange={(e) => setSelectedZone(e.target.value)}
            >
              <option value="ALL">All Zones / States</option>
              {zoneBreakdown.map((z) => (
                <option key={z.state} value={z.state}>
                  {z.state} ({z.zoneCode})
                </option>
              ))}
            </select>

            <select
              className="form-control"
              style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              <option value="OPEN">In Progress / Open</option>
              <option value="SCHEDULED">Completed & Scheduled</option>
              <option value="CRITICAL">Critical Only</option>
            </select>

            <input
              className="form-control"
              style={{ width: 190, padding: '6px 10px', fontSize: '0.82rem' }}
              placeholder="Search ticket, train, depot..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />

            <button type="button" className="btn btn-primary btn-sm" onClick={handleDownloadCsv}>
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)', fontSize: '0.85rem' }}>
            No maintenance records match the current zone/status filter.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Train / Node</th>
                  <th>Zone & Depot</th>
                  <th>Subsystem</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th>Assigned Team</th>
                  <th>Repair Details</th>
                  <th>Audit</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.map((r) => (
                  <Fragment key={r._id}>
                    <tr>
                      <td className="mono"><strong>{r.ticketCode}</strong></td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{r.nodeId}</div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{r.locomotiveName}</div>
                      </td>
                      <td>
                        <div><strong>{r.state}</strong> ({r.zoneCode})</div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{r.workshopDepot}</div>
                      </td>
                      <td>{config?.parameterRegister?.[r.subsystem]?.label || r.subsystem}</td>
                      <td><span className={`status-badge status-${r.severity}`}>{r.severity}</span></td>
                      <td><span className={`status-badge status-${r.status}`}>{r.status.replace(/_/g, ' ')}</span></td>
                      <td style={{ fontSize: '0.75rem' }}>
                        <div>Sup: {r.supervisorId?.name || '—'}</div>
                        <div>AMS: {r.assistantSupervisorId?.name || '—'}</div>
                        <div>Eng: {r.engineerId?.name || '—'}</div>
                      </td>
                      <td style={{ maxWidth: 230, fontSize: '0.77rem' }}>
                        <div>{r.faultSummary}</div>
                        {r.repairReport?.actionTaken && (
                          <div style={{ color: 'var(--green)', marginTop: 2 }}>
                            <strong>Fix:</strong> {r.repairReport.actionTaken}
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setExpandedTicket(expandedTicket === r._id ? null : r._id)}
                        >
                          {expandedTicket === r._id ? 'Hide' : `Log (${r.history?.length || 0})`}
                        </button>
                      </td>
                    </tr>
                    {expandedTicket === r._id && (
                      <tr>
                        <td colSpan={9} style={{ background: '#f8fafc', padding: 12 }}>
                          <div style={{ fontWeight: 700, fontSize: '0.8rem', marginBottom: 6, color: 'var(--navy)' }}>
                            Full Maintenance Audit Trail — {r.ticketCode}
                          </div>
                          {(r.history || []).map((h, i) => (
                            <div key={i} style={{ fontSize: '0.77rem', marginBottom: 4 }}>
                              <span className="mono" style={{ color: 'var(--muted)' }}>
                                [{new Date(h.timestamp).toLocaleString()}]
                              </span>{' '}
                              <strong>{h.status}</strong> — {h.actorName} ({h.actorRole}): {h.note}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
