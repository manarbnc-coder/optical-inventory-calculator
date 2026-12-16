// Minimal PDF writer: A4 pages, Helvetica / Helvetica-Bold (WinAnsi encoding),
// text, lines and filled rectangles. No external library.

// Glyph widths (1/1000 em) for characters 32..126, from the standard Helvetica AFM metrics.
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// Unicode -> WinAnsi (cp1252) for characters outside Latin-1.
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
  0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a,
  0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };

/** Converts a JS string to WinAnsi bytes (as a binary string). Unsupported characters become "?". */
export function toWinAnsi(str) {
  let out = '';
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (c === 0x202f || c === 0x2009 || c === 0x00a0) out += ' ';          // thin/narrow spaces from fr-FR numbers
    else if (c >= 32 && c <= 126) out += ch;
    else if (c >= 0xa0 && c <= 0xff) out += String.fromCharCode(c);
    else if (CP1252[c]) out += String.fromCharCode(CP1252[c]);
    else if (c === 9) out += ' ';
    else if (c >= 32) out += '?';
  }
  return out;
}

function charWidth(code, bold) {
  const table = bold ? W_BOLD : W_REG;
  if (code >= 32 && code <= 126) return table[code - 32];
  // Accented letters and other Latin characters: use the width of a similar ASCII glyph.
  const base = String.fromCharCode(code).normalize('NFD')[0].charCodeAt(0);
  if (base >= 32 && base <= 126) return table[base - 32];
  return 556;
}

export function textWidth(str, size, bold = false) {
  const s = toWinAnsi(str);
  let w = 0;
  for (let i = 0; i < s.length; i++) w += charWidth(s.charCodeAt(i), bold);
  return (w * size) / 1000;
}

/** Shortens text with "…" so that it fits in maxWidth. */
export function fitText(str, size, maxWidth, bold = false) {
  str = String(str);
  if (textWidth(str, size, bold) <= maxWidth) return str;
  while (str.length > 1 && textWidth(str + '…', size, bold) > maxWidth) str = str.slice(0, -1);
  return str + '…';
}

const escPdf = (s) => s.replace(/[\\()]/g, (m) => '\\' + m);
const num = (n) => (Math.round(n * 100) / 100).toString();

export class PdfDoc {
  constructor({ width = 595.28, height = 841.89, title = '' } = {}) {
    this.width = width; this.height = height; this.title = title;
    this.pages = [];
    this.addPage();
  }
  addPage() { this.page = []; this.pages.push(this.page); return this; }
  /** y is measured from the TOP of the page. */
  text(x, y, str, { size = 10, bold = false, align = 'left', color = [0, 0, 0] } = {}) {
    let tx = x;
    if (align !== 'left') {
      const w = textWidth(str, size, bold);
      tx = align === 'right' ? x - w : x - w / 2;
    }
    this.page.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color.map(num).join(' ')} rg ${num(tx)} ${num(this.height - y)} Td (${escPdf(toWinAnsi(str))}) Tj ET`);
    return this;
  }
  line(x1, y1, x2, y2, { width = 0.5, color = [0.75, 0.78, 0.82] } = {}) {
    this.page.push(`${color.map(num).join(' ')} RG ${num(width)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
    return this;
  }
  rect(x, y, w, h, { fill = [0.9, 0.93, 0.97] } = {}) {
    this.page.push(`${fill.map(num).join(' ')} rg ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f`);
    return this;
  }
  /** Returns the PDF file as bytes. */
  output() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(null), pagesObj = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const p of this.pages) {
      const content = p.join('\n');
      const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] ` +
        `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    const info = add(`<< /Title (${escPdf(toWinAnsi(this.title))}) /Producer (Inventaire Optique) >>`);
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
      offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
      `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}
