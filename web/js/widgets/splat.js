// Each selected run rendered from the same camera path as the Mapillary frame.
// Per-panel style:  Points (sparse dots straight from the .splat centres, default)  |  Gaussians (GaussianSplats3D).
// Camera presets: Photo (= the photo's pose + intrinsics) · Chase · Aerial (25 m up, 38° down) · Free orbit.
// Overlays: backbone path (blue = travelled, amber = ahead) and the true GPS path (magenta) mapped into the backbone frame.
// three / GaussianSplats3D are imported lazily so a CDN failure only breaks this widget.
import { registerWidget } from '../core/registry.js';
import { h } from '../core/util.js';

const AERIAL = { up: 25, back: 20, down: 38 };          // metres / degrees
const CHASE = { up: 4, back: 8, ahead: 20 };
const GROUND = 1.5;                                      // paths are drawn this many metres below the camera (≈ road level)

registerWidget({
  id: 'splat', title: 'Splat · same camera path', span: 7, order: 11,
  mount(body, { S, on, ROOT, colorVar, acts, toast }) {
    let THREE, GS, OrbitControls;
    const opt = { cam: 'photo', size: 1, paths: true };
    const camSeg = h(`<div class="seg">${[['photo', 'Photo'], ['chase', 'Chase'], ['aerial', 'Aerial'], ['free', 'Free orbit']].map(([k, l]) => `<button data-c="${k}" class="${k === opt.cam ? 'on' : ''}">${l}</button>`).join('')}</div>`);
    const sizeBox = h(`<label class="field small" title="Point size in screen pixels (Points style)">Dots <input type="range" min="0.5" max="4" step="0.5" value="${opt.size}" style="width:80px;accent-color:var(--accent)"> <span class="mono">${opt.size} px</span></label>`);
    const pathBtn = h(`<button class="btn sm on" title="Backbone path (blue/amber) and true GPS path (magenta)">Paths</button>`);
    acts.append(camSeg, sizeBox, pathBtn);
    const row = h(`<div class="splat-row"></div>`); body.append(row);
    const legend = h(`<div class="legend" style="margin-top:8px"><span><i style="--c:#3cc8ff"></i>backbone path travelled</span><span><i style="--c:#ffbe28"></i>ahead</span><span><i style="--c:#ff46c8"></i>true GPS path (raw GPS, ~10 m noise, global fit)</span></div>`);
    body.append(legend, h(`<div class="note">Points = splat centres only (sparse). Camera presets are in metres from the current frame. The gap between blue and magenta is the ATE, seen in 3D.</div>`));
    const panels = new Map(); window.__splatPanels = panels;     // debug handle

    camSeg.onclick = (e) => { const c = e.target.dataset.c; if (!c) return; opt.cam = c; camSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === c)); panels.forEach(p => setFree(p, c === 'free')); };
    sizeBox.querySelector('input').oninput = (e) => { opt.size = +e.target.value; sizeBox.querySelector('span').textContent = opt.size + ' px'; panels.forEach(p => p.pts && (p.pts.mat.size = opt.size)); };
    pathBtn.onclick = () => { opt.paths = !opt.paths; pathBtn.classList.toggle('on', opt.paths); legend.style.display = opt.paths ? '' : 'none'; panels.forEach(p => p.pts && (p.pts.paths.visible = opt.paths)); };

    async function libs() {
      if (THREE) return;
      [THREE, GS, { OrbitControls }] = await Promise.all([import('three'), import('@mkkellogg/gaussian-splats-3d'), import('three/addons/controls/OrbitControls.js')]);
    }
    function sync() {
      for (const id of [...panels.keys()]) if (!S.selected.includes(id)) dispose(panels.get(id), true);
      for (const id of S.selected) if (!panels.has(id)) panels.set(id, makePanel(id));
      row.style.setProperty('--cols', Math.min(S.selected.length, 3));
    }
    function dispose(p, remove) {
      try { p.gs?.viewer.dispose(); } catch {}
      if (p.pts) { p.pts.geo.dispose(); p.pts.mat.dispose(); p.pts.renderer.dispose(); p.pts.renderer.forceContextLoss(); }
      if (remove) { p.el.remove(); panels.delete(p.id); }
    }

    function makePanel(id) {
      const r = S.runs[id], sc = r.run.scene;
      const el = h(`<div class="splat-panel"><div class="splat-label" style="--c:${colorVar(id)}"><i></i><b>${r.meta.label}</b><span class="muted">${sc ? sc.mb + ' MB · ' + (sc.n_splat / 1e6).toFixed(2) + 'M' : 'no splat'}</span>
        <span class="acts"><span class="seg"><button data-m="points" class="on">Points</button><button data-m="gaussians">Gaussians</button></span></span></div>
        <div class="frame-wrap"><div class="splat-canvas pts"></div><div class="splat-canvas gs" style="display:none"></div><div class="splat-overlay"></div></div></div>`);
      row.append(el);
      const p = { id, el, mode: 'points', pts: null, gs: null, ptsEl: el.querySelector('.pts'), gsEl: el.querySelector('.gs'), overlay: el.querySelector('.splat-overlay') };
      el.querySelector('.splat-label .seg').onclick = (e) => { const m = e.target.dataset.m; if (!m) return; p.mode = m; el.querySelectorAll('.splat-label .seg button').forEach(b => b.classList.toggle('on', b.dataset.m === m)); show(p); };
      if (!sc) p.overlay.textContent = 'No splat file for this run — only poses are available.';
      else show(p, S.selected.length === 1);
      return p;
    }
    function show(p, auto) {
      p.ptsEl.style.display = p.mode === 'points' ? '' : 'none'; p.gsEl.style.display = p.mode === 'gaussians' ? '' : 'none';
      const loaded = p.mode === 'points' ? p.pts : p.gs;
      p.overlay.style.display = loaded ? 'none' : '';
      if (loaded || p.loading) return;
      const sc = S.runs[p.id].run.scene; if (!sc) return;
      if (auto) return load(p);
      p.overlay.innerHTML = ''; const b = h(`<button class="btn">Load ${p.mode} (${sc.mb} MB)</button>`); b.onclick = () => load(p); p.overlay.append(b);
    }
    const prog = (p) => (f) => { const b = p.overlay.querySelector('.progress>div'); if (b) b.style.width = Math.round(f * 100) + '%'; };
    async function load(p) {
      p.loading = true; p.overlay.style.display = ''; p.overlay.innerHTML = `<div>Loading ${p.mode}…</div><div class="progress"><div></div></div>`;
      try { await libs(); await (p.mode === 'points' ? loadPoints(p) : loadGaussians(p)); p.overlay.style.display = 'none'; setFree(p, opt.cam === 'free'); }
      catch (e) { console.error(e); p.overlay.textContent = 'Failed: ' + e.message; toast('Splat failed: ' + e.message); }
      p.loading = false;
    }

    // ---------- Points ----------
    // A scene is one file locally; on GitHub Pages it is split into parts (< 100 MB each) and joined here.
    const sceneUrls = (sc, base) => (sc.parts || [sc.url]).map((u) => base + u);
    async function fetchBuf(urls, onp) {
      urls = [].concat(urls); const chunks = []; let got = 0, done0 = 0, total = 0;
      const sizes = await Promise.all(urls.map((u) => fetch(u, { method: 'HEAD' }).then((r) => +r.headers.get('content-length') || 0).catch(() => 0)));
      total = sizes.reduce((a, b) => a + b, 0);
      for (const url of urls) {
        const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
        const rd = r.body.getReader();
        for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; if (total) onp(Math.min(1, got / total)); }
      }
      const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; } return out.buffer;
    }
    async function loadPoints(p) {
      const r = S.runs[p.id].run, buf = await fetchBuf(sceneUrls(r.scene, ROOT + `data/${S.ds.id}/`), prog(p));
      const n = Math.floor(buf.byteLength / 32), f32 = new Float32Array(buf), u8 = new Uint8Array(buf), pos = new Float32Array(n * 3), col = new Uint8Array(n * 3);
      for (let i = 0; i < n; i++) { pos[3 * i] = f32[8 * i]; pos[3 * i + 1] = f32[8 * i + 1]; pos[3 * i + 2] = f32[8 * i + 2]; col[3 * i] = u8[32 * i + 24]; col[3 * i + 1] = u8[32 * i + 25]; col[3 * i + 2] = u8[32 * i + 26]; }
      const renderer = new THREE.WebGLRenderer({ antialias: false }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setClearColor(0x050505);
      p.ptsEl.append(renderer.domElement); renderer.domElement.style.cssText = 'width:100%;height:100%;display:block';
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1.3, 0.01, 1e5);
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
      const mat = new THREE.PointsMaterial({ size: opt.size, sizeAttenuation: false, vertexColors: true });
      const cloud = new THREE.Points(geo, mat); cloud.frustumCulled = false; scene.add(cloud);

      // paths (units = backbone units; metres → units via 1/scale)
      const m2u = 1 / r.align.scale, up = new THREE.Vector3(...r.align.up).normalize(), g = up.clone().multiplyScalar(-GROUND * m2u);
      const mk = (arr) => { const a = new Float32Array(arr.length * 3); arr.forEach((v, i) => { a[3 * i] = v[0] + g.x; a[3 * i + 1] = v[1] + g.y; a[3 * i + 2] = v[2] + g.z; }); return a; };
      const bb = mk(r.pos), tr = mk(r.true_bb || []), paths = new THREE.Group();
      const attr = new THREE.BufferAttribute(bb, 3), gp = new THREE.BufferGeometry(), gf = new THREE.BufferGeometry(); gp.setAttribute('position', attr); gf.setAttribute('position', attr);
      const past = new THREE.Line(gp, new THREE.LineBasicMaterial({ color: 0x3cc8ff })), ahead = new THREE.Line(gf, new THREE.LineBasicMaterial({ color: 0xffbe28 }));
      const dots = (a, c, s) => { const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(a, 3)); const o = new THREE.Points(gg, new THREE.PointsMaterial({ size: s, sizeAttenuation: false, color: c })); o.frustumCulled = false; return o; };
      paths.add(past, ahead, dots(bb, 0x3cc8ff, 3));
      if (tr.length) { const gt = new THREE.BufferGeometry(); gt.setAttribute('position', new THREE.BufferAttribute(tr, 3)); paths.add(new THREE.Line(gt, new THREE.LineBasicMaterial({ color: 0xff46c8 })), dots(tr, 0xff46c8, 3)); }
      const cur = new Float32Array(3), curGeo = new THREE.BufferGeometry(); curGeo.setAttribute('position', new THREE.BufferAttribute(cur, 3));
      const curPt = new THREE.Points(curGeo, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, color: 0xeb5040 })); curPt.frustumCulled = false; paths.add(curPt);
      past.frustumCulled = ahead.frustumCulled = false; paths.visible = opt.paths; scene.add(paths);
      const controls = new OrbitControls(camera, renderer.domElement); controls.enabled = false;
      p.pts = { renderer, scene, camera, geo, mat, paths, past, ahead, gp, gf, cur, curGeo, bb, controls, n };
    }
    function updatePaths(p, i) {
      const q = p.pts; q.gp.setDrawRange(0, i + 1); q.gf.setDrawRange(i, q.bb.length / 3 - i);
      q.cur[0] = q.bb[3 * i]; q.cur[1] = q.bb[3 * i + 1]; q.cur[2] = q.bb[3 * i + 2]; q.curGeo.attributes.position.needsUpdate = true;
    }

    // ---------- Gaussians ----------
    async function loadGaussians(p) {
      const sc = S.runs[p.id].run.scene;
      const v = new GS.Viewer({ rootElement: p.gsEl, selfDrivenMode: false, useBuiltInControls: true, cameraUp: [0, -1, 0], sharedMemoryForWorkers: false, initialCameraPosition: [0, -3, -6], initialCameraLookAt: [0, 0, 5], gpuAcceleratedSort: false });
      v.controls.enabled = opt.cam === 'free';
      const urls = sceneUrls(sc, ROOT + `data/${S.ds.id}/`);
      // joined parts go in as a blob URL (the format is given explicitly, so no file extension is needed)
      const src = urls.length > 1 ? URL.createObjectURL(new Blob([await fetchBuf(urls, prog(p))])) : urls[0];
      await v.addSplatScene(src, { format: GS.SceneFormat.Splat, showLoadingUI: false, splatAlphaRemovalThreshold: 8, onProgress: (pct) => prog(p)(pct / 100) });
      p.gs = { viewer: v };
    }
    function setFree(p, on) { if (p.pts) { p.pts.controls.enabled = on; if (on) { const c = camFor(p); p.pts.camera.up.copy(c.up); p.pts.controls.target.copy(c.aim); } } if (p.gs) p.gs.viewer.controls.enabled = on; }

    // ---------- camera ----------
    function poseAt(run, t) {
      const n = run.pos.length, i0 = Math.min(n - 2, Math.floor(t)), a = Math.min(1, t - i0), P0 = run.pos[i0], P1 = run.pos[i0 + 1], Q0 = run.quat[i0], Q1 = run.quat[i0 + 1];
      return { pos: new THREE.Vector3(...P0).lerp(new THREE.Vector3(...P1), a), q: new THREE.Quaternion(Q0[1], Q0[2], Q0[3], Q0[0]).slerp(new THREE.Quaternion(Q1[1], Q1[2], Q1[3], Q1[0]), a), K: run.K[Math.round(t)] };
    }
    function camFor(p) {
      const run = S.runs[p.id].run, { pos, q, K } = poseAt(run, S.t), m2u = 1 / run.align.scale, upw = new THREE.Vector3(...run.align.up).normalize();
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q), fh = fwd.clone().addScaledVector(upw, -fwd.dot(upw)).normalize();
      let eye = pos.clone(), aim = pos.clone().add(fwd), up = new THREE.Vector3(0, -1, 0).applyQuaternion(q), fov = THREE.MathUtils.radToDeg(2 * Math.atan((K[3] || 196) / K[1]));
      if (opt.cam === 'chase' || opt.cam === 'free') { eye = pos.clone().addScaledVector(fh, -CHASE.back * m2u).addScaledVector(upw, CHASE.up * m2u); aim = pos.clone().addScaledVector(fh, CHASE.ahead * m2u); up = upw; fov = 60; }
      if (opt.cam === 'aerial') { const a = THREE.MathUtils.degToRad(AERIAL.down); eye = pos.clone().addScaledVector(fh, -AERIAL.back * m2u).addScaledVector(upw, AERIAL.up * m2u); aim = eye.clone().addScaledVector(fh, Math.cos(a)).addScaledVector(upw, -Math.sin(a)); up = upw; fov = 60; }
      return { eye, aim, up, fov };
    }
    function frame(p) {
      const i = Math.round(S.t);
      if (p.mode === 'points' && p.pts) {
        const q = p.pts, el = p.ptsEl, w = el.clientWidth, hh = el.clientHeight; if (!w || !hh) return;
        const sz = q.renderer.getSize(new THREE.Vector2()); if (sz.x !== w || sz.y !== hh) q.renderer.setSize(w, hh, false);
        const run = S.runs[p.id].run, m2u = 1 / run.align.scale; q.camera.near = 0.3 * m2u; q.camera.far = 3000 * m2u;
        if (opt.cam === 'free' && q.controls.enabled) q.controls.update(); else { const c = camFor(p); q.camera.position.copy(c.eye); q.camera.up.copy(c.up); q.camera.lookAt(c.aim); q.camera.fov = c.fov; }
        q.camera.aspect = w / hh; q.camera.updateProjectionMatrix(); updatePaths(p, i); q.renderer.render(q.scene, q.camera);
      } else if (p.mode === 'gaussians' && p.gs) {
        const v = p.gs.viewer, cam = v.camera; if (opt.cam !== 'free') { const c = camFor(p); cam.position.copy(c.eye); cam.up.copy(c.up); cam.lookAt(c.aim); v.controls.target.copy(c.aim); cam.fov = c.fov; }
        cam.aspect = p.gsEl.clientWidth / Math.max(1, p.gsEl.clientHeight); cam.updateProjectionMatrix(); v.update(); v.render();
      }
    }
    function loop() { if (!document.hidden && THREE) for (const p of panels.values()) frame(p); requestAnimationFrame(loop); }
    on('runs', sync); on('dataset', () => { panels.forEach(p => dispose(p, false)); row.replaceChildren(); panels.clear(); });
    sync(); requestAnimationFrame(loop);
  },
});
