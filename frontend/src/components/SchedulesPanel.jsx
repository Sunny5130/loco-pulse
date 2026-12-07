import { useState } from 'react';
import { api } from '../api';
import { CalendarClock, PlusCircle, Train } from 'lucide-react';

export default function SchedulesPanel({ user, locomotives, schedules, onRefresh }) {
  const [form, setForm] = useState({
    nodeId: locomotives[0]?.nodeId || 'LOCO-01',
    trainNumber: '12951',
    trainName: 'Rajdhani Special',
    originStation: 'Mumbai Central',
    destinationStation: 'New Delhi',
    departureTime: new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16),
    priority: 'SUPERFAST',
    remarks: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleCreateSchedule(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.createSchedule(form);
      onRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {user.role === 'RAILWAY_BOARD' && (
        <div className="card">
          <h3 style={{ margin: '0 0 12px', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <PlusCircle size={18} /> Direct Train Scheduling (Railway Board Management)
          </h3>
          {error && <div className="alert-banner alert-error">{error}</div>}
          <form onSubmit={handleCreateSchedule}>
            <div className="grid-3" style={{ gap: 10 }}>
              <div className="form-group">
                <label>Locomotive</label>
                <select
                  className="form-control"
                  value={form.nodeId}
                  onChange={(e) => setForm({ ...form, nodeId: e.target.value })}
                >
                  {locomotives.map((l) => (
                    <option key={l.nodeId} value={l.nodeId}>
                      {l.nodeId} — {l.name} ({l.operationalStatus})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Train Number</label>
                <input
                  className="form-control"
                  required
                  value={form.trainNumber}
                  onChange={(e) => setForm({ ...form, trainNumber: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Train Name</label>
                <input
                  className="form-control"
                  required
                  value={form.trainName}
                  onChange={(e) => setForm({ ...form, trainName: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Origin Station</label>
                <input
                  className="form-control"
                  required
                  value={form.originStation}
                  onChange={(e) => setForm({ ...form, originStation: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Destination Station</label>
                <input
                  className="form-control"
                  required
                  value={form.destinationStation}
                  onChange={(e) => setForm({ ...form, destinationStation: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Departure Time</label>
                <input
                  type="datetime-local"
                  className="form-control"
                  required
                  value={form.departureTime}
                  onChange={(e) => setForm({ ...form, departureTime: e.target.value })}
                />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Train size={16} /> {busy ? 'Scheduling...' : 'Assign Locomotive & Schedule Train'}
            </button>
          </form>
        </div>
      )}

      <div className="card">
        <h3 style={{ margin: '0 0 14px', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <CalendarClock size={18} /> Active Train Schedules ({schedules.length})
        </h3>
        {schedules.length === 0 ? (
          <div style={{ color: 'var(--muted)', fontSize: '0.88rem', padding: '14px 0' }}>
            No trains scheduled yet. Complete a maintenance workflow or use Railway Board Management to schedule a train.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border)', color: 'var(--muted)' }}>
                  <th style={{ padding: '10px 8px' }}>Train</th>
                  <th style={{ padding: '10px 8px' }}>Locomotive</th>
                  <th style={{ padding: '10px 8px' }}>Route</th>
                  <th style={{ padding: '10px 8px' }}>Departure</th>
                  <th style={{ padding: '10px 8px' }}>Priority</th>
                  <th style={{ padding: '10px 8px' }}>Linked Ticket</th>
                  <th style={{ padding: '10px 8px' }}>Scheduled By</th>
                </tr>
              </thead>
              <tbody>
                {schedules.map((s) => (
                  <tr key={s._id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 8px' }}>
                      <strong className="mono">{s.trainNumber}</strong> — {s.trainName}
                    </td>
                    <td style={{ padding: '10px 8px' }}>{s.locomotiveName}</td>
                    <td style={{ padding: '10px 8px' }}>
                      {s.originStation} → {s.destinationStation}
                    </td>
                    <td style={{ padding: '10px 8px' }}>{new Date(s.departureTime).toLocaleString()}</td>
                    <td style={{ padding: '10px 8px' }}>
                      <span className="status-badge status-INFO">{s.priority}</span>
                    </td>
                    <td style={{ padding: '10px 8px' }} className="mono">
                      {s.linkedRequestId?.ticketCode || 'Direct'}
                    </td>
                    <td style={{ padding: '10px 8px' }}>{s.scheduledBy?.name || 'Railway Board'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
