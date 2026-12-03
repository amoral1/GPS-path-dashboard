"""Per-frame trajectory metrics for one backbone run against the dataset's GPS.

Everything here is backbone-agnostic: it only needs c2w poses (N,4,4) in the
backbone's OpenCV frame (x right, y down, z forward) and GPS in a metric
east/north frame.  Same definitions as the pipeline notebooks (§11): global
similarity alignment on inlier GPS, ATE, RPE, step-ratio, heading error,
chunk-join table.
"""
from __future__ import annotations
import numpy as np


def load_poses(path):
    a = np.loadtxt(path).reshape(-1, 4, 4)
    return a


def ground_plane_basis(poses):
    """(e1, e2, up) in backbone coordinates so (e1,e2) matches (East,North).
    A straight drive leaves roll unobservable, so 'up' is the mean of -camera-y
    rather than a plane fit to the track."""
    up = -poses[:, :3, 1].mean(0)
    up /= np.linalg.norm(up)
    c = poses[:, :3, 3]
    d = c[-1] - c[0]
    d = d - up * (d @ up)
    e2 = d / (np.linalg.norm(d) + 1e-12)
    e1 = np.cross(e2, up)          # e1 x e2 = up  -> right-handed like (E,N,U)
    return e1, e2, up


def to_plane(poses, basis):
    e1, e2, _ = basis
    c = poses[:, :3, 3]
    xy = np.stack([c @ e1, c @ e2], 1)
    f = poses[:, :3, 2]            # forward axis
    th = np.arctan2(f @ e2, f @ e1)  # heading in plane, 0 = along e1 (East-like)
    return xy, th


def umeyama2d(src, dst, w=None):
    """dst ~= s R src + t (no reflection)."""
    if w is None:
        w = np.ones(len(src))
    w = w / w.sum()
    mu_s, mu_d = (w[:, None] * src).sum(0), (w[:, None] * dst).sum(0)
    S, D = src - mu_s, dst - mu_d
    cov = (w[:, None, None] * D[:, :, None] * S[:, None, :]).sum(0)
    U, sig, Vt = np.linalg.svd(cov)
    Sg = np.eye(2)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        Sg[1, 1] = -1
    R = U @ Sg @ Vt
    var_s = (w * (S ** 2).sum(1)).sum()
    s = (sig * np.diag(Sg)).sum() / max(var_s, 1e-12)
    t = mu_d - s * R @ mu_s
    return s, R, t


def wrap(a):
    return (a + np.pi) % (2 * np.pi) - np.pi


def rolling_median(x, w):
    from numpy.lib.stride_tricks import sliding_window_view
    pad = w // 2
    xp = np.pad(x, (pad, pad), mode="edge")
    return np.median(sliding_window_view(xp, w), axis=1)[: len(x)]


def chunk_boundaries(n, chunk_size, overlap, offset=0):
    """First frame owned by each new chunk.  chunk_size None => single pass.
    Same layout as the models' process_long_sequence: ceil((n - overlap) / step) chunks, chunk k
    starting at k*step, so the last join is the start of the final chunk (no join after it)."""
    if not chunk_size or n <= chunk_size:
        return []
    step = max(1, chunk_size - overlap)
    n_chunks = (n - overlap + step - 1) // step
    return [k * step + offset for k in range(1, n_chunks) if 3 <= k * step + offset < n - 3]


