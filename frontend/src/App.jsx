import { useCallback, useEffect, useRef, useState } from 'react';
import { api, connectWebSocket, getToken, setToken } from './api';
import AuthPage from './components/AuthPage';
import TelemetryPanel from './components/TelemetryPanel';
import WorkflowBoard from './components/WorkflowBoard';
import SchedulesPanel from './components/SchedulesPanel';
import BoardCommandCenter from './components/BoardCommandCenter';
import SupervisorHub from './components/SupervisorHub';
import DepotAndEngineerHub from './components/DepotAndEngineerHub';
import {
  buildRoleNotification,
  NotificationBell,
  NotificationToastStack,
} from './components/NotificationCenter';
import { Activity, CalendarClock, ClipboardList, LayoutDashboard, LogOut } from 'lucide-react';

const OVERVIEW_TAB_LABELS = {
  RAILWAY_BOARD: 'Board Command',
  MAINTENANCE_SUPERVISOR: 'Zone Hub',
  ASSISTANT_SUPERVISOR: 'Depot & Fleet',
  MAINTENANCE_ENGINEER: 'My Workbench',
};

function isPendingForRole(ticket, user) {
  if (!ticket || !user) return false;
  if (user.role === 'MAINTENANCE_SUPERVISOR') {
    return (
      ticket.state === user.state &&
      ['DETECTED', 'RESERVED_BY_SUPERVISOR', 'AMS_APPROVED'].includes(ticket.status)
    );
  }
  if (user.role === 'ASSISTANT_SUPERVISOR') {
    return (
      ticket.workshopDepot === user.depot &&
      ['ASSIGNED_TO_AMS', 'REPAIR_COMPLETED'].includes(ticket.status)
    );
  }
  if (user.role === 'MAINTENANCE_ENGINEER') {
    const assignedId = ticket.engineerId?._id || ticket.engineerId?.id || ticket.engineerId;
    return (
      String(assignedId) === String(user.id) &&
      ['ASSIGNED_TO_ENGINEER', 'IN_REPAIR'].includes(ticket.status)
    );
  }
  if (user.role === 'RAILWAY_BOARD') {
    return ticket.status === 'SUPERVISOR_ACCEPTED';
  }
  return false;
}

function getAckKey(userId) {
  return `locopulse_ack_notifs_${userId}`;
}

