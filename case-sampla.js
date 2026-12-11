/* Case story page — reveals, tilt cards, rate converter. No dependencies. */
(function () {
  'use strict';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Reveal on scroll */
  var rv = [].slice.call(document.querySelectorAll('.cs-rv, .cs-story .av-body h2[id], .cs-stack-wrap'));
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('cs-on'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    rv.forEach(function (el) { io.observe(el); });
  } else {
    rv.forEach(function (el) { el.classList.add('cs-on'); });
  }

  /* 3D tilt on photo cards (fine pointers only) */
  if (!reduce && window.matchMedia && matchMedia('(hover:hover) and (pointer:fine)').matches) {
    [].forEach.call(document.querySelectorAll('.cs-card'), function (c) {
      c.addEventListener('pointermove', function (e) {
        var r = c.getBoundingClientRect();
        var x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        c.style.transform = 'rotateY(' + (x * 9).toFixed(2) + 'deg) rotateX(' + (-y * 9).toFixed(2) + 'deg) translateZ(6px)';
      });
      c.addEventListener('pointerleave', function () { c.style.transform = ''; });
    });
  }

  /* Rate converter: per sq ft of sheet -> per sq ft of floor */
  var $ = function (id) { return document.getElementById(id); };
  var rate = $('cv-rate'), sh = $('cv-sheet'), fl = $('cv-floor');
  if (rate && sh && fl) {
    var inr = function (n) { return Math.round(n).toLocaleString('en-IN'); };
    var go = function () {
      var r = +rate.value, s = +sh.value, f = +fl.value;
      if (!(r > 0 && s > 0 && f > 0)) { return; }
      var total = r * s;
      $('cv-total').textContent = '₹' + inr(total);
      $('cv-lakh').textContent = '= ₹' + (total / 100000).toFixed(2) + ' lakh';
      $('cv-pf').textContent = '₹' + inr(total / f);
      $('cv-ratio').textContent = (s / f).toFixed(2) + '×';
    };
    [rate, sh, fl].forEach(function (el) { el.addEventListener('input', go); el.addEventListener('change', go); });
    go();
  }
})();
