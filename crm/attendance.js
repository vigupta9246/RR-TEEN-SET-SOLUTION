// Public worker screen: self-marked attendance, calendar, leave, salary slip.
// Moved out of quotation-system.html. Everything it needs is passed in.
export function createWorkerPortal(deps) {
const { db, collection, getDocs, doc, getDoc, setDoc, updateDoc, reportError, generateRealPDF, haversineMeters, buildSalarySlipHTML, animateCount, fmt, esc, todayLocalDateStr, fmtTime, enterPortalMode } = deps;

// ── WORKER SELF-MARK ATTENDANCE (public, no login) ───────────────

async function initAttendanceIfNeeded() {
  const params = new URLSearchParams(location.search);
  const labourId = params.get('att');
  const token = params.get('token');
  if (!labourId || !token) return;
  enterPortalMode(); // reuses the same "don't let auth-state touch login/app" guard
  document.documentElement.classList.add('attendance-boot');
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app').style.display = 'none';
  document.getElementById('attendance-screen').style.display = 'block';
  await renderAttendanceMarkPage(labourId, token);
}

function attLocalKey(labourId, date) { return `att_${labourId}_${date}`; }

async function renderAttendanceMarkPage(labourId, token) {
  const body = document.getElementById('attendance-body');
  try {
    const labSnap = await getDoc(doc(db,'labour',labourId));
    if (!labSnap.exists() || labSnap.data().attendanceToken !== token) {
      body.innerHTML = `<div class="portal-error">This attendance link is invalid or has expired. Please contact the office for a new one.</div>`;
      return;
    }
    const worker = { id: labSnap.id, ...labSnap.data() };
    const today = todayLocalDateStr();

    let locations = [], fullDayHours = 8, halfDayHours = 4;
    try {
      const locSnap = await getDoc(doc(db,'settings','attendanceLocations'));
      if (locSnap.exists()) {
        const d = locSnap.data();
        locations = d.locations || [];
        fullDayHours = typeof d.fullDayHours === 'number' ? d.fullDayHours : 8;
        halfDayHours = typeof d.halfDayHours === 'number' ? d.halfDayHours : 4;
      }
    } catch(e) { /* non-fatal — attendance still works without verification/thresholds */ }

    // Office notices (public-read collection). Non-fatal if missing/blocked.
    let notices = [];
    try {
      const nSnap = await getDocs(collection(db, 'notices'));
      notices = nSnap.docs.map(d => d.data())
        .filter(n => n && n.active !== false && n.text && (!n.expiresAt || n.expiresAt >= today))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 3);
    } catch(e) { /* notices are optional */ }
    window._attNotices = notices;

    window._attWorker = worker;
    window._attToday = today;
    window._attLocationsList = locations;
    window._attHourThresholds = { fullDayHours, halfDayHours };

    document.getElementById('emp-portal-tabs').style.display = 'flex';
    applyPortalLang();
    showEmpTab('attendance');
  } catch(e) {
    reportError(e);
    body.innerHTML = `<div class="portal-error">Couldn't load this right now. Please check your connection and try again.</div>`;
  }
}

// ── EMPLOYEE PORTAL TABS ───────────────────────────────────────────
// One link (?att=<labourId>&token=<attendanceToken>) now opens a full
// self-service portal, not just the Time In/Out form — this dispatcher
// switches the body content between tabs without re-fetching the worker
// doc each time (window._attWorker is loaded once in
// renderAttendanceMarkPage above and reused by every tab).
window.showEmpTab = (tab) => {
  ['attendance','calendar','leave','salary','profile'].forEach(t => {
    document.getElementById(`emp-tab-${t}`)?.classList.toggle('active', t === tab);
  });
  const worker = window._attWorker;
  if (!worker) return;
  if (tab === 'attendance') renderEmpAttendanceTab(worker);
  else if (tab === 'calendar') renderEmpCalendarTab(worker);
  else if (tab === 'leave') renderEmpLeaveTab(worker);
  else if (tab === 'salary') renderEmpSalaryTab(worker);
  else if (tab === 'profile') renderEmpProfileTab(worker);
};

// Tab 1: Time In / Time Out — this is the original renderAttendanceMarkPage
// body logic, unchanged, just moved into its own function so the tab
// dispatcher above can call it again if the worker taps back to this tab.
// No Firestore read of `attendance` here by design — that collection
// stays staff-only for get/list (see firestore.rules), so today's
// progress is tracked in this browser's localStorage instead. Trade-
// off: Time In and Time Out need to happen from the SAME device/
// browser. Switching devices mid-day needs the office to step in —
// a deliberate, narrow limitation in exchange for never having to
// expose attendance records (which include each day's PIN submission)
// to an unauthenticated reader.
function renderEmpAttendanceTab(worker) {
  const today = window._attToday;
  let localState = null;
  try { localState = JSON.parse(localStorage.getItem(attLocalKey(worker.id, today)) || 'null'); } catch(e) {}

  if (localState && localState.timeOutAt) {
    renderAttendanceCompletedView(worker, localState);
  } else if (localState && localState.timeInAt) {
    renderAttendanceForm('timeout', worker, localState);
  } else {
    renderAttendanceForm('timein', worker, null);
  }
}

// Tab 2: read-only monthly Calendar — built entirely from
// worker.attendanceSummary (a small denormalized map kept on the labour
// doc itself by markAttendance(), see quotation-system.html comments
// there) PLUS today's own not-yet-staff-confirmed entry from this
// browser's localStorage overlaid on top, so a worker sees their own
// Time In/Out result immediately even before the office confirms it.
function empCalMonthKey() { return `${window._empCalYear}-${String(window._empCalMonth+1).padStart(2,'0')}`; }

