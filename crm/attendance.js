// Public worker screen: self-marked attendance, calendar, leave, salary slip.
// Moved out of quotation-system.html. Everything it needs is passed in.
export function createWorkerPortal(deps) {
const { db, doc, getDoc, setDoc, updateDoc, reportError, generateRealPDF, haversineMeters, buildSalarySlipHTML, animateCount, fmt, esc, todayLocalDateStr, fmtTime, enterPortalMode } = deps;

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

    window._attWorker = worker;
    window._attToday = today;
    window._attLocationsList = locations;
    window._attHourThresholds = { fullDayHours, halfDayHours };

    document.getElementById('emp-portal-tabs').style.display = 'flex';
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
    </div>`;
}


function renderAttendanceCompletedView(worker, state) {
  const hrs = state.hoursWorked || 0;
  const h = Math.floor(hrs), m = Math.round((hrs - h) * 60);
  document.getElementById('attendance-body').innerHTML = `<div class="bp-card att-confirmed-box">
    <div class="bp-stamp"><div class="bp-stamp-inner">Logged<br>${esc(state.status)}</div></div>
    <div style="font-family:'IBM Plex Mono',monospace;font-size:13px;color:var(--bp-line);letter-spacing:.3px">${esc(state.timeInDisplay)} → ${esc(state.timeOutDisplay)} · ${h}H ${m}M</div>
    <div style="font-size:12px;color:var(--bp-line);opacity:.55;margin-top:12px;font-family:'IBM Plex Mono',monospace">Awaiting office confirmation · reopen this link tomorrow</div>
  </div>`;
}

// Shared form for both Time In and Time Out — PIN + a live selfie (camera
// capture, not a file picker) are both required before the button
// enables. See setWorkerPin()/generateAttendanceLink() for why: the link
// alone isn't meant to be sufficient to mark someone's attendance.
function renderAttendanceForm(mode, worker, localState) {
  window._attPhotoData = null;
  const isTimeOut = mode === 'timeout';
  const checkedInLine = isTimeOut
    ? `<div class="att-gps-status" style="justify-content:center;margin-bottom:14px">CHECKED IN ${esc(localState.timeInDisplay)}${localState.timeInVerified ? '' : ' · LOCATION UNVERIFIED'}</div>`
    : '';
  document.getElementById('attendance-body').innerHTML = `
    <div class="bp-card">
      <div class="bp-titleblock">
        <div class="bp-titleblock-cell" style="flex:1.4">
          <div class="bp-titleblock-label">Worker</div>
          <div class="bp-titleblock-value">${esc(worker.name)}</div>
        </div>
        <div class="bp-titleblock-cell">
          <div class="bp-titleblock-label">Trade</div>
          <div class="bp-titleblock-value">${esc(worker.role||'—')}</div>
        </div>
        <div class="bp-titleblock-cell">
          <div class="bp-titleblock-label">Date</div>
          <div class="bp-titleblock-value">${esc(window._attToday.slice(5))}</div>
        </div>
      </div>
      <p style="font-size:12px;line-height:1.55;margin:0 0 12px;color:var(--bp-line)">Your photo, location and punch time are recorded for attendance and wages only. Aapki photo, location aur punch ka samay sirf hazri aur vetan ke liye record hota hai. Questions: +91 85272 58462.</p>
      ${checkedInLine}
      <div class="bp-dim-divider"><span>Verification</span></div>
      <div class="form-group" style="text-align:center">
        <label class="form-label" style="display:block;text-align:center;margin-bottom:10px">PIN</label>
        <div class="pin-box-row">
          ${[0,1,2,3].map(i => `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" class="pin-box" data-pin-idx="${i}" oninput="handlePinBoxInput(this,${i})" onkeydown="handlePinBoxKeydown(event,${i})">`).join('')}
        </div>
      </div>
      <div class="form-group" style="text-align:center;margin-top:18px">
        <label class="form-label" style="display:block;text-align:center;margin-bottom:2px">Site Photo</label>
        <div class="selfie-picker">
          <label class="selfie-circle" id="selfie-circle" for="att-photo-input">
            <svg viewBox="0 0 24 24" class="selfie-placeholder-ic" fill="none" stroke-width="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13.5" r="3.5"/></svg>
            <div class="selfie-camera-badge"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.2"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13.5" r="3.5"/></svg></div>
            <input type="file" accept="image/*" capture="user" id="att-photo-input" onchange="handleAttendancePhotoSelect(this.files)">
          </label>
          <div class="selfie-hint" id="selfie-hint">TAP TO CAPTURE</div>
        </div>
      </div>
      <div class="bp-dim-divider" style="margin-top:20px"><span>Log Entry</span></div>
      <div class="att-mark-grid">
        <button class="att-mark-btn ${isTimeOut?'att-mark-absent':'att-mark-present'}" id="att-submit-btn" onclick="${isTimeOut?'submitTimeOut()':'submitTimeIn()'}" disabled>
          <svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg> ${isTimeOut?'Punch Out':'Punch In'}
        </button>
      </div>
      <div class="att-gps-status" id="att-gps-line" style="justify-content:center;margin-top:12px">Location &amp; photo checked on submit</div>
    </div>`;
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
    if (hint) hint.textContent = 'Looking good — tap to retake';
    checkAttendanceFormReady();
  }).catch(e => { reportError(e); toast('Could not read that photo — please try again.', 'error'); });
};

window.checkAttendanceFormReady = () => {
  const pin = getPinBoxValue();
  const btn = document.getElementById('att-submit-btn');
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
    callback(loc, verified, distanceMeters, nearestLocationName);
  };

  if (!navigator.geolocation) { finish(null); return; }
  navigator.geolocation.getCurrentPosition(
    pos => finish({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
    () => finish(null), // permission denied / unavailable — still let them proceed, just unverified
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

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
      await setDoc(doc(db, 'attendance', `${worker.id}_${today}`), {
        labourId: worker.id, token, pin, date: today,
        markedBy: 'self', confirmed: false, labourName: worker.name,
        timeIn: {
          time: nowIso, photo,
          location: loc ? { lat: loc.lat, lng: loc.lng } : null,
          verified, distanceMeters, nearestLocationName
        }
      }, { merge: true });
      const localState = { timeInAt: nowIso, timeInDisplay: fmtTime(nowIso), timeInVerified: verified };
      localStorage.setItem(attLocalKey(worker.id, today), JSON.stringify(localState));
      renderAttendanceForm('timeout', worker, localState);
    } catch(e) {
      reportError(e);
      if (gpsLine) { gpsLine.className = 'att-gps-status att-gps-fail'; gpsLine.textContent = 'Incorrect PIN, or could not save — please check and try again.'; }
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

      await setDoc(doc(db, 'attendance', `${worker.id}_${today}`), {
        labourId: worker.id, token, pin,
        timeOut: {
          time: timeOutIso, photo,
          location: loc ? { lat: loc.lat, lng: loc.lng } : null,
          verified, distanceMeters, nearestLocationName
        },
        hoursWorked, status
      }, { merge: true });

      const finalState = { ...localState, timeOutAt: timeOutIso, timeOutDisplay: fmtTime(timeOutIso), hoursWorked, status };
      localStorage.setItem(attLocalKey(worker.id, today), JSON.stringify(finalState));
      renderAttendanceCompletedView(worker, finalState);
    } catch(e) {
      reportError(e);
      if (gpsLine) { gpsLine.className = 'att-gps-status att-gps-fail'; gpsLine.textContent = 'Incorrect PIN, or could not save — please check and try again.'; }
      document.querySelectorAll('.att-mark-btn').forEach(b => b.disabled = false);
    }
  });
};

return { initAttendanceIfNeeded };
}
