/* 3D build-up model of the 57 x 157 ft single-slope warehouse (three.js, self-hosted in /vendor/three).
   Dimensions come from the project sheet: 57 x 157 ft, 30 ft high side, 26 ft low side, 8 ft plinth wall.
   Number of frames and member sizes are illustrative. Drag to rotate; press Build to watch it go up. */
import * as THREE from './vendor/three/three.module.min.js';

(function () {
  var root = document.getElementById('cs3d');
  if (!root) return;
  var view = root.querySelector('.cs-3d-view');
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var gl = false;
  try { var pc = document.createElement('canvas'); gl = !!(pc.getContext('webgl2') || pc.getContext('webgl')); } catch (e) {}
  if (!gl) { root.classList.add('cs-nogl'); return; }

  var W = 57, L = 157, HH = 30, HL = 26, PL = 8, BAYS = 8, DEPTH = 3.6, OPEN0 = 14, OPEN1 = 43, OPENH = 20;
  var SLOPE = Math.atan((HH - HL) / W);

  var renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }); }
  catch (e) { root.classList.add('cs-nogl'); return; }
  var small = Math.min(innerWidth, innerHeight) < 700;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 1.6 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of the 57 by 157 foot single slope warehouse being built: plinth wall, columns, trusses, purlins and sheeting');
  view.appendChild(renderer.domElement);

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(36, 1, 1, 1200);

  scene.add(new THREE.HemisphereLight(0xe6efff, 0xd9cdb6, 1.05));
  var sun = new THREE.DirectionalLight(0xfff1d6, 2.1);
  sun.position.set(-110, 150, 90);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  var sc = sun.shadow.camera; sc.left = -150; sc.right = 150; sc.top = 150; sc.bottom = -150; sc.near = 10; sc.far = 500;
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  /* ── textures ── */
  function ribTex(vertical) {
    var c = document.createElement('canvas'); c.width = 64; c.height = 64;
    var g = c.getContext('2d');
    var grd = vertical ? g.createLinearGradient(0, 0, 64, 0) : g.createLinearGradient(0, 0, 0, 64);
    grd.addColorStop(0, '#f1ecdc'); grd.addColorStop(.38, '#fbf8ee'); grd.addColorStop(.5, '#d6cfb9'); grd.addColorStop(.62, '#fbf8ee'); grd.addColorStop(1, '#f1ecdc');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  var texU = ribTex(true), texV = ribTex(false);
  function sheetMat(tex, rx, ry) {
    var t = tex.clone(); t.needsUpdate = true; t.repeat.set(rx, ry);
    return new THREE.MeshStandardMaterial({ map: t, roughness: .55, metalness: .18, side: THREE.DoubleSide, emissive: 0x4a463a, emissiveIntensity: .45 });
  }

  var mFrame = new THREE.MeshStandardMaterial({ color: 0x2f74c0, roughness: .5, metalness: .35 });
  var mPurlin = new THREE.MeshStandardMaterial({ color: 0x2a5f9e, roughness: .55, metalness: .3 });
  var mConc = new THREE.MeshStandardMaterial({ color: 0x9c9b95, roughness: .95 });
  var mSky = new THREE.MeshStandardMaterial({ color: 0xd8f0ff, emissive: 0x9ed4ff, emissiveIntensity: .7, roughness: .2, transparent: true, opacity: .92 });
  var mCrane = new THREE.MeshStandardMaterial({ color: 0xf2b21c, roughness: .55, metalness: .2 });
  var mDark = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: .8 });

  var world = new THREE.Group();
  world.position.set(-W / 2, 0, -L / 2);
  scene.add(world);

  /* ground */
  var gc = document.createElement('canvas'); gc.width = gc.height = 256;
  var gg = gc.getContext('2d'), gr = gg.createRadialGradient(128, 128, 40, 128, 128, 128);
  gr.addColorStop(0, '#fff'); gr.addColorStop(.62, '#fff'); gr.addColorStop(1, '#000');
  gg.fillStyle = gr; gg.fillRect(0, 0, 256, 256);
  var ground = new THREE.Mesh(new THREE.CircleGeometry(300, 64), new THREE.MeshStandardMaterial({ color: 0xc9ad84, roughness: 1, transparent: true, alphaMap: new THREE.CanvasTexture(gc), depthWrite: false }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(W / 2, -0.05, L / 2); ground.receiveShadow = true; world.add(ground);
  var floor = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshStandardMaterial({ color: 0xa8664a, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0.03, L / 2); floor.receiveShadow = true; world.add(floor);

  function bar(p1, p2, t, mat, shadow) {
    var d = new THREE.Vector3().subVectors(p2, p1), len = d.length();
    var m = new THREE.Mesh(new THREE.BoxGeometry(t, t, len), mat);
    m.position.copy(p1).addScaledVector(d, .5); m.lookAt(p2);
    if (shadow !== false) m.castShadow = true;
    return m;
  }
  function riser(w, h, d, mat, x, z) {            /* origin at the bottom so scale.y grows it from the ground */
    var g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0);
    var m = new THREE.Mesh(g, mat); m.position.set(x, 0, z); m.castShadow = true; m.receiveShadow = true; return m;
  }
  var topY = function (x) { return HH - (HH - HL) * (x / W); };

  /* ── S0 plinth wall ── */
  var plinth = new THREE.Group(); world.add(plinth);
  var T = 0.9;
  var pw = [
    riser(T, PL, L + 2 * T, mConc, -T / 2, L / 2),
    riser(T, PL, L + 2 * T, mConc, W + T / 2, L / 2),
    riser(W + 2 * T, PL, T, mConc, W / 2, L + T / 2),
    riser(OPEN0 + T, PL, T, mConc, (OPEN0 - T) / 2, -T / 2),
    riser(W + T - OPEN1, PL, T, mConc, (OPEN1 + W + T) / 2, -T / 2)
  ];
  pw.forEach(function (m) { plinth.add(m); });

  /* ── S1 columns ── */
  var cols = new THREE.Group(); world.add(cols);
  var zs = []; for (var i = 0; i <= BAYS; i++) zs.push(i * L / BAYS);
  var colMeshes = [];
  zs.forEach(function (z) {
    var a = riser(1, HH, 1, mFrame, 0, z), b = riser(1, HL, 1, mFrame, W, z);
    cols.add(a); cols.add(b); colMeshes.push(a, b);
  });

  /* ── S2 trusses (one group per frame) ── */
  var trusses = [];
  zs.forEach(function (z) {
    var g = new THREE.Group(); g.position.z = z;
    var top0 = new THREE.Vector3(0, HH, 0), top1 = new THREE.Vector3(W, HL, 0);
    var bot0 = new THREE.Vector3(0, HH - DEPTH, 0), bot1 = new THREE.Vector3(W, HL - DEPTH, 0);
    g.add(bar(top0, top1, .7, mFrame)); g.add(bar(bot0, bot1, .6, mFrame));
    g.add(bar(top0, bot0, .5, mFrame)); g.add(bar(top1, bot1, .5, mFrame));
    var N = 14;
    for (var k = 0; k < N; k++) {
      var t0 = k / N, t1 = (k + 1) / N, tm = (k + .5) / N;
      var a = top0.clone().lerp(top1, t0), b = bot0.clone().lerp(bot1, tm), c = top0.clone().lerp(top1, t1);
      g.add(bar(a, b, .32, mFrame)); g.add(bar(b, c, .32, mFrame));
    }
    world.add(g); trusses.push(g);
  });

  /* ── S3 purlins and girts ── */
  var framing = new THREE.Group(); world.add(framing);
  var purlins = [], NP = 13;
  for (var p = 0; p < NP; p++) {
    var px = p * W / (NP - 1);
    var m = bar(new THREE.Vector3(px, topY(px) + .45, -1.5), new THREE.Vector3(px, topY(px) + .45, L + 1.5), .55, mPurlin);
    framing.add(m); purlins.push(m);
  }
  var girts = [];
  [[0, HH], [W, HL]].forEach(function (s) {
    for (var y = PL + 3.5; y < s[1] - 1; y += 4.4) {
      var gm = bar(new THREE.Vector3(s[0], y, 0), new THREE.Vector3(s[0], y, L), .4, mPurlin); framing.add(gm); girts.push(gm);
    }
  });
  [0, L].forEach(function (z) {
    for (var y = PL + 3.5; y < HL - 1; y += 4.4) {
      var gm = bar(new THREE.Vector3(0, y, z), new THREE.Vector3(W, y, z), .4, mPurlin); framing.add(gm); girts.push(gm);
    }
  });

  /* ── S4 sheeting ── */
  var roofW = Math.sqrt(W * W + (HH - HL) * (HH - HL)) + 3;
  var rg = new THREE.BoxGeometry(roofW, .28, L + 3); rg.translate(0, 0, (L + 3) / 2);
  var roof = new THREE.Mesh(rg, sheetMat(texV, 1, (L + 3) / 8));
  roof.position.set(W / 2, (HH + HL) / 2 + .95, -1.5); roof.rotation.z = -SLOPE;
  roof.castShadow = true; roof.receiveShadow = true; world.add(roof);
  /* skylights are children of the roof so they follow its slope */
  var skylights = [];
  [-12, 12].forEach(function (lx) {
    for (var k = 0; k < 4; k++) {
      var s = new THREE.Mesh(new THREE.BoxGeometry(7, .1, 4), mSky);
      s.position.set(lx, .19, 1.5 + 22 + k * (L - 44) / 3); roof.add(s); skylights.push(s);
    }
  });

  function wallBox(w, h, d, x, y, z) {
    var g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0);
    var m = new THREE.Mesh(g, sheetMat(w < d ? texU : texU, (w < d ? d : w) / 8, 1));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
  }
  var wallL = wallBox(.22, HH - PL, L, -.7, PL, L / 2), wallR = wallBox(.22, HL - PL, L, W + .7, PL, L / 2);
  function endWall(z, notch) {
    var pts = notch
      ? [[0, 0], [OPEN0, 0], [OPEN0, OPENH - PL], [OPEN1, OPENH - PL], [OPEN1, 0], [W, 0], [W, HL - PL], [0, HH - PL]]
      : [[0, 0], [W, 0], [W, HL - PL], [0, HH - PL]];
    var sh = new THREE.Shape(); pts.forEach(function (q, i) { i ? sh.lineTo(q[0], q[1]) : sh.moveTo(q[0], q[1]); });
    var geo = new THREE.ExtrudeGeometry(sh, { depth: .22, bevelEnabled: false });
    var m = new THREE.Mesh(geo, sheetMat(texU, 1 / 8, 1));
    m.position.set(0, PL, z); m.castShadow = true; m.receiveShadow = true; return m;
  }
  var wallF = endWall(-.7, true), wallB = endWall(L + .5, false);
  var walls = [wallL, wallR, wallF, wallB];
  walls.forEach(function (w) { world.add(w); });

  /* ── crane ── */
  var crane = new THREE.Group(); world.add(crane);
  var body = new THREE.Mesh(new THREE.BoxGeometry(8, 4, 16), mCrane); body.position.set(0, 3.6, 0); body.castShadow = true; crane.add(body);
  var cab = new THREE.Mesh(new THREE.BoxGeometry(6.6, 5, 6), mCrane); cab.position.set(0, 7.6, -5); cab.castShadow = true; crane.add(cab);
  var glass = new THREE.Mesh(new THREE.BoxGeometry(6.7, 2.6, 4.2), new THREE.MeshStandardMaterial({ color: 0x1b2433, roughness: .2, metalness: .5 })); glass.position.set(0, 8.2, -5.4); crane.add(glass);
  [[-4, -5], [4, -5], [-4, 5.5], [4, 5.5]].forEach(function (q) {
    var wh = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.6, 18), mDark); wh.rotation.z = Math.PI / 2; wh.position.set(q[0], 2.2, q[1]); wh.castShadow = true; crane.add(wh);
  });
  var boom = bar(new THREE.Vector3(), new THREE.Vector3(0, 0, 1), 1.4, mCrane);
  var cable = bar(new THREE.Vector3(), new THREE.Vector3(0, 0, 1), .22, mDark);
  world.add(boom); world.add(cable);
  var CRANE_X = W + 34, CRANE_DZ = -26;

  /* ── progress → scene ── */
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var ease = function (t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var seg = function (p, a, b) { return clamp((p - a) / (b - a), 0, 1); };

  var STAGES = [
    { a: 0, t: 'Foundation and plinth wall', d: 'A concrete wall 8 ft high runs round the shed, with an opening left in the front for trucks.' },
    { a: .15, t: 'Columns', d: 'Steel columns stand on the footing line: 30 ft on the tall side, 26 ft on the low side.' },
    { a: .30, t: 'Trusses lifted by crane', d: 'Each 57 ft truss is lifted whole and set across the columns, so no middle column is needed inside.' },
    { a: .62, t: 'Purlins and girts', d: 'Horizontal members tie the frames together and give the sheets something to be fixed to.' },
    { a: .74, t: 'Roof and wall sheeting', d: 'Profile sheet closes the roof and walls. The pale panels in the roof are skylights.' },
    { a: 1, t: 'Complete', d: '57 x 157 ft, single slope, 30 / 26 ft high. Drag to look around.' }
  ];
  var railItems = [].slice.call(root.querySelectorAll('.cs-rail li'));
  var stT = root.querySelector('.cs-3d-st b'), stD = root.querySelector('.cs-3d-st span');
  var lastStage = -1;

  function apply(p) {
    var s0 = ease(seg(p, 0, .15));
    pw.forEach(function (m) { m.scale.y = Math.max(.001, s0); m.visible = s0 > 0; });
    var s1 = seg(p, .15, .30);
    colMeshes.forEach(function (m, i) { var e = ease(clamp(s1 * 1.5 - (i / colMeshes.length) * .5, 0, 1)); m.scale.y = Math.max(.001, e); m.visible = e > 0; });

    var s2 = seg(p, .30, .62), craneOn = p >= .27 && p < .66;
    var activeZ = 0, tipPos = null, hookPos = null;
    trusses.forEach(function (g, i) {
      var loc = clamp((s2 * (BAYS + 1) - i) / 1.0, 0, 1);
      g.visible = loc > 0;
      if (loc <= 0) return;
      var A = clamp(loc / .55, 0, 1), B = clamp((loc - .55) / .45, 0, 1);
      var offX = (1 - ease(B)) * (W + 4);
      var offY = -(HH - DEPTH - 2) * (1 - ease(A)) + (1 - ease(B)) * 9 - 0 * B;
      g.position.x = offX; g.position.y = offY;
      if (loc < 1) { activeZ = zs[i]; hookPos = new THREE.Vector3(W / 2 + offX, HH - 2 + offY + 6, zs[i]); }
    });
    var show = craneOn;
    crane.visible = show; boom.visible = show && !!hookPos; cable.visible = show && !!hookPos;
    var cz = hookPos ? hookPos.z : (s2 >= 1 ? L : 0);
    crane.position.set(CRANE_X, 0, cz + CRANE_DZ);
    if (hookPos) {
      var piv = new THREE.Vector3(CRANE_X, 7, cz + CRANE_DZ);
      var tip = hookPos.clone().add(new THREE.Vector3(0, 14, 0));
            var d = new THREE.Vector3().subVectors(tip, piv), len = d.length();
      boom.geometry.dispose(); boom.geometry = new THREE.BoxGeometry(1.4, 1.4, len);
      boom.position.copy(piv).addScaledVector(d, .5); boom.lookAt(tip);
      var d2 = new THREE.Vector3().subVectors(tip, hookPos), l2 = d2.length();
      cable.geometry.dispose(); cable.geometry = new THREE.BoxGeometry(.22, .22, l2);
      cable.position.copy(hookPos).addScaledVector(d2, .5); cable.lookAt(tip);
    }

    var s3 = seg(p, .62, .74);
    framing.visible = s3 > 0;
    purlins.forEach(function (m, i) { var e = ease(clamp(s3 * 1.6 - (i / purlins.length) * .6, 0, 1)); m.scale.z = Math.max(.001, e); });
    girts.forEach(function (m, i) { var e = ease(clamp(s3 * 1.6 - (i / girts.length) * .6, 0, 1)); m.scale.z = Math.max(.001, e); m.scale.x = 1; });

    var sr = ease(seg(p, .74, .88)), sw = ease(seg(p, .82, .96)), ss = seg(p, .94, 1);
    roof.visible = sr > 0; roof.scale.z = Math.max(.001, sr);
    walls.forEach(function (w) { w.visible = sw > 0; w.scale.y = Math.max(.001, sw); });
    skylights.forEach(function (s) { s.visible = ss > 0; s.material.emissiveIntensity = .15 + .6 * ss; });

    var idx = p >= 1 ? 5 : p >= .74 ? 4 : p >= .62 ? 3 : p >= .30 ? 2 : p >= .15 ? 1 : 0;
    if (idx !== lastStage) {
      lastStage = idx;
      stT.textContent = STAGES[idx].t; stD.textContent = STAGES[idx].d;
      railItems.forEach(function (li, i) { li.classList.toggle('on', i === idx); li.classList.toggle('done', i < idx); });
    }
  }

  /* ── camera + interaction ── */
  var AZ0 = Math.PI + .55, az = AZ0, el = .42, dist = 330, azV = 0, dragging = false, lx = 0, ly = 0, idle = 0;
  var target = new THREE.Vector3(0, 11, 0);
  function placeCamera() {
    var ce = Math.cos(el);
    camera.position.set(target.x + dist * ce * Math.sin(az), target.y + dist * Math.sin(el), target.z + dist * ce * Math.cos(az));
    camera.lookAt(target);
  }
  function fit() {
    var w = view.clientWidth, h = view.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    var base = 86 / Math.tan(camera.fov * Math.PI / 360);
    dist = base / Math.min(1, camera.aspect * .85) * .95;
    dirty = true;
  }
  view.addEventListener('pointerdown', function (e) { dragging = true; lx = e.clientX; ly = e.clientY; idle = 0; try { view.setPointerCapture(e.pointerId); } catch (x) {} });
  view.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    az -= (e.clientX - lx) * .008; el = clamp(el + (e.clientY - ly) * .004, .06, 1.25); lx = e.clientX; ly = e.clientY; dirty = true;
  });
  var endDrag = function () { dragging = false; idle = 0; };
  view.addEventListener('pointerup', endDrag); view.addEventListener('pointercancel', endDrag);
  view.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft') az += .12; else if (k === 'ArrowRight') az -= .12; else if (k === 'ArrowUp') el = clamp(el + .06, .06, 1.25); else if (k === 'ArrowDown') el = clamp(el - .06, .06, 1.25); else return;
    e.preventDefault(); dirty = true;
  });
  view.setAttribute('tabindex', '0');

  /* ── controls ── */
  var range = root.querySelector('input[type=range]');
  var btnPlay = root.querySelector('[data-act=play]'), btnTop = root.querySelector('[data-act=view]');
  var p = 1, playing = false, dirty = true, visible = true, lastT = 0, DUR = 15;
  function setP(v, fromRange) { p = clamp(v, 0, 1); if (!fromRange && range) range.value = Math.round(p * 1000); apply(p); dirty = true; }
  function setPlay(on) {
    playing = on;
    btnPlay.innerHTML = on ? '❚❚ Pause' : (p >= 1 ? '↻ Build again' : '▶ Build it');
    if (on && p >= 1) setP(0);
  }
  btnPlay.addEventListener('click', function () { setPlay(!playing); });
  range.addEventListener('input', function () { setPlay(false); setP(range.value / 1000, true); btnPlay.innerHTML = '▶ Build it'; });
  btnTop.addEventListener('click', function () { var o = btnTop.getAttribute('data-o') === '1'; btnTop.setAttribute('data-o', o ? '0' : '1'); az = o ? AZ0 : Math.PI; el = o ? .42 : 1.2; dirty = true; });

  var ro = 'ResizeObserver' in window ? new ResizeObserver(fit) : null; if (ro) ro.observe(view); else addEventListener('resize', fit);
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) { lastT = 0; requestAnimationFrame(loop); } }).observe(view);

  function loop(t) {
    if (!visible || document.hidden) return;
    var dt = lastT ? Math.min(.05, (t - lastT) / 1000) : 0; lastT = t;
    if (playing) { setP(p + dt / DUR); if (p >= 1) { playing = false; btnPlay.innerHTML = '↻ Build again'; } }
    if (!reduce && !dragging) { idle += dt; if (idle > 1.2) { az += dt * .06; dirty = true; } }
    if (dirty || playing) { placeCamera(); renderer.render(scene, camera); dirty = false; }
    requestAnimationFrame(loop);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { lastT = 0; requestAnimationFrame(loop); } });

  fit(); setP(1); placeCamera(); renderer.render(scene, camera);
  btnPlay.innerHTML = '▶ Build it';
  root.setAttribute('data-ready', '1');
  window.csModel = { setP: setP, get p() { return p; } };
  requestAnimationFrame(loop);
})();
