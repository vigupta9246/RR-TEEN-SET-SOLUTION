// Public customer portal: read-only quotation / invoice view.
// Moved out of quotation-system.html. Everything it needs is passed in.
export function createCustomerPortal(deps) {
const { db, doc, getDoc, reportError, generateRealPDF, ICONS, fmt, esc, buildQtHTML, buildInvHTML, invoiceStatusOf, enterPortalMode } = deps;

// ── CUSTOMER PORTAL VIEW (public, read-only) ────────────────────
const WORK_STAGES = ['Order Confirmed','Material Procurement','Fabrication In Progress','Ready For Delivery','Delivered / Erection In Progress','Completed'];

function buildPortalProgressHTML(d) {
  const stage = d.workStage ?? 0;
  const rows = WORK_STAGES.map((label, idx) => {
    const cls = idx < stage ? 'done' : idx === stage ? 'current' : '';
    const showNote = idx === stage && d.workNote;
    return `<div class="portal-step ${cls}">
        <div class="portal-step-dot"></div>
        <div class="portal-step-line"></div>
        <div>
          <div class="portal-step-label">${esc(label)}</div>
          ${showNote ? `<div class="portal-step-note">${esc(d.workNote)}</div>` : ''}
        </div>
      </div>`;
  }).join('');
  return `<div class="portal-progress">
      <div class="portal-progress-title">Work Progress</div>
      <div class="portal-steps">${rows}</div>
    </div>`;
}

function buildPortalPhotosHTML(d) {
  const photos = d.workPhotos || [];
  if (!photos.length) return '';
  const sorted = [...photos].sort((a,b) => (b.uploadedAt||'').localeCompare(a.uploadedAt||''));
  const items = sorted.map(p => `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(p.url)}" alt="Site progress photo" loading="lazy"></a>`).join('');
  return `<div class="portal-photos">
      <div class="portal-photos-title">Site Photos</div>
      <div class="portal-photos-grid">${items}</div>
    </div>`;
}
async function renderPortalView(type, id, token) {
  const body = document.getElementById('portal-body');
  const isInvoice = type === 'invoice';
  try {
    const ref = doc(db, isInvoice ? 'invoices' : 'quotations', id);
    const snap = await getDoc(ref);
    const data = snap.exists() ? snap.data() : null;
    if (!data || data.portalToken !== token || data.deleted) {
      body.innerHTML = `<div class="portal-error">This link is invalid or has expired. Please contact R.R Teen Set Solution for an updated link.</div>`;
      return;
    }
    renderPortalCard({ id: snap.id, ...data }, isInvoice);
  } catch(e) {
    reportError(e);
    body.innerHTML = `<div class="portal-error">Couldn't load this ${isInvoice ? 'invoice' : 'quotation'} right now. Please check your connection and try again, or contact us directly.</div>`;
  }
}

function renderPortalCard(d, isInvoice) {
  const body = document.getElementById('portal-body');
  const R = '₹';
  window._portalRecord = d;
  window._portalIsInvoice = isInvoice;
  if (isInvoice) {
    const paid = d.amountPaid || 0;
    const balance = Math.max(0, (d.total||0) - paid);
    const status = invoiceStatusOf(d);
    const badgeClass = status==='paid' ? 'portal-badge-paid' : status==='partial' ? 'portal-badge-partial' : 'portal-badge-unpaid';
    const badgeText  = status==='paid' ? 'Paid' : status==='partial' ? 'Partially Paid' : 'Unpaid';
    body.innerHTML = `
      <div class="portal-card">
        <div class="portal-id">${esc(d.invId)}</div>
        <div class="portal-cname">${esc(d.cname)}</div>
        <div class="portal-ptype">${esc(d.ptype||'')}${d.date?' &middot; '+esc(d.date):''}</div>
        <span class="portal-badge ${badgeClass}">${badgeText}</span>
        <div class="portal-rows">
          <div class="portal-row"><span>Base Amount</span><span>${R}${fmt(d.base)}</span></div>
          ${d.extra>0?`<div class="portal-row"><span>Additional</span><span>${R}${fmt(d.extra)}</span></div>`:''}
          ${d.discount>0?`<div class="portal-row"><span>Discount</span><span>&minus;${R}${fmt(d.discount)}</span></div>`:''}
          ${d.gstPct>0?`<div class="portal-row"><span>GST @ ${d.gstPct}%</span><span>${R}${fmt(d.gstAmt)}</span></div>`:''}
          <div class="portal-row portal-total"><span>Total</span><span>${R}${fmt(d.total)}</span></div>
          <div class="portal-row"><span>Amount Paid</span><span>${R}${fmt(paid)}</span></div>
          ${balance>0?`<div class="portal-row portal-due"><span>Balance Due</span><span>${R}${fmt(balance)}</span></div>`:''}
          ${d.dueDate?`<div class="portal-row"><span>Due Date</span><span>${esc(d.dueDate)}</span></div>`:''}
        </div>
        <div class="portal-actions">
          <button class="portal-btn portal-btn-primary" onclick="portalDownloadPDF()">${ICONS.download} Download PDF</button>
          <a class="portal-btn portal-btn-whatsapp" href="https://wa.me/918527258462" target="_blank" rel="noopener noreferrer">${ICONS.chat} Contact Us</a>
        </div>
        ${buildPortalProgressHTML(d)}
        ${buildPortalPhotosHTML(d)}
      </div>
      <div class="portal-footer">R.R Teen Set Solution &middot; GSTIN: 07DJCPK0635M1Z5 &middot; +91 85272 58462</div>`;
  } else {
    const dateObj = d.date ? new Date(d.date+'T00:00:00') : new Date();
    const validTill = new Date(dateObj); validTill.setDate(validTill.getDate()+30);
    const expired = validTill < new Date();
    const dealBadgeClass = { Won:'portal-badge-won', Lost:'portal-badge-lost', Sent:'portal-badge-sent', Pending:'portal-badge-pending' }[d.dealStatus] || 'portal-badge-pending';
    body.innerHTML = `
      <div class="portal-card">
        <div class="portal-id">${esc(d.qtId)}</div>
        <div class="portal-cname">${esc(d.cname)}</div>
        <div class="portal-ptype">${esc(d.ptype||'')}${d.date?' &middot; '+esc(d.date):''}</div>
        <span class="portal-badge ${dealBadgeClass}">${esc(d.dealStatus||'Pending')}</span>
        <div class="portal-rows">
          <div class="portal-row"><span>Area</span><span>${(d.area||0).toLocaleString('en-IN')} sq.ft</span></div>
          <div class="portal-row"><span>Rate</span><span>${R}${fmt(d.rate)}/sq.ft</span></div>
          <div class="portal-row"><span>Base Amount</span><span>${R}${fmt(d.base)}</span></div>
          ${d.extra>0?`<div class="portal-row"><span>Additional</span><span>${R}${fmt(d.extra)}</span></div>`:''}
          ${d.discount>0?`<div class="portal-row"><span>Discount</span><span>&minus;${R}${fmt(d.discount)}</span></div>`:''}
          ${d.gstPct>0?`<div class="portal-row"><span>GST @ ${d.gstPct}%</span><span>${R}${fmt(d.gstAmt)}</span></div>`:''}
          <div class="portal-row portal-total"><span>Total</span><span>${R}${fmt(d.total)}</span></div>
          <div class="portal-row"><span>${expired?'Was Valid Till':'Valid Till'}</span><span>${validTill.toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'})}</span></div>
        </div>
        <div class="portal-actions">
          <button class="portal-btn portal-btn-primary" onclick="portalDownloadPDF()">${ICONS.download} Download PDF</button>
          <a class="portal-btn portal-btn-whatsapp" href="https://wa.me/918527258462" target="_blank" rel="noopener noreferrer">${ICONS.chat} Contact Us</a>
        </div>
      </div>
      <div class="portal-footer">R.R Teen Set Solution &middot; GSTIN: 07DJCPK0635M1Z5 &middot; +91 85272 58462</div>`;
  }
}

window.portalDownloadPDF = async () => {
  const d = window._portalRecord; if (!d) return;
  const isInvoice = window._portalIsInvoice;
  toast('Preparing PDF...', 'warning', 2000);
  const filename = isInvoice ? `Invoice_${d.invId}.pdf` : `Quotation_${d.qtId}.pdf`;
  const ok = await generateRealPDF(isInvoice ? buildInvHTML(d) : buildQtHTML(d), filename);
  if (ok) toast('PDF downloaded!', 'success');
};

// Detects a ?portal=quotation|invoice&id=...&token=... link and switches
// the whole page into the read-only public view instead of the normal
// login/app flow. Must run before anything else touches those screens.
async function initPortalIfNeeded() {
  const params = new URLSearchParams(location.search);
  const code = params.get('p');
  let type, id, token;

  if (code) {
    // Current short-link format: ?p=<code> → resolve via the portalLinks
    // pointer doc (see generatePortalLink).
    enterPortalMode();
    document.documentElement.classList.add('portal-boot');
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app').style.display = 'none';
    document.getElementById('portal-screen').style.display = 'block';
    try {
      const snap = await getDoc(doc(db, 'portalLinks', code));
      if (!snap.exists()) {
        document.getElementById('portal-body').innerHTML = `<div class="portal-error">This link is invalid or has expired. Please contact R.R Teen Set Solution for an updated link.</div>`;
        return;
      }
      ({ type, id, token } = snap.data());
    } catch(e) {
      reportError(e);
      document.getElementById('portal-body').innerHTML = `<div class="portal-error">Couldn't load this link right now. Please check your connection and try again.</div>`;
      return;
    }
  } else {
    // Older format (?portal=quotation|invoice&id=...&token=...) — kept
    // working for any link shared before the short-code change above.
    type = params.get('portal'); id = params.get('id'); token = params.get('token');
    if (!type || !id || !token || (type !== 'quotation' && type !== 'invoice')) return;
    enterPortalMode();
    document.documentElement.classList.add('portal-boot');
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app').style.display = 'none';
    document.getElementById('portal-screen').style.display = 'block';
  }

  await renderPortalView(type, id, token);
}

return { initPortalIfNeeded };
}
