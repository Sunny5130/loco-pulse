import { useEffect, useState } from 'react';
import { api } from '../api';
import { Activity, ShieldCheck, UserPlus, LogIn, ChevronDown, ChevronUp } from 'lucide-react';
import BoundaryLoco from './BoundaryLoco';

export default function AuthPage({ config, bootError, onAuthSuccess }) {
  const [mode, setMode] = useState('login'); // 'login' | 'signup'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [role, setRole] = useState('MAINTENANCE_SUPERVISOR');
  const [state, setState] = useState('Maharashtra');
  const [depot, setDepot] = useState('Kalyan Electric Loco Shed');
  const [specialty, setSpecialty] = useState('TRACTION_MOTOR');
  const [demoOpen, setDemoOpen] = useState(false);

  const [availability, setAvailability] = useState({
    railwayBoardTaken: false,
    takenSupervisorStates: [],
  });
  const [demoAccounts, setDemoAccounts] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const statesList = Array.isArray(config?.statesAndDepots) ? config.statesAndDepots : [];
  const takenStates = Array.isArray(availability?.takenSupervisorStates)
    ? availability.takenSupervisorStates
    : [];
  const railwayBoardTaken = Boolean(availability?.railwayBoardTaken);
  const selectedStateObj = statesList.find((s) => s.state === state);
  const depotsForState = Array.isArray(selectedStateObj?.depots) ? selectedStateObj.depots : [];

  useEffect(() => {
    api
      .getSlotAvailability()
      .then((res) => {
        if (res && typeof res === 'object') {
          setAvailability({
            railwayBoardTaken: Boolean(res.railwayBoardTaken),
            takenSupervisorStates: Array.isArray(res.takenSupervisorStates)
              ? res.takenSupervisorStates
              : [],
          });
        }
      })
      .catch((err) => {
        setError((prev) => prev || err.message);
      });
    api
      .getDemoAccounts()
      .then((res) => setDemoAccounts(Array.isArray(res?.users) ? res.users : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (depotsForState.length > 0 && !depotsForState.includes(depot)) {
      setDepot(depotsForState[0]);
    }
  }, [state, depotsForState, depot]);

  // If signing up as Maintenance Supervisor and the current state is already taken, auto-select the first available state
  useEffect(() => {
    if (
      mode === 'signup' &&
      role === 'MAINTENANCE_SUPERVISOR' &&
      takenStates.includes(state) &&
      statesList.length > 0
    ) {
      const firstOpen = statesList.find((z) => !takenStates.includes(z.state));
      if (firstOpen) {
        setState(firstOpen.state);
      }
    }
  }, [mode, role, state, takenStates, statesList]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const data = await api.login({ email, password });
        onAuthSuccess(data.token, data.user);
      } else {
        const data = await api.signup({
          name,
          email,
          password,
          role,
          state: role === 'RAILWAY_BOARD' ? null : state,
          depot: role === 'ASSISTANT_SUPERVISOR' || role === 'MAINTENANCE_ENGINEER' ? depot : null,
          specialty: role === 'MAINTENANCE_ENGINEER' ? specialty : null,
          employeeId,
        });
        onAuthSuccess(data.token, data.user);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function quickLogin(demoEmail) {
    setError('');
    setLoading(true);
    try {
      const data = await api.login({ email: demoEmail, password: 'Loco@123' });
      onAuthSuccess(data.token, data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // One representative account per tier, for the states the fleet is actually
  // posted to (config.fleetPostings), so this list follows the trains instead
  // of naming states by hand. Only seeded accounts are offered: they are the
  // ones this panel's shared password opens. An account somebody registered
  // themselves holds its own password, so one-click login would just fail.
  const isSeededDemoAccount = (u) => Boolean(u?.email?.endsWith('@locopulse.in'));
  const findAccount = (predicate) => demoAccounts.find((u) => isSeededDemoAccount(u) && predicate(u));

  const featuredAccounts = [
    findAccount((u) => u.role === 'RAILWAY_BOARD'),
    ...(config?.fleetPostings || []).flatMap((posting, postingIdx) => {
      const supervisor = findAccount(
        (u) => u.role === 'MAINTENANCE_SUPERVISOR' && u.state === posting.state
      );
      // The first depot of this posting that has a seeded AMS to sign in as.
      const depot = (posting.depots || []).find((d) =>
        demoAccounts.some(
          (u) => isSeededDemoAccount(u) && u.role === 'ASSISTANT_SUPERVISOR' && u.depot === d
        )
      );
      const ams = depot
        ? findAccount((u) => u.role === 'ASSISTANT_SUPERVISOR' && u.depot === depot)
        : null;
      // Two engineers, from the lead posting only, to keep the list short.
      const engineers =
        postingIdx === 0 && depot
          ? ['TRACTION_MOTOR', 'GEARBOX'].map((specialty) =>
              findAccount(
                (u) =>
                  u.role === 'MAINTENANCE_ENGINEER' &&
                  u.depot === depot &&
                  u.specialty === specialty
              )
            )
          : [];
      return [supervisor, ams, ...engineers];
    }),
  ].filter(Boolean);

  return (
    <div className="auth-wrapper">
      <BoundaryLoco />
      <div className="auth-container">
        <div className="auth-left">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 10 }}>
              <div className="auth-logo-ring">
                <img src="/locopulse-logo.jpeg" alt="LocoPulse Logo" />
              </div>
              <div>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    color: 'var(--green)',
                    background: 'var(--green-soft)',
                    border: '1px solid #bbf7d0',
                    borderRadius: 999,
                    padding: '2px 9px',
                    marginBottom: 5,
                  }}
                >
                  <Activity size={12} /> Live Predictive Maintenance
                </div>
                <h1 style={{ margin: 0, fontSize: '1.55rem', color: 'var(--navy)', letterSpacing: '-0.02em' }}>
                  LocoPulse
                </h1>
                <p style={{ margin: '3px 0 0', fontSize: '0.83rem', color: 'var(--muted)' }}>
                  Intelligent Railway Telemetry &amp; 4-Tier Dispatch
                </p>
              </div>
            </div>

            <div className="pulse-track-bar" />

            <div className="alert-banner alert-info" style={{ marginBottom: 14 }}>
              <strong>Hierarchy Rules Enforced:</strong>
              <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: '0.79rem', lineHeight: 1.5 }}>
                <li>
                  <strong>Railway Board Management:</strong> Single-man global access &amp; train scheduling
                </li>
                <li>
                  <strong>Maintenance Supervisor:</strong> Strictly 1 per State/Zone
                </li>
                <li>
                  <strong>Assistant Maintenance Supervisor:</strong> Workshop Depot level (multiple per state)
                </li>
                <li>
                  <strong>Maintenance Engineer:</strong> Traction Motor, Transformer, Gearbox, Cooling, Braking
                </li>
              </ul>
            </div>

            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                onClick={() => setDemoOpen((v) => !v)}
                aria-expanded={demoOpen}
                className="demo-toggle"
                style={{
                  width: '100%',
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--muted)',
                  marginBottom: 8,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontFamily: 'inherit',
                  letterSpacing: 'inherit',
                }}
              >
                <ShieldCheck size={15} /> Quick Demo Login
                <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>
                  {demoOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </span>
              </button>

              {demoOpen && (
                <div
                  style={{
                    fontSize: '0.72rem',
                    color: 'var(--muted)',
                    marginBottom: 8,
                  }}
                >
                  Password: <strong style={{ color: 'var(--navy)' }}>Loco@123</strong>
                </div>
              )}

              {demoOpen && featuredAccounts.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  className="demo-chip"
                  disabled={loading}
                  onClick={() => quickLogin(acc.email)}
                >
                  <div>
                    <div style={{ fontWeight: 700, color: 'var(--navy)' }}>{acc.name}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                      {acc.email} {acc.state ? `• ${acc.state}` : ''} {acc.depot ? `• ${acc.depot}` : ''}
                    </div>
                  </div>
                  <span className="status-badge status-INFO">
                    {config?.roleLabels?.[acc.role] || acc.role}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              fontSize: '0.75rem',
              color: 'var(--muted)',
              marginTop: 14,
              paddingTop: 10,
              borderTop: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span style={{ fontWeight: 700, color: 'var(--navy)' }}>Developed by Sunny Saini</span>
          </div>
        </div>

        <div className="auth-right">
          <div style={{ marginBottom: 16 }}>
            <h2 style={{ margin: 0, fontSize: '1.25rem', color: 'var(--navy)' }}>
              {mode === 'login' ? 'Sign In to Command Portal' : 'Create Personnel Account'}
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: 'var(--muted)' }}>
              {mode === 'login'
                ? 'Access your role-tailored LocoPulse workspace'
                : 'Register with your assigned state, depot, and specialty'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
            <button
              type="button"
              className={`btn ${mode === 'login' ? 'btn-primary' : 'btn-outline'}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              <LogIn size={16} /> Login
            </button>
            <button
              type="button"
              className={`btn ${mode === 'signup' ? 'btn-primary' : 'btn-outline'}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => {
                setMode('signup');
                setError('');
              }}
            >
              <UserPlus size={16} /> Sign Up
            </button>
          </div>

          {(error || bootError) && (
            <div className="alert-banner alert-error">{error || bootError}</div>
          )}

          <form onSubmit={handleSubmit}>
            {mode === 'signup' && (
              <>
                <div className="form-group">
                  <label>Full Name</label>
                  <input
                    className="form-control"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Sunny Saini"
                  />
                </div>

                <div className="form-group">
                  <label>Employee / Badge ID (Optional)</label>
                  <input
                    className="form-control"
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="e.g. Rail-Emp-Id"
                  />
                </div>

                <div className="form-group">
                  <label>Role</label>
                  <select className="form-control" value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="RAILWAY_BOARD" disabled={railwayBoardTaken}>
                      Railway Board Management (Single-Man){railwayBoardTaken ? ' — Slot Taken' : ''}
                    </option>
                    <option value="MAINTENANCE_SUPERVISOR">
                      Maintenance Supervisor (1 Per State/Zone)
                    </option>
                    <option value="ASSISTANT_SUPERVISOR">
                      Assistant Maintenance Supervisor (Depot Level)
                    </option>
                    <option value="MAINTENANCE_ENGINEER">
                      Maintenance Engineer (Under AMS)
                    </option>
                  </select>
                </div>

                {role !== 'RAILWAY_BOARD' && (
                  <div className="form-group">
                    <label>State / Railway Zone</label>
                    <select className="form-control" value={state} onChange={(e) => setState(e.target.value)}>
                      {statesList.map((z) => {
                        const taken =
                          role === 'MAINTENANCE_SUPERVISOR' &&
                          takenStates.includes(z.state);
                        return (
                          <option key={z.state} value={z.state} disabled={taken}>
                            {z.state} ({z.zoneCode}) — {z.zoneName}
                            {taken ? ' [Supervisor Already Exists]' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}

                {(role === 'ASSISTANT_SUPERVISOR' || role === 'MAINTENANCE_ENGINEER') && (
                  <div className="form-group">
                    <label>Workshop Depot</label>
                    <select className="form-control" value={depot} onChange={(e) => setDepot(e.target.value)}>
                      {depotsForState.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {role === 'MAINTENANCE_ENGINEER' && (
                  <div className="form-group">
                    <label>Maintenance Engineer Specialty</label>
                    <select
                      className="form-control"
                      value={specialty}
                      onChange={(e) => setSpecialty(e.target.value)}
                    >
                      {Object.entries(config?.specialtyLabels || {}).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}

            <div className="form-group">
              <label>Email Address</label>
              <input
                type="email"
                className="form-control"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@locopulse.in"
              />
            </div>

            <div className="form-group">
              <label>Password</label>
              <input
                type="password"
                className="form-control"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px', marginTop: 6 }}
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign In to LocoPulse' : 'Register Account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
