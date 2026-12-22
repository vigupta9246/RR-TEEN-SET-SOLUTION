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

  // highlight the price once, when a slider is released
  var price = document.getElementById('res-price');
  document.addEventListener('change', function () {
    if (!price) return;
    price.classList.remove('v2-bump');
    requestAnimationFrame(function () { price.classList.add('v2-bump'); });
  });
  fill(); setTimeout(fill, 500);

  var cta = document.querySelector('.v2-cta');
  if (cta) cta.addEventListener('click', function () {
    document.getElementById('stype-grid').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  });

  // tap the drawing to build the shed again
  var art = document.querySelector('.v2-art');
  if (art) art.addEventListener('click', function () { art.innerHTML = art.innerHTML; });
})();