function renderEmpCalendarTab(worker) {
  const now = new Date();
  if (window._empCalYear === undefined) { window._empCalYear = now.getFullYear(); window._empCalMonth = now.getMonth(); }
  const year = window._empCalYear, month = window._empCalMonth;
  const monthLabel = new Date(year, month, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = todayLocalDateStr();
  const summary = worker.attendanceSummary || {};

  let localToday = null;
  try { localToday = JSON.parse(localStorage.getItem(attLocalKey(worker.id, todayStr)) || 'null'); } catch(e) {}

  const CODE = { 'Present':'P', 'Half Day':'HD', 'Paid Leave':'PL', 'Holiday':'Ho', 'Absent':'A' };
  let present=0, half=0, leave=0, holiday=0, absent=0;
  let cellsHtml = '';
  for (let i = 0; i < firstDow; i++) cellsHtml += `<div class="mat-cell mat-pad"></div>`;
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    const isFuture = dateStr > todayStr;
    const isToday = dateStr === todayStr;
    let rec = summary[dateStr];
    // Today's own self-marked status (before staff confirms it, so it
    // isn't in attendanceSummary yet) — show it as a provisional overlay.
    let provisional = false;
    if (isToday && localToday && localToday.status && !rec) { rec = { status: localToday.status }; provisional = true; }
    let cls = 'mat-cell', code = '';
    if (isToday) cls += ' mat-today';
    if (isFuture) { cls += ' mat-future'; }
    else if (rec) {
      if (rec.status === 'Present') { cls += ' mat-present'; present++; }
      else if (rec.status === 'Half Day') { cls += ' mat-half'; half++; }
      else if (rec.status === 'Paid Leave') { cls += ' mat-leave'; leave++; }
      else if (rec.status === 'Holiday') { cls += ' mat-holiday'; holiday++; }
      else if (rec.status === 'Absent') { cls += ' mat-absent'; absent++; }
      code = CODE[rec.status] || '';
      if (provisional) cls += ' mat-unconfirmed';
    }
    const title = isFuture ? '' : (rec ? `${dateStr} — ${rec.status}${provisional ? ' (awaiting office confirmation)' : ''}` : `${dateStr} — Not marked`);
    cellsHtml += `<div class="${cls}" style="animation-delay:${day*12}ms" title="${esc(title)}">${day}${code ? `<span class="mat-day-code">${code}</span>` : ''}</div>`;
  }

  document.getElementById('attendance-body').innerHTML = `
    <div class="portal-card">
      <div class="portal-cname">${esc(worker.name)}</div>
      <div class="portal-ptype">${esc(worker.role || '')} · Monthly Calendar</div>
      <div class="emp-month-nav" style="margin-top:16px">
        <button onclick="empCalNav(-1)"><svg viewBox="0 0 24 24" class="ic"><path d="M15 6l-6 6 6 6"/></svg></button>
        <strong>${monthLabel}</strong>
        <button onclick="empCalNav(1)"><svg viewBox="0 0 24 24" class="ic"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
      <div class="mat-grid">
        <div class="mat-dow">Sun</div><div class="mat-dow">Mon</div><div class="mat-dow">Tue</div><div class="mat-dow">Wed</div><div class="mat-dow">Thu</div><div class="mat-dow">Fri</div><div class="mat-dow">Sat</div>
      </div>
      <div class="mat-grid" style="margin-top:4px">${cellsHtml}</div>
      <div class="mat-legend">
        <span><i style="background:#22a35e"></i> Present</span>
        <span><i style="background:#f2b705"></i> Half Day</span>
        <span><i style="background:#3b6fe0"></i> Paid Leave</span>
        <span><i style="background:#9b4fd1"></i> Holiday</span>
        <span><i style="background:#e0473a"></i> Absent</span>
      </div>
      <div class="mat-stats" style="margin-top:12px;font-size:12.5px;color:var(--muted)">Present: ${present} &nbsp;|&nbsp; Half Day: ${half} &nbsp;|&nbsp; Paid Leave: ${leave} &nbsp;|&nbsp; Holiday: ${holiday} &nbsp;|&nbsp; Absent: ${absent}</div>
    </div>`;
}

window.empCalNav = (dir) => {
  window._empCalMonth += dir;
  if (window._empCalMonth < 0) { window._empCalMonth = 11; window._empCalYear--; }
  if (window._empCalMonth > 11) { window._empCalMonth = 0; window._empCalYear++; }
  renderEmpCalendarTab(window._attWorker);
};

// Tab 3: Leave balance + apply + own leave history (all from the
// worker.leaveRequests array field — see firestore.rules and
// loadLeaveRequests() comments for why this is an array field, not a
// separate collection).
function renderEmpLeaveTab(worker) {
  const year = new Date().getFullYear();
  const allocation = worker.leaveAllocationPerYear ?? 12;
  const used = worker.leavesUsedYear === year ? (worker.leavesUsed || 0) : 0;
  const remaining = Math.max(0, allocation - used);
  const history = [...(worker.leaveRequests || [])].sort((a,b) => (b.appliedAt||'').localeCompare(a.appliedAt||''));

  const historyHtml = history.length === 0
    ? `<div style="text-align:center;color:var(--muted);font-size:12.5px;padding:16px 0">No leave applications yet</div>`
    : history.map((r, i) => {
        const color = r.status === 'Approved' ? 'var(--green)' : r.status === 'Rejected' ? 'var(--red)' : 'var(--orange)';
        return `<div class="emp-leave-history-row reveal-row" style="animation-delay:${i*50}ms">
          <div><strong>${esc(r.fromDate)} → ${esc(r.toDate)}</strong> (${r.days} day${r.days===1?'':'s'})<br><small style="color:var(--muted)">${esc(r.reason||'—')}</small></div>
          <span style="color:${color};font-weight:700;font-size:12px">${esc(r.status)}</span>
        </div>`;
      }).join('');

  // Fraction of the year's leave allocation still remaining — drives the
  // ruler fill width below.
  const fraction = allocation > 0 ? remaining / allocation : 0;

  document.getElementById('attendance-body').innerHTML = `
    <div class="bp-card">
      <div class="bp-ruler-label">Paid Leave Balance — ${year}</div>
      <div class="bp-ruler">
        <div class="bp-ruler-fill" id="leave-ruler-fill"></div>
        <div class="bp-ruler-readout"><span class="num" id="leave-ring-num">0</span><span class="unit">/ ${allocation} DAYS LEFT</span></div>
      </div>
      <div class="emp-leave-sub"><span>Allocated: ${allocation}</span><span>Used: ${used}</span></div>
    </div>
    <div class="portal-card">
      <div class="portal-cname" style="font-size:14px">Apply for Leave</div>
      <div class="form-grid" style="margin-top:12px">
        <div class="form-group"><label class="form-label" for="leave-from">From</label><input type="date" id="leave-from" class="form-input"></div>
        <div class="form-group"><label class="form-label" for="leave-to">To</label><input type="date" id="leave-to" class="form-input"></div>
        <div class="form-group span-2"><label class="form-label" for="leave-reason">Reason</label><input type="text" id="leave-reason" class="form-input" placeholder="e.g. Family function" maxlength="300"></div>
      </div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn-save" style="width:100%;justify-content:center" onclick="submitEmpLeaveRequest()"><svg viewBox="0 0 24 24" class="ic"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> Submit Application</button>
      </div>
    </div>
    <div class="portal-card">
      <div class="portal-cname" style="font-size:14px">Your Leave History</div>
      <div style="margin-top:12px">${historyHtml}</div>
    </div>
    <div class="portal-card">
      <div class="portal-cname" style="font-size:14px">Request an Advance</div>
      <div class="form-grid" style="margin-top:12px">
        <div class="form-group"><label class="form-label" for="adv-amt">Amount (₹)</label><input type="number" inputmode="numeric" id="adv-amt" class="form-input" min="1" max="50000" placeholder="e.g. 2000"></div>
        <div class="form-group"><label class="form-label" for="adv-reason">Reason</label><input type="text" id="adv-reason" class="form-input" maxlength="300" placeholder="e.g. Medical"></div>
      </div>
      <button class="btn btn-save" style="width:100%;justify-content:center;margin-top:12px" onclick="submitAdvanceRequest()">Send Request</button>
    </div>
    <div class="portal-card">
      <div class="portal-cname" style="font-size:14px">Missed Punch Correction</div>
      <div class="portal-ptype">Forgot to punch? Tell the office the right times — they will check and fix it.</div>
      <div class="form-grid" style="margin-top:12px">
        <div class="form-group span-2"><label class="form-label" for="cor-date">Date</label><input type="date" id="cor-date" class="form-input" max="${esc(window._attToday||'')}"></div>
        <div class="form-group"><label class="form-label" for="cor-in">Time In</label><input type="time" id="cor-in" class="form-input"></div>
        <div class="form-group"><label class="form-label" for="cor-out">Time Out</label><input type="time" id="cor-out" class="form-input"></div>
        <div class="form-group span-2"><label class="form-label" for="cor-reason">Reason</label><input type="text" id="cor-reason" class="form-input" maxlength="300" placeholder="e.g. Phone was off"></div>
      </div>
      <button class="btn btn-save" style="width:100%;justify-content:center;margin-top:12px" onclick="submitCorrectionRequest()">Send Correction</button>
    </div>
    <div class="portal-card">
      <div class="portal-cname" style="font-size:14px">Your Requests</div>
      <div style="margin-top:12px">${requestsHistoryHTML(worker)}</div>
    </div>`;

  // Animate the ruler fill + number a tick after paint so the CSS
  // transition on width actually runs (setting it inline at creation
  // time would jump straight to the final value, no animation).
  requestAnimationFrame(() => {
    const fillEl = document.getElementById('leave-ruler-fill');
    if (fillEl) fillEl.style.width = `${fraction * 100}%`;
    animateCount('leave-ring-num', remaining);
  });
}

