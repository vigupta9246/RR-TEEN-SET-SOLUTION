(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Slider fill + numeric input sync
  var sliders = [].slice.call(document.querySelectorAll('.calc-slider'));
  var pairs = [
    ['sl-len', 'num-len'],
    ['sl-wid', 'num-wid'],
    ['sl-ht', 'num-ht'],
    ['sl-rate', 'num-rate']
  ];

  function fill() {
    sliders.forEach(function (s) {
      var min = +s.min || 0, max = +s.max || 100;
      s.style.setProperty('--p', ((+s.value - min) / (max - min)) * 100 + '%');
    });
  }

  function syncNumbersFromSliders() {
    pairs.forEach(function (pair) {
      var sl = document.getElementById(pair[0]);
      var num = document.getElementById(pair[1]);
      if (sl && num && document.activeElement !== num) num.value = sl.value;
    });
  }

  function syncActivePreset() {
    var slLen = document.getElementById('sl-len');
    var slWid = document.getElementById('sl-wid');
    if (!slLen || !slWid) return;
    var curL = +slLen.value, curW = +slWid.value;
    document.querySelectorAll('.sz-preset').forEach(function (btn) {
      var isMatch = (+btn.dataset.len === curL && +btn.dataset.wid === curW);
      btn.classList.toggle('is-active', isMatch);
    });
  }

  function syncResultWA() {
    var src = document.getElementById('cta-wa-btn');
    var dst = document.getElementById('rqa-wa-btn');
    if (src && dst && src.getAttribute('href')) dst.setAttribute('href', src.getAttribute('href'));
  }

  function syncAll() {
    fill();
    syncNumbersFromSliders();
    syncActivePreset();
    syncResultWA();
  }

  // Bidirectional exact numeric input editing
  pairs.forEach(function (pair) {
    var sl = document.getElementById(pair[0]);
    var num = document.getElementById(pair[1]);
    if (!sl || !num) return;
    num.addEventListener('input', function () {
      var raw = parseFloat(num.value);
      if (isNaN(raw)) return;
      var min = +sl.min, max = +sl.max;
      var clamped = Math.max(min, Math.min(max, raw));
      sl.value = clamped;
      fill();
      if (pair[0] === 'sl-rate') {
        if (typeof window.onRateSlide === 'function') window.onRateSlide();
      } else {
        if (typeof window.calcDraw === 'function') window.calcDraw();
        if (typeof window.calcResult === 'function') window.calcResult();
      }
      syncActivePreset();
      syncResultWA();
    });
    num.addEventListener('blur', function () {
      num.value = sl.value;
    });
  });

  // Quick size preset buttons
  document.querySelectorAll('.sz-preset').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var slLen = document.getElementById('sl-len');
      var slWid = document.getElementById('sl-wid');
      var slHt = document.getElementById('sl-ht');
      if (!slLen || !slWid) return;
      slLen.value = btn.dataset.len;
      slWid.value = btn.dataset.wid;
      if (slHt && btn.dataset.ht) slHt.value = btn.dataset.ht;
      if (typeof window.calcDraw === 'function') window.calcDraw();
      if (typeof window.calcResult === 'function') window.calcResult();
      syncAll();
    });
  });

  document.addEventListener('input', syncAll);
  document.addEventListener('change', syncAll);
  document.addEventListener('click', function () {
    setTimeout(syncAll, 0);
    setTimeout(syncAll, 350);
  });

  // Smooth scroll from hero CTA
  var cta = document.querySelector('.v2-cta');
  if (cta) cta.addEventListener('click', function () {
    var target = document.getElementById('stype-grid');
    if (target) target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  });

  // Tap hero blueprint to replay build animation
  var art = document.querySelector('.v2-art');
  if (art) art.addEventListener('click', function () { art.innerHTML = art.innerHTML; });

  // Initial sync after calculator init runs
  syncAll();
  setTimeout(syncAll, 120);
  setTimeout(syncAll, 600);
})();