function loadAckedSet(userId) {
  try {
    const raw = localStorage.getItem(getAckKey(userId));
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveAckedKey(userId, dedupeKey) {
  try {
    const set = loadAckedSet(userId);
    set.add(dedupeKey);
    localStorage.setItem(getAckKey(userId), JSON.stringify(Array.from(set).slice(-100)));
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const [config, setConfig] = useState(null);
  const [bootError, setBootError] = useState('');
  const [user, setUser] = useState(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'telemetry' | 'workflow' | 'schedules'

  const [locomotives, setLocomotives] = useState([]);
  const [simulatorStatus, setSimulatorStatus] = useState(null);
  const [mqttStatus, setMqttStatus] = useState(null);
  const [awsCloudStatus, setAwsCloudStatus] = useState(null);
  const [requests, setRequests] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [syncMode, setSyncMode] = useState('polling'); // 'ws' | 'polling'

  const [telemetryTarget, setTelemetryTarget] = useState({ nodeId: 'LOCO-01', subsystem: 'traction_motor' });

  // Notification Popups + Notification Center state
  const [notifications, setNotifications] = useState([]);
  const [toasts, setToasts] = useState([]);
  const prevStatusMapRef = useRef(null);
  const recentDedupeRef = useRef(new Map());

  const pushRoleNotification = useCallback(
    (ticket, isNew = false) => {
      if (!user || !ticket) return;
      const notif = buildRoleNotification(ticket, user, isNew);
      if (!notif) return;

      const now = Date.now();
      const lastSeen = recentDedupeRef.current.get(notif.dedupeKey);
      if (lastSeen && now - lastSeen < 6000) return;
      recentDedupeRef.current.set(notif.dedupeKey, now);

      setNotifications((prev) => [notif, ...prev].slice(0, 30));
      setToasts((prev) => [notif, ...prev].slice(0, 4));

      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== notif.id));
      }, 7000);
    },
    [user]
  );

  const loadDashboardData = useCallback(async () => {
    if (!getToken() || !user) return;
    try {
      const requestsToFetch = [
        api.getLocomotives(),
        api.getRequests(),
        api.getSchedules(),
        user.role === 'RAILWAY_BOARD' || user.role === 'MAINTENANCE_SUPERVISOR'
          ? api.getBoardAnalytics()
          : Promise.resolve(null),
      ];

      const [locoRes, reqRes, schedRes, analyticsRes] = await Promise.all(requestsToFetch);
      const nextRequests = reqRes.requests || [];

      // Detect newly created or status-passed tickets across polls AND surface unseen pending handoffs on login
      if (prevStatusMapRef.current === null) {
        const initMap = new Map();
        const acked = loadAckedSet(user.id);
        nextRequests.forEach((r) => {
          initMap.set(r._id, r.status);
          const dedupeKey = `${r._id}:${r.status}`;
          if (isPendingForRole(r, user) && !acked.has(dedupeKey)) {
            pushRoleNotification(r, r.status === 'DETECTED');
          }
        });
        prevStatusMapRef.current = initMap;
      } else {
        const prevMap = prevStatusMapRef.current;
        for (const r of nextRequests) {
          const prevStatus = prevMap.get(r._id);
          if (!prevStatus) {
            pushRoleNotification(r, true);
          } else if (prevStatus !== r.status) {
            pushRoleNotification(r, false);
          }
        }
        const nextMap = new Map();
        nextRequests.forEach((r) => nextMap.set(r._id, r.status));
        prevStatusMapRef.current = nextMap;
      }

      setLocomotives(locoRes.locomotives || []);
      setSimulatorStatus(locoRes.simulator || null);
      setMqttStatus(locoRes.mqtt || null);
      setAwsCloudStatus(locoRes.awsCloud || null);
      setRequests(nextRequests);
      setSchedules(schedRes.schedules || []);
      if (analyticsRes) setAnalytics(analyticsRes);
    } catch {
      // Handled on next poll or auth reset
    }
  }, [user, pushRoleNotification]);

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
    prevStatusMapRef.current = null;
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
                    dataStatus: p.dataStatus || loco.subsystems?.[p.subsystem]?.dataStatus,
                    parameterStatuses:
                      p.parameterStatuses || loco.subsystems?.[p.subsystem]?.parameterStatuses,
                    source: p.source,
                    latestValues: p.metrics,
                    lastUpdatedAt: p.recordedAt,
                  },
                },
              };
            })
          );
        } else if (msg.type === 'MAINTENANCE_REQUEST_CREATED') {
          pushRoleNotification(msg.payload, true);
          if (msg.payload?._id && prevStatusMapRef.current) {
            prevStatusMapRef.current.set(msg.payload._id, msg.payload.status);
          }
          loadDashboardData();
        } else if (msg.type === 'MAINTENANCE_REQUEST_UPDATED') {
          pushRoleNotification(msg.payload, false);
          if (msg.payload?._id && prevStatusMapRef.current) {
            prevStatusMapRef.current.set(msg.payload._id, msg.payload.status);
          }
          loadDashboardData();
        } else if (msg.type === 'TRAIN_SCHEDULED') {
          loadDashboardData();
        }
      },
      setSyncMode
    );

    return () => {
      ws?.close();
    };
  }, [user, loadDashboardData, pushRoleNotification]);

  useEffect(() => {
    if (!user) return;
    const pollIntervalMs = syncMode === 'ws' ? 8000 : 3000;
    const refreshTimer = setInterval(loadDashboardData, pollIntervalMs);
    return () => clearInterval(refreshTimer);
  }, [user, loadDashboardData, syncMode]);

  function handleAuthSuccess(token, loggedInUser) {
    setToken(token);
    setUser(loggedInUser);
    setActiveTab('overview');
    setNotifications([]);
    setToasts([]);
    prevStatusMapRef.current = null;
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    setRequests([]);
    setLocomotives([]);
    setAnalytics(null);
    setNotifications([]);
    setToasts([]);
    prevStatusMapRef.current = null;
  }

  function handleInspectTelemetry(nodeId, subsystem = 'traction_motor') {
    setTelemetryTarget({ nodeId, subsystem });
    setActiveTab('telemetry');
  }

  function handleSelectNotification(notif) {
    if (user?.id && notif?.dedupeKey) {
      saveAckedKey(user.id, notif.dedupeKey);
    }
    setNotifications((prev) =>
      prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n))
    );
    setToasts((prev) => prev.filter((t) => t.id !== notif.id));
    setActiveTab(notif.targetTab || 'workflow');
  }

  function handleDismissToast(toast) {
    if (user?.id && toast?.dedupeKey) {
      saveAckedKey(user.id, toast.dedupeKey);
    }
    setToasts((prev) => prev.filter((t) => t.id !== toast.id));
  }

  function handleMarkAllRead() {
    if (user?.id) {
      notifications.forEach((n) => n.dedupeKey && saveAckedKey(user.id, n.dedupeKey));
    }
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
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
  const readyForIrctcCount = requests.filter((r) => r.status === 'SUPERVISOR_ACCEPTED').length;
  const overviewLabel = OVERVIEW_TAB_LABELS[user.role] || 'Dashboard';
  const canViewFleetTab = true;
  const canViewSchedulingTab = user.role === 'RAILWAY_BOARD';

  // Scope locomotives strictly by hierarchy role:
  // - MAINTENANCE_SUPERVISOR: all trains in their assigned state
  // - ASSISTANT_SUPERVISOR: only trains dispatched to their depot by Supervisor
  // - MAINTENANCE_ENGINEER: only trains assigned to them
  const engineerAssignedNodeIds = new Set(
    requests
      .filter((r) => {
        const assignedId = r.engineerId?._id || r.engineerId?.id || r.engineerId;
        return String(assignedId) === String(user.id) && r.status !== 'SCHEDULED';
      })
      .map((r) => r.nodeId)
  );

  const amsAssignedNodeIds = new Set(
    requests
      .filter((r) => {
        const amsId =
          r.assistantSupervisorId?._id ||
          r.assistantSupervisorId?.id ||
          r.assistantSupervisorId;
        const isDispatchedToAms = [
          'ASSIGNED_TO_AMS',
          'ASSIGNED_TO_ENGINEER',
          'IN_REPAIR',
          'REPAIR_COMPLETED',
          'AMS_APPROVED',
          'SUPERVISOR_ACCEPTED',
        ].includes(r.status);
        return (
          isDispatchedToAms &&
          (String(amsId) === String(user.id) || r.workshopDepot === user.depot)
        );
      })
      .map((r) => r.nodeId)
  );

  const roleScopedLocomotives =
    user.role === 'MAINTENANCE_SUPERVISOR'
      ? locomotives.filter((l) => l.state === user.state)
      : user.role === 'MAINTENANCE_ENGINEER'
      ? locomotives.filter((l) => engineerAssignedNodeIds.has(l.nodeId))
      : user.role === 'ASSISTANT_SUPERVISOR'
      ? locomotives.filter((l) => amsAssignedNodeIds.has(l.nodeId))
      : locomotives;

  const effectiveTab =
    (!canViewFleetTab && activeTab === 'telemetry') ||
    (!canViewSchedulingTab && activeTab === 'schedules')
      ? 'overview'
      : activeTab;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/locopulse-emblem.jpeg" alt="LocoPulse Emblem" />
          <div>
            <div className="brand-title">LocoPulse</div>
            <div className="brand-sub">Intelligent Railways</div>
          </div>
        </div>

        <nav className="nav-tabs">
          <button
            type="button"
            className={`nav-tab ${effectiveTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <LayoutDashboard size={15} /> {overviewLabel}
          </button>
          {canViewFleetTab && (
            <button
              type="button"
              className={`nav-tab ${effectiveTab === 'telemetry' ? 'active' : ''}`}
              onClick={() => setActiveTab('telemetry')}
            >
              <Activity size={15} />{' '}
              {user.role === 'RAILWAY_BOARD'
                ? 'All Fleet'
                : user.role === 'MAINTENANCE_SUPERVISOR'
                ? 'Zone Fleet'
                : user.role === 'MAINTENANCE_ENGINEER'
                ? 'Assigned Telemetry'
                : 'Depot Telemetry'}
            </button>
          )}
          <button
            type="button"
            className={`nav-tab ${effectiveTab === 'workflow' ? 'active' : ''}`}
            onClick={() => setActiveTab('workflow')}
          >
            <ClipboardList size={15} /> Request Status
            {openRequestsCount > 0 && <span className="badge-count">{openRequestsCount}</span>}
          </button>
          {canViewSchedulingTab && (
            <button
              type="button"
              className={`nav-tab ${effectiveTab === 'schedules' ? 'active' : ''}`}
              onClick={() => setActiveTab('schedules')}
            >
              <CalendarClock size={15} /> Send for Scheduling
              {readyForIrctcCount > 0 && <span className="badge-count">{readyForIrctcCount}</span>}
            </button>
          )}
        </nav>

        <div className="user-pill">
          <NotificationBell
            notifications={notifications}
            onMarkAllRead={handleMarkAllRead}
            onClearAll={() => {
              handleMarkAllRead();
              setNotifications([]);
            }}
            onSelectNotification={handleSelectNotification}
          />

          <div
            className="user-meta"
            title={`${user.name} — ${config?.roleLabels?.[user.role] || user.role}${user.state ? ` • ${user.state}` : ''}${user.depot ? ` • ${user.depot}` : ''}`}
          >
            <div className="user-name">{user.name}</div>
            <div className="user-role-line">
              {user.depot ? user.depot : user.state ? `${user.state} (${user.zoneCode})` : 'National Board'}
            </div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" style={{ whiteSpace: 'nowrap' }} onClick={handleLogout}>
            <LogOut size={14} /> Logout
          </button>
        </div>
      </header>

      <NotificationToastStack
        toasts={toasts}
        onDismiss={(id) => {
          const found = toasts.find((t) => t.id === id);
          if (found) handleDismissToast(found);
          else setToasts((prev) => prev.filter((t) => t.id !== id));
        }}
        onAction={handleSelectNotification}
      />

      <main className="main-content">
        {effectiveTab === 'overview' && user.role === 'RAILWAY_BOARD' && (
          <BoardCommandCenter
            user={user}
            config={config}
            locomotives={locomotives}
            requests={requests}
            analytics={analytics}
            onRefresh={loadDashboardData}
            onNavigateTab={setActiveTab}
          />
        )}

        {effectiveTab === 'overview' && user.role === 'MAINTENANCE_SUPERVISOR' && (
          <SupervisorHub
            user={user}
            config={config}
            locomotives={locomotives}
            requests={requests}
            onRefresh={loadDashboardData}
            onNavigateTab={setActiveTab}
            onSelectLocoForTelemetry={handleInspectTelemetry}
          />
        )}

        {effectiveTab === 'overview' &&
          (user.role === 'ASSISTANT_SUPERVISOR' || user.role === 'MAINTENANCE_ENGINEER') && (
            <DepotAndEngineerHub
              user={user}
              config={config}
              locomotives={roleScopedLocomotives}
              requests={requests}
              onNavigateTab={setActiveTab}
              onSelectLocoForTelemetry={handleInspectTelemetry}
            />
          )}

        {effectiveTab === 'telemetry' && canViewFleetTab && (
          <TelemetryPanel
            user={user}
            locomotives={roleScopedLocomotives}
            config={config}
            simulatorStatus={simulatorStatus}
            mqttStatus={mqttStatus}
            awsCloudStatus={awsCloudStatus}
            initialNodeId={telemetryTarget.nodeId}
            initialSubsystem={telemetryTarget.subsystem}
            onRefresh={loadDashboardData}
            onNavigateWorkflow={() => setActiveTab('workflow')}
          />
        )}

        {effectiveTab === 'workflow' && (
          <WorkflowBoard
            user={user}
            config={config}
            requests={requests}
            onRefresh={loadDashboardData}
          />
        )}

        {effectiveTab === 'schedules' && canViewSchedulingTab && (
          <SchedulesPanel
            user={user}
            config={config}
            requests={requests}
            schedules={schedules}
            onRefresh={loadDashboardData}
          />
        )}
      </main>
    </div>
  );
}