def compute(poses, gps_en, outlier, chunk_size=None, overlap=0, rpe_delta=10,
            join_offset=0, join_ratio_flag=2.0, join_ate_flag=10.0):
    """Returns dict(series=..., scalars=..., joins=[...], aligned_en=(N,2), align={...})."""
    n = len(poses)
    basis = ground_plane_basis(poses)
    xy, th = to_plane(poses, basis)
    ok = ~outlier
    s, R, t = umeyama2d(xy[ok], gps_en[ok])
    a = (s * (R @ xy.T)).T + t                      # aligned track (E,N) metres
    rot = np.arctan2(R[1, 0], R[0, 0])
    # The GPS track mapped back into the backbone's own frame (inverse of the global fit), kept at the
    # backbone's own height so any offset from the camera path is purely horizontal.  Used for 3D overlays.
    e1, e2, up = basis
    xy_true = ((gps_en - t) @ R) / s
    true_bb = np.outer(xy_true[:, 0], e1) + np.outer(xy_true[:, 1], e2) + np.outer(poses[:, :3, 3] @ up, up)
    th_a = wrap(th + rot)

    ate = np.linalg.norm(a - gps_en, axis=1)
    step_v = np.r_[0, np.linalg.norm(np.diff(a, axis=0), axis=1)]
    step_g = np.r_[0, np.linalg.norm(np.diff(gps_en, axis=0), axis=1)]
    ratio_raw = step_v / np.maximum(step_g, 0.5)
    ratio_raw[0] = 1.0
    ratio = rolling_median(ratio_raw, 9)

    d = rpe_delta
    rpe = np.full(n, np.nan)
    rpe[d:] = np.linalg.norm((a[d:] - a[:-d]) - (gps_en[d:] - gps_en[:-d]), axis=1)

    hw = 15
    head_err = np.full(n, np.nan)
    for i in range(hw, n - hw):
        v, g = a[i + hw] - a[i - hw], gps_en[i + hw] - gps_en[i - hw]
        if np.linalg.norm(g) > 5:
            head_err[i] = np.degrees(abs(wrap(np.arctan2(v[1], v[0]) - np.arctan2(g[1], g[0]))))

    # full 3D relative rotation per step (deg)
    Rt = poses[:, :3, :3]
    tr = np.einsum("nij,nij->n", Rt[:-1], Rt[1:])
    rot_step = np.r_[0, np.degrees(np.arccos(np.clip((tr - 1) / 2, -1, 1)))]

    joins = []
    for j, b in enumerate(chunk_boundaries(n, chunk_size, overlap, join_offset), 1):
        i = b
        near = np.r_[max(1, i - 5):i, i + 1:min(n, i + 6)]
        v1, v0 = a[b] - a[b - 1], a[b - 1] - a[b - 2]
        kink = np.degrees(np.arccos(np.clip(v1 @ v0 / (np.linalg.norm(v1) * np.linalg.norm(v0) + 1e-12), -1, 1)))
        row = dict(join=j, frame=int(b), step_ratio=float(ratio_raw[b]),
                   ate_jump_m=float(ate[b:b + 5].mean() - ate[max(0, b - 5):b].mean()),
                   rot_jump_deg=float(rot_step[b] - np.median(rot_step[near])),
                   heading_kink_deg=float(kink))
        row["flagged"] = bool(row["step_ratio"] > join_ratio_flag or abs(row["ate_jump_m"]) > join_ate_flag)
        joins.append(row)

    jr = [r["step_ratio"] for r in joins]
    scalars = dict(
        n_frames=int(n), sim2_scale=float(s),
        ate_rmse_m=float(np.sqrt((ate ** 2).mean())), ate_mean_m=float(ate.mean()),
        ate_median_m=float(np.median(ate)), ate_max_m=float(ate.max()),
        rpe_mean_m=float(np.nanmean(rpe)), heading_rmse_deg=float(np.sqrt(np.nanmean(head_err ** 2))),
        path_len_vision_m=float(step_v.sum()), path_len_gps_m=float(step_g.sum()),
        n_joins=len(joins), n_joins_flagged=int(sum(r["flagged"] for r in joins)),
        chunk_join_ratio=float(np.median(jr)) if jr else None,
        late_ate_m=float(ate[int(n * 0.75):].mean()), early_ate_m=float(ate[:int(n * 0.25)].mean()),
    )
    series = dict(ate_m=ate, rpe_m=rpe, step_ratio=ratio, step_ratio_raw=ratio_raw,
                  heading_err_deg=head_err, rot_step_deg=rot_step, step_vision_m=step_v, step_gps_m=step_g)
    return dict(series=series, scalars=scalars, joins=joins, aligned_en=a, heading=th_a, true_bb=true_bb,
                align=dict(scale=float(s), rot_rad=float(rot), t=t.tolist(), up=basis[2].tolist()))
