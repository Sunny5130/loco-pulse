import { useEffect, useMemo, useState } from 'react';
import { api, API_BASE } from '../api';
import AreaSparkline from './AreaSparkline';
import TelemetryTrendChart from './TelemetryTrendChart';
import { getParamStatus } from '../lib/telemetry';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  FileText,
  LineChart,
  MapPin,
  Radio,
  Send,
  Sliders,
  Train,
  Wrench,
} from 'lucide-react';

const SUB_SHORT_LABELS = {
  traction_motor: 'Motor',
  gearbox: 'Gearbox',
  transformer: 'Transf.',
  cooling_system: 'Cooling',
  braking_system: 'Braking',
};

function specialtyToSubsystem(specialty) {
  const map = {
    TRACTION_MOTOR: 'traction_motor',
    GEARBOX: 'gearbox',
    TRANSFORMER: 'transformer',
    COOLING_SYSTEM: 'cooling_system',
    BRAKING_SYSTEM: 'braking_system',
  };
  return map[specialty] || null;
}

function formatProtocolLabel(protocol, source) {
  if (protocol === 'ESP32 → AWS IoT' || protocol === 'AWS Cloud') return protocol;
  if (source === 'AWS_CLOUD') return 'AWS Cloud';
  if (source === 'PHYSICAL_ESP32') return 'ESP32 Hardware';
  if (protocol === 'MQTT') return 'MQTT Stream';
  if (protocol === 'HTTP_REST') return 'REST Ingest';
  return 'Live Sensor';
}

