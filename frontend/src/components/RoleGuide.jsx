import { ArrowLeft, CheckCircle2, ListOrdered, Workflow } from 'lucide-react';

/**
 * Full "what my role does" reference. The dashboards link here instead of
 * carrying long paragraphs of explanation above the data.
 */
const ROLE_GUIDES = {
  RAILWAY_BOARD: {
    level: 'Level 1 — National Command',
    title: 'Railway Board Management',
    summary:
      'You hold single-man national oversight of every Indian Railway zone on LocoPulse.',
    duties: [
      'Monitor live fleet health across all zones from the Board Command dashboard.',
      'Review maintenance load, critical alerts and zone-wise fleet breakdowns.',
      'Accept locomotives cleared by State Supervisors and send them to the IRCTC scheduling team.',
      'Download the zone PDF report for any single zone or the whole national fleet.',
    ],
    flow: [
      'A fault is detected automatically from live telemetry.',
      'The State Supervisor reserves it and dispatches it to a depot.',
      'The Depot AMS assigns a specialty engineer, who carries out the repair.',
      'The AMS approves, the Supervisor accepts, and the ticket reaches you.',
      'You schedule the cleared locomotive with IRCTC and the ticket closes.',
    ],
  },
  MAINTENANCE_SUPERVISOR: {
    level: 'Level 2 — Zone Command',
    title: 'State Maintenance Supervisor',
    summary:
      'You are the single supervisor for your state and control every fault ticket raised in it.',
    duties: [
      'Watch live health for all locomotives running in your zone.',
      'Reserve newly detected faults and dispatch each one to the right workshop depot.',
      'Balance workload across your Assistant Maintenance Supervisors before assigning.',
      'Verify AMS-approved repairs and forward cleared trains to the Railway Board.',
      'Export the zone maintenance and depot audit log as a PDF.',
    ],
    flow: [
      'Telemetry raises a fault inside your state.',
      'You reserve it, then dispatch it to a depot AMS.',
      'The AMS assigns an engineer and the repair is carried out.',
      'The AMS approves and returns the ticket to you.',
      'You accept it and forward it to the Railway Board for scheduling.',
    ],
  },
  ASSISTANT_SUPERVISOR: {
    level: 'Level 3 — Depot Command',
    title: 'Assistant Maintenance Supervisor',
    summary:
      'You run one workshop depot and allocate every job that arrives at it.',
    duties: [
      'Receive fault tickets dispatched to your depot by the State Supervisor.',
      'Assign each ticket to the engineer whose specialty matches the faulty subsystem.',
      'Track active jobs, engineer workload and depot turnaround.',
      'Review completed repairs, then approve them or return them for rework.',
      'Discuss any ticket with the State Supervisor above you or the engineer below you.',
    ],
    flow: [
      'The State Supervisor dispatches a ticket to your depot.',
      'You assign it to a matching specialty engineer.',
      'The engineer starts the repair and logs the outcome.',
      'You review it, then approve and forward it to the State Supervisor.',
    ],
  },
  MAINTENANCE_ENGINEER: {
    level: 'Level 4 — Subsystem Repair',
    title: 'Maintenance Engineer',
    summary:
      'You carry out the physical repair on locomotives assigned to your specialty.',
    duties: [
      'See only the locomotives currently assigned to you, with live subsystem readings.',
      'Start the repair once your Depot AMS assigns you a ticket.',
      'Log the root cause, the action taken and any parts replaced.',
      'Submit the completed repair to your Depot AMS for approval.',
      'Message your Depot AMS directly and attach inspection photos or PDFs.',
    ],
    flow: [
      'Your Depot AMS assigns you a fault ticket in your specialty.',
      'You start the repair work.',
      'You log the completed repair with root cause and action taken.',
      'The AMS approves it, or returns it to you for rework.',
    ],
  },
};

export default function RoleGuide({ user, config, onBack }) {
  const guide = ROLE_GUIDES[user.role];
  const roleLabel = config?.roleLabels?.[user.role] || user.role;

  if (!guide) {
    return (
      <div className="guide-page">
        <button type="button" className="guide-back" onClick={onBack}>
          <ArrowLeft size={17} /> Back to dashboard
        </button>
        <div className="card">No guide is available for this role.</div>
      </div>
    );
  }

  return (
    <div className="guide-page">
      <button type="button" className="guide-back" onClick={onBack}>
        <ArrowLeft size={17} /> Back to dashboard
      </button>

      <div className={`role-hero role-${user.role} animate-in`}>
        <div>
          <div className="role-hero-eyebrow">{guide.level}</div>
          <h2 className="role-hero-title">{guide.title}</h2>
          <div className="role-hero-sub">{guide.summary}</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card animate-in stagger-1">
          <h3 className="guide-heading">
            <CheckCircle2 size={19} /> What you are responsible for
          </h3>
          <ul className="guide-list">
            {guide.duties.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>

        <div className="card animate-in stagger-2">
          <h3 className="guide-heading">
            <Workflow size={19} /> Where you sit in the ticket flow
          </h3>
          <ol className="guide-steps">
            {guide.flow.map((step, i) => (
              <li key={step}>
                <span className="guide-step-num">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="card animate-in stagger-3">
        <h3 className="guide-heading">
          <ListOrdered size={19} /> Your posting
        </h3>
        <div className="profile-fact-grid">
          <div className="profile-fact">
            <div className="profile-fact-label">Role</div>
            <div className="profile-fact-value">{roleLabel}</div>
          </div>
          {user.state && (
            <div className="profile-fact">
              <div className="profile-fact-label">Zone / State</div>
              <div className="profile-fact-value">
                {user.state} {user.zoneCode ? `(${user.zoneCode})` : ''}
              </div>
            </div>
          )}
          {user.depot && (
            <div className="profile-fact">
              <div className="profile-fact-label">Workshop Depot</div>
              <div className="profile-fact-value">{user.depot}</div>
            </div>
          )}
          {user.specialty && (
            <div className="profile-fact">
              <div className="profile-fact-label">Specialty</div>
              <div className="profile-fact-value">
                {config?.specialtyLabels?.[user.specialty] || user.specialty}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
