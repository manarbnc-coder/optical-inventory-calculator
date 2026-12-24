// Exports (Excel / PDF), sauvegarde et restauration.
import * as store from './store.js';
import { buildReport, reportToXlsx, reportToPdf, fileBaseName, calcResultToXlsx } from './reports.js';
import {
  makeBackup, encryptBackup, parseBackupText, decryptBackup, validateBackup, checkPassword, MAX_BACKUP_BYTES,
} from './backup.js';
import { h, fill, fmt, safe, toast, confirmDialog, deliverFile, state, go } from './ui.js';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function exportReport(sessionId, kind) {
  const data = await store.getSessionData(sessionId);
  const m = buildReport(data, state.settings);
  const base = fileBaseName(m);
  if (kind === 'xlsx') await deliverFile(`${base}.xlsx`, reportToXlsx(m), XLSX_TYPE);
  else await deliverFile(`${base}.pdf`, reportToPdf(m), 'application/pdf');
}

/** Exporte le résultat affiché par la calculatrice (filtres actuels) en Excel. */
export async function exportCalcResult(sessionId, filter) {
  const data = await store.getSessionData(sessionId);
  const { bytes, filename } = calcResultToXlsx(data, state.settings, filter);
  await deliverFile(filename, bytes, XLSX_TYPE);
}

export function exportButtons(sessionId) {
  return h('div', { class: 'card' },
    h('h3', {}, 'Exporter le rapport'),
    h('p', { class: 'muted small' }, 'Le fichier est créé sur cet appareil (dossier Téléchargements). Il n’est envoyé nulle part.'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', id: 'export-xlsx', onclick: safe(() => exportReport(sessionId, 'xlsx')) }, 'Excel (.xlsx)'),
      h('button', { class: 'btn primary', id: 'export-pdf', onclick: safe(() => exportReport(sessionId, 'pdf')) }, 'PDF')));
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

export async function createBackup({ encrypted, prefix = 'sauvegarde-inventaire', password } = {}) {
  let text = await makeBackup(await store.exportData());
  if (encrypted) text = await encryptBackup(text, password);
  const saved = await deliverFile(`${prefix}_${stamp()}${encrypted ? '.chiffree' : ''}.json`, text, 'application/json');
  if (saved) await store.setLastBackup();
  return saved;
}

/** Dialogue de mot de passe. confirm=true demande de le saisir deux fois. */
function passwordDialog({ title, confirm }) {
  return new Promise((resolve) => {
    const p1 = h('input', { type: 'password', id: 'pw1', autocomplete: 'new-password' });
    const p2 = h('input', { type: 'password', id: 'pw2', autocomplete: 'new-password' });
    const err = h('p', { class: 'error-text', hidden: true });
    const dlg = h('dialog', { class: 'dialog' });
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    dlg.append(h('h2', {}, title),
      h('form', {
        onsubmit: (e) => {
          e.preventDefault();
          try {
            if (confirm) {
              checkPassword(p1.value);
              if (p1.value !== p2.value) throw new Error('Les deux mots de passe ne sont pas identiques.');
            }
            close(p1.value);
          } catch (ex) { err.textContent = ex.message; err.hidden = false; }
        },
      },
      confirm ? h('p', { class: 'muted small' }, 'Ce mot de passe protège uniquement ce fichier de sauvegarde. Il n’est jamais demandé pour ouvrir l’application. S’il est perdu, la sauvegarde ne peut pas être récupérée.') : null,
      h('label', { class: 'field' }, h('span', {}, 'Mot de passe de la sauvegarde'), p1),
      confirm ? h('label', { class: 'field' }, h('span', {}, 'Confirmer le mot de passe'), p2) : null,
      err,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Annuler'),
        h('button', { type: 'submit', class: 'btn primary' }, 'Continuer'))));
    document.body.append(dlg);
    dlg.showModal();
    p1.focus();
  });
}

export function typedConfirm({ title, message, word, okText = 'Restaurer' }) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', id: 'confirm-word', autocomplete: 'off', placeholder: word });
    const dlg = h('dialog', { class: 'dialog' });
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(false); });
    dlg.append(h('h2', {}, title), ...message.map((m) => h('p', {}, m)),
      h('form', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim().toUpperCase() === word) close(true); else input.focus(); } },
        h('label', { class: 'field' }, h('span', {}, `Tapez ${word} pour confirmer`), input),
        h('div', { class: 'row end' },
          h('button', { type: 'button', class: 'btn', onclick: () => close(false) }, 'Annuler'),
          h('button', { type: 'submit', class: 'btn danger' }, okText))));
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
  });
}

