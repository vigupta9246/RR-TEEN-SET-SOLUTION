// Shared base for the CRM: error reporting, dialogs, PDF, CSV, icons and
// small helpers. No Firebase and no screen state in here.
// Importing this file also defines window.toast / confirmDialog / promptDialog / showSuccessModal.

// ── ERROR REPORTING (console + Sentry when configured) ─────────
function reportError(...args) {
  console.error(...args);
  if (!window.Sentry) return;
  const err = args.find(a => a instanceof Error);
  if (err) Sentry.captureException(err);
  else Sentry.captureMessage(args.map(String).join(' '), 'error');
}

// ── TOAST (replaces window.alert) ──────────────────────────────
// type: 'success' | 'error' | 'warning'
const TOAST_ICONS = {
  success: `<svg viewBox="0 0 24 24" class="ic toast-icon"><path d="M20 6 9 17l-5-5"/></svg>`,
  error:   `<svg viewBox="0 0 24 24" class="ic toast-icon"><circle cx="12" cy="12" r="9"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>`,
  warning: `<svg viewBox="0 0 24 24" class="ic toast-icon"><path d="M12 3 21.5 20H2.5Z"/><line x1="12" y1="9.5" x2="12" y2="14"/><line x1="12" y1="16.7" x2="12" y2="16.71"/></svg>`
};

window.toast = (message, type = 'success', duration = 5500) => {
  const container = document.getElementById('toast-container');
  if (!container) { console.warn('Toast:', message); return; }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `${TOAST_ICONS[type] || TOAST_ICONS.success}<div class="toast-body">${esc(message)}</div><button class="toast-close" aria-label="Dismiss">&times;</button>`;
  const remove = () => { el.classList.add('toast-out'); setTimeout(() => el.remove(), 200); };
  el.querySelector('.toast-close').onclick = remove;
  container.appendChild(el);
  setTimeout(remove, duration);
};

