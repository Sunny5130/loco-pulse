import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Send,
  Train,
  Wrench,
  X,
} from 'lucide-react';

/**
 * Generates a role-targeted notification when a maintenance request is created or changes status.
 * Returns null if the event is outside the user's jurisdiction or irrelevant to their role.
 */
export function buildRoleNotification(ticket, user, isNew = false) {
  if (!ticket || !user) return null;

  const { role, state, depot, id: userId } = user;
  const assignedEngId = ticket.engineerId?._id || ticket.engineerId?.id || ticket.engineerId;
  const ticketLabel = `${ticket.ticketCode} (${ticket.nodeId})`;
  const subLabel = (ticket.subsystem || '').replace(/_/g, ' ');

  // Jurisdiction filter
  if (role === 'MAINTENANCE_SUPERVISOR' && ticket.state !== state) return null;
  if (role === 'ASSISTANT_SUPERVISOR' && ticket.workshopDepot !== depot) return null;
  if (role === 'MAINTENANCE_ENGINEER') {
    const isMine = assignedEngId && String(assignedEngId) === String(userId);
    const sameDepotSpec = ticket.workshopDepot === depot && ticket.requiredSpecialty === user.specialty;
    if (!isMine && !sameDepotSpec) return null;
  }

  let title = '';
  let message = '';
  let tone = 'INFO'; // 'CRITICAL' | 'ACTION' | 'SUCCESS' | 'INFO'
  let targetTab = 'workflow';

  switch (ticket.status) {
    case 'DETECTED': {
      if (role === 'MAINTENANCE_SUPERVISOR') {
        title = `New Fault Alert — ${ticketLabel}`;
        message = `${ticket.severity} issue on ${subLabel} at ${ticket.trainLocation}. Reserve and dispatch to a depot AMS.`;
        tone = ticket.severity === 'CRITICAL' ? 'CRITICAL' : 'ACTION';
      } else if (role === 'RAILWAY_BOARD') {
        title = `Fault Detected (${ticket.state}) — ${ticketLabel}`;
        message = `${ticket.severity} ${subLabel} fault detected on ${ticket.locomotiveName}. Routed to ${ticket.state} Supervisor.`;
        tone = ticket.severity === 'CRITICAL' ? 'CRITICAL' : 'INFO';
      } else if (role === 'ASSISTANT_SUPERVISOR' || role === 'MAINTENANCE_ENGINEER') {
        title = `Incoming Alert Near Depot — ${ticketLabel}`;
        message = `${ticket.severity} ${subLabel} alert on ${ticket.locomotiveName}. Awaiting Supervisor dispatch.`;
        tone = 'INFO';
      }
      break;
    }

    case 'RESERVED_BY_SUPERVISOR': {
      if (role === 'RAILWAY_BOARD' || role === 'MAINTENANCE_SUPERVISOR') {
        title = `Request Reserved — ${ticketLabel}`;
        message = `${ticket.state} Supervisor reserved ${ticketLabel} for workshop dispatch.`;
        tone = 'INFO';
      }
      break;
    }

    case 'ASSIGNED_TO_AMS': {
      if (role === 'ASSISTANT_SUPERVISOR') {
        title = `Action Required: Train Dispatched to Your Depot`;
        message = `${ticketLabel} (${subLabel}) sent to ${ticket.workshopDepot}. Assign a specialty Maintenance Engineer.`;
        tone = 'ACTION';
      } else if (role === 'MAINTENANCE_SUPERVISOR' || role === 'RAILWAY_BOARD') {
        title = `Passed to Depot AMS — ${ticketLabel}`;
        message = `Dispatched to ${ticket.assistantSupervisorId?.name || 'Depot AMS'} at ${ticket.workshopDepot}.`;
        tone = 'INFO';
      } else if (role === 'MAINTENANCE_ENGINEER') {
        title = `Incoming Depot Work — ${ticketLabel}`;
        message = `${ticketLabel} arrived at ${ticket.workshopDepot} needing ${ticket.requiredSpecialty?.replace(/_/g, ' ')}.`;
        tone = 'INFO';
      }
      break;
    }

    case 'ASSIGNED_TO_ENGINEER': {
      if (role === 'MAINTENANCE_ENGINEER') {
        if (assignedEngId && String(assignedEngId) === String(userId)) {
          title = `New Repair Assigned to You — ${ticketLabel}`;
          message = `AMS assigned ${ticket.locomotiveName} (${subLabel}) to you. Start repair work now.`;
          tone = 'ACTION';
        }
      } else if (role === 'ASSISTANT_SUPERVISOR' || role === 'MAINTENANCE_SUPERVISOR' || role === 'RAILWAY_BOARD') {
        title = `Engineer Assigned — ${ticketLabel}`;
        message = `${ticket.engineerId?.name || 'Specialty Engineer'} assigned to repair ${subLabel} at ${ticket.workshopDepot}.`;
        tone = 'INFO';
      }
      break;
    }

    case 'IN_REPAIR': {
      if (role === 'ASSISTANT_SUPERVISOR' || role === 'MAINTENANCE_SUPERVISOR' || role === 'RAILWAY_BOARD') {
        title = `Repair Started — ${ticketLabel}`;
        message = `${ticket.engineerId?.name || 'Engineer'} started repair on ${ticket.locomotiveName} (${subLabel}).`;
        tone = 'INFO';
      } else if (role === 'MAINTENANCE_ENGINEER' && !isNew) {
        title = `Repair Active / Returned — ${ticketLabel}`;
        message = `Status updated to In Repair for ${ticket.locomotiveName}.`;
        tone = 'ACTION';
      }
      break;
    }

    case 'REPAIR_COMPLETED': {
      if (role === 'ASSISTANT_SUPERVISOR') {
        title = `Action Required: Repair Completed — ${ticketLabel}`;
        message = `${ticket.engineerId?.name || 'Engineer'} submitted repair report. Review and approve to forward to Supervisor.`;
        tone = 'ACTION';
      } else if (role === 'MAINTENANCE_SUPERVISOR' || role === 'RAILWAY_BOARD') {
        title = `Repair Logged by Engineer — ${ticketLabel}`;
        message = `${ticket.locomotiveName} repair completed; awaiting AMS approval at ${ticket.workshopDepot}.`;
        tone = 'INFO';
      } else if (role === 'MAINTENANCE_ENGINEER') {
        title = `Repair Submitted to AMS — ${ticketLabel}`;
        message = `Your repair report for ${ticket.locomotiveName} was sent to Assistant Maintenance Supervisor.`;
        tone = 'SUCCESS';
      }
      break;
    }

    case 'AMS_APPROVED': {
      if (role === 'MAINTENANCE_SUPERVISOR') {
        title = `Action Required: AMS Approved — ${ticketLabel}`;
        message = `${ticket.workshopDepot} AMS approved repair. Verify and accept to forward to Railway Board.`;
        tone = 'ACTION';
      } else if (role === 'RAILWAY_BOARD') {
        title = `AMS Approved Repair — ${ticketLabel}`;
        message = `${ticket.workshopDepot} cleared ${ticket.locomotiveName}; awaiting ${ticket.state} Supervisor acceptance.`;
        tone = 'INFO';
      } else if (role === 'ASSISTANT_SUPERVISOR' || role === 'MAINTENANCE_ENGINEER') {
        title = `Forwarded to State Supervisor — ${ticketLabel}`;
        message = `AMS approved ${ticket.locomotiveName} repair and escalated to ${ticket.state} Supervisor.`;
        tone = 'SUCCESS';
      }
      break;
    }

    case 'SUPERVISOR_ACCEPTED': {
      if (role === 'RAILWAY_BOARD') {
        title = `Maintenance Completed — Send to IRCTC (${ticketLabel})`;
        message = `${ticket.state} Supervisor accepted ${ticket.locomotiveName}. Forward to IRCTC Scheduling Team!`;
        tone = 'ACTION';
        targetTab = 'schedules';
      } else {
        title = `Passed to Railway Board — ${ticketLabel}`;
        message = `${ticket.state} Supervisor accepted repair and forwarded ${ticket.locomotiveName} for IRCTC scheduling.`;
        tone = 'SUCCESS';
      }
      break;
    }

    case 'SCHEDULED': {
      title = `Sent to IRCTC Team — ${ticketLabel}`;
      message = `Railway Board forwarded ${ticket.locomotiveName} to IRCTC Team for scheduling.`;
      tone = 'SUCCESS';
      targetTab = role === 'RAILWAY_BOARD' ? 'schedules' : 'workflow';
      break;
    }

    default:
      return null;
  }

  if (!title) return null;

  return {
    id: `${ticket._id}-${ticket.status}-${Date.now()}`,
    dedupeKey: `${ticket._id}:${ticket.status}`,
    ticketId: ticket._id,
    ticketCode: ticket.ticketCode,
    status: ticket.status,
    title,
    message,
    tone,
    targetTab,
    createdAt: new Date().toISOString(),
    read: false,
  };
}

