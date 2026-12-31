"""Haversine + polyline sampling helpers."""
import math

def haversine_miles(lat1, lon1, lat2, lon2):
    R = 3958.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dphi/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2*R*math.asin(math.sqrt(a))

def sample_checkpoints(coords, interval_mi):
    """coords: list of (lat,lon). Returns list of (lat,lon,cumulative_miles)."""
    if not coords:
        return []
    cum = [0.0]
    for i in range(1, len(coords)):
        cum.append(cum[-1] + haversine_miles(coords[i-1][0], coords[i-1][1], coords[i][0], coords[i][1]))
    total = cum[-1]
    targets = [0.0]
    d = float(interval_mi)
    while d < total:
        targets.append(d)
        d += float(interval_mi)
    targets.append(total)
    # de-dupe
    uniq = []
    for t in targets:
        if not uniq or t - uniq[-1] > 1e-6:
            uniq.append(t)
    out = []
    for target in uniq:
        # find segment
        idx = 0
        while idx < len(cum) - 1 and cum[idx+1] < target:
            idx += 1
        if idx >= len(cum) - 1:
            lat, lon = coords[-1]
            out.append((lat, lon, target))
            continue
        seg_len = cum[idx+1] - cum[idx]
        frac = 0.0 if seg_len == 0 else (target - cum[idx]) / seg_len
        lat = coords[idx][0] + (coords[idx+1][0] - coords[idx][0]) * frac
        lon = coords[idx][1] + (coords[idx+1][1] - coords[idx][1]) * frac
        out.append((lat, lon, target))
    return out