// ── CONFIRM MODAL (replaces window.confirm) ────────────────────
// Usage: if (!(await confirmDialog('Are you sure?'))) return;
// Optional 2nd arg: { title, danger, confirmText, cancelText }
window.confirmDialog = (message, opts = {}) => {
  const { title = 'Please Confirm', danger = false, confirmText = 'Confirm', cancelText = 'Cancel' } = opts;
  return new Promise(resolve => {
    const modal = document.getElementById('confirm-modal');
    const box = modal.querySelector('.confirm-box');
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').textContent = message;
    box.classList.toggle('confirm-danger', !!danger);
    const okBtn = document.getElementById('confirm-ok-btn');
    const cancelBtn = document.getElementById('confirm-cancel-btn');
    okBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;
    modal.style.display = 'flex';
    const cleanup = (result) => {
      modal.style.display = 'none';
      okBtn.onclick = null; cancelBtn.onclick = null;
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (e) => { if (e.key === 'Escape') cleanup(false); };
    okBtn.onclick = () => cleanup(true);
    cancelBtn.onclick = () => cleanup(false);
    document.addEventListener('keydown', onKey);
  });
};

// ── PROMPT MODAL (replaces window.prompt) ───────────────────────
// Same styled modal as confirmDialog, but with a text input. Resolves the
// trimmed string on Confirm, or null on Cancel/Escape (same contract as
// window.prompt, so callers that already checked `=== null` keep working).
// Usage: const reason = await promptDialog('Enter a reason:', { title, placeholder });
window.promptDialog = (message, opts = {}) => {
  const { title = 'Please Enter a Value', confirmText = 'OK', cancelText = 'Cancel', placeholder = '', defaultValue = '', inputType = 'text' } = opts;
  return new Promise(resolve => {
    const modal = document.getElementById('confirm-modal');
    const box = modal.querySelector('.confirm-box');
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').textContent = message;
    box.classList.remove('confirm-danger');
    const okBtn = document.getElementById('confirm-ok-btn');
    const cancelBtn = document.getElementById('confirm-cancel-btn');
    const input = document.getElementById('confirm-input');
    okBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;
    input.style.display = '';
    input.type = inputType;
    input.placeholder = placeholder;
    input.value = defaultValue;
    modal.style.display = 'flex';
    setTimeout(() => input.focus(), 0);
    const cleanup = (result) => {
      modal.style.display = 'none';
      input.style.display = 'none';
      input.type = 'text';
      okBtn.onclick = null; cancelBtn.onclick = null; input.onkeydown = null;
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (e) => { if (e.key === 'Escape') cleanup(null); };
    okBtn.onclick = () => cleanup(input.value.trim());
    cancelBtn.onclick = () => cleanup(null);
    input.onkeydown = (e) => { if (e.key === 'Enter') cleanup(input.value.trim()); };
    document.addEventListener('keydown', onKey);
  });
};

// ── SUCCESS MODAL — shown after a quotation/invoice is saved ────
// Usage: await showSuccessModal({ title, sub, id })
// Resolves when the user clicks "Done" (or after autoCloseMs, whichever
// is first) so the caller can then navigate away / reset the form.
window.showSuccessModal = ({ title = 'Saved Successfully!', sub = '', id = '', autoCloseMs = 3000 } = {}) => {
  return new Promise(resolve => {
    const modal = document.getElementById('success-modal');
    document.getElementById('success-title').textContent = title;
    document.getElementById('success-sub').textContent = sub;
    document.getElementById('success-id-chip').textContent = id;
    const okBtn = document.getElementById('success-ok-btn');
    modal.style.display = 'flex';
    requestAnimationFrame(() => modal.classList.add('success-show'));
    let done = false;
    const cleanup = () => {
      if (done) return; done = true;
      modal.classList.remove('success-show');
      setTimeout(() => { modal.style.display = 'none'; }, 180);
      okBtn.onclick = null;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(cleanup, autoCloseMs);
    okBtn.onclick = cleanup;
  });
};

// ── Button loading state — disables + spins the icon while an async
// save is in flight, so the click feels instantly acknowledged instead
// of the UI appearing to do nothing until the network call resolves.
function setBtnLoading(btn, loading, loadingText) {
  if (!btn) return;
  if (loading) {
    btn.dataset.origHtml = btn.innerHTML;
    const icon = btn.querySelector('.ic');
    const iconHtml = icon ? icon.outerHTML : '';
    btn.innerHTML = iconHtml + ' ' + esc(loadingText || 'Saving...');
    btn.classList.add('btn-loading');
  } else {
    if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    btn.classList.remove('btn-loading');
  }
}

// ── REAL PDF GENERATION (replaces window.print() → "Save as PDF") ──
// Renders the same 794px-wide (A4 @96dpi) HTML template used for the
// on-screen preview into an offscreen canvas, then embeds that into an
// actual downloadable .pdf file — no print dialog, no manual "Save as
// PDF" step, consistent output across every browser/OS. Paginates
// automatically if content ever runs past one A4 page.
async function generateRealPDF(innerHTML, filename, mode='download') {
  if (!window.html2canvas || !window.jspdf) {
    toast('PDF library failed to load — check your internet connection and refresh the page.', 'error');
    return mode === 'blob' ? null : false;
  }
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;background:#ffffff';
  container.innerHTML = innerHTML;
  document.body.appendChild(container);
  try {
    await new Promise(r => setTimeout(r, 60)); // let fonts/images settle before capture
    // scale: 3.125 = exactly 300 DPI (the container is a 96-DPI-baseline A4
    // page, 794px wide, and 300/96 = 3.125) — the standard professional
    // print-quality target, hit precisely rather than approximated.
    // PNG instead of JPEG: this template is flat-color text/tables, not a
    // photo, so PNG's lossless compression keeps text/line edges crisp
    // where JPEG's compression would blur them.
    const canvas = await html2canvas(container, { scale: 3.125, useCORS: true, backgroundColor: '#ffffff' });
    const imgData = canvas.toDataURL('image/png');
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('p', 'pt', 'a4');
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const imgH = (canvas.height * pageW) / canvas.width;
    let heightLeft = imgH, position = 0;
    pdf.addImage(imgData, 'PNG', 0, position, pageW, imgH, undefined, 'FAST');
    heightLeft -= pageH;
    while (heightLeft > 0) {
      position -= pageH;
      pdf.addPage();
      pdf.addImage(imgData, 'PNG', 0, position, pageW, imgH, undefined, 'FAST');
      heightLeft -= pageH;
    }
    if (mode === 'blob') return pdf.output('blob');
    pdf.save(filename);
    return true;
  } catch (e) {
    reportError('PDF generation failed:', e);
    toast('Error generating PDF: ' + e.message, 'error');
    return mode === 'blob' ? null : false;
  } finally {
    document.body.removeChild(container);
  }
}

// ── CSV EXPORT (self-serve backup) ──────────────────────────────
// Generic: rows = array of objects, columns = [[header, keyOrFn], ...]
function toCSV(rows, columns) {
  const escCell = v => {
    let s = v === null || v === undefined ? '' : String(v);
    // CSV/formula-injection guard: if the cell starts with a character Excel/
    // Sheets treats as a formula trigger (=,+,-,@) — including from untrusted
    // sources like public support-ticket submissions — prefix it with a
    // leading apostrophe so it's forced to render as plain text, not run.
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map(c => escCell(c[0])).join(',');
  const body = rows.map(row =>
    columns.map(c => escCell(typeof c[1] === 'function' ? c[1](row) : row[c[1]])).join(',')
  ).join('\n');
  return header + '\n' + body;
}

function downloadCSV(filename, csvContent) {
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' }); // BOM so Excel reads ₹/Hindi text correctly
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

const csvDate = () => new Date().toISOString().split('T')[0];

const fbDate = ts => ts?.toDate ? ts.toDate().toLocaleDateString('en-IN') : '';

// ── ICONS — flat line-icon set (replaces emoji throughout the UI) ──────
const ICONS = {
  home:     `<svg viewBox="0 0 24 24" class="ic"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9a1 1 0 0 0 1 1H9a1 1 0 0 0 1-1v-4h4v4a1 1 0 0 0 1 1h2.5a1 1 0 0 0 1-1v-9"/></svg>`,
  plusCirc: `<svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`,
  list:     `<svg viewBox="0 0 24 24" class="ic"><line x1="8" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="8" y1="18" x2="20" y2="18"/><line x1="4" y1="6" x2="4.01" y2="6"/><line x1="4" y1="12" x2="4.01" y2="12"/><line x1="4" y1="18" x2="4.01" y2="18"/></svg>`,
  chart:    `<svg viewBox="0 0 24 24" class="ic"><line x1="5" y1="20" x2="5" y2="13"/><line x1="12" y1="20" x2="12" y2="8"/><line x1="19" y1="20" x2="19" y2="4"/><line x1="3" y1="20" x2="21" y2="20"/></svg>`,
  phone:    `<svg viewBox="0 0 24 24" class="ic"><path d="M6 3h3l1.5 4.5-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2L20 14v3a2 2 0 0 1-2 2C10.5 19 5 13.5 5 6a2 2 0 0 1 1-2Z"/></svg>`,
  users:    `<svg viewBox="0 0 24 24" class="ic"><circle cx="9" cy="8" r="3"/><path d="M3.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M15 19.5c.3-2.3 2-4 4-4"/></svg>`,
  receipt:  `<svg viewBox="0 0 24 24" class="ic"><path d="M6 3h12v17l-2-1.3L14 20l-2-1.3L10 20l-2-1.3L6 20Z"/><line x1="8.5" y1="7.5" x2="15.5" y2="7.5"/><line x1="8.5" y1="11" x2="15.5" y2="11"/><line x1="8.5" y1="14.5" x2="13" y2="14.5"/></svg>`,
  wallet:   `<svg viewBox="0 0 24 24" class="ic"><rect x="3" y="6" width="18" height="13" rx="1.5"/><path d="M3 9h18"/><rect x="15" y="12" width="4" height="3" rx=".5"/></svg>`,
  shield:   `<svg viewBox="0 0 24 24" class="ic"><path d="M12 3 5 5.5V11c0 5 3 8 7 9.5 4-1.5 7-4.5 7-9.5V5.5Z"/></svg>`,
  trash:    `<svg viewBox="0 0 24 24" class="ic"><line x1="5" y1="7" x2="19" y2="7"/><path d="M9 7V4.5h6V7"/><path d="M7 7l1 13h8l1-13"/><line x1="10" y1="10.5" x2="10" y2="17"/><line x1="14" y1="10.5" x2="14" y2="17"/></svg>`,
  globe:    `<svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="3.6" ry="8.5"/><line x1="3.6" y1="12" x2="20.4" y2="12"/></svg>`,
  lock:     `<svg viewBox="0 0 24 24" class="ic"><rect x="5" y="10.5" width="14" height="9" rx="1.2"/><path d="M7.5 10.5V7a4.5 4.5 0 0 1 9 0v3.5"/></svg>`,
  bell:     `<svg viewBox="0 0 24 24" class="ic"><path d="M6 16V10a6 6 0 0 1 12 0v6l1.6 2.2H4.4Z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>`,
  mail:     `<svg viewBox="0 0 24 24" class="ic"><rect x="3.5" y="5.5" width="17" height="13" rx="1"/><path d="M4 6.5 12 13l8-6.5"/></svg>`,
  alert:    `<svg viewBox="0 0 24 24" class="ic"><path d="M12 3 21.5 20H2.5Z"/><line x1="12" y1="9.5" x2="12" y2="14"/><line x1="12" y1="16.7" x2="12" y2="16.71"/></svg>`,
  plus:     `<svg viewBox="0 0 24 24" class="ic"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  save:     `<svg viewBox="0 0 24 24" class="ic"><path d="M4 4h13l3 3v13H4Z"/><rect x="7" y="4" width="8" height="5"/><rect x="7" y="14" width="10" height="6"/></svg>`,
  refresh:  `<svg viewBox="0 0 24 24" class="ic"><path d="M4 12a8 8 0 0 1 13.7-5.6L20 8"/><path d="M20 3v5h-5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 16"/><path d="M4 21v-5h5"/></svg>`,
  pin:      `<svg viewBox="0 0 24 24" class="ic"><path d="M12 21s7-6.5 7-11.5A7 7 0 0 0 5 9.5C5 14.5 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.3"/></svg>`,
  zap:      `<svg viewBox="0 0 24 24" class="ic"><path d="M12.5 3 5 13.5h5.5L11 21l7.5-10.5H13Z"/></svg>`,
  edit:     `<svg viewBox="0 0 24 24" class="ic"><path d="M4 17.5 15.5 6l2.5 2.5L6.5 20H4Z"/><line x1="14" y1="7.5" x2="16.5" y2="10"/></svg>`,
  fileText: `<svg viewBox="0 0 24 24" class="ic"><path d="M6 3h9l4 4v14H6Z"/><path d="M15 3v4h4"/><line x1="9" y1="12" x2="16" y2="12"/><line x1="9" y1="16" x2="16" y2="16"/></svg>`,
  mail:     `<svg viewBox="0 0 24 24" class="ic"><rect x="3.5" y="5.5" width="17" height="13" rx="1"/><path d="M4 6.5 12 13l8-6.5"/></svg>`,
  chat:     `<svg viewBox="0 0 24 24" class="ic"><path d="M4 5h16v11H9l-4 4V5Z"/></svg>`,
  close:    `<svg viewBox="0 0 24 24" class="ic"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`,
  eye:      `<svg viewBox="0 0 24 24" class="ic"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="2.6"/></svg>`,
  download: `<svg viewBox="0 0 24 24" class="ic"><line x1="12" y1="3" x2="12" y2="14"/><path d="M7 10l5 5 5-5"/><line x1="4" y1="19" x2="20" y2="19"/></svg>`,
  restore:  `<svg viewBox="0 0 24 24" class="ic"><path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v5h5"/></svg>`,
  coin:     `<svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="12" r="8.5"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="9" y1="10" x2="15" y2="10"/><line x1="9" y1="14" x2="15" y2="14"/></svg>`,
  building: `<svg viewBox="0 0 24 24" class="ic"><rect x="5" y="4" width="10" height="16"/><rect x="15" y="9" width="4" height="11"/><line x1="8" y1="8" x2="8" y2="8.01"/><line x1="12" y1="8" x2="12" y2="8.01"/><line x1="8" y1="12" x2="8" y2="12.01"/><line x1="12" y1="12" x2="12" y2="12.01"/><line x1="8" y1="16" x2="8" y2="16.01"/><line x1="12" y1="16" x2="12" y2="16.01"/></svg>`
};

// ── HELPERS ─────────────────────────────────────────────────────
const fmt = n => Math.round(n).toLocaleString('en-IN');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Loose but sufficient check — just catches obvious typos ("abc", "a@b")
// before they get saved and later show up broken in a mailto: link or PDF.
// Not meant to be a strict RFC-5322 validator.
const isValidEmail = s => !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

// For free-text values (e.g. a customer's phone/name field, which a staff
// member can type anything into) that get embedded inside an inline
// onclick="...('${value}')" handler: esc() alone is NOT enough there,
// because the browser HTML-decodes the attribute BEFORE handing it to the
// JS parser, so an HTML-escaped quote (&#39;) still turns back into a
// real ' at execution time and can break out of the JS string. This
// escapes backslashes/quotes for the JS-string layer first, then
// HTML-attribute-escapes the result — safe to drop straight into
// onclick="fn('${escJsAttr(value)}')". Only needed for genuinely
// free-text values; Firestore auto-IDs and numeric indices used
// elsewhere in onclick handlers can't contain quote characters, so they
// don't need this.
const escJsAttr = s => esc(String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));

// Converts a whole rupee amount to words using the Indian numbering
// system (Lakh/Crore), for the "Total Invoice Value (In Words)" line.
function numberToWordsIndian(num) {
  num = Math.round(Math.abs(num || 0));
  if (num === 0) return 'ZERO';
  const ones = ['','ONE','TWO','THREE','FOUR','FIVE','SIX','SEVEN','EIGHT','NINE','TEN',
    'ELEVEN','TWELVE','THIRTEEN','FOURTEEN','FIFTEEN','SIXTEEN','SEVENTEEN','EIGHTEEN','NINETEEN'];
  const tens = ['','','TWENTY','THIRTY','FORTY','FIFTY','SIXTY','SEVENTY','EIGHTY','NINETY'];
  function twoDigits(n) {
    if (n < 20) return ones[n];
    return tens[Math.floor(n/10)] + (n%10 ? ' ' + ones[n%10] : '');
  }
  function threeDigits(n) {
    if (n < 100) return twoDigits(n);
    return ones[Math.floor(n/100)] + ' HUNDRED' + (n%100 ? ' ' + twoDigits(n%100) : '');
  }
  const crore = Math.floor(num / 10000000); num %= 10000000;
  const lakh  = Math.floor(num / 100000);    num %= 100000;
  const thousand = Math.floor(num / 1000);   num %= 1000;
  const hundred = num;
  let parts = [];
  if (crore) parts.push(threeDigits(crore) + ' CRORE');
  if (lakh) parts.push(threeDigits(lakh) + ' LAKH');
  if (thousand) parts.push(threeDigits(thousand) + ' THOUSAND');
  if (hundred) parts.push(threeDigits(hundred));
  return parts.join(' ');
}

// Indian financial year: April 1 – March 31. Jan/Feb/Mar belong to the FY
// that started the previous April (e.g. Feb 2027 is still "FY2026").
function getFinancialYear(date = new Date()) {
  const y = date.getFullYear();
  return date.getMonth() >= 3 ? y : y - 1; // getMonth() is 0-indexed; 3 = April
}

export { reportError, setBtnLoading, generateRealPDF, toCSV, downloadCSV, csvDate, fbDate, ICONS, fmt, esc, isValidEmail, escJsAttr, numberToWordsIndian, getFinancialYear };
