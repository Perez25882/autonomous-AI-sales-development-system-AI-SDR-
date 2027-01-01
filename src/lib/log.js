/**
 * Writes one JSON line per event. Pass only identifiers and states in `fields`,
 * never secrets, configuration values, or personal data.
 * @param {'info' | 'warn' | 'error'} level
 * @param {string} event
 * @param {Record<string, unknown>} [fields]
 */
export function log(level, event, fields = {}) {
  const line = JSON.stringify({ ...fields, level, event, time: new Date().toISOString() });
  // eslint-disable-next-line no-console -- the single sanctioned console call
  console[level](line);
}