async function restoreFromFile(file) {
  if (file.size > MAX_BACKUP_BYTES) throw new store.UserError('Fichier trop volumineux pour une sauvegarde.');
  let parsed = parseBackupText(await file.text());
  if (parsed.encrypted) {
    const pw = await passwordDialog({ title: 'Sauvegarde chiffrée', confirm: false });
    if (pw == null) return;
    parsed = parseBackupText(await decryptBackup(parsed.envelope, pw));
    if (parsed.encrypted) throw new store.UserError('Sauvegarde invalide.');
  }
  const sum = await validateBackup(parsed.backup);
  const created = sum.createdAt ? new Date(sum.createdAt).toLocaleString('fr-FR') : 'date inconnue';
  const shopPart = sum.version >= 2
    ? ` Magasin : ${sum.products} produit(s), ${sum.customers} client(s), ${sum.orders} commande(s), ${sum.payments} paiement(s), ${sum.prescriptions} ordonnance(s).`
    : '';
  const rxPart = sum.prescriptions ? '' : ' Les ordonnances déjà enregistrées sur cet ordinateur sont conservées (la sauvegarde n’en contient pas).';
  const describe = `Sauvegarde du ${created} : ${sum.sessions} inventaire(s), ${sum.entries} ligne(s), ${fmt(sum.qty)} lunettes au total, ${sum.brands} marque(s), ${sum.locations} emplacement(s).${shopPart}${rxPart}`;

  if (await store.hasInventoryData()) {
    const ok = await typedConfirm({
      title: 'Remplacer les données actuelles ?',
      message: [describe,
        'Les données actuelles de cet appareil seront REMPLACÉES par cette sauvegarde.',
        'Par sécurité, une sauvegarde des données actuelles sera d’abord téléchargée automatiquement.'],
      word: 'REMPLACER',
    });
    if (!ok) return;
    if (!(await createBackup({ prefix: 'sauvegarde-avant-restauration' }))) {
      toast('Restauration annulée : la sauvegarde de sécurité n’a pas été enregistrée.');
      return;
    }
  } else {
    const ok = await confirmDialog({ title: 'Restaurer cette sauvegarde ?', message: [describe], okText: 'Restaurer' });
    if (!ok) return;
  }
  await store.replaceAllData(parsed.backup.data);
  state.settings = await store.getSettings();
  toast('Sauvegarde restaurée');
  go('#/');
}

export async function backupSection() {
  const last = await store.getLastBackup();
  const file = h('input', {
    type: 'file', id: 'restore-file', accept: '.json,application/json', onchange: safe(async () => {
      const f = file.files[0];
      file.value = '';
      if (f) await restoreFromFile(f);
    }),
  });
  const info = h('p', { class: 'muted', id: 'last-backup' });
  const showLast = (ms) => fill(info, ms ? `Dernière sauvegarde : ${new Date(ms).toLocaleString('fr-FR')}` : 'Aucune sauvegarde pour l’instant.');
  showLast(last);
  return h('div', { class: 'card', id: 'backup' },
    h('h3', {}, 'Sauvegarde et restauration'),
    info,
    h('p', { class: 'muted small' }, 'Le fichier de sauvegarde contient tout l’inventaire. Copiez-le sur un autre appareil ou un support sûr pour pouvoir le restaurer.'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', id: 'backup-plain', onclick: safe(async () => { if (await createBackup()) showLast(Date.now()); }) }, 'Créer une sauvegarde'),
      h('button', {
        class: 'btn', id: 'backup-enc', onclick: safe(async () => {
          const pw = await passwordDialog({ title: 'Sauvegarde chiffrée', confirm: true });
          if (pw == null) return;
          toast('Chiffrement en cours…');
          if (await createBackup({ encrypted: true, password: pw })) showLast(Date.now());
        }),
      }, 'Sauvegarde chiffrée (mot de passe)')),
    h('div', { class: 'row wrap' }, h('label', { class: 'btn file-btn' }, 'Restaurer une sauvegarde…', file)),
    h('p', { class: 'muted small' }, 'Une sauvegarde sans mot de passe n’est pas chiffrée : toute personne qui a le fichier peut le lire.'));
}

/** Rappel sur l'accueil si aucune sauvegarde récente. */
export async function backupReminder() {
  if (!(await store.hasInventoryData())) return null;
  const last = await store.getLastBackup();
  if (last && Date.now() - last < 7 * 86400000) return null;
  return h('div', { class: 'card warn-card' },
    h('b', {}, last ? 'Dernière sauvegarde il y a plus de 7 jours.' : 'Aucune sauvegarde n’a encore été faite.'),
    h('p', {}, 'Si le téléphone est perdu ou si les données du navigateur sont effacées, l’inventaire est perdu.'),
    h('a', { class: 'btn', href: '#/settings' }, 'Faire une sauvegarde'));
}
