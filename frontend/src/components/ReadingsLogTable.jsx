import { useMemo } from 'react';

function formatProtocolLabel(protocol, source) {
  if (protocol === 'ESP32 → AWS IoT' || protocol === 'AWS Cloud') return protocol;
  if (protocol === 'ESP32_AWS_IOT') return 'ESP32 → AWS IoT';
  if (source === 'AWS_CLOUD') return 'AWS Cloud';
  if (source === 'PHYSICAL_ESP32') return 'ESP32 Hardware';
  if (protocol === 'MQTT') return 'MQTT Stream';
  if (protocol === 'HTTP_REST') return 'REST Ingest';
  return 'Live Sensor';
}

/**
 * Human-readable log of recent readings for one subsystem: time, severity,
 * every recorded value with its label and unit, and the feed it came from.
 */
export default function ReadingsLogTable({ readings = [], parameters = [], rows = 8, showDate = false }) {
  const paramLookup = useMemo(() => {
    const map = {};
    for (const p of parameters) map[p.key] = { label: p.label, unit: p.unit };
    return map;
  }, [parameters]);

  if (readings.length === 0) return null;

  return (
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
          {[...readings].reverse().slice(0, rows).map((item, idx) => (
            <tr key={item._id || idx}>
              <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                {showDate
                  ? new Date(item.recordedAt).toLocaleString([], {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : new Date(item.recordedAt).toLocaleTimeString()}
              </td>
              <td>
                <span className={`status-badge status-${item.severity}`}>{item.severity}</span>
              </td>
              <td>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {Object.entries(item.metrics || {}).map(([k, v]) => {
                    const meta = paramLookup[k];
                    return (
                      <span
                        key={k}
                        style={{ background: '#f1f5f9', padding: '2px 8px', borderRadius: 6, fontSize: '0.76rem' }}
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
                {item.aggregated ? 'Averaged window' : formatProtocolLabel(item.protocol, item.source)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
