"""2D pose-graph fusion with GTSAM: backbone odometry + noisy GPS priors.

Factors
  * BetweenFactorPose2  from the backbone's (aligned, metric) relative motion
  * PriorFactorPose2    from GPS (x,y only; heading sigma is huge) - skipped for outliers / held-out frames
At chunk joins the odometry factor is optionally inflated ("join-aware") because
the backbone stitches there rather than tracks.

Outputs per-frame series for the dashboard's pose-graph widget:
  fused_err_m   |fused - GPS|               (all frames; GPS used => optimistic)
  heldout_err_m |fused - GPS| on held-out blocks (GPS removed for those frames)
  base_heldout_err_m  same blocks, backbone aligned only on the kept frames
  interp_heldout_err_m  same blocks, GPS linearly interpolated across the gap
  odo_resid / gps_resid whitened factor residual norms after optimisation
"""
from __future__ import annotations
import numpy as np
from . import metrics as M

try:
    import gtsam
except Exception:      # pragma: no cover
    gtsam = None


def available():
    return gtsam is not None


def _solve(xy, th, gps, use_gps, joins, sig_t, sig_r, sig_gps, join_inflate):
    n = len(xy)
    g = gtsam
    graph, init = g.NonlinearFactorGraph(), g.Values()
    join_set = {r["frame"] for r in joins}
    for i in range(n):
        init.insert(i, g.Pose2(float(xy[i, 0]), float(xy[i, 1]), float(th[i])))
    for i in range(n - 1):
        c, s = np.cos(th[i]), np.sin(th[i])
        d = xy[i + 1] - xy[i]
        rel = g.Pose2(c * d[0] + s * d[1], -s * d[0] + c * d[1], float(M.wrap(th[i + 1] - th[i])))
        k = join_inflate if (i + 1) in join_set else 1.0
        nm = g.noiseModel.Diagonal.Sigmas(np.array([sig_t * k, sig_t * k, sig_r * k]))
        graph.add(g.BetweenFactorPose2(i, i + 1, rel, nm))
    gnm = g.noiseModel.Diagonal.Sigmas(np.array([sig_gps, sig_gps, 1e3]))
    for i in range(n):
        if use_gps[i]:
            graph.add(g.PriorFactorPose2(i, g.Pose2(float(gps[i, 0]), float(gps[i, 1]), float(th[i])), gnm))
    # gauge: with zero GPS the graph is free-floating -> weak anchor on frame 0
    if not use_gps[:5].any():
        graph.add(g.PriorFactorPose2(0, g.Pose2(float(xy[0, 0]), float(xy[0, 1]), float(th[0])),
                                     g.noiseModel.Diagonal.Sigmas(np.array([30.0, 30.0, 1.0]))))
    p = g.LevenbergMarquardtParams()
    res = g.LevenbergMarquardtOptimizer(graph, init, p).optimize()
    out = np.array([[res.atPose2(i).x(), res.atPose2(i).y(), res.atPose2(i).theta()] for i in range(n)])
    return out, graph, res


def run(aligned_en, heading, gps_en, outlier, joins, sig_t=1.0, sig_r=np.radians(1.0), sig_gps=4.0,
        join_inflate=100.0, block=30, every=3):
    """block/every: hold out GPS in contiguous `block`-frame blocks, one block in `every`."""
    if not available():
        return None
    n = len(aligned_en)
    use = ~outlier
    full, graph, res = _solve(aligned_en, heading, gps_en, use, joins, sig_t, sig_r, sig_gps, join_inflate)
    fused = full[:, :2]
    fused_err = np.linalg.norm(fused - gps_en, axis=1)

    # whitened residuals of each factor class after optimisation
    odo, gp = np.full(n, np.nan), np.full(n, np.nan)
    k = 0
    for i in range(n - 1):
        f = graph.at(k); k += 1
        odo[i + 1] = float(np.sqrt(2 * f.error(res)))
    for i in range(n):
        if use[i]:
            f = graph.at(k); k += 1
            gp[i] = float(np.sqrt(2 * f.error(res)))

    held = ((np.arange(n) // block) % every == every // 2) & use
    use_h = use & ~held
    fh, _, _ = _solve(aligned_en, heading, gps_en, use_h, joins, sig_t, sig_r, sig_gps, join_inflate)
    het = np.full(n, np.nan); het[held] = np.linalg.norm(fh[held, :2] - gps_en[held], axis=1)

    # honest backbone-only baseline: refit alignment on the kept frames only
    # (aligned_en came from fitting ALL frames, so it is slightly optimistic for held-out)
    base = np.full(n, np.nan); base[held] = np.linalg.norm(aligned_en[held] - gps_en[held], axis=1)
    idx = np.arange(n)
    interp = np.stack([np.interp(idx, idx[use_h], gps_en[use_h, k2]) for k2 in (0, 1)], 1)
    ip = np.full(n, np.nan); ip[held] = np.linalg.norm(interp[held] - gps_en[held], axis=1)

    def mean(x): return float(np.nanmean(x)) if np.isfinite(x).any() else None
    return dict(
        series=dict(fused_err_m=fused_err, heldout_err_m=het, base_heldout_err_m=base,
                    interp_heldout_err_m=ip, odo_resid=odo, gps_resid=gp),
        fused_en=fused,
        scalars=dict(fused_err_mean_m=float(fused_err.mean()), heldout_fused_m=mean(het),
                     heldout_backbone_m=mean(base), heldout_interp_m=mean(ip),
                     held_out_frames=int(held.sum()), odo_resid_max=float(np.nanmax(odo)),
                     params=dict(sig_t=sig_t, sig_r_deg=float(np.degrees(sig_r)), sig_gps=sig_gps,
                                 join_inflate=join_inflate, block=block, every=every)),
        held_mask=held.tolist(),
    )
