(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // slider fill follows the value, including changes made by Reset / saved state
  var sliders = [].slice.call(document.querySelectorAll('.calc-slider'));
  function fill() {
    sliders.forEach(function (s) {
      s.style.setProperty('--p', (s.value - s.min) / (s.max - s.min) * 100 + '%');
    });
  }
  document.addEventListener('input', fill);
  document.addEventListener('click', function () { setTimeout(fill, 0); setTimeout(fill, 600); });

  var price = document.getElementById('res-price');
  if (price) new MutationObserver(function () {
    fill();
    price.classList.remove('v2-bump'); void price.offsetWidth; price.classList.add('v2-bump');
  }).observe(price, { childList: true, characterData: true, subtree: true });
  fill(); setTimeout(fill, 500);

  var cta = document.querySelector('.v2-cta');
  if (cta) cta.addEventListener('click', function () {
    document.getElementById('stype-grid').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  });

  // tap the drawing to build the shed again
  var art = document.querySelector('.v2-art');
  if (art) art.addEventListener('click', function () { art.innerHTML = art.innerHTML; });

  if (reduce || !window.IntersectionObserver || matchMedia('(max-width:767px)').matches) return;
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      e.target.classList.add('v2-in'); io.unobserve(e.target);
    });
  }, { rootMargin: '0px 0px -40px 0px' });
  [].forEach.call(document.querySelectorAll('.calc-main .cg'), function (el) {
    el.classList.add('v2-rv'); io.observe(el);
  });
})();