function ToneIcon({ tone, status }) {
  if (tone === 'CRITICAL') return <AlertTriangle size={18} color="var(--red)" />;
  if (status === 'SCHEDULED') return <Train size={18} color="var(--green)" />;
  if (status === 'SUPERVISOR_ACCEPTED' || status === 'AMS_APPROVED') {
    return <ClipboardCheck size={18} color="var(--blue)" />;
  }
  if (status === 'ASSIGNED_TO_ENGINEER' || status === 'IN_REPAIR') {
    return <Wrench size={18} color="var(--amber)" />;
  }
  if (status === 'ASSIGNED_TO_AMS') return <Send size={18} color="var(--blue)" />;
  if (tone === 'SUCCESS') return <CheckCircle2 size={18} color="var(--green)" />;
  return <Bell size={18} color="var(--navy)" />;
}

export function NotificationBell({ notifications, onMarkAllRead, onClearAll, onSelectNotification }) {
  const [open, setOpen] = useState(false);
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        className={`notif-bell-btn ${unreadCount > 0 ? 'ringing' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="Workflow & Handoff Notifications"
      >
        <Bell size={17} />
        {unreadCount > 0 && <span className="notif-count-dot">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>

      {open && (
        <div className="notif-popover">
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: '#f8fafc',
            }}
          >
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--navy)' }}>
                Hierarchy Notifications
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                {unreadCount} unread handoff alerts
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {unreadCount > 0 && (
                <button type="button" className="btn btn-outline btn-sm" onClick={onMarkAllRead}>
                  <CheckCheck size={13} /> Read all
                </button>
              )}
              {notifications.length > 0 && (
                <button type="button" className="btn btn-outline btn-sm" onClick={onClearAll}>
                  Clear
                </button>
              )}
            </div>
          </div>

          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {notifications.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', fontSize: '0.82rem', color: 'var(--muted)' }}>
                No notifications yet. Whenever a maintenance request is detected or passed across hierarchy levels, an alert will pop up here.
              </div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => {
                    onSelectNotification(n);
                    setOpen(false);
                  }}
                  style={{
                    padding: '11px 14px',
                    borderBottom: '1px solid var(--border)',
                    cursor: 'pointer',
                    background: n.read ? '#fff' : '#f0f7ff',
                    display: 'flex',
                    gap: 10,
                    alignItems: 'flex-start',
                  }}
                >
                  <div style={{ marginTop: 2 }}>
                    <ToneIcon tone={n.tone} status={n.status} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.81rem', color: 'var(--navy)' }}>
                      {n.title}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: 2, lineHeight: 1.35 }}>
                      {n.message}
                    </div>
                    <div style={{ fontSize: '0.69rem', color: '#94a3b8', marginTop: 4 }}>
                      {new Date(n.createdAt).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function NotificationToastStack({ toasts, onDismiss, onAction }) {
  if (!toasts || toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="region" aria-label="Live Workflow Notifications">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast-card toast-${toast.tone}`}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <div style={{ marginTop: 2 }}>
              <ToneIcon tone={toast.tone} status={toast.status} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                <div style={{ fontWeight: 800, fontSize: '0.84rem', color: 'var(--navy)' }}>
                  {toast.title}
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(toast.id)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--muted)',
                    padding: 2,
                    lineHeight: 1,
                  }}
                  aria-label="Close notification"
                >
                  <X size={14} />
                </button>
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text)', marginTop: 3, lineHeight: 1.4 }}>
                {toast.message}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                <span className="status-badge status-INFO" style={{ fontSize: '0.67rem' }}>
                  {toast.status.replace(/_/g, ' ')}
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ padding: '4px 9px', fontSize: '0.73rem' }}
                  onClick={() => onAction(toast)}
                >
                  Open <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </div>
          <div className="toast-progress" />
        </div>
      ))}
    </div>
  );
}