function ParamGaugeBar({ param, value, status, equipmentProfile, isAwsMode }) {
  if (isAwsMode || equipmentProfile === 'WAG9_REFERENCE') {
    const label =
      value === undefined || value === null
        ? 'No reading in latest window'
        : `State: ${status}`;
    return (
      <div style={{ fontSize: '0.71rem', color: 'var(--muted)' }}>
        <span>{label}</span>
      </div>
    );
  }

  if (param.isBinary) {
    if (value === undefined || value === null) {
      return <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>Not available in latest window</div>;
    }
    const triggered = Number(value) >= 1;
    return (
      <div style={{ fontSize: '0.73rem', color: triggered ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
        {triggered ? 'Vibration Anomaly Detected (1)' : 'Steady — No Vibration Spike (0)'}
      </div>
    );
  }

  const [normMin, normMax] = param.normalRange || [0, 100];
  const minBound =
    param.lowCriticalThreshold !== undefined
      ? Math.min(param.lowCriticalThreshold * 0.85, normMin)
      : Math.max(0, normMin * 0.7);
  const maxBound =
    param.criticalThreshold !== undefined
      ? Math.max(param.criticalThreshold * 1.15, normMax)
      : normMax * 1.25;
  const span = maxBound - minBound || 1;

  const pct = (v) => Math.min(100, Math.max(0, ((v - minBound) / span) * 100));
  const normLeft = pct(normMin);
  const normWidth = Math.max(6, pct(normMax) - normLeft);
  const markerPos = value !== undefined && value !== null ? pct(Number(value)) : normLeft + normWidth / 2;

  const markerColor =
    status === 'CRITICAL' ? '#c92a2a' : status === 'WARNING' ? '#d97706' : '#15803d';

  return (
    <div>
      <div className="gauge-track">
        <div
          className="gauge-normal-zone"
          style={{ left: `${normLeft}%`, width: `${normWidth}%` }}
        />
        {value !== undefined && value !== null && (
          <div
            className="gauge-marker"
            style={{ left: `${markerPos}%`, background: markerColor }}
          />
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.69rem', color: 'var(--muted)', marginTop: 4 }}>
        <span>Safe: {normMin}–{normMax} {param.unit}</span>
        <span>
          {param.criticalThreshold !== undefined
            ? `Crit ≥ ${param.criticalThreshold} ${param.unit}`
            : param.lowCriticalThreshold !== undefined
            ? `Crit ≤ ${param.lowCriticalThreshold} ${param.unit}`
            : ''}
        </span>
      </div>
    </div>
  );
}

export default function TelemetryPanel({
  user,
  locomotives,
  config,
  simulatorStatus,
  mqttStatus,
  awsCloudStatus,
  initialNodeId,
  initialSubsystem,
  onRefresh,
  onNavigateWorkflow,
}) {
  const isEngineer = user?.role === 'MAINTENANCE_ENGINEER';
  const isAwsMode = Boolean(awsCloudStatus?.enabled);
  const engineerSubKey = specialtyToSubsystem(user?.specialty);

  const [selectedNodeId, setSelectedNodeId] = useState(initialNodeId || locomotives[0]?.nodeId || 'LOCO-01');
  const [selectedSubsystem, setSelectedSubsystem] = useState(
    initialSubsystem || engineerSubKey || 'traction_motor'
  );
  const [historyBySub, setHistoryBySub] = useState({});
  const [showTools, setShowTools] = useState(false);
  const [showEspGuide, setShowEspGuide] = useState(false);
  const [faultNode, setFaultNode] = useState(locomotives[0]?.nodeId || 'LOCO-01');
  const [faultSubsystem, setFaultSubsystem] = useState('traction_motor');
  const [busyFault, setBusyFault] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [showExport, setShowExport] = useState(false);
  const [exportDays, setExportDays] = useState(10);
  const [exportScope, setExportScope] = useState('subsystem');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportNote, setExportNote] = useState(null);
  const [espTestPayload, setEspTestPayload] = useState({
    temperature: '44.5',
    vibration: '0',
    current: '1.65',
    voltage: '12.2',
  });

  useEffect(() => {
    if (initialNodeId) setSelectedNodeId(initialNodeId);
  }, [initialNodeId]);

  useEffect(() => {
    if (initialSubsystem) setSelectedSubsystem(initialSubsystem);
  }, [initialSubsystem]);

  useEffect(() => {
    if (locomotives.length > 0 && !locomotives.some((l) => l.nodeId === selectedNodeId)) {
      setSelectedNodeId(locomotives[0].nodeId);
    }
    if (locomotives.length > 0 && !locomotives.some((l) => l.nodeId === faultNode)) {
      setFaultNode(locomotives[0].nodeId);
    }
  }, [locomotives, selectedNodeId, faultNode]);

  const selectedLoco = locomotives.find((l) => l.nodeId === selectedNodeId) || locomotives[0];
  const register = config?.parameterRegister || {};

  useEffect(() => {
    if (!selectedLoco?.nodeId) return;
    api
      .getTelemetryHistory(selectedLoco.nodeId, selectedSubsystem, 25)
      .then((res) => {
        setHistoryBySub((prev) => ({
          ...prev,
          [`${selectedLoco.nodeId}:${selectedSubsystem}`]: res.readings || [],
        }));
      })
      .catch(() => {});
  }, [selectedLoco?.nodeId, selectedSubsystem, locomotives]);

  const currentHistory = historyBySub[`${selectedLoco?.nodeId}:${selectedSubsystem}`] || [];

  const paramLabelLookup = useMemo(() => {
    const map = {};
    const spec = register[selectedSubsystem];
    if (spec?.parameters) {
      for (const p of spec.parameters) {
        map[p.key] = { label: p.label, unit: p.unit };
      }
    }
    return map;
  }, [register, selectedSubsystem]);

  async function handleDownloadReadings() {
    if (!selectedLoco?.nodeId) return;
    setExportBusy(true);
    setExportNote(null);
    try {
      const result = await api.downloadTelemetryExport({
        nodeId: selectedLoco.nodeId,
        subsystem: exportScope === 'all' ? 'all' : selectedSubsystem,
        days: exportDays,
        format: 'pdf',
      });

      if (result.rows === 0) {
        setExportNote({
          error: true,
          text: `No archived readings found for ${selectedLoco.nodeId} in the last ${exportDays} ${
            exportDays === 1 ? 'day' : 'days'
          }. The archive fills as readings arrive, so an older window may still be empty.`,
        });
        return;
      }

      const covered =
        result.from && result.to
          ? ` covering ${new Date(result.from).toLocaleString()} → ${new Date(result.to).toLocaleString()}`
          : '';
      const printed =
        result.printedRows && result.printedRows < result.rows
          ? ` The report prints the most recent ${result.printedRows} of them.`
          : '';
      setExportNote({
        error: false,
        text: `Downloaded ${result.filename} — ${result.rows} readings${covered}.${printed}`,
      });
    } catch (err) {
      setExportNote({ error: true, text: `Download failed: ${err.message}` });
    } finally {
      setExportBusy(false);
    }
  }

  async function handleTriggerFault() {
    setBusyFault(true);
    setFeedback('');
    try {
      const res = await api.triggerFault({
        nodeId: faultNode,
        subsystem: faultSubsystem,
      });
      setFeedback(
        res.createdTicket
          ? `Fault triggered on ${faultNode} (${register[faultSubsystem]?.label || faultSubsystem}) → Ticket ${res.createdTicket.ticketCode} created.`
          : `Fault reading recorded on ${faultNode}. An open ticket already exists for this subsystem.`
      );
      onRefresh();
    } catch (err) {
      setFeedback(`Error: ${err.message}`);
    } finally {
      setBusyFault(false);
    }
  }

  async function handleToggleNode1Fallback() {
    try {
      await api.setSimulatorConfig({
        node1Fallback: !simulatorStatus?.node1FallbackSimulated,
      });
      onRefresh();
    } catch (err) {
      setFeedback(err.message);
    }
  }

  async function handleManualEspTest(e) {
    e.preventDefault();
    setFeedback('');
    try {
      const res = await api.ingestTelemetry({
        nodeId: 'LOCO-01',
        subsystem: 'traction_motor',
        source: 'PHYSICAL_ESP32',
        metrics: {
          temperature: Number(espTestPayload.temperature),
          vibration: Number(espTestPayload.vibration),
          current: Number(espTestPayload.current),
          voltage: Number(espTestPayload.voltage),
        },
      });
      setFeedback(
        `ESP32 Packet Ingested (${res.severity}). ${
          res.createdTicket ? `Ticket ${res.createdTicket} created!` : ''
        }`
      );
      onRefresh();
    } catch (err) {
      setFeedback(err.message);
    }
  }

  if (locomotives.length === 0) {
    return (
      <div className="card animate-in" style={{ padding: 40, textAlign: 'center', color: 'var(--muted)' }}>
        <Train size={32} color="var(--navy)" style={{ marginBottom: 8, opacity: 0.75 }} />
        <h3 style={{ margin: '0 0 6px', color: 'var(--navy)' }}>No Locomotives Assigned Yet</h3>
        <p style={{ margin: 0, fontSize: '0.88rem' }}>
          {isEngineer
            ? 'Live diagnostics will appear here once your Depot Assistant Supervisor assigns a locomotive repair to you.'
            : 'Live diagnostics will appear here once your State Maintenance Supervisor dispatches a locomotive to your depot.'}
        </p>
      </div>
    );
  }

  const selectedSubState = selectedLoco?.subsystems?.[selectedSubsystem] || {};
  const selectedSubStatus = selectedSubState.status || 'NORMAL';
  const activeSpec = register[selectedSubsystem];

  return (
    <div className="animate-in" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Clean Header Bar */}
      <div
        className="card"
        style={{
          padding: '14px 18px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div>
          <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: '1.08rem' }}>
            {user?.role === 'RAILWAY_BOARD'
              ? 'All-India Train Health Check'
              : user?.role === 'MAINTENANCE_SUPERVISOR'
              ? `${user.state} (${user.zoneCode}) Zone Fleet Diagnostics`
              : user?.role === 'MAINTENANCE_ENGINEER'
              ? 'Assigned Locomotive Diagnostics'
              : `${user?.depot || 'Depot'} Assigned Maintenance Train Health`}
          </h3>
          {isEngineer && (
            <div style={{ fontSize: '0.79rem', color: 'var(--muted)', marginTop: 2 }}>
              Monitor live subsystem readings, freshness, and sensor logs for your assigned train.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {!isEngineer && !isAwsMode && (
            <button
              type="button"
              className={`btn btn-sm ${showTools ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setShowTools((v) => !v)}
            >
              <Sliders size={14} /> Diagnostics &amp; Fault Test Tools
              {showTools ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>
      </div>

      {awsCloudStatus?.lastError && (
        <div className="alert-banner alert-error" style={{ margin: 0 }}>
          <strong>AWS Cloud Warning:</strong> {awsCloudStatus.lastError} Showing last stored locomotive readings.
        </div>
      )}

      {/* Collapsible Hardware & Fault Test Panel (only when local simulator mode is active) */}
      {!isEngineer && !isAwsMode && showTools && (
        <div className="card animate-in" style={{ background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Radio size={16} color="var(--navy)" />
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--navy)' }}>
                  {mqttStatus?.brokerRunning
                    ? `MQTT Broker Port ${mqttStatus?.brokerPort || 1883} Active`
                    : 'HTTP Telemetry Ingestion Active'}
                </span>
              </div>

              <button
                type="button"
                className={`btn btn-sm ${simulatorStatus?.node1FallbackSimulated ? 'btn-warning' : 'btn-outline'}`}
                onClick={handleToggleNode1Fallback}
              >
                <Cpu size={14} />
                Node 1 Demo Mode: {simulatorStatus?.node1FallbackSimulated ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setShowEspGuide((v) => !v)}
              >
                ESP32 Setup {showEspGuide ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <select
                className="form-control"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '0.8rem' }}
                value={faultNode}
                onChange={(e) => setFaultNode(e.target.value)}
              >
                {locomotives.map((l) => (
                  <option key={l.nodeId} value={l.nodeId}>
                    {l.nodeId} — {l.state}
                  </option>
                ))}
              </select>

              <select
                className="form-control"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '0.8rem' }}
                value={faultSubsystem}
                onChange={(e) => setFaultSubsystem(e.target.value)}
              >
                {Object.entries(register).map(([key, spec]) => (
                  <option key={key} value={key}>{spec.label}</option>
                ))}
              </select>

              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busyFault}
                onClick={handleTriggerFault}
              >
                <AlertTriangle size={14} />
                {busyFault ? 'Triggering...' : 'Simulate Fault Alert'}
              </button>
            </div>
          </div>

          {showEspGuide && (
            <div className="grid-2" style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--navy)', marginBottom: 6 }}>
                  Node 1 ESP32 Endpoint
                </div>
                <pre
                  style={{
                    background: '#0f172a',
                    color: '#e2e8f0',
                    padding: 10,
                    borderRadius: 8,
                    fontSize: '0.73rem',
                    overflowX: 'auto',
                    margin: 0,
                  }}
                >{`POST ${API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`}/telemetry/ingest
MQTT Topic: locopulse/LOCO-01/traction_motor`}</pre>
              </div>

              <form onSubmit={handleManualEspTest} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                <div style={{ flex: '1 1 90px' }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>Temp (°C)</label>
                  <input className="form-control" type="number" step="0.1" value={espTestPayload.temperature} onChange={(e) => setEspTestPayload({ ...espTestPayload, temperature: e.target.value })} />
                </div>
                <div style={{ flex: '1 1 90px' }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>Vibration</label>
                  <select className="form-control" value={espTestPayload.vibration} onChange={(e) => setEspTestPayload({ ...espTestPayload, vibration: e.target.value })}>
                    <option value="0">0 (Normal)</option>
                    <option value="1">1 (Fault)</option>
                  </select>
                </div>
                <div style={{ flex: '1 1 90px' }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>Current (A)</label>
                  <input className="form-control" type="number" step="0.01" value={espTestPayload.current} onChange={(e) => setEspTestPayload({ ...espTestPayload, current: e.target.value })} />
                </div>
                <div style={{ flex: '1 1 90px' }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>Voltage (V)</label>
                  <input className="form-control" type="number" step="0.1" value={espTestPayload.voltage} onChange={(e) => setEspTestPayload({ ...espTestPayload, voltage: e.target.value })} />
                </div>
                <button type="submit" className="btn btn-primary btn-sm">
                  <Send size={13} /> Send
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {feedback && (
        <div
          className="alert-banner alert-info"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: 0 }}
        >
          <span>{feedback}</span>
          {onNavigateWorkflow && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onNavigateWorkflow}>
              Open Request Status →
            </button>
          )}
        </div>
      )}

      {/* Locomotive Selector Cards with 5-Subsystem Health Strip */}
      <div className="diag-loco-strip">
        {locomotives.map((loco) => {
          const isSelected = loco.nodeId === selectedLoco?.nodeId;
          const subs = Object.entries(loco.subsystems || {});
          const worstStatus = subs.some(([, s]) => s.status === 'CRITICAL')
            ? 'CRITICAL'
            : subs.some(([, s]) => s.status === 'WARNING')
            ? 'WARNING'
            : subs.some(([, s]) => s.status === 'UNKNOWN')
            ? 'UNKNOWN'
            : 'NORMAL';
          return (
            <button
              key={loco.nodeId}
              type="button"
              className={`diag-loco-card sev-${worstStatus} ${isSelected ? 'selected' : ''}`}
              onClick={() => setSelectedNodeId(loco.nodeId)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="mono" style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--navy)' }}>
                  {loco.nodeId}
                </span>
                <span className={`status-badge status-${worstStatus}`}>{worstStatus}</span>
              </div>

              <div style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--text)', marginTop: 6 }}>
                {loco.name}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--muted)', marginTop: 2 }}>
                {loco.currentLocation} • {loco.nearestDepot}
              </div>

              <div className="diag-sub-dots">
                {Object.keys(SUB_SHORT_LABELS).map((subKey) => {
                  const st = loco.subsystems?.[subKey]?.status || 'NORMAL';
                  return (
                    <div key={subKey} className={`diag-sub-pill ${st}`} title={`${register[subKey]?.label || subKey}: ${st}`}>
                      {SUB_SHORT_LABELS[subKey]}
                    </div>
                  );
                })}
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Diagnostics Console */}
      {selectedLoco && (
        <div className="diag-console">
          {/* Console Header */}
          <div className="diag-console-head">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontWeight: 800, color: 'var(--navy)', fontSize: '0.95rem' }}>
                  {selectedLoco.nodeId}
                </span>
                <span className={`status-badge status-${selectedSubStatus}`}>
                  {activeSpec?.label || selectedSubsystem}: {selectedSubStatus}
                </span>
                {selectedLoco.isPhysicalTractionNode && selectedSubsystem === 'traction_motor' && (
                  <span className="status-badge status-INFO">
                    {selectedLoco.esp32Online ? 'ESP32 Connected' : 'ESP32 Bench Node'}
                  </span>
                )}
              </div>
              <h3 style={{ margin: '5px 0 3px', color: 'var(--text)', fontSize: '1.12rem' }}>
                {selectedLoco.name} — {selectedLoco.model}
              </h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.8rem', color: 'var(--muted)' }}>
                <MapPin size={14} />
                <span>
                  Location: <strong>{selectedLoco.currentLocation}</strong> • Depot:{' '}
                  <strong>{selectedLoco.nearestDepot}</strong> ({selectedLoco.state})
                </span>
              </div>
            </div>

            <div style={{ textAlign: 'right', fontSize: '0.77rem', color: 'var(--muted)' }}>
              <div>Last Reading</div>
              <strong style={{ color: 'var(--navy)' }}>
                {selectedSubState.lastUpdatedAt
                  ? new Date(selectedSubState.lastUpdatedAt).toLocaleTimeString()
                  : 'Syncing…'}
              </strong>
            </div>
          </div>

          {/* Subsystem Selector Tabs */}
          <div className="diag-sub-tabs">
            {Object.entries(register).map(([subKey, spec]) => {
              const st = selectedLoco.subsystems?.[subKey]?.status || 'NORMAL';
              const active = selectedSubsystem === subKey;

              return (
                <button
                  key={subKey}
                  type="button"
                  className={`diag-sub-tab ${active ? 'active' : ''}`}
                  onClick={() => setSelectedSubsystem(subKey)}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background:
                        st === 'CRITICAL'
                          ? '#ef4444'
                          : st === 'WARNING'
                          ? '#f59e0b'
                          : st === 'UNKNOWN'
                          ? '#94a3b8'
                          : '#22c55e',
                    }}
                  />
                  <span>{spec.label}</span>
                </button>
              );
            })}
          </div>

          {/* Subsystem Parameters + Clean Tabular History */}
          {activeSpec && (
            <div style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 18 }}>
              {/* Parameter Instrument Grid */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Wrench size={15} /> {activeSpec.label} Live Sensor Gauges
                  </div>
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                    {activeSpec.parameters.length} Monitored Parameters
                  </span>
                </div>

                <div className="param-cards-grid">
                  {activeSpec.parameters.map((param) => {
                    const latestValues = selectedSubState.latestValues || {};
                    const val = latestValues[param.key];
                    const pStatus =
                      selectedSubState.parameterStatuses?.[param.key] ||
                      (isAwsMode
                        ? val === undefined || val === null
                          ? selectedSubStatus === 'UNKNOWN' || selectedSubState.dataStatus === 'NO_DATA'
                            ? 'UNKNOWN'
                            : selectedSubStatus
                          : selectedSubStatus
                        : val === undefined || val === null
                        ? selectedSubStatus === 'UNKNOWN'
                          ? 'UNKNOWN'
                          : 'NORMAL'
                        : getParamStatus(param, val));
                    const sparkValues = currentHistory
                      .map((r) => r.metrics?.[param.key])
                      .filter((v) => v !== undefined && v !== null)
                      .map(Number);

                    return (
                      <div key={param.key} className={`param-instrument-card ${pStatus}`}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text)' }}>
                              {param.label}
                            </div>
                            <div style={{ fontSize: '0.71rem', color: 'var(--muted)' }}>
                              {param.intervalSec === 0 ? 'Event-triggered' : `Sampled every ${param.intervalSec}s`}
                            </div>
                          </div>
                          <span className={`status-badge status-${pStatus}`} style={{ fontSize: '0.67rem' }}>
                            {pStatus === 'NORMAL' ? (
                              <><CheckCircle2 size={11} /> Healthy</>
                            ) : pStatus === 'UNKNOWN' ? (
                              'Unknown'
                            ) : (
                              <><AlertTriangle size={11} /> {pStatus}</>
                            )}
                          </span>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                          <div
                            className="mono"
                            style={{
                              fontSize: '1.35rem',
                              fontWeight: 800,
                              color:
                                pStatus === 'CRITICAL'
                                  ? 'var(--red)'
                                  : pStatus === 'WARNING'
                                  ? 'var(--amber)'
                                  : pStatus === 'UNKNOWN'
                                  ? 'var(--muted)'
                                  : 'var(--navy)',
                            }}
                          >
                            {val !== undefined && val !== null ? `${val} ${param.unit}` : 'N/A'}
                          </div>
                          <AreaSparkline values={sparkValues} status={pStatus} />
                        </div>

                        <ParamGaugeBar
                          param={param}
                          value={val}
                          status={pStatus}
                          equipmentProfile={selectedSubState.equipmentProfile}
                          isAwsMode={isAwsMode}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Combined Multi-Sensor Trend Chart (time × sensor value) */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <LineChart size={15} /> {activeSpec.label} Combined Sensor Trend
                  </div>
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                    Last {currentHistory.length} readings
                  </span>
                </div>

                <TelemetryTrendChart
                  parameters={activeSpec.parameters}
                  history={currentHistory}
                  subsystemLabel={activeSpec.label}
                />
              </div>

              {/* Clean Human-Readable Recent Readings Table */}
              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                    marginBottom: 10,
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Activity size={15} /> Recent {activeSpec.label} Readings Log
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${showExport ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setShowExport((v) => !v)}
                  >
                    <Download size={14} /> Download Sensor Data
                    {showExport ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                </div>

                {showExport && (
                  <div
                    className="animate-in"
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      background: '#f8fafc',
                      padding: '12px 14px',
                      marginBottom: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      PDF report of the archived sensor readings for <strong>{selectedLoco.nodeId}</strong> — up to the
                      last 10 days: per-parameter min/average/max summary, severity breakdown, and the reading table
                      with timestamps, values with units and feed source.
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                      <div style={{ flex: '1 1 140px' }}>
                        <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>Time range</label>
                        <select
                          className="form-control"
                          value={exportDays}
                          onChange={(e) => setExportDays(Number(e.target.value))}
                        >
                          <option value={1}>Last 24 hours</option>
                          <option value={3}>Last 3 days</option>
                          <option value={7}>Last 7 days</option>
                          <option value={10}>Last 10 days</option>
                        </select>
                      </div>

                      <div style={{ flex: '1 1 180px' }}>
                        <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>Subsystem</label>
                        <select
                          className="form-control"
                          value={exportScope}
                          onChange={(e) => setExportScope(e.target.value)}
                        >
                          <option value="subsystem">{activeSpec.label} only</option>
                          <option value="all">All 5 subsystems</option>
                        </select>
                      </div>

                      <div style={{ flex: '1 1 140px' }}>
                        <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--muted)' }}>File format</label>
                        <div
                          className="form-control"
                          style={{ display: 'flex', alignItems: 'center', gap: 7, background: '#fff', color: 'var(--text)' }}
                        >
                          <FileText size={14} color="var(--navy)" /> PDF report
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={exportBusy}
                        onClick={handleDownloadReadings}
                      >
                        <Download size={14} /> {exportBusy ? 'Preparing…' : 'Download PDF'}
                      </button>
                    </div>

                    {exportNote && (
                      <div
                        style={{
                          fontSize: '0.77rem',
                          color: exportNote.error ? 'var(--red)' : 'var(--green)',
                          fontWeight: 600,
                        }}
                      >
                        {exportNote.text}
                      </div>
                    )}
                  </div>
                )}

                {currentHistory.length === 0 ? (
                  <div style={{ padding: 18, borderRadius: 8, background: '#f8fafc', color: 'var(--muted)', fontSize: '0.83rem' }}>
                    {selectedLoco.isPhysicalTractionNode && selectedSubsystem === 'traction_motor'
                      ? 'Waiting for physical ESP32 sensor packets from Node 1.'
                      : 'Collecting initial sensor samples…'}
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Status</th>
                          <th>Recorded Sensor Values</th>
                          <th>Feed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...currentHistory].reverse().slice(0, 8).map((item, idx) => (
                          <tr key={item._id || idx}>
                            <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                              {new Date(item.recordedAt).toLocaleTimeString()}
                            </td>
                            <td>
                              <span className={`status-badge status-${item.severity}`}>{item.severity}</span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                {Object.entries(item.metrics || {}).map(([k, v]) => {
                                  const meta = paramLabelLookup[k];
                                  return (
                                    <span
                                      key={k}
                                      style={{
                                        background: '#f1f5f9',
                                        padding: '2px 8px',
                                        borderRadius: 6,
                                        fontSize: '0.76rem',
                                      }}
                                    >
                                      <strong>{meta?.label || k.replace(/_/g, ' ')}:</strong>{' '}
                                      <span className="mono">
                                        {v} {meta?.unit || ''}
                                      </span>
                                    </span>
                                  );
                                })}
                              </div>
                            </td>
                            <td style={{ whiteSpace: 'nowrap', fontSize: '0.77rem', color: 'var(--muted)' }}>
                              {formatProtocolLabel(item.protocol, item.source)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
