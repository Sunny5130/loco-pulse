import { useCallback, useEffect, useState } from 'react';
import { api, connectWebSocket, getToken, setToken } from './api';
import AuthPage from './components/AuthPage';
import TelemetryPanel from './components/TelemetryPanel';
import WorkflowBoard from './components/WorkflowBoard';
import SchedulesPanel from './components/SchedulesPanel';
import { Activity, CalendarClock, ClipboardList, LogOut } from 'lucide-react';

export default function App() {
  const [config, setConfig] = useState(null);
  const [bootError, setBootError] = useState('');
  const [user, setUser] = useState(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('telemetry'); // 'telemetry' | 'workflow' | 'schedules'

  const [locomotives, setLocomotives] = useState([]);
  const [simulatorStatus, setSimulatorStatus] = useState(null);
  const [mqttStatus, setMqttStatus] = useState(null);
  const [requests, setRequests] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [syncMode, setSyncMode] = useState('polling'); // 'ws' | 'polling'

  const loadDashboardData = useCallback(async () => {
    if (!getToken()) return;
    try {
      const [locoRes, reqRes, schedRes] = await Promise.all([
        api.getLocomotives(),
        api.getRequests(),
        api.getSchedules(),
      ]);
      setLocomotives(locoRes.locomotives || []);
      setSimulatorStatus(locoRes.simulator || null);
      setMqttStatus(locoRes.mqtt || null);
      setRequests(reqRes.requests || []);
      setSchedules(schedRes.schedules || []);
    } catch {
      // Handled on next poll or auth reset
    }
  }, []);

  useEffect(() => {
    async function init() {
      try {
        const cfg = await api.getConfig();
        setConfig(cfg);
        if (getToken()) {
          const meRes = await api.me();
          setUser(meRes.user);
        }
      } catch (err) {
        setBootError(err.message || 'Unable to reach backend API.');
        setToken(null);
        setUser(null);
      } finally {
        setBootLoading(false);
      }
    }
    init();
  }, []);

  useEffect(() => {
    if (!user) return;
    loadDashboardData();

    const ws = connectWebSocket(
      (msg) => {
        if (msg.type === 'TELEMETRY_UPDATE') {
          const p = msg.payload;
          setLocomotives((prev) =>
            prev.map((loco) => {
              if (loco.nodeId !== p.nodeId) return loco;
              return {
                ...loco,
                operationalStatus: p.operationalStatus || loco.operationalStatus,
                esp32Online: p.source === 'PHYSICAL_ESP32' ? true : loco.esp32Online,
                subsystems: {
                  ...loco.subsystems,
                  [p.subsystem]: {
                    status: p.severity,
                    source: p.source,
                    latestValues: p.metrics,
                    lastUpdatedAt: p.recordedAt,
                  },
                },
              };
            })
          );
        } else if (
          msg.type === 'MAINTENANCE_REQUEST_CREATED' ||
          msg.type === 'MAINTENANCE_REQUEST_UPDATED' ||
          msg.type === 'TRAIN_SCHEDULED'
        ) {
          loadDashboardData();
        }
      },
      setSyncMode
    );

    return () => {
      ws?.close();
    };
  }, [user, loadDashboardData]);

  useEffect(() => {
    if (!user) return;
    const pollIntervalMs = syncMode === 'ws' ? 10000 : 3000;
    const refreshTimer = setInterval(loadDashboardData, pollIntervalMs);
    return () => clearInterval(refreshTimer);
  }, [user, loadDashboardData, syncMode]);

  function handleAuthSuccess(token, loggedInUser) {
    setToken(token);
    setUser(loggedInUser);
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    setRequests([]);
    setLocomotives([]);
  }

  if (bootLoading) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--navy)' }}>
        Loading LocoPulse Platform...
      </div>
    );
  }

  if (!user) {
    return <AuthPage config={config} bootError={bootError} onAuthSuccess={handleAuthSuccess} />;
  }

  const openRequestsCount = requests.filter((r) => r.status !== 'SCHEDULED').length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/locopulse-emblem.jpeg" alt="LocoPulse Emblem" />
          <div>
            <div className="brand-title">LocoPulse</div>
            <div className="brand-sub">The Heartbeat of Intelligent Railways</div>
          </div>
        </div>

        <nav className="nav-tabs">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'telemetry' ? 'active' : ''}`}
            onClick={() => setActiveTab('telemetry')}
          >
            <Activity size={16} /> Fleet & Telemetry
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'workflow' ? 'active' : ''}`}
            onClick={() => setActiveTab('workflow')}
          >
            <ClipboardList size={16} /> Maintenance Workflow
            {openRequestsCount > 0 && <span className="badge-count">{openRequestsCount}</span>}
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'schedules' ? 'active' : ''}`}
            onClick={() => setActiveTab('schedules')}
          >
            <CalendarClock size={16} /> Train Schedules ({schedules.length})
          </button>
        </nav>

        <div className="user-pill">
          <div className="ws-pill">
            <span className="ws-dot online" />
            {syncMode === 'ws' ? 'Live Stream (WS)' : 'Live Sync (3s)'}
          </div>
          <div className="user-meta">
            <div className="user-name">{user.name}</div>
            <div className="user-role-line">
              {config?.roleLabels?.[user.role] || user.role}
              {user.state ? ` • ${user.state}` : ' • National Board'}
              {user.depot ? ` • ${user.depot}` : ''}
            </div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleLogout}>
            <LogOut size={14} /> Logout
          </button>
        </div>
      </header>

      <main className="main-content">
        {activeTab === 'telemetry' && (
          <TelemetryPanel
            locomotives={locomotives}
            config={config}
            simulatorStatus={simulatorStatus}
            mqttStatus={mqttStatus}
            onRefresh={loadDashboardData}
            onNavigateWorkflow={() => setActiveTab('workflow')}
          />
        )}

        {activeTab === 'workflow' && (
          <WorkflowBoard
            user={user}
            config={config}
            requests={requests}
            onRefresh={loadDashboardData}
          />
        )}

        {activeTab === 'schedules' && (
          <SchedulesPanel
            user={user}
            locomotives={locomotives}
            schedules={schedules}
            onRefresh={loadDashboardData}
          />
        )}
      </main>
    </div>
  );
}
