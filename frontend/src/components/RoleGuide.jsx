import { ArrowLeft, CheckCircle2, Eye, ListOrdered, Workflow } from 'lucide-react';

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
      'Read zone-wise counts only: total, running, in maintenance, critical and ready-to-schedule locomotives.',
      'Review the national maintenance load and the record trail of every ticket raised across India.',
      'Accept locomotives cleared by State Supervisors and send them to the IRCTC scheduling team.',
      'Download the zone PDF report for any single zone or the whole national fleet.',
      'Track maintenance spend by zone, depot and locomotive.',
    ],
    limits: [
      'You do not work on live component health. Sensor readings for traction motor, gearbox, transformer, cooling and braking systems are not part of your job.',
      'A fault reaches you only as a ticket with its severity and status — never as raw telemetry.',
      'Diagnosing which part failed, and why, belongs to the depot engineers under the State Supervisor.',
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
      'Follow the live tracking of every maintenance request raised in your state, stage by stage.',
      'Reserve newly detected faults and dispatch each one to the right workshop depot.',
      'Balance workload across your Assistant Maintenance Supervisors before assigning.',
      'Verify AMS-approved repairs and forward cleared trains to the Railway Board.',
      'Export the zone maintenance and depot audit log as a PDF.',
    ],
    limits: [
      'You do not see the fleet telemetry console, and component-level sensor health is not shown to you.',
      'A fault arrives as a ready-made ticket: locomotive, subsystem, severity and summary — not as live readings.',
      'What you follow live is the request itself — who holds it, which stage it is at and how long it has been there.',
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
      'Follow the live tracking of every request you handed to an engineer — assigned, in repair, completed.',
      'Track active jobs, engineer workload and depot turnaround from the engineer & repair history page.',
      'Review completed repairs, then approve them or return them for rework.',
      'Discuss any ticket with the State Supervisor above you or the engineer below you.',
    ],
    flow: [
      'The State Supervisor dispatches a ticket to your depot.',
      'You assign it to a matching specialty engineer.',
      'The engineer starts the repair and logs the outcome.',
      'You review it, then approve and forward it to the State Supervisor.',
    ],
    limits: [
      'Component health is visible to you, but only for the locomotives sent to your depot.',
      'Trains in other depots or other states are outside your view.',
      'You do not schedule trains with IRCTC — that stays with the Railway Board.',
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
    limits: [
      'You see live component readings only for the locomotives assigned to you.',
      'Tickets outside your specialty, and other depots, are not shown to you.',
      'You cannot close a ticket yourself — the AMS approves your submitted repair.',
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

      {guide.limits?.length > 0 && (
        <div className="card animate-in stagger-3" style={{ borderLeft: '5px solid var(--amber)' }}>
          <h3 className="guide-heading">
            <Eye size={19} /> What you can and cannot see
          </h3>
          <ul className="guide-list">
            {guide.limits.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}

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
