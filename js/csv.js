// Brand list import from CSV / plain text (one brand per row, first column used).

const HEADER_WORDS = new Set(['brand', 'brands', 'marque', 'marques', 'name', 'nom', 'brandname', 'brand name']);

/** Decode file bytes: UTF-8 if valid, otherwise Windows-1252 (old Excel CSV exports). */
export function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

function firstCell(line, delim) {
  line = line.trim();
  if (line.startsWith('"')) {
    let out = '';
    for (let i = 1; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (line[i + 1] === '"') { out += '"'; i++; } else break;
      } else out += c;
    }
    return out;
  }
  const idx = delim ? line.indexOf(delim) : -1;
  return idx >= 0 ? line.slice(0, idx) : line;
}

export function parseBrandList(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const sample = lines.find((l) => l.trim()) || '';
  const delim = [';', '\t', ','].find((d) => sample.includes(d)) || null;
  const names = [];
  lines.forEach((line, i) => {
    const cell = firstCell(line, delim).replace(/\s+/g, ' ').trim();
    if (!cell) return;
    if (names.length === 0 && HEADER_WORDS.has(cell.toLowerCase())) return;
    names.push(cell);
  });
  return names;
}
