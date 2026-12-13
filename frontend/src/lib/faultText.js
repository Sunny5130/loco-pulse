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
