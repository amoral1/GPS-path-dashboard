export const fmt = (v, d = 1) => v == null || !Number.isFinite(v) ? '–' : v.toFixed(d);
export const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
export const finite = (a) => a.filter(Number.isFinite);
export const quantile = (a, q) => { const s = finite(a).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// Scalar metrics shown by the KPI table.  Add a row here to add a metric (key = metrics.json scalars key).
export const KPIS = [
  { key: 'ate_rmse_m', label: 'ATE RMSE', unit: 'm', better: 'low', tip: 'Distance to raw GPS after one global similarity alignment. GPS itself is only good to ~10 m.' },
  { key: 'ate_median_m', label: 'ATE median', unit: 'm', better: 'low' },
  { key: 'rpe_mean_m', label: 'RPE (10 frames)', unit: 'm', better: 'low', tip: 'Local drift: error of the 10-frame displacement vs GPS.' },
  { key: 'heading_rmse_deg', label: 'Heading RMSE', unit: '°', better: 'low' },
  { key: 'sim2_scale', label: 'Scale to metres', unit: '×', d: 3, tip: '1.0 = the backbone is already metric.' },
  { key: 'chunk_join_ratio', label: 'Chunk-join step ratio', unit: '×', d: 2, better: 'low', tip: 'Median (step into a join) / (GPS step). ~1 = seamless.' },
  { key: 'n_joins_flagged', label: 'Joins flagged', unit: '', d: 0, better: 'low', fmtExtra: (s) => `/ ${s.n_joins}` },
  { key: 'early_ate_m', label: 'ATE first quarter', unit: 'm', better: 'low' },
  { key: 'late_ate_m', label: 'ATE last quarter', unit: 'm', better: 'low' },
  { key: 'heldout_fused_m', label: 'Held-out GPS err (fused)', unit: 'm', better: 'low', tip: 'GTSAM 2D pose graph, GPS removed in blocks; error at those frames.' },
  { key: 'heldout_interp_m', label: 'Held-out (GPS interpolation)', unit: 'm', better: 'low', tip: 'What you get by just bridging the gap with GPS. Fusion should beat this to be worth it.' },
  { key: 'runtime_s', label: 'Runtime', unit: 's', d: 0, better: 'low' },
  { key: 'peak_gpu_gb', label: 'Peak GPU', unit: 'GB', better: 'low' },
  { key: 'n_splat', label: 'Gaussians', unit: 'M', scale: 1e-6, d: 2 },
];

// Per-frame series for the timeline widget.  Add an entry here to add a chart tab.
export const TIMELINE = [
  { key: 'ate_m', label: 'ATE', unit: 'm', note: 'Distance to GPS after global alignment. The sawtooth resets at chunk joins; the floor is GPS noise (~10 m).' },
  { key: 'rpe_m', label: 'RPE', unit: 'm', note: '10-frame displacement error. Spikes = locally broken motion.' },
  { key: 'step_ratio', label: 'Scale ratio', unit: '×', ref: 1, note: 'Rolling-median (vision step / GPS step). 1 = metric-consistent.' },
  { key: 'step_ratio_raw', label: 'Step ratio (raw)', unit: '×', ref: 1, note: 'Per-frame. Isolated spikes sit on chunk joins.' },
  { key: 'heading_err_deg', label: 'Heading err', unit: '°', note: 'Heading over ±15 frames vs GPS course.' },
  { key: 'rot_step_deg', label: 'Rotation step', unit: '°', note: 'Frame-to-frame camera rotation.' },
];
