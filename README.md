# Route reconstruction dashboard

![App screenshot](./images/dashboard_preview.png)

Left panel: Mapillary frame ▸ each run's splat rendered from the **same camera pose** ▸  route map ▸
the trajectory metrics (ATE / RPE / scale / heading / chunk joins) ▸ a GTSAM 2D pose graph ▸ image–image search flagged photos.

Compare 3D-reconstruction backbones (MapAnything, VGGT-Long, Pi-Long, etc.) on a Mapillary sequence exhibiting GPS jumps and SFM interference.

Read-only: everything it computes goes to `data/`, which is git-ignored.

## Quickstart
```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp datasets.example.yaml datasets.yaml        # then point it at your run folders (see below)
.venv/bin/python -m prep.prepare              # run artifacts -> data/   (re-run after any new run)
.venv/bin/python serve.py --port 8791         # open http://localhost:8791/web/
```
Keys: Space play/pause · ←/→ step (Shift = 10). Click or drag any chart to scrub.

## Inputs
A run folder needs `camera_poses.txt` (N×16 camera-to-world, OpenCV axes) and `intrinsic.txt` (`fx fy cx cy` per frame).
Optional: `<model>.splat`, `config_used.yaml` (`Model.chunk_size`, `overlap`), `gpu_usage.csv`.
The sequence needs `frame_manifest.csv` (`file, image_id, gps_e, gps_n` or `lon_raw, lat_raw`, `captured_at_ms`, optional `gps_outlier`) and the frames folder.
`python -m prep.prepare --discover <folder>` prints a starter `datasets.yaml` block for run folders it finds.
Nothing in `web/` knows a backbone's name, so a new backbone only has to land in that shape.

## Splat panel
* **Points** (default): sparse dots from the splat centres — a clean way to judge geometry. **Gaussians**: the real splat render. Switch per panel.
* **Dots** slider: point size in pixels (default 1).
* **Camera**: *Photo* (the photo's own pose + intrinsics) · *Chase* · *Aerial* (25 m up, 38° down) · *Free orbit*.
* **Paths**: blue = the backbone's camera path (amber = still ahead), magenta = the true path (raw GPS mapped into the backbone frame with the same global fit the metrics use). The gap between them is the ATE in 3D.

## Offline renders
`tools/render_points_demo.py` makes the same sparse views as PNGs without a browser or GPU:
```bash
.venv/bin/python tools/render_points_demo.py --frames 400 650 --out demo_out
```
Writes `photo_view_true_path.png` (photo beside the sparse view at each frame) and `aerial_true_path.png`.
`--runs`, `--dot`, `--radius`, `--aerial-up/--aerial-down/--aerial-back` adjust it (`--help`).

## Publishing on GitHub Pages
GitHub caps files at 100 MB, so the 128 MB splats are cut into 64 MB parts that the viewer joins in the browser.
```bash
.venv/bin/python -m prep.prepare          # refresh data/
.venv/bin/python tools/build_site.py      # data/ + web/ -> docs/ (real copies, splats split)
git add docs && git commit -m "Update site" && git push
```
Then in the repo: **Settings → Pages → Deploy from a branch → `main` / `/docs`**. The site is at
`https://<your-username>.github.io/<repo-name>/`. `--no-images` leaves the photos out; `--part-mb` changes the part size.
Rebuilding changes the splat parts, so every rebuild adds ~250 MB to git history: rebuild only when the data changes.

## Credits
Street-level frames: [Mapillary](https://www.mapillary.com), licensed CC BY-SA 4.0 (c) the contributing Mapillary users.
Backbones: MapAnything, Pi3 / Pi-Long, VGGT-Long. Viewers: three.js, GaussianSplats3D, MapLibre GL.

## How it fits together
```
datasets.yaml ──► prep/prepare.py ──► data/<seq>/dataset.json       frames, GPS, run list
 (your runs)        │  metrics.py     data/<seq>/<run>/run.json      poses, K, tracks, true path, splat pointer
                    │  posegraph.py   data/<seq>/<run>/metrics.json  scalars + per-frame series + joins + GPU
                    │                 data/<seq>/embeddings.f32      per-frame descriptors (image search)
web/ (static, no build)  ◄── reads data/ only; splats/images are symlinked, never copied
```
Python does the numerics (alignment, ATE/RPE, joins, GTSAM); JS does everything that needs WebGL/DOM
(three.js, GaussianSplats3D, MapLibre, SVG charts — loaded from CDNs, so the page needs internet).

## Add a widget (≈20 lines)
1. `web/js/widgets/my_widget.js`:
   ```js
   import { registerWidget } from '../core/registry.js';
   registerWidget({ id: 'mine', title: 'My widget', span: 6, order: 50,
     mount(body, { S, on, seek, colorVar, acts }) {   // S = shared state; on('frame'|'runs'|'dataset'|'theme'|'search', fn)
       const render = () => { body.textContent = S.selected.join(', '); };
       on('runs', render); on('frame', t => {/* playhead moved */}); render();
     } });
   ```
2. `import './my_widget.js';` in `web/js/widgets/index.js` — it appears in the **Widgets** menu.

Cheaper: a KPI row = one entry in `KPIS`, a chart tab = one in `TIMELINE` (`web/js/core/util.js`), a pose-graph view = one in `VIEWS` (`widgets/posegraph.js`), as long as `prep` writes the series into `metrics.json`.

## Caveats
* Errors are against **raw GPS** (~10 m noise vs Mapillary SfM): differences under ~10 m aren't real, and "true path" is not survey-grade ground truth.
* Pose graph: 2D (x, y, θ) GTSAM — σ_odo 1 m / 1°, σ_GPS 4 m, odometry ×100 looser at chunk joins; held-out = GPS removed in 30-frame blocks (1 in 3). Needs `gtsam` (otherwise those series are skipped).
* Image search ships with a cheap placeholder descriptor; use real features with `prepare --embed feats.npy` (N×D, row order = frames).
* The "Mapillary API" frame source and coverage layer need your own Mapillary token (stored only in your browser) and are untested.
* Splat scenes are big (128 MB ≈ 4 M gaussians); with several runs selected, each loads on click.