function requestsHistoryHTML(worker) {
  const rows = [
    ...(worker.advanceRequests || []).map(r => ({ at: r.appliedAt, t: `Advance ₹${r.amount}`, sub: r.reason, st: r.status })),
    ...(worker.correctionRequests || []).map(r => ({ at: r.appliedAt, t: `Correction ${r.date}`, sub: `${r.inTime || '—'} → ${r.outTime || '—'}${r.reason ? ' · ' + r.reason : ''}`, st: r.status }))
  ].sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  if (!rows.length) return `<div style="text-align:center;color:var(--muted);font-size:12.5px;padding:16px 0">No requests yet</div>`;
  return rows.map(r => {
    const color = r.st === 'Approved' ? 'var(--green)' : r.st === 'Rejected' ? 'var(--red)' : 'var(--orange)';
    return `<div class="emp-leave-history-row"><div><strong>${esc(r.t)}</strong><br><small style="color:var(--muted)">${esc(r.sub || '—')}</small></div><span style="color:${color};font-weight:700;font-size:12px">${esc(r.st)}</span></div>`;
  }).join('');
}

// Appends ONE new Pending entry to an array field on the worker's own labour
// doc (same shape-locked rule as leaveRequests). Read-modify-write so
// nothing already there is lost.
async function appendWorkerRequest(worker, field, item) {
  const labRef = doc(db, 'labour', worker.id);
  const snap = await getDoc(labRef);
  const current = snap.data()[field] || [];
  const entry = { id: crypto.randomUUID(), ...item, status: 'Pending', appliedAt: new Date().toISOString() };
  await updateDoc(labRef, { [field]: [...current, entry] });
  worker[field] = [...current, entry];
}

window.submitAdvanceRequest = async () => {
  const worker = window._attWorker;
  const amount = Math.round(Number(document.getElementById('adv-amt').value));
  const reason = document.getElementById('adv-reason').value.trim();
  if (!(amount >= 1 && amount <= 50000)) { toast('Enter an amount between ₹1 and ₹50,000.', 'warning'); return; }
  try {
    await appendWorkerRequest(worker, 'advanceRequests', { amount, reason });
    toast('Advance request sent to the office.', 'success');
    renderEmpLeaveTab(worker);
  } catch(e) { reportError(e); toast('Could not send — please try again.', 'error'); }
};

window.submitCorrectionRequest = async () => {
  const worker = window._attWorker;
  const date = document.getElementById('cor-date').value;
  const inTime = document.getElementById('cor-in').value;
  const outTime = document.getElementById('cor-out').value;
  const reason = document.getElementById('cor-reason').value.trim();
  if (!date) { toast('Please pick the date.', 'warning'); return; }
  if (date > (window._attToday || date)) { toast('Date cannot be in the future.', 'warning'); return; }
  if (!inTime && !outTime) { toast('Enter at least one time.', 'warning'); return; }
  if (inTime && outTime && outTime <= inTime) { toast('Time Out must be after Time In.', 'warning'); return; }
  try {
    await appendWorkerRequest(worker, 'correctionRequests', { date, inTime, outTime, reason });
    toast('Correction sent to the office.', 'success');
    renderEmpLeaveTab(worker);
  } catch(e) { reportError(e); toast('Could not send — please try again.', 'error'); }
};

window.submitEmpLeaveRequest = async () => {
  const worker = window._attWorker;
  const fromDate = document.getElementById('leave-from').value;
  const toDate = document.getElementById('leave-to').value;
  const reason = document.getElementById('leave-reason').value.trim();
  if (!fromDate || !toDate) { toast('Please select both dates.', 'warning'); return; }
  if (toDate < fromDate) { toast('"To" date cannot be before "From" date.', 'warning'); return; }
  const days = Math.round((new Date(toDate) - new Date(fromDate)) / 86400000) + 1;
  if (days > 60) { toast('That range looks too long — please contact the office directly for extended leave.', 'warning'); return; }
  try {
    const labRef = doc(db, 'labour', worker.id);
    const snap = await getDoc(labRef);
    const current = snap.data().leaveRequests || [];
    const newReq = {
      id: crypto.randomUUID(), fromDate, toDate, days, reason,
      status: 'Pending', appliedAt: new Date().toISOString()
    };
    await updateDoc(labRef, { leaveRequests: [...current, newReq] });
    worker.leaveRequests = [...current, newReq];
    toast('Leave application submitted!', 'success');
    renderEmpLeaveTab(worker);
  } catch(e) { reportError(e); toast('Could not submit — please check your connection and try again.', 'error'); }
};

