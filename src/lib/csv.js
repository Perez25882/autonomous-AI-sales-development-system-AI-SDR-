/** Parses CSV, including quoted fields, doubled quotes, and line breaks in quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  const endRow = () => {
    row.push(value);
    if (row.some((cell) => cell.trim())) rows.push(row.map((cell) => cell.trim()));
    row = [];
    value = '';
  };
  const input = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char !== '"') value += char;
      else if (input[index + 1] === '"') { value += '"'; index += 1; } else quoted = false;
    } else if (char === '"' && !value.trim()) { quoted = true; value = ''; } else if (char === ',') { row.push(value); value = ''; } else if (char === '\n') endRow();
    else if (char !== '\r') value += char;
  }
  endRow();
  return rows;
}

/** Writes CSV. Cells a spreadsheet would run as a formula are made plain text. */
export function toCsv(rows) {
  if (!rows.length) return '';
  const cell = (value) => {
    const raw = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
    const safe = typeof value !== 'number' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const columns = Object.keys(rows[0]);
  return `${[columns, ...rows.map((row) => columns.map((column) => row[column]))].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
