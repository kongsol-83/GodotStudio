export const BOM = '\ufeff';

export function parseCsv(text) {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  const lines = [];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      lines.push(line);
      row = [];
      cell = '';
      line++;
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
    lines.push(line);
  }
  const out = [];
  rows.forEach((r, i) => {
    if (r.length === 1 && r[0].trim() === '') return;
    out.push(Object.assign(r, { line: lines[i] }));
  });
  return out;
}

function quote(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function stringifyCsv(rows) {
  return BOM + rows.map((r) => r.map(quote).join(',')).join('\n') + '\n';
}