// Tab 4: Salary Slip — reuses the exact same buildSalarySlipHTML() /
// generateRealPDF() the admin CRM uses, computed from attendanceSummary
// (this worker's own confirmed history, already loaded — see Calendar tab
// comment above) instead of a live `attendance` query the portal isn't
// allowed to run. payRows is intentionally empty here: itemized payment
// dates come from `wagePayments`, which stays staff-only (no safe public
// list path — see firestore.rules) — the worker still sees the two
// numbers that actually matter to them, Total Earned and Total Paid
// (lifetime), both already public fields on their own labour doc.
function renderEmpSalaryTab(worker) {
  const now = new Date();
  if (window._empSalYear === undefined) { window._empSalYear = now.getFullYear(); window._empSalMonth = now.getMonth(); }
  const year = window._empSalYear, month = window._empSalMonth;
  const monthLabel = new Date(year, month, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const summary = worker.attendanceSummary || {};
  const prefix = `${year}-${String(month+1).padStart(2,'0')}-`;
  let present=0, half=0, leave=0, holiday=0, absent=0, earned=0;
  Object.keys(summary).filter(d => d.startsWith(prefix)).forEach(d => {
    const r = summary[d];
    if (r.status === 'Present') present++;
    else if (r.status === 'Half Day') half++;
    else if (r.status === 'Paid Leave') leave++;
    else if (r.status === 'Holiday') holiday++;
    else if (r.status === 'Absent') absent++;
    earned += r.wageAmount || 0;
  });
  const balance = (worker.totalEarned||0) - (worker.totalPaid||0);
  const totalDays = present + half + leave + holiday + absent;
  // Animated horizontal bar breakdown — each segment's WIDTH is what
  // animates (0 → its share of the month), driven by the same
  // requestAnimationFrame pattern as the leave ring so it actually plays
  // instead of snapping straight to its final width.
  const bar = (val, color) => totalDays > 0 ? `<div class="emp-sal-bar-seg" data-w="${(val/totalDays*100).toFixed(1)}" style="background:${color};width:0"></div>` : '';

  document.getElementById('attendance-body').innerHTML = `
    <div class="portal-card">
      <div class="portal-cname">${esc(worker.name)}</div>
      <div class="portal-ptype">${esc(worker.role || '')} · Salary Slip</div>
      <div class="emp-month-nav" style="margin-top:16px">
        <button onclick="empSalNav(-1)"><svg viewBox="0 0 24 24" class="ic"><path d="M15 6l-6 6 6 6"/></svg></button>
        <strong>${monthLabel}</strong>
        <button onclick="empSalNav(1)"><svg viewBox="0 0 24 24" class="ic"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
      <div class="emp-sal-bar">${bar(present,'#22a35e')}${bar(half,'#f2b705')}${bar(leave,'#3b6fe0')}${bar(holiday,'#9b4fd1')}${bar(absent,'#e0473a')}</div>
      <div class="mat-legend" style="margin-top:10px;justify-content:space-between">
        <span>Present: <strong>${present}</strong></span>
        <span>Half Day: <strong>${half}</strong></span>
        <span>Paid Leave: <strong>${leave}</strong></span>
        <span>Absent: <strong>${absent}</strong></span>
      </div>
      <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
        <div class="emp-profile-row"><span class="lbl">Wage Earned (this month)</span><span class="val">₹<span id="emp-sal-earned">0</span></span></div>
        <div class="emp-profile-row"><span class="lbl">Total Paid (lifetime)</span><span class="val">₹${fmt(worker.totalPaid||0)}</span></div>
        <div class="emp-profile-row"><span class="lbl">Overall Balance Due</span><span class="val" style="color:${balance>0?'var(--red)':'var(--green)'}">₹${fmt(Math.abs(balance))}${balance<0?' (advance)':''}</span></div>
      </div>
      <div class="btn-row" style="margin-top:16px">
        <button class="btn btn-save" style="width:100%;justify-content:center" onclick="downloadEmpSalarySlip()"><svg viewBox="0 0 24 24" class="ic"><line x1="12" y1="3" x2="12" y2="14"/><path d="M7 10l5 5 5-5"/><line x1="4" y1="19" x2="20" y2="19"/></svg> Download PDF</button>
      </div>
    </div>`;

  requestAnimationFrame(() => {
    document.querySelectorAll('#attendance-body .emp-sal-bar-seg').forEach((el, i) => {
      setTimeout(() => { el.style.width = el.dataset.w + '%'; }, i * 100);
    });
    animateCount('emp-sal-earned', earned);
  });

  window._empSalStats = { present, half, leave, holiday, absent, hours: 0, earned, payRows: [], paidThisMonth: 0, balance };
  window._empSalMonthLabel = monthLabel;
}

window.empSalNav = (dir) => {
  window._empSalMonth += dir;
  if (window._empSalMonth < 0) { window._empSalMonth = 11; window._empSalYear--; }
  if (window._empSalMonth > 11) { window._empSalMonth = 0; window._empSalYear++; }
  renderEmpSalaryTab(window._attWorker);
};

window.downloadEmpSalarySlip = async () => {
  const worker = window._attWorker;
  toast('Preparing your salary slip...', 'warning', 2000);
  try {
    const html = buildSalarySlipHTML(worker, window._empSalMonthLabel, window._empSalStats);
    const filename = `Salary_Slip_${(worker.name||'Worker').replace(/\s+/g,'_')}_${window._empSalMonthLabel.replace(' ','_')}.pdf`;
    const ok = await generateRealPDF(html, filename);
    if (ok) toast('Salary slip downloaded!', 'success');
  } catch(e) { reportError(e); toast('Could not generate the PDF — please try again.', 'error'); }
};

// Tab 5: read-only Profile — everything a worker might otherwise have to
// call the office to ask about, in one place.
function renderEmpProfileTab(worker) {
  const year = new Date().getFullYear();
  const allocation = worker.leaveAllocationPerYear ?? 12;
  const used = worker.leavesUsedYear === year ? (worker.leavesUsed || 0) : 0;
  document.getElementById('attendance-body').innerHTML = `
    <div class="portal-card">
      <div class="portal-cname">${esc(worker.name)}</div>
      <div class="portal-ptype">${esc(worker.role || 'Worker')}</div>
      <div style="margin-top:16px">
        <div class="emp-profile-row"><span class="lbl">Phone</span><span class="val">${esc(worker.phone||'—')}</span></div>
        <div class="emp-profile-row"><span class="lbl">Position</span><span class="val">${esc(worker.role||'—')}</span></div>
        <div class="emp-profile-row"><span class="lbl">Daily Wage</span><span class="val">₹${fmt(worker.dailyWage||0)}</span></div>
        <div class="emp-profile-row"><span class="lbl">Joined On</span><span class="val">${esc(worker.joinedDate||'—')}</span></div>
        <div class="emp-profile-row"><span class="lbl">Paid Leave / Year</span><span class="val">${allocation}</span></div>
        <div class="emp-profile-row"><span class="lbl">Leave Used This Year</span><span class="val">${used}</span></div>
        <div class="emp-profile-row"><span class="lbl">Total Earned (lifetime)</span><span class="val">₹${fmt(worker.totalEarned||0)}</span></div>
        <div class="emp-profile-row"><span class="lbl">Total Paid (lifetime)</span><span class="val">₹${fmt(worker.totalPaid||0)}</span></div>
      </div>
      <div style="margin-top:16px;font-size:11.5px;color:var(--muted);text-align:center">Bookmark this page — use the same link every day.</div>
    </div>
    <div class="portal-card" style="margin-top:14px">
      <div class="portal-cname" style="font-size:16px">Change my PIN</div>
      <div class="portal-ptype">Pick a new 4-digit PIN that only you know. Your old PIN is checked first.</div>
      <div style="display:grid;gap:10px;margin-top:14px">
        <input type="password" inputmode="numeric" maxlength="4" autocomplete="off" id="cp-old" class="form-input" placeholder="Current PIN" aria-label="Current PIN">
        <input type="password" inputmode="numeric" maxlength="4" autocomplete="off" id="cp-new" class="form-input" placeholder="New PIN (4 digits)" aria-label="New PIN">
        <input type="password" inputmode="numeric" maxlength="4" autocomplete="off" id="cp-new2" class="form-input" placeholder="Repeat new PIN" aria-label="Repeat new PIN">
        <button class="btn btn-save" id="cp-btn" onclick="changeMyPin()">Change PIN</button>
        <div class="att-gps-status" id="cp-msg" style="justify-content:center"></div>
      </div>
    </div>`;
}

window.changeMyPin = async () => {
  const worker = window._attWorker; if (!worker) return;
  const oldPin = document.getElementById('cp-old').value.trim(), np = document.getElementById('cp-new').value.trim(), np2 = document.getElementById('cp-new2').value.trim();
  const msg = document.getElementById('cp-msg'), btn = document.getElementById('cp-btn');
  const fail = t => { msg.className = 'att-gps-status att-gps-fail'; msg.textContent = t; };
  if (!/^\d{4}$/.test(oldPin) || !/^\d{4}$/.test(np)) return fail('PINs must be exactly 4 digits.');
  if (np !== np2) return fail('The new PINs do not match.');
  if (np === oldPin) return fail('New PIN must be different from the old one.');
  btn.disabled = true; msg.className = 'att-gps-status'; msg.textContent = 'Checking…';
  const token = new URLSearchParams(location.search).get('token'), today = window._attToday || todayLocalDateStr();
  try {
    const n = await claimPinSlot(worker, token, today, oldPin);
    if (!n) { btn.disabled = false; return fail(lockedMsg()); }
    try {
      await updateDoc(doc(db, 'labourPins', worker.id), { pin: np, token, date: today, attemptN: n, updatedAt: new Date().toISOString() });
    } catch (e) { btn.disabled = false; return fail(`Old PIN is incorrect (${MAX_PIN_TRIES - n} tries left today).`); }
    ['cp-old','cp-new','cp-new2'].forEach(i => { document.getElementById(i).value = ''; });
    msg.className = 'att-gps-status'; msg.style.color = 'var(--p-green)'; msg.textContent = 'PIN changed. Use the new PIN from now on.';
    btn.disabled = false;
  } catch (e) { reportError(e); btn.disabled = false; fail('Could not change PIN. Please try again.'); }
};


// ── Language (English / हिंदी) ────────────────────────────────────
// Workers pick once; the choice is remembered on this phone. Home, punch,
// done screen and the tab bar are translated; Leave/Salary/Profile stay English for now.
const STR = {
  en: { morning:'Good morning', afternoon:'Good afternoon', evening:'Good evening', team:'Team',
    notIn:'Not punched in yet', workingSince:'Working since', unverified:'location unverified',
    verifyIn:'Verify to punch in', verifyOut:'Verify to punch out', pin:'PIN', selfie:'Selfie', loc:'Location',
    enterPin:'Enter your 4-digit PIN', takeSelfie:'Take a selfie', tapCam:'Tap to open camera',
    punchIn:'Punch In', punchOut:'Punch Out', locNote:'Your location is checked when you press the button',
    privacy:'Photo, location and time are used only for attendance and wages.',
    monthSoFar:'so far', present:'Present', half:'Half day', leave:'Leave', absent:'Absent', earned:'Earned this month',
    secTitle:'Secure punch', secBody:'Your PIN is checked by the server, your selfie and location are recorded with the time, and this link works only for you. Never share your link or PIN.',
    dayLogged:'Day logged', worked:'worked', waiting:'Waiting for office confirmation. Open this link again tomorrow.',
    insights:'Your month', attPct:'Attendance', streak:'Day streak', week:'Hours this week', noData:'No data yet',
    install:'Add to Home Screen', installSub:'Open your attendance in one tap, like an app.', installBtn:'Add', iosHint:'On iPhone: tap Share, then "Add to Home Screen".',
    tabs:{attendance:'Time In/Out',calendar:'Calendar',leave:'Leave',salary:'Salary Slip',profile:'Profile'} },
  hi: { morning:'सुप्रभात', afternoon:'नमस्ते', evening:'शुभ संध्या', team:'टीम',
    notIn:'अभी पंच इन नहीं किया', workingSince:'काम शुरू:', unverified:'लोकेशन जांची नहीं गई',
    verifyIn:'पंच इन के लिए जांच', verifyOut:'पंच आउट के लिए जांच', pin:'पिन', selfie:'सेल्फी', loc:'लोकेशन',
    enterPin:'अपना 4 अंकों का पिन डालें', takeSelfie:'सेल्फी लें', tapCam:'कैमरा खोलने के लिए दबाएं',
    punchIn:'पंच इन', punchOut:'पंच आउट', locNote:'बटन दबाने पर आपकी लोकेशन जांची जाएगी',
    privacy:'फोटो, लोकेशन और समय सिर्फ हाज़िरी और वेतन के लिए इस्तेमाल होते हैं।',
    monthSoFar:'अब तक', present:'हाज़िर', half:'आधा दिन', leave:'छुट्टी', absent:'गैरहाज़िर', earned:'इस महीने की कमाई',
    secTitle:'सुरक्षित पंच', secBody:'आपका पिन सर्वर जांचता है, सेल्फी और लोकेशन समय के साथ दर्ज होती है, और यह लिंक सिर्फ आपके लिए है। अपना लिंक या पिन किसी को न दें।',
    dayLogged:'आज की हाज़िरी दर्ज', worked:'काम किया', waiting:'ऑफिस की पुष्टि का इंतज़ार है। कल यही लिंक फिर खोलें।',
    insights:'आपका महीना', attPct:'हाज़िरी', streak:'लगातार दिन', week:'इस हफ्ते के घंटे', noData:'अभी डेटा नहीं',
    install:'होम स्क्रीन पर जोड़ें', installSub:'ऐप की तरह एक टैप में हाज़िरी खोलें।', installBtn:'जोड़ें', iosHint:'iPhone में: Share दबाएं, फिर "Add to Home Screen"।',
    tabs:{attendance:'पंच',calendar:'कैलेंडर',leave:'छुट्टी',salary:'सैलरी स्लिप',profile:'प्रोफाइल'} }
};
let _lang = 'en';
try { _lang = localStorage.getItem('rrts_portal_lang') === 'hi' ? 'hi' : 'en'; } catch(e) {}
const T = k => (STR[_lang][k] ?? STR.en[k]);
function applyPortalLang() {
  Object.entries(STR[_lang].tabs).forEach(([k, v]) => { const sp = document.querySelector(`#emp-tab-${k} span`); if (sp) sp.textContent = v; });
  const b = document.getElementById('lang-toggle'); if (b) b.textContent = _lang === 'hi' ? 'English' : 'हिंदी';
  document.documentElement.lang = _lang === 'hi' ? 'hi' : 'en';
}
window.togglePortalLang = () => {
  _lang = _lang === 'hi' ? 'en' : 'hi';
  try { localStorage.setItem('rrts_portal_lang', _lang); } catch(e) {}
  applyPortalLang();
  const active = document.querySelector('.emp-tab-btn.active')?.id.replace('emp-tab-', '') || 'attendance';
  showEmpTab(active);
};
// Android Chrome offers a real install prompt; keep the event so our own button can trigger it.
let _installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _installEvt = e; document.getElementById('pt-install-btn')?.removeAttribute('hidden'); });
window.portalInstall = async () => { if (!_installEvt) return; _installEvt.prompt(); try { await _installEvt.userChoice; } catch(e) {} _installEvt = null; document.getElementById('pt-install')?.remove(); };

