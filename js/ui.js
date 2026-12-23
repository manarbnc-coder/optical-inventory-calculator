// Small DOM helpers: element builder, dialogs, toasts, error banner.
import { UserError } from './store.js';

const PROPS = new Set(['value', 'checked', 'selected', 'disabled', 'hidden']);

/** h('button', {class:'btn', onclick: fn}, 'Text') — text children are always inserted as text (no HTML injection). */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  const props = [];
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) props.push([k, v]);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  for (const [k, v] of props) el[k] = v;
  return el;
}

export const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fmtDate = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { year: 'numeric', month: 'short', day: 'numeric' });
};
export const STATUS_LABEL = { pending: 'En attente', in_progress: 'En cours', completed: 'Terminé' };

// ---------------------------------------------------------------- messages
let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
}

export function showError(err) {
  if (err instanceof UserError || err?.name === 'BackupError' || err?.name === 'CloudError') { alertDialog('Vérifiez', err.message); return; }
  console.error(err);
  const b = document.getElementById('banner');
  const quota = err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''));
  const detail = quota
    ? 'Le stockage de l’appareil est plein. Libérez de l’espace sur le téléphone puis réessayez.'
    : `${err?.name || 'Error'}: ${err?.message || err}`;
  fill(b, 
    h('strong', {}, 'Échec de l’enregistrement — votre dernière modification n’a PAS été enregistrée. '),
    h('span', {}, detail),
    h('button', { class: 'btn small', onclick: () => { b.hidden = true; } }, 'Fermer'),
  );
  b.hidden = false;
}

/** Wraps an async event handler so every failure is shown to the user. */
export const safe = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) { showError(e); }
};

// ---------------------------------------------------------------- dialogs
function openDialog(build) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dialog' });
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.append(...build(close));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('[autofocus]')?.focus();
  });
}

export function confirmDialog({ title, message, okText = 'OK', cancelText = 'Annuler', danger = false }) {
  return openDialog((close) => [
    h('h2', {}, title),
    ...[].concat(message).map((m) => (m instanceof Node ? m : h('p', {}, m))),
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => close(false) }, cancelText),
      h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), autofocus: true, onclick: () => close(true) }, okText)),
  ]).then((v) => v === true);
}

export function alertDialog(title, message) {
  return openDialog((close) => [
    h('h2', {}, title), h('p', {}, message),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', autofocus: true, onclick: () => close(true) }, 'OK')),
  ]);
}

export function promptDialog({ title, label, value = '', okText = 'Enregistrer', inputmode }) {
  return openDialog((close) => {
    const input = h('input', { type: 'text', value, autofocus: true, inputmode });
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); close(input.value); } },
      h('label', { class: 'field' }, h('span', {}, label), input),
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Annuler'),
        h('button', { type: 'submit', class: 'btn primary' }, okText)));
    return [h('h2', {}, title), form];
  });
}

// ---------------------------------------------------------------- small components
export function progressBar(done, total) {
  const bar = h('div', { class: 'bar-fill' });
  bar.style.width = total ? `${Math.round((done / total) * 100)}%` : '0%';
  return h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': done, 'aria-valuemax': total }, bar);
}

export function badge(status) {
  return h('span', { class: `badge ${status}` }, STATUS_LABEL[status]);
}

/** Two-column table from a Map, sorted by quantity (desc). */
export function breakdownTable(title, map, labelOf, { total } = {}) {
  const rows = [...map].sort((a, b) => b[1] - a[1] || String(labelOf(a[0])).localeCompare(labelOf(b[0])));
  return h('div', { class: 'card' },
    h('h3', {}, title),
    rows.length
      ? h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Nom'), h('th', { class: 'num' }, 'Qté'), total ? h('th', { class: 'num' }, '%') : null)),
        h('tbody', {}, rows.map(([k, v]) => h('tr', {},
          h('td', {}, labelOf(k)), h('td', { class: 'num' }, fmt(v)),
          total ? h('td', { class: 'num muted' }, `${Math.round((v / total) * 100)}%`) : null))))
      : h('p', { class: 'muted' }, 'Rien de compté pour l’instant.'));
}

// ---------------------------------------------------------------- shared app state
export const state = { settings: null };

export function noSession() {
  return h('section', {},
    h('h1', {}, 'Aucun inventaire en cours'),
    h('p', {}, 'Démarrez un nouvel inventaire pour compter les emplacements du magasin.'),
    h('a', { class: 'btn primary big', href: '#/new' }, 'Nouvel inventaire'));
}

/** Replaces an element's content; accepts nested arrays, ignores null/false. */
export function fill(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false)
    .map((c) => (c instanceof Node ? c : String(c))));
  return el;
}

/** Saves bytes/text as a file on the device (never uploaded anywhere). */
export function download(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Shows "Fichier prêt" with Enregistrer (download) and, when the phone supports it, Partager.
 * The file is created on the device; it is only sent somewhere if the user chooses Partager.
 * Saving happens on a direct tap, which phones require for downloads.
 * Resolves true if the file was saved or shared, false if cancelled.
 */
export function deliverFile(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  let file = null;
  try { file = new File([blob], filename, { type }); } catch { /* very old browsers */ }
  const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
  return openDialog((close) => [
    h('h2', {}, 'Fichier prêt'),
    h('p', { class: 'filename' }, filename),
    h('p', { class: 'muted small' }, 'Enregistrer : le fichier est placé dans le dossier Téléchargements de l’appareil.',
      canShare ? ' Partager : l’envoyer vers Drive, e-mail, WhatsApp…' : ''),
    h('div', { class: 'row wrap end' },
      h('button', { class: 'btn', onclick: () => close(false) }, 'Annuler'),
      canShare ? h('button', {
        class: 'btn', id: 'dl-share', onclick: async () => {
          try { await navigator.share({ files: [file], title: filename }); close(true); }
          catch (e) { if (e?.name !== 'AbortError') toast('Partage impossible ici : utilisez Enregistrer.'); }
        },
      }, 'Partager…') : null,
      h('button', {
        class: 'btn primary', id: 'dl-save', autofocus: true,
        onclick: () => { download(filename, blob, type); toast('Fichier enregistré dans Téléchargements'); close(true); },
      }, 'Enregistrer')),
  ]).then((v) => v === true);
}

/** Navigue vers hash ; réaffiche l'écran même si l'adresse est déjà la bonne. */
export function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
