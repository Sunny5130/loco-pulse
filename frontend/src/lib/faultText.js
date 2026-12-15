/** Shared formatting for fault text shown on tickets. */

/**
 * Strips the legacy "AWS Cloud Alert:" prefix from a fault summary.
 * New tickets are stored without it, but records created earlier still
 * carry the prefix, so every screen cleans the text as it renders.
 */
export function cleanFaultSummary(text) {
  if (!text) return '';
  return String(text).replace(/^\s*AWS Cloud Alert:\s*/i, '');
}

/**
 * Returns the moment a fault was first detected. Tickets log a DETECTED
 * history entry when telemetry raises them; older records without that
 * entry fall back to the document creation time.
 */
export function detectedAt(ticket) {
  if (!ticket) return null;
  const entry = (ticket.history || []).find((h) => h?.status === 'DETECTED' && h?.timestamp);
  const raw = entry?.timestamp || ticket.createdAt;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Formats the repair cost an engineer filed, e.g. "₹12,400". Returns
 * "Not reported" when the engineer left the figure blank, so a missing cost
 * never reads as a free repair.
 */
export function formatRepairCost(cost) {
  if (cost === null || cost === undefined || cost === '') return 'Not reported';
  const num = Number(cost);
  if (Number.isNaN(num)) return 'Not reported';
  return `₹${num.toLocaleString('en-IN')}`;
}

/** Formats a fault detection time as e.g. "14 Dec 2026, 10:52 PM". */
export function formatDetectedAt(ticket) {
  const d = detectedAt(ticket);
  if (!d) return '';
  return d.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
