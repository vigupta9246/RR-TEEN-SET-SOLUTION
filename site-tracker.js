/* ════════════════════════════════════════════════════════════
   SITE TRACKER — call clicks, WhatsApp clicks, page views
   Feeds the CRM Dashboard's marketing analytics. Every write here is
   fire-and-forget: nothing on this page ever waits on it, and nothing
   the visitor is doing (calling, opening WhatsApp, browsing) is ever
   delayed or blocked if a write fails (offline, rules not deployed yet).

   Uses the Firestore LITE SDK deliberately, not the full one: the full
   SDK opens a persistent WebChannel (long-polling) connection to
   Firestore the moment getFirestore() runs, even for a single one-off
   write, and that connection stays open in the background for the
   rest of the page's life. This page never reads with a live listener
   (no onSnapshot anywhere here), so that channel bought nothing — it
   just meant the network was never fully idle, which is exactly the
   condition Lighthouse/PageSpeed needs to close out an LCP trace.
   Found via a PageSpeed run on the homepage showing LCP/TBT as
   "Error! NO_LCP" — the trace was aborting before it could record a
   Largest Contentful Paint, on a page that visibly painted fine. The
   lite SDK does plain HTTPS REST calls instead (addDoc = one POST),
   so there's nothing left running once the write resolves.
════════════════════════════════════════════════════════════ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import { getFirestore, collection, addDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore-lite.js";

const firebaseConfig = {
  apiKey: "AIzaSyC0vwKNfJ4cb9WvGrir8U5oGyWdwNk3TvQ",
  authDomain: "rr-teen-set-quotation.firebaseapp.com",
  databaseURL: "https://rr-teen-set-quotation-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "rr-teen-set-quotation",
  storageBucket: "rr-teen-set-quotation.firebasestorage.app",
  messagingSenderId: "871289668592",
  appId: "1:871289668592:web:6bda2d9f255e61294f1335",
  measurementId: "G-N28CZBQ66C"
};
import { enableAppCheck } from "/appcheck-init.js?v=1";
const app = initializeApp(firebaseConfig, 'site-tracker');
await enableAppCheck(app);
const db = getFirestore(app);

const currentPage = () => location.pathname.replace(/^\//, '') || 'index.html';

function analyticsAllowed() {
  try { return !!window.CookieConsent?.getPrefs()?.analytics; } catch (e) { return false; }
}

// ── Approximate visitor location (city level) ───────────────────
// Asked once per browser session from our own edge worker (/api/geo),
// which reads it from Cloudflare's request metadata. No IP address is
// stored and no third-party service is called. If it is unavailable the
// event is still logged, just without a location.
let geo = null;
try { geo = JSON.parse(sessionStorage.getItem('rr_geo') || 'null'); } catch (e) {}
const geoReady = geo ? Promise.resolve(geo) : (async () => {
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 2500);
    const r = await fetch('/api/geo', { cache: 'no-store', signal: ctl.signal });
    if (!r.ok) return null;
    const g = await r.json();
    if (g && (g.city || g.region || g.country)) {
      geo = { city: g.city || '', region: g.region || '', country: g.country || '' };
      try { sessionStorage.setItem('rr_geo', JSON.stringify(geo)); } catch (e) {}
      return geo;
    }
  } catch (e) {}
  return null;
})();
geoReady.then(g => { if (g) geo = g; });

function logEvent(colName, data) {
  if (!analyticsAllowed()) return;
  // Clicks use the location if it is already known (it is loaded with the page); they never wait for it.
  addDoc(collection(db, colName), { ...data, ...(geo || {}), page: currentPage(), ts: serverTimestamp() })
    .catch(err => console.warn(`[site-tracker] Could not log ${colName}:`, err.message));
}

// ── Call + WhatsApp click tracking ──────────────────────────────
document.addEventListener('click', (e) => {
  const telLink = e.target.closest('a[href^="tel:"]');
  if (telLink) {
    logEvent('callClicks', {
      phone: telLink.getAttribute('href').replace('tel:', ''),
      pageTitle: document.title || '',
      referrer: document.referrer || ''
    });
    return; // a single link can't be both — no need to also check whatsapp
  }
  const waLink = e.target.closest('a[href*="wa.me/"], a[href*="api.whatsapp.com/"]');
  if (waLink) {
    logEvent('whatsappClicks', {
      pageTitle: document.title || '',
      referrer: document.referrer || ''
    });
  }
  // Never preventDefault / never delay — the tel:/WhatsApp link proceeds immediately either way.
}, { capture: true });

// ── Page view tracking ───────────────────────────────────────────
// One event per page load. Fired immediately — this script is loaded
// with `defer`/`type="module"`, both of which already wait for the DOM,
// so no extra "DOMContentLoaded" listener is needed here.
let viewLogged = false;
function logPageView() {
  if (viewLogged || !analyticsAllowed()) return;
  viewLogged = true;
  // Page views may wait briefly for the location (it is fetched in parallel with the page load).
  geoReady.finally(() => logEvent('pageViews', {
    pageTitle: document.title || '',
    referrer: document.referrer || ''
  }));
}
logPageView();
window.addEventListener('cc:consent', logPageView);