// ── Home (Time In/Out) screen ─────────────────────────────────────
// Greeting + live clock + today's status, the 3 verification steps the
// server/phone really performs (PIN, selfie, location), the punch button,
// and this month's snapshot. Element ids used by the submit/PIN/selfie
// handlers below (att-submit-btn, att-gps-line, selfie-circle, selfie-hint,
// att-photo-input, .pin-box[data-pin-idx]) are unchanged.
let _clockTimer = null;
function startPortalClock(timeInAt) {
  clearInterval(_clockTimer);
  const tick = () => {
    const c = document.getElementById('pt-clock');
    if (!c) { clearInterval(_clockTimer); return; }
    const now = new Date();
    c.textContent = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    const el = document.getElementById('pt-elapsed');
    if (el && timeInAt) {
      const sec = Math.max(0, Math.floor((now - new Date(timeInAt)) / 1000));
      el.textContent = `${Math.floor(sec/3600)}h ${String(Math.floor(sec%3600/60)).padStart(2,'0')}m ${String(sec%60).padStart(2,'0')}s`;
    }
  };
  tick(); _clockTimer = setInterval(tick, 1000);
}

function portalGreeting(worker) {
  const h = new Date().getHours();
  const hi = h < 12 ? T('morning') : h < 17 ? T('afternoon') : T('evening');
  const first = (worker.name || '').trim().split(/\s+/)[0] || 'there';
  const date = new Date().toLocaleDateString(_lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  return `<div class="pt-hello"><div class="pt-hi">${hi},</div><div class="pt-name">${esc(first)}</div><div class="pt-date">${esc(date)} · ${esc(worker.role || T('team'))}</div></div>`;
}

function monthSnapshotHTML(worker) {
  const now = new Date();
  const prefix = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-`;
  const summary = worker.attendanceSummary || {};
  let present = 0, half = 0, leave = 0, absent = 0, holiday = 0, earned = 0;
  Object.keys(summary).filter(d => d.startsWith(prefix)).forEach(d => {
    const r = summary[d];
    if (r.status === 'Present') present++; else if (r.status === 'Half Day') half++;
    else if (r.status === 'Paid Leave') leave++; else if (r.status === 'Absent') absent++; else if (r.status === 'Holiday') holiday++;
    earned += r.wageAmount || 0;
  });
  const monthName = now.toLocaleDateString(_lang === 'hi' ? 'hi-IN' : 'en-IN', { month: 'long' });
  // Attendance %: credited days (present, half = 0.5, paid leave, holiday) over all marked days this month.
  const marked = present + half + leave + absent + holiday;
  const pct = marked ? Math.round((present + half * 0.5 + leave + holiday) / marked * 100) : null;
  // Streak: consecutive days, going back from today/yesterday, that were Present or Half Day (holidays/leave don't break it).
  let streak = 0;
  for (let i = 0; i < 60; i++) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const r = summary[key];
    if (!r) { if (i === 0) continue; break; }
    if (r.status === 'Present' || r.status === 'Half Day') streak++;
    else if (r.status === 'Holiday' || r.status === 'Paid Leave') continue;
    else break;
  }
  // Last 7 days of worked hours (only days the office has confirmed carry hoursWorked).
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    days.push({ label: d.toLocaleDateString('en-IN', { weekday: 'narrow' }), hrs: summary[key]?.hoursWorked || 0 });
  }
  const maxH = Math.max(8, ...days.map(d => d.hrs));
  const totalH = days.reduce((a, d) => a + d.hrs, 0);
  const bars = days.map(d => `<div class="pt-bar" title="${d.hrs ? d.hrs.toFixed(1) + 'h' : ''}"><i style="height:${Math.round(d.hrs / maxH * 100)}%"></i><span>${d.label}</span></div>`).join('');
  return `<div class="pt-card"><div class="pt-card-title">${esc(monthName)} ${T('monthSoFar')}</div>
    <div class="pt-stats">
      <div><b class="g">${present}</b><span>${T('present')}</span></div>
      <div><b class="y">${half}</b><span>${T('half')}</span></div>
      <div><b class="b">${leave}</b><span>${T('leave')}</span></div>
      <div><b class="r">${absent}</b><span>${T('absent')}</span></div>
    </div>
    <div class="pt-earn"><span>${T('earned')}</span><b>₹${fmt(earned)}</b></div></div>
    <div class="pt-card"><div class="pt-card-title">${T('insights')}</div>
      <div class="pt-insights">
        <div class="pt-ring" style="--p:${pct ?? 0}"><b>${pct === null ? '—' : pct + '%'}</b><span>${T('attPct')}</span></div>
        <div class="pt-streak"><b>${streak}</b><span>${T('streak')}</span></div>
      </div>
      <div class="pt-week-title"><span>${T('week')}</span><b>${totalH ? totalH.toFixed(1) + 'h' : T('noData')}</b></div>
      <div class="pt-bars">${bars}</div>
    </div>${installCardHTML()}`;
}

function installCardHTML() {
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return `<div class="pt-card pt-install" id="pt-install"><div><b>${T('install')}</b><span>${T('installSub')}</span>${ios ? `<span class="hi">${T('iosHint')}</span>` : ''}</div>
    <button class="btn btn-save" id="pt-install-btn" onclick="portalInstall()" ${_installEvt ? '' : 'hidden'}>${T('installBtn')}</button></div>`;
}

const LOCK_IC = `<svg viewBox="0 0 24 24" class="ic"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
function securityNoteHTML() {
  return `<div class="pt-secure">${LOCK_IC}<div><b>${T('secTitle')}</b>
    <span>${T('secBody')}</span></div></div>`;
}

function renderAttendanceCompletedView(worker, state) {
  clearInterval(_clockTimer);
  const hrs = state.hoursWorked || 0;
  const h = Math.floor(hrs), m = Math.round((hrs - h) * 60);
  const tone = state.status === 'Present' ? 'ok' : state.status === 'Half Day' ? 'half' : 'low';
  document.getElementById('attendance-body').innerHTML = `${portalGreeting(worker)}${noticesHTML()}
    <div class="pt-card pt-done pt-${tone}">
      <div class="pt-check"><svg viewBox="0 0 24 24" class="ic"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <div class="pt-done-title">${T('dayLogged')} · ${esc(state.status)}</div>
      <div class="pt-done-time">${esc(state.timeInDisplay)} <i>→</i> ${esc(state.timeOutDisplay)}</div>
      <div class="pt-done-hrs">${h}h ${m}m ${T('worked')}</div>
      <div class="pt-done-note">${T('waiting')}</div>
    </div>
    ${monthSnapshotHTML(worker)}${securityNoteHTML()}`;
}

// Shared form for both Time In and Time Out — PIN + a live selfie (camera
// capture, not a file picker) are both required before the button
// enables. See setWorkerPin()/generateAttendanceLink() for why: the link
// alone isn't meant to be sufficient to mark someone's attendance.
// Full-screen "saved" confirmation so the worker is never left wondering
// whether the punch went through. Closes by tap or after a few seconds.
function showPunchSuccess(kind, timeText, verified, extra) {
  document.getElementById('punch-success')?.remove();
  const hi = _lang === 'hi';
  const title = kind === 'in' ? (hi ? 'टाइम इन दर्ज हो गया' : 'Time In recorded') : (hi ? 'टाइम आउट दर्ज हो गया' : 'Time Out recorded');
  const sub = kind === 'in' ? (hi ? 'आज का दिन शुभ हो!' : 'Have a great day at work!') : (hi ? `आज काम किया: ${extra}। धन्यवाद!` : `Worked today: ${extra}. Thank you!`);
  const ov = document.createElement('div');
  ov.id = 'punch-success'; ov.setAttribute('role', 'alertdialog'); ov.setAttribute('aria-live', 'assertive');
  ov.innerHTML = `<div class="ps-card"><div class="ps-tick"><svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5L20 6.5"/></svg></div>
    <div class="ps-title">${title}</div><div class="ps-time">${esc(timeText || '')}</div>
    <div class="ps-sub">${esc(sub)}</div>
    ${verified ? `<div class="ps-chip">📍 ${hi ? 'साइट लोकेशन वेरिफाई हुई' : 'Site location verified'}</div>` : ''}
    <button type="button" class="ps-ok">${hi ? 'ठीक है' : 'OK'}</button></div>`;
  const close = () => ov.remove();
  ov.addEventListener('click', close);
  document.body.appendChild(ov);
  setTimeout(close, 6000);
  try { navigator.vibrate && navigator.vibrate(60); } catch(e) {}
}

function noticesHTML() {
  const list = window._attNotices || [];
  if (!list.length) return '';
  return `<div class="pt-card" style="border-left:4px solid var(--p-accent,#3b5bdb)">
    <div class="pt-card-title">📢 Office Notice</div>
    ${list.map(n => `<div style="font-size:13.5px;padding:4px 0">${esc(n.text)}${n.createdAt ? `<br><small style="color:var(--muted)">${esc(String(n.createdAt).slice(0,10))}</small>` : ''}</div>`).join('')}
  </div>`;
}

function renderAttendanceForm(mode, worker, localState) {
  window._attPhotoData = null;
  const isTimeOut = mode === 'timeout';
  const status = isTimeOut
    ? `<div class="pt-status on"><i></i>${T('workingSince')} ${esc(localState.timeInDisplay)}${localState.timeInVerified ? '' : ' · ' + T('unverified')}</div><div class="pt-elapsed" id="pt-elapsed">0h 00m 00s</div>`
    : `<div class="pt-status"><i></i>${T('notIn')}</div>`;
  document.getElementById('attendance-body').innerHTML = `${portalGreeting(worker)}${noticesHTML()}
    <div class="pt-card pt-clockcard">
      <div class="pt-clock" id="pt-clock">--:--:--</div>
      ${status}
    </div>
    <div class="pt-card">
      <div class="pt-card-title">${isTimeOut ? T('verifyOut') : T('verifyIn')}</div>
      <div class="pt-steps">
        <div class="pt-step" id="vstep-pin"><b>1</b><span>${T('pin')}</span></div>
        <div class="pt-step" id="vstep-photo"><b>2</b><span>${T('selfie')}</span></div>
        <div class="pt-step" id="vstep-loc"><b>3</b><span>${T('loc')}</span></div>
      </div>
      <div class="form-group" style="text-align:center">
        <label class="form-label" style="display:block;text-align:center;margin-bottom:8px">${T('enterPin')}</label>
        <div class="pin-box-row">
          ${[0,1,2,3].map(i => `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" class="pin-box" data-pin-idx="${i}" aria-label="PIN digit ${i+1}" oninput="handlePinBoxInput(this,${i})" onkeydown="handlePinBoxKeydown(event,${i})">`).join('')}
        </div>
      </div>
      <div class="form-group" style="text-align:center;margin-top:16px">
        <label class="form-label" style="display:block;text-align:center;margin-bottom:2px">${T('takeSelfie')}</label>
        <div class="selfie-picker">
          <label class="selfie-circle" id="selfie-circle" for="att-photo-input">
            <svg viewBox="0 0 24 24" class="selfie-placeholder-ic" fill="none" stroke-width="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13.5" r="3.5"/></svg>
            <div class="selfie-camera-badge"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.2"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13.5" r="3.5"/></svg></div>
            <input type="file" accept="image/*" capture="user" id="att-photo-input" onchange="handleAttendancePhotoSelect(this.files)">
          </label>
          <div class="selfie-hint" id="selfie-hint">${T('tapCam')}</div>
        </div>
      </div>
      <div class="att-mark-grid">
        <button class="att-mark-btn ${isTimeOut?'att-mark-absent':'att-mark-present'}" id="att-submit-btn" onclick="${isTimeOut?'submitTimeOut()':'submitTimeIn()'}" disabled>
          <svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg> ${isTimeOut?T('punchOut'):T('punchIn')}
        </button>
      </div>
      <div class="att-gps-status" id="att-gps-line" style="justify-content:center;margin-top:12px">${T('locNote')}</div>
      <p class="pt-privacy">${T('privacy')}</p>
    </div>
    ${monthSnapshotHTML(worker)}${securityNoteHTML()}`;
  startPortalClock(isTimeOut ? localState.timeInAt : null);
}

// One digit per box, auto-advances to the next box and auto-focuses back
// on backspace from an empty box — the standard OTP-input feel. The
// combined 4-digit value is read directly from the DOM in
// checkAttendanceFormReady() and submitTimeIn/submitTimeOut, so there's
// no hidden mirror field to keep in sync.
window.handlePinBoxInput = (el, idx) => {
  el.value = el.value.replace(/\D/g, '').slice(0, 1);
  el.classList.toggle('filled', el.value.length === 1);
  if (el.value && idx < 3) {
    document.querySelector(`.pin-box[data-pin-idx="${idx+1}"]`)?.focus();
  }
  checkAttendanceFormReady();
};
window.handlePinBoxKeydown = (e, idx) => {
  if (e.key === 'Backspace' && !e.target.value && idx > 0) {
    document.querySelector(`.pin-box[data-pin-idx="${idx-1}"]`)?.focus();
  }
};
function getPinBoxValue() {
  return [0,1,2,3].map(i => document.querySelector(`.pin-box[data-pin-idx="${i}"]`)?.value || '').join('');
}

// Small and heavily compressed — this is a verification photo staff will
// eyeball, not a portrait, and it's stored directly on the attendance
// Firestore doc (no paid storage product), so it needs to stay tiny.
function compressSelfieToBase64(file, maxDim = 320, quality = 0.55) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) { height = Math.round(height * maxDim / width); width = maxDim; }
        else { width = Math.round(width * maxDim / height); height = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read the photo')); };
    img.src = url;
  });
}

window.handleAttendancePhotoSelect = (files) => {
  const file = files && files[0]; if (!file) return;
  compressSelfieToBase64(file).then(dataUrl => {
    window._attPhotoData = dataUrl;
    const circle = document.getElementById('selfie-circle');
    if (circle) {
      circle.classList.add('has-photo');
      circle.innerHTML = `<img src="${dataUrl}" alt="Selfie preview"><div class="selfie-camera-badge"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.2"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13.5" r="3.5"/></svg></div><input type="file" accept="image/*" capture="user" id="att-photo-input" onchange="handleAttendancePhotoSelect(this.files)">`;
    }
    const hint = document.getElementById('selfie-hint');
    if (hint) hint.textContent = 'Photo captured · tap to retake';
    checkAttendanceFormReady();
  }).catch(e => { reportError(e); toast('Could not read that photo — please try again.', 'error'); });
};

window.checkAttendanceFormReady = () => {
  const pin = getPinBoxValue();
  const btn = document.getElementById('att-submit-btn');
  document.getElementById('vstep-pin')?.classList.toggle('done', pin.length === 4);
  document.getElementById('vstep-photo')?.classList.toggle('done', !!window._attPhotoData);
  if (btn) btn.disabled = !(pin.length === 4 && window._attPhotoData);
};

function captureGpsAndVerify(callback) {
  const gpsLine = document.getElementById('att-gps-line');
  document.querySelectorAll('.att-mark-btn').forEach(b => b.disabled = true);
  if (gpsLine) { gpsLine.className = 'att-gps-status'; gpsLine.textContent = 'Getting your location...'; }

  const finish = (loc) => {
    let verified = false, distanceMeters = null, nearestLocationName = null;
    if (loc) {
      const locations = window._attLocationsList || [];
      for (const site of locations) {
        const d = haversineMeters(loc.lat, loc.lng, site.lat, site.lng);
        if (nearestLocationName === null || d < distanceMeters) { distanceMeters = d; nearestLocationName = site.name; }
        if (d <= (site.radiusMeters || 200)) verified = true;
      }
    }
    const st = document.getElementById('vstep-loc');
    // HARD LOCK: when the office has set up site locations, a punch is only
    // accepted from inside a site's radius. No location / too far = blocked.
    // (If no site is configured at all, there is nothing to check against.)
    if ((window._attLocationsList || []).length && !verified) {
      if (st) { st.classList.remove('done'); st.classList.add('warn'); }
      const hi = _lang === 'hi';
      const msg = !loc
        ? (hi ? 'आपकी लोकेशन नहीं मिली। फोन में Location ON करें और ब्राउज़र को अनुमति दें, फिर दोबारा कोशिश करें।'
              : 'We could not get your location. Turn Location ON, allow it for this browser, then try again.')
        : (hi ? `आप साइट की लोकेशन पर नहीं हैं (${nearestLocationName}, लगभग ${Math.round(distanceMeters)} मीटर दूर)। अटेंडेंस तभी लगेगी जब आप साइट पर होंगे।`
              : `You are not at the site location (${nearestLocationName}, about ${Math.round(distanceMeters)} m away). Attendance can be marked only when you are at the site.`);
      if (gpsLine) { gpsLine.className = 'att-gps-status att-gps-fail'; gpsLine.textContent = msg; }
      document.getElementById('att-submit-btn')?.classList.remove('stamping');
      document.querySelectorAll('.att-mark-btn').forEach(b => b.disabled = false);
      checkAttendanceFormReady();
      toast(hi ? 'आप साइट पर नहीं हैं — अटेंडेंस नहीं लगी।' : 'Not at the site — attendance was not marked.', 'error');
      return;
    }
    if (st) { st.classList.add(loc ? 'done' : 'warn'); }
    callback(loc, verified, distanceMeters, nearestLocationName);
  };

  if (!navigator.geolocation) { finish(null); return; }
  navigator.geolocation.getCurrentPosition(
    pos => finish({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
    () => finish(null), // permission denied / unavailable — still let them proceed, just unverified
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

// ── PIN attempt slots ──────────────────────────────────────────────
// Every PIN entry first claims one of 8 per-day slots (pinAttempts doc). The
// rules only let 8 such docs exist per worker per day, which is what limits
// guessing. A denied create means that slot is already used — try the next.
const MAX_PIN_TRIES = 8;
async function claimPinSlot(worker, token, date, pin) {
  for (let n = 1; n <= MAX_PIN_TRIES; n++) {
    try {
      await setDoc(doc(db, 'pinAttempts', `${worker.id}_${date}_${n}`), { labourId: worker.id, token, date, n, pin });
      return n;
    } catch (e) {
      if (e && e.code !== 'permission-denied') throw e;
    }
  }
  return null; // every slot taken: locked for today (or the new rules aren't published yet)
}
const lockedMsg = () => _lang === 'hi'
  ? 'आज के लिए पिन की कोशिशें खत्म हो गईं। कृपया ऑफिस से संपर्क करें।'
  : 'Too many PIN attempts today. Please contact the office to unlock.';

window.submitTimeIn = () => {
  const pin = getPinBoxValue();
  const photo = window._attPhotoData;
  if (pin.length !== 4 || !photo) return;
  document.getElementById('att-submit-btn')?.classList.add('stamping');
  captureGpsAndVerify(async (loc, verified, distanceMeters, nearestLocationName) => {
    const worker = window._attWorker, today = window._attToday;
    const token = new URLSearchParams(location.search).get('token');
    const gpsLine = document.getElementById('att-gps-line');
    const nowIso = new Date().toISOString();
    try {
      const attemptN = await claimPinSlot(worker, token, today, pin);
      const payload = {
        labourId: worker.id, token, pin, date: today,
        markedBy: 'self', confirmed: false, labourName: worker.name,
        timeIn: {
          time: nowIso, photo,
          location: loc ? { lat: loc.lat, lng: loc.lng } : null,
          verified, distanceMeters, nearestLocationName
        }
      };
      if (attemptN) payload.attemptN = attemptN; // no slot = old rules still live, legacy PIN check
      try {
        await setDoc(doc(db, 'attendance', `${worker.id}_${today}`), payload, { merge: true });
      } catch (e) {
        e.pinTriesLeft = attemptN ? MAX_PIN_TRIES - attemptN : 0; e.locked = !attemptN;
        throw e;
      }
      const localState = { timeInAt: nowIso, timeInDisplay: fmtTime(nowIso), timeInVerified: verified, attemptN: attemptN || null };
      localStorage.setItem(attLocalKey(worker.id, today), JSON.stringify(localState));
      renderAttendanceForm('timeout', worker, localState);
      showPunchSuccess('in', localState.timeInDisplay, verified);
    } catch(e) {
      reportError(e);
      if (gpsLine) { gpsLine.className = 'att-gps-status att-gps-fail'; gpsLine.textContent = e.locked ? lockedMsg() : `Incorrect PIN, or could not save — please check and try again.${e.pinTriesLeft ? ` (${e.pinTriesLeft} tries left today)` : ''}`; }
      document.querySelectorAll('.att-mark-btn').forEach(b => b.disabled = false);
    }
  });
};

window.submitTimeOut = () => {
  const pin = getPinBoxValue();
  const photo = window._attPhotoData;
  if (pin.length !== 4 || !photo) return;
  document.getElementById('att-submit-btn')?.classList.add('stamping');
  captureGpsAndVerify(async (loc, verified, distanceMeters, nearestLocationName) => {
    const worker = window._attWorker, today = window._attToday;
    const token = new URLSearchParams(location.search).get('token');
    const gpsLine = document.getElementById('att-gps-line');
    try {
      let localState = null;
      try { localState = JSON.parse(localStorage.getItem(attLocalKey(worker.id, today)) || 'null'); } catch(e) {}
      if (!localState || !localState.timeInAt) { toast('No Time In found for today on this device — please Time In first.', 'warning'); renderAttendanceForm('timein', worker, null); return; }

      const timeOutIso = new Date().toISOString();
      const hoursWorked = Math.max(0, (new Date(timeOutIso) - new Date(localState.timeInAt)) / 3600000);
      const { fullDayHours, halfDayHours } = window._attHourThresholds;
      const status = hoursWorked >= fullDayHours ? 'Present' : hoursWorked >= halfDayHours ? 'Half Day' : 'Absent';

      const outPayload = {
        labourId: worker.id, token, pin, date: today,
        timeOut: {
          time: timeOutIso, photo,
          location: loc ? { lat: loc.lat, lng: loc.lng } : null,
          verified, distanceMeters, nearestLocationName
        },
        hoursWorked, status
      };
      const outRef = doc(db, 'attendance', `${worker.id}_${today}`);
      // First try the slot already verified at Time In (costs no new try); only if
      // that is rejected (e.g. a different PIN was typed) claim a fresh slot.
      let written = false;
      if (localState.attemptN) {
        try { await setDoc(outRef, { ...outPayload, attemptN: localState.attemptN }, { merge: true }); written = true; } catch (e) { /* fall through */ }
      }
      if (!written) {
        const attemptN = await claimPinSlot(worker, token, today, pin);
        const p2 = attemptN ? { ...outPayload, attemptN } : outPayload;
        try { await setDoc(outRef, p2, { merge: true }); }
        catch (e) { e.pinTriesLeft = attemptN ? MAX_PIN_TRIES - attemptN : 0; e.locked = !attemptN; throw e; }
        localState.attemptN = attemptN || null;
      }

      const finalState = { ...localState, timeOutAt: timeOutIso, timeOutDisplay: fmtTime(timeOutIso), hoursWorked, status };
      localStorage.setItem(attLocalKey(worker.id, today), JSON.stringify(finalState));
      renderAttendanceCompletedView(worker, finalState);
      const hh = Math.floor(hoursWorked), mm = Math.round((hoursWorked - hh) * 60);
      showPunchSuccess('out', finalState.timeOutDisplay, verified, `${hh}h ${mm}m`);
    } catch(e) {
      reportError(e);
      if (gpsLine) { gpsLine.className = 'att-gps-status att-gps-fail'; gpsLine.textContent = e.locked ? lockedMsg() : `Incorrect PIN, or could not save — please check and try again.${e.pinTriesLeft ? ` (${e.pinTriesLeft} tries left today)` : ''}`; }
      document.querySelectorAll('.att-mark-btn').forEach(b => b.disabled = false);
    }
  });
};

return { initAttendanceIfNeeded };
}
