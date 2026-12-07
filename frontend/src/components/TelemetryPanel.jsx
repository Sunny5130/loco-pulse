import { useEffect, useState } from 'react';
import { api, API_BASE } from '../api';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Radio,
  Send,
  Zap,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

function MiniSparkline({ values = [], color = '#0e294b' }) {
  if (!values || values.length < 2) {
    return <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>Collecting...</span>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const w = 96;
  const h = 24;
  const points = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * w;
      const y = h - ((v - min) / range) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      <polyline fill="none" stroke={color} strokeWidth="1.8" points={points} />
    </svg>
  );
}

export default function TelemetryPanel({
  locomotives,
  config,
  simulatorStatus,
  mqttStatus,
  onRefresh,
  onNavigateWorkflow,
}) {
  const [selectedNodeId, setSelectedNodeId] = useState('LOCO-01');
  const [selectedSubsystem, setSelectedSubsystem] = useState('traction_motor');
  const [historyBySub, setHistoryBySub] = useState({});
  const [faultNode, setFaultNode] = useState('LOCO-01');
  const [faultSubsystem, setFaultSubsystem] = useState('traction_motor');
  const [busyFault, setBusyFault] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [showEspGuide, setShowEspGuide] = useState(false);
  const [espTestPayload, setEspTestPayload] = useState({
    temperature: '44.5',
    vibration: '0',
    current: '1.65',
    voltage: '12.2',
  });

  const selectedLoco = locomotives.find((l) => l.nodeId === selectedNodeId) || locomotives[0];
  const register = config?.parameterRegister || {};

  useEffect(() => {
    if (!selectedNodeId) return;
    api
      .getTelemetryHistory(selectedNodeId, selectedSubsystem, 25)
      .then((res) => {
        setHistoryBySub((prev) => ({
          ...prev,
          [`${selectedNodeId}:${selectedSubsystem}`]: res.readings || [],
        }));
      })
      .catch(() => {});
  }, [selectedNodeId, selectedSubsystem, locomotives]);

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
          ? `Fault triggered on ${faultNode} (${faultSubsystem}) → Ticket ${res.createdTicket.ticketCode} created and routed to ${res.createdTicket.state} Maintenance Supervisor.`
          : `Fault reading recorded on ${faultNode} (${faultSubsystem}). An open maintenance ticket already exists for this subsystem.`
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

  const currentHistory = historyBySub[`${selectedNodeId}:${selectedSubsystem}`] || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Top Status + Demo Fault Trigger Bar */}
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Radio size={18} color="var(--navy)" />
            <div>
              <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--navy)' }}>
                {mqttStatus?.brokerRunning
                  ? `MQTT Broker: Port ${mqttStatus?.brokerPort || 1883} (Active)`
                  : 'Cloud HTTP Telemetry Ingestion Active'}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                {mqttStatus?.brokerRunning ? (
                  <>
                    ESP32 Topic: <code className="mono">{mqttStatus?.esp32Topic || 'locopulse/LOCO-01/traction_motor'}</code>
                  </>
                ) : (
                  <>
                    ESP32 Endpoint: <code className="mono">{API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`}/telemetry/ingest</code>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            className={`btn btn-sm ${simulatorStatus?.node1FallbackSimulated ? 'btn-warning' : 'btn-outline'}`}
            onClick={handleToggleNode1Fallback}
            title="Enable simulated fallback on Node 1 Traction Motor when physical ESP32 is unplugged"
          >
            <Cpu size={14} />
            Node 1 Traction Demo Mode: {simulatorStatus?.node1FallbackSimulated ? 'ON' : 'OFF (ESP32 Only)'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => setShowEspGuide((v) => !v)}
          >
            <Zap size={14} />
            ESP32 Connection & Test
            {showEspGuide ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <select
            className="form-control"
            style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
            value={faultNode}
            onChange={(e) => setFaultNode(e.target.value)}
          >
            {locomotives.map((l) => (
              <option key={l.nodeId} value={l.nodeId}>
                {l.nodeId} ({l.state})
              </option>
            ))}
          </select>

          <select
            className="form-control"
            style={{ width: 'auto', padding: '6px 10px', fontSize: '0.82rem' }}
            value={faultSubsystem}
            onChange={(e) => setFaultSubsystem(e.target.value)}
          >
            {Object.entries(register).map(([key, spec]) => (
              <option key={key} value={key}>
                {spec.label}
              </option>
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

      {feedback && (
        <div
          className="alert-banner alert-info"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: 0 }}
        >
          <span>{feedback}</span>
          {onNavigateWorkflow && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onNavigateWorkflow}>
              Open Workflow Queue →
            </button>
          )}
        </div>
      )}

      {showEspGuide && (
        <div className="card" style={{ borderLeft: '4px solid var(--red)', background: '#fcfdff' }}>
          <div className="grid-2">
            <div>
              <h4 style={{ margin: '0 0 8px', color: 'var(--navy)' }}>
                Node 1 ESP32 Integration (12V DC Traction Motor)
              </h4>
              <p style={{ fontSize: '0.82rem', color: 'var(--muted)', margin: '0 0 8px' }}>
                Publish JSON from your ESP32 (LM35, SW-420, ACS712, Voltage Sensor) over <strong>MQTT</strong> or{' '}
                <strong>HTTP POST</strong>:
              </p>
              <pre
                style={{
                  background: '#0f172a',
                  color: '#e2e8f0',
                  padding: 12,
                  borderRadius: 8,
                  fontSize: '0.75rem',
                  overflowX: 'auto',
                  margin: 0,
                }}
              >{`HTTP POST (Vercel / Cloud & Local):
${API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`}/telemetry/ingest

MQTT Broker (Local / Persistent Server):
mqtt://<YOUR_PC_IP>:1883  |  Topic: locopulse/LOCO-01/traction_motor

Payload:
{
  "nodeId": "LOCO-01",
  "subsystem": "traction_motor",
  "source": "PHYSICAL_ESP32",
  "metrics": {
    "temperature": 42.5,
    "vibration": 0,
    "current": 1.45,
    "voltage": 12.1
  }
}`}</pre>
            </div>

            <form onSubmit={handleManualEspTest}>
              <h4 style={{ margin: '0 0 8px', color: 'var(--navy)' }}>
                Quick Test: Send Node 1 Physical Packet via HTTP
              </h4>
              <div className="grid-2" style={{ gap: 10 }}>
                <div className="form-group" style={{ marginBottom: 6 }}>
                  <label>Temperature (°C) [LM35]</label>
                  <input
                    className="form-control"
                    type="number"
                    step="0.1"
                    value={espTestPayload.temperature}
                    onChange={(e) => setEspTestPayload({ ...espTestPayload, temperature: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 6 }}>
                  <label>Vibration (0/1) [SW-420]</label>
                  <select
                    className="form-control"
                    value={espTestPayload.vibration}
                    onChange={(e) => setEspTestPayload({ ...espTestPayload, vibration: e.target.value })}
                  >
                    <option value="0">0 (Normal)</option>
                    <option value="1">1 (Vibration Detected)</option>
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 6 }}>
                  <label>Current (A) [ACS712]</label>
                  <input
                    className="form-control"
                    type="number"
                    step="0.01"
                    value={espTestPayload.current}
                    onChange={(e) => setEspTestPayload({ ...espTestPayload, current: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 6 }}>
                  <label>Voltage (V) [12V Bench]</label>
                  <input
                    className="form-control"
                    type="number"
                    step="0.1"
                    value={espTestPayload.voltage}
                    onChange={(e) => setEspTestPayload({ ...espTestPayload, voltage: e.target.value })}
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 8 }}>
                <Send size={14} /> Send Node 1 Packet Now
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 5 Locomotive Node Selector Cards */}
      <div className="grid-5">
        {locomotives.map((loco) => {
          const isSelected = loco.nodeId === selectedLoco?.nodeId;
          const subs = Object.entries(loco.subsystems || {});
          const worstStatus = subs.some(([, s]) => s.status === 'CRITICAL')
            ? 'CRITICAL'
            : subs.some(([, s]) => s.status === 'WARNING')
            ? 'WARNING'
            : 'NORMAL';

          return (
            <div
              key={loco.nodeId}
              className={`card loco-card ${isSelected ? 'selected' : ''} ${
                loco.isPhysicalTractionNode ? 'physical' : ''
              }`}
              onClick={() => setSelectedNodeId(loco.nodeId)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="mono" style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--navy)' }}>
                  {loco.nodeId}
                </span>
                <span className={`status-badge status-${worstStatus}`}>{worstStatus}</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.86rem', marginBottom: 3 }}>{loco.name}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--muted)', marginBottom: 8 }}>
                {loco.state} ({loco.zoneCode}) • {loco.nearestDepot}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span className={`status-badge status-${loco.operationalStatus}`}>
                  {loco.operationalStatus.replace(/_/g, ' ')}
                </span>
                {loco.isPhysicalTractionNode ? (
                  <span
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      color: loco.esp32Online ? 'var(--green)' : 'var(--red)',
                    }}
                  >
                    {loco.esp32Online ? '● ESP32 LIVE' : '○ ESP32 BENCH'}
                  </span>
                ) : (
                  <span style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>SIMULATED</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Locomotive 5 Subsystems & 19 Parameters */}
      {selectedLoco && (
        <div className="card">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              paddingBottom: 14,
              borderBottom: '1px solid var(--border)',
              marginBottom: 16,
            }}
          >
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)' }}>
                {selectedLoco.name} — Subsystem Telemetry (5 Subsystems, 19 Parameters)
              </h3>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 3 }}>
                Location: <strong>{selectedLoco.currentLocation}</strong> • Depot:{' '}
                <strong>{selectedLoco.nearestDepot}</strong> ({selectedLoco.state})
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {Object.entries(register).map(([subKey, spec]) => {
                const subState = selectedLoco.subsystems?.[subKey];
                const status = subState?.status || 'NORMAL';
                const active = selectedSubsystem === subKey;
                return (
                  <button
                    key={subKey}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setSelectedSubsystem(subKey)}
                  >
                    <span>{spec.label}</span>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background:
                          status === 'CRITICAL'
                            ? '#ef4444'
                            : status === 'WARNING'
                            ? '#f59e0b'
                            : '#22c55e',
                      }}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {register[selectedSubsystem] && (
            <div className="grid-2">
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--navy)' }}>
                    {register[selectedSubsystem].label} Parameters
                  </div>
                  <span
                    className={`status-badge ${
                      selectedLoco.isPhysicalTractionNode && selectedSubsystem === 'traction_motor'
                        ? 'status-CRITICAL'
                        : 'status-INFO'
                    }`}
                  >
                    {selectedLoco.isPhysicalTractionNode && selectedSubsystem === 'traction_motor'
                      ? selectedLoco.subsystems?.traction_motor?.source === 'PHYSICAL_ESP32'
                        ? 'PHYSICAL ESP32'
                        : 'ESP32 HARDWARE NODE'
                      : 'SIMULATED NODE'}
                  </span>
                </div>

                {register[selectedSubsystem].parameters.map((param) => {
                  const latestValues = selectedLoco.subsystems?.[selectedSubsystem]?.latestValues || {};
                  const val = latestValues[param.key];
                  const sparkValues = currentHistory
                    .map((r) => r.metrics?.[param.key])
                    .filter((v) => v !== undefined && v !== null)
                    .map(Number);

                  return (
                    <div key={param.key} className="param-row">
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{param.label}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                          Sample: {param.intervalSec === 0 ? 'Event-based' : `Every ${param.intervalSec}s`}
                          {param.samplesPerHour ? ` (${param.samplesPerHour.toLocaleString()}/hr)` : ''} • Normal:{' '}
                          {param.normalRange[0]}–{param.normalRange[1]} {param.unit}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                        <MiniSparkline values={sparkValues} />
                        <div className="param-val mono" style={{ minWidth: 85, textAlign: 'right' }}>
                          {val !== undefined && val !== null ? `${val} ${param.unit}` : '—'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--navy)', marginBottom: 10 }}>
                  <Activity size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  Recent Telemetry Stream ({selectedLoco.nodeId} • {register[selectedSubsystem].label})
                </div>

                <div
                  style={{
                    maxHeight: 280,
                    overflowY: 'auto',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    padding: 10,
                    background: '#f8fafc',
                  }}
                >
                  {currentHistory.length === 0 ? (
                    <div style={{ fontSize: '0.82rem', color: 'var(--muted)', padding: 12 }}>
                      {selectedLoco.isPhysicalTractionNode && selectedSubsystem === 'traction_motor'
                        ? 'Waiting for Node 1 ESP32 packets (via MQTT locopulse/LOCO-01/traction_motor or HTTP POST /api/telemetry/ingest). You can also enable Node 1 Traction Demo Mode above.'
                        : 'Waiting for next telemetry tick...'}
                    </div>
                  ) : (
                    [...currentHistory].reverse().slice(0, 12).map((item, idx) => (
                      <div
                        key={item._id || idx}
                        style={{
                          padding: '7px 8px',
                          borderBottom: '1px solid #e2e8f0',
                          fontSize: '0.77rem',
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div>
                          <span className={`status-badge status-${item.severity}`} style={{ marginRight: 6 }}>
                            {item.severity}
                          </span>
                          <span className="mono">
                            {Object.entries(item.metrics || {})
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(' | ')}
                          </span>
                        </div>
                        <div style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                          {item.protocol} • {new Date(item.recordedAt).toLocaleTimeString()}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
