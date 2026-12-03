import { registerWidget } from '../core/registry.js';
import { h } from '../core/util.js';

const raster = (dark) => ({ version: 8, sources: { b: { type: 'raster', tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors',
  tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'] } },
  layers: [{ id: 'b', type: 'raster', source: 'b', paint: dark ? { 'raster-brightness-max': 0.42, 'raster-saturation': -0.7, 'raster-contrast': 0.1 } : { 'raster-saturation': -0.4 } }] });
const isDark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

registerWidget({
  id: 'map', title: 'Route map', span: 5, order: 20,
  mount(body, { S, on, emit, seek, colorVar, acts }) {
    const opt = { fused: false, errors: true, joins: true, coverage: false };
    const seg = h(`<div class="seg">${Object.keys(opt).map(k => `<button data-k="${k}" class="${opt[k] ? 'on' : ''}">${{ fused: 'Fused', errors: 'Error lines', joins: 'Joins', coverage: 'Mapillary coverage' }[k]}</button>`).join('')}</div>`);
    acts.append(seg);
    const legend = h(`<div class="legend"></div>`), mapEl = h(`<div class="map"></div>`); body.append(legend, mapEl);
    const map = new maplibregl.Map({ container: mapEl, style: raster(isDark()), center: [139.75, 35.64], zoom: 15, attributionControl: { compact: true } });
    let ready = false; const empty = { type: 'FeatureCollection', features: [] };
    const line = (c) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: c } });
    const pt = (c, p = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: p });

    function layers() {
      const add = (id, type, paint, src = id) => { if (!map.getSource(src)) map.addSource(src, { type: 'geojson', data: empty }); map.addLayer({ id, type, source: src, paint, layout: type === 'line' ? { 'line-cap': 'round', 'line-join': 'round' } : {} }); };
      add('gps', 'line', { 'line-color': css('--ref'), 'line-width': 3, 'line-opacity': .8 });
      add('whisk', 'line', { 'line-color': css('--text-3'), 'line-width': 1, 'line-opacity': .7 });
      add('tracks', 'line', { 'line-color': ['get', 'c'], 'line-width': 2.5 });
      add('fused', 'line', { 'line-color': ['get', 'c'], 'line-width': 2, 'line-dasharray': [2, 2] });
      add('joins', 'circle', { 'circle-radius': 4, 'circle-color': css('--bad'), 'circle-stroke-width': 1.5, 'circle-stroke-color': css('--surface') });
      add('arcs', 'line', { 'line-color': css('--accent'), 'line-width': 1.5, 'line-dasharray': [1, 2] });
      add('cur', 'circle', { 'circle-radius': 7, 'circle-color': ['get', 'c'], 'circle-stroke-width': 2.5, 'circle-stroke-color': css('--surface') });
      ready = true; refresh(); frame();
    }
    map.on('load', layers);
    new ResizeObserver(() => { map.resize(); if (S.ds) { refresh.fit = false; refresh(); } }).observe(mapEl);
    map.on('click', (e) => {
      if (!S.ds) return; let best = 0, bd = 1e9;
      S.ds.gps_ll.forEach(([x, y], i) => { const d = (x - e.lngLat.lng) ** 2 + (y - e.lngLat.lat) ** 2; if (d < bd) { bd = d; best = i; } });
      seek(best);
    });
    seg.onclick = (e) => { const k = e.target.dataset.k; if (!k) return; opt[k] = !opt[k]; e.target.classList.toggle('on', opt[k]); refresh(); };

    function refresh() {
      if (!ready || !S.ds) return;
      const sel = S.selected.map(id => S.runs[id]);
      map.getSource('gps').setData(line(S.ds.gps_ll));
      map.getSource('tracks').setData({ type: 'FeatureCollection', features: sel.map(r => ({ ...line(r.run.track_ll), properties: { c: css(`--s${(S.ds.runs.findIndex(x => x.id === r.meta.id) % 8) + 1}`) } })) });
      map.getSource('fused').setData({ type: 'FeatureCollection', features: opt.fused ? sel.filter(r => r.run.fused_ll).map(r => ({ ...line(r.run.fused_ll), properties: { c: css(`--s${(S.ds.runs.findIndex(x => x.id === r.meta.id) % 8) + 1}`) } })) : [] });
      map.getSource('whisk').setData({ type: 'FeatureCollection', features: opt.errors ? sel.flatMap(r => S.ds.gps_ll.filter((_, i) => i % 12 === 0).map((g, k) => line([g, r.run.track_ll[k * 12]]))) : [] });
      const j = sel[0]?.m.joins.filter(x => x.flagged) || [];
      map.getSource('joins').setData({ type: 'FeatureCollection', features: opt.joins ? j.map(x => pt(sel[0].run.track_ll[x.frame])) : [] });
      legend.innerHTML = `<span><i style="--c:var(--ref)"></i>GPS (raw)</span>` + sel.map(r => `<span><i style="--c:${colorVar(r.meta.id)}"></i>${r.meta.label}</span>`).join('') + (opt.fused ? `<span><i class="dash" style="--c:var(--text-2)"></i>GTSAM fused</span>` : '') + (opt.joins ? `<span><span style="color:var(--bad)">●</span> flagged join</span>` : '');
      if (!refresh.fit) { const b = new maplibregl.LngLatBounds(); S.ds.gps_ll.forEach(c => b.extend(c)); map.fitBounds(b, { padding: 30, animate: false }); refresh.fit = true; }
    }
    function frame() {
      if (!ready || !S.ds) return; const i = Math.round(S.t);
      const feats = [pt(S.ds.gps_ll[i], { c: css('--ref') }), ...S.selected.map(id => pt(S.runs[id].run.track_ll[i], { c: css(`--s${(S.ds.runs.findIndex(x => x.id === id) % 8) + 1}`) }))];
      map.getSource('cur').setData({ type: 'FeatureCollection', features: feats });
    }
    // Mapillary public coverage (vector tiles), same source the leafmap demo uses; needs a token.
    seg.addEventListener('click', (e) => {
      if (e.target.dataset.k !== 'coverage' || !opt.coverage) { if (map.getLayer('cov')) map.setLayoutProperty('cov', 'visibility', opt.coverage ? 'visible' : 'none'); return; }
      const tok = localStorage.getItem('mly_token') || prompt('Mapillary access token (stays in this browser only):'); if (!tok) { opt.coverage = false; e.target.classList.remove('on'); return; }
      localStorage.setItem('mly_token', tok.trim());
      if (!map.getSource('mly')) { map.addSource('mly', { type: 'vector', tiles: [`https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token=${tok.trim()}`], minzoom: 6, maxzoom: 14 });
        map.addLayer({ id: 'cov', type: 'line', source: 'mly', 'source-layer': 'sequence', paint: { 'line-color': '#05CB63', 'line-width': 2, 'line-opacity': .8 } }, 'gps'); }
      map.setLayoutProperty('cov', 'visibility', 'visible');
    });
    on('runs', refresh); on('dataset', () => { refresh.fit = false; refresh(); }); on('frame', frame);
    on('search', (hits) => { if (!ready) return; const i = Math.round(S.t); map.getSource('arcs').setData({ type: 'FeatureCollection', features: (hits || []).map(k => line([S.ds.gps_ll[i], S.ds.gps_ll[k.i]])) }); });
    on('theme', () => { map.setStyle(raster(isDark())); map.once('styledata', () => { ready = false; layers(); }); });
  },
});
