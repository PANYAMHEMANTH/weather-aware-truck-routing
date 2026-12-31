import hashlib
import json
import math
from datetime import datetime, timedelta, timezone

import requests
from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from .geo import haversine_miles, sample_checkpoints
from .risk import classify, RiskLevel
from .recommend import rank_routes

ORS_API_KEY = settings.ORS_API_KEY


def _json(request):
    try:
        return json.loads(request.body.decode() or "{}")
    except Exception:
        return {}


def health(request):
    return JsonResponse({"status": "ok"})


def geocode(request):
    q = request.GET.get("q", "").strip()
    if not q:
        return JsonResponse({"results": []})
    cache_key = f"geo:{q.lower()}"
    cached = cache.get(cache_key)
    if cached is not None:
        return JsonResponse({"results": cached})
    try:
        r = requests.get(
            f"{settings.PHOTON_BASE_URL}/api",
            params={"q": q, "limit": 6},
            headers={"User-Agent": "weather-aware-truck-routing/1.0"},
            timeout=10,
        )
        r.raise_for_status()
        data = r.json()
    except Exception as e:
        return JsonResponse({"results": [], "error": str(e)}, status=502)
    results = []
    for f in data.get("features", []):
        props = f.get("properties", {})
        coords = f.get("geometry", {}).get("coordinates", [None, None])
        name_parts = [props.get("name"), props.get("city"), props.get("state"), props.get("country")]
        label = ", ".join([p for p in name_parts if p])
        results.append({"label": label, "lat": coords[1], "lon": coords[0]})
    cache.set(cache_key, results, 3600)
    return JsonResponse({"results": results})


def _ors_single(coords_list):
    url = f"{settings.ORS_BASE_URL}/v2/directions/driving-hgv/geojson"
    body = {"coordinates": coords_list, "instructions": False}
    headers = {"Authorization": ORS_API_KEY, "Content-Type": "application/json"}
    r = requests.post(url, json=body, headers=headers, timeout=60)
    r.raise_for_status()
    data = r.json()
    feats = data.get("features", [])
    if not feats:
        return None
    feat = feats[0]
    props = feat.get("properties", {})
    summary = props.get("summary", {})
    coords = feat.get("geometry", {}).get("coordinates", [])
    return {
        "geometry": {"type": "LineString", "coordinates": coords},
        "distance_m": summary.get("distance", 0),
        "duration_s": summary.get("duration", 0),
        "coords_latlon": [(c[1], c[0]) for c in coords],
    }

def _ors_routes(origin, destination):
    # Try native alternatives first (works for shorter trips)
    try:
        url = f"{settings.ORS_BASE_URL}/v2/directions/driving-hgv/geojson"
        body = {
            "coordinates": [[origin["lon"], origin["lat"]], [destination["lon"], destination["lat"]]],
            "alternative_routes": {"target_count": 3, "weight_factor": 1.4, "share_factor": 0.6},
            "instructions": False,
        }
        headers = {"Authorization": ORS_API_KEY, "Content-Type": "application/json"}
        r = requests.post(url, json=body, headers=headers, timeout=60)
        r.raise_for_status()
        data = r.json()
        routes = []
        for idx, feat in enumerate(data.get("features", [])):
            props = feat.get("properties", {})
            summary = props.get("summary", {})
            coords = feat.get("geometry", {}).get("coordinates", [])
            routes.append({
                "id": f"route-{idx+1}",
                "geometry": {"type": "LineString", "coordinates": coords},
                "distance_m": summary.get("distance", 0),
                "duration_s": summary.get("duration", 0),
                "coords_latlon": [(c[1], c[0]) for c in coords],
            })
        if len(routes) >= 3:
            return routes[:3]
    except Exception:
        pass

    # Fallback: base route + two perpendicular waypoint variants
    base = _ors_single([[origin["lon"], origin["lat"]], [destination["lon"], destination["lat"]]])
    routes = []
    if base:
        base["id"] = "route-1"
        routes.append(base)
    mid_lat = (origin["lat"] + destination["lat"]) / 2
    mid_lon = (origin["lon"] + destination["lon"]) / 2
    dlat = destination["lat"] - origin["lat"]
    dlon = destination["lon"] - origin["lon"]
    length = math.hypot(dlat, dlon) or 1.0
    # perpendicular unit vector in degrees
    perp_lat = -dlon / length
    perp_lon = dlat / length
    # scale offset modestly (roughly 45-80 miles) and clamp so it stays on land-ish
    mag = max(0.35, min(1.2, length * 0.12))
    seen = set()
    for frac, factor in ((0.5, 1.0), (0.35, -0.85)):
        base_lat = origin["lat"] + dlat * frac
        base_lon = origin["lon"] + dlon * frac
        wp_lat = base_lat + perp_lat * mag * factor
        wp_lon = base_lon + perp_lon * mag * factor / max(math.cos(math.radians(base_lat)), 0.2)
        try:
            v = _ors_single([[origin["lon"], origin["lat"]], [wp_lon, wp_lat], [destination["lon"], destination["lat"]]])
            if v:
                key = (round(v["distance_m"]), round(v["duration_s"]))
                if key not in seen:
                    seen.add(key)
                    v["id"] = f"route-{len(routes)+1}"
                    routes.append(v)
        except Exception:
            continue
    if not routes and base:
        routes = [base]
    while len(routes) < 3 and routes:
        dup = dict(routes[-1])
        dup["id"] = f"route-{len(routes)+1}"
        routes.append(dup)
    for i, r in enumerate(routes):
        r["id"] = f"route-{i+1}"
    return routes[:3]


def _fetch_weather(coords_list):
    """Return dict: (lat,lon)-> {'times':[datetime], 'wind':[...], 'rain':[...], 'snow':[...]}."""
    # batch 40 at a time
    out = {}
    batch_size = 10
    for i in range(0, len(coords_list), batch_size):
        batch = coords_list[i:i+batch_size]
        lats = ",".join(f"{c[0]:.4f}" for c in batch)
        lons = ",".join(f"{c[1]:.4f}" for c in batch)
        params = {
            "latitude": lats,
            "longitude": lons,
            "hourly": "wind_speed_10m,rain,snowfall",
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "forecast_days": 7,
            "timezone": "UTC",
        }
        r = requests.get(settings.OPEN_METEO_BASE_URL, params=params, timeout=30)
        r.raise_for_status()
        data = r.json()
        # data may be list (multi) or dict (single)
        if isinstance(data, dict):
            data = [data]
        for coord, d in zip(batch, data):
            hourly = d.get("hourly", {})
            times = []
            for t in hourly.get("time", []):
                dt = datetime.fromisoformat(t.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                times.append(dt)
            out[coord] = {
                "times": times,
                "wind": hourly.get("wind_speed_10m", []),
                "rain": hourly.get("rain", []),
                "snow": hourly.get("snowfall", []),
            }
    return out


def _nearest_index(times, target):
    if not times:
        return None
    best = 0
    best_diff = abs((times[0] - target).total_seconds())
    for i, t in enumerate(times):
        diff = abs((t - target).total_seconds())
        if diff < best_diff:
            best_diff = diff
            best = i
    # only accept within ~90 min
    if best_diff > 5400:
        return None
    return best


def _score_at(weather, idx, load_lb):
    if idx is None:
        return RiskLevel.LOW, 0, 0.0, 0.0, "Low"
    w = weather["wind"][idx] or 0.0
    r = weather["rain"][idx] or 0.0
    s = weather["snow"][idx] or 0.0
    # snowfall from open-meteo is cm by default? We requested inch? precipitation_unit=inch covers rain+snow? 
    # Open-Meteo snowfall is cm unless snowfall_unit specified; convert cm->in
    s_in = s / 2.54
    level, comps = classify(w, r, s_in, load_lb)
    return level, w, r, s_in, comps


@csrf_exempt
@require_http_methods(["POST"])
def plan(request):
    body = _json(request)
    origin = body.get("origin")
    destination = body.get("destination")
    departure_str = body.get("departure")
    load_lb = float(body.get("load_lb", 0))
    interval_mi = int(body.get("interval_mi", 25))

    if not origin or not destination or not departure_str:
        return JsonResponse({"error": "origin, destination, departure required"}, status=400)
    try:
        departure = datetime.fromisoformat(departure_str.replace("Z", "+00:00"))
        if departure.tzinfo is None:
            departure = departure.replace(tzinfo=timezone.utc)
    except Exception:
        return JsonResponse({"error": "bad departure datetime"}, status=400)

    cache_key = "plan:" + hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    cached = cache.get(cache_key)
    if cached is not None:
        return JsonResponse(cached)

    try:
        routes = _ors_routes(origin, destination)
    except Exception as e:
        return JsonResponse({"error": f"routing failed: {e}"}, status=502)

    if not routes:
        return JsonResponse({"error": "no routes returned"}, status=502)

    # fallback: ensure 3 routes (pad with last if needed)
    while len(routes) < 3 and routes:
        last = dict(routes[-1])
        last["id"] = f"route-{len(routes)+1}"
        routes.append(last)

    # collect all coords needing weather: checkpoints + corridor grid
    all_coords_set = set()
    route_data = []
    for rt in routes:
        latlon = rt["coords_latlon"]
        checkpoints = sample_checkpoints(latlon, interval_mi)
        # corridor grid
        grid = []
        # sample every ~15 miles along route
        coarse = sample_checkpoints(latlon, 15)
        for (la, lo, d) in coarse:
            grid.append((la, lo))
            # lateral offsets ~10mi perpendicular (approx)
            # compute bearing to next point for offset; simple east/west offset
        # add offsets by shifting lon/lat small amounts
        grid_full = list(grid)
        for (la, lo) in grid:
            # ~0.145 deg lat ~10mi; lon scale by cos
            off = 0.145
            grid_full.append((la + off, lo))
            grid_full.append((la - off, lo))
            grid_full.append((la, lo + off / max(math.cos(math.radians(la)), 0.1)))
            grid_full.append((la, lo - off / max(math.cos(math.radians(la)), 0.1)))
        grid_full = list(set((round(a,4), round(b,4)) for (a,b) in grid_full))
        grid_full = [(a,b) for (a,b) in grid_full]
        all_coords_set.update(checkpoints and [(cp[0], cp[1]) for cp in checkpoints] or [])
        all_coords_set.update(grid_full)
        route_data.append({"route": rt, "checkpoints_raw": checkpoints, "grid": grid_full})

    weather_map = _fetch_weather(list(all_coords_set))

    result_routes = []
    for rd in route_data:
        rt = rd["route"]
        latlon = rt["coords_latlon"]
        total_m = rt["distance_m"] / 1609.34
        total_s = rt["duration_s"]
        checkpoints_out = []
        # segment distances
        cp_list = rd["checkpoints_raw"]
        seg_dists = []
        for i in range(len(cp_list)):
            if i + 1 < len(cp_list):
                seg_dists.append(haversine_miles(cp_list[i][0], cp_list[i][1], cp_list[i+1][0], cp_list[i+1][1]))
            else:
                seg_dists.append(0.0)

        severe_miles = 0.0
        high_miles = 0.0
        no_travel_miles = 0.0
        risk_weighted_sum = 0.0
        risk_weight_total = 0.0

        for i, (la, lo, d) in enumerate(cp_list):
            frac = 0.0 if total_m == 0 else (d / total_m)
            eta = departure + timedelta(seconds=total_s * frac)
            w = weather_map.get((round(la,4), round(lo,4))) or weather_map.get((la, lo))
            # find weather key (coords may not exactly match due to rounding)
            if w is None:
                # try nearest key
                for k, v in weather_map.items():
                    if abs(k[0]-la) < 1e-3 and abs(k[1]-lo) < 1e-3:
                        w = v
                        break
            if w is None:
                w = {"times": [], "wind": [], "rain": [], "snow": []}
            idx = _nearest_index(w["times"], eta)
            level, wind_v, rain_v, snow_v, comps = _score_at(w, idx, load_lb)
            seg = seg_dists[i]
            if level == RiskLevel.SEVERE:
                severe_miles += seg
            elif level == RiskLevel.HIGH:
                high_miles += seg
            if level == RiskLevel.NO_TRAVEL:
                no_travel_miles += seg
            risk_weighted_sum += seg * int(level)
            risk_weight_total += seg
            checkpoints_out.append({
                "lat": la, "lon": lo,
                "dist_mi": round(d, 2),
                "eta": eta.isoformat(),
                "wind_mph": round(wind_v, 1),
                "rain_in_hr": round(rain_v, 3),
                "snow_in_hr": round(snow_v, 3),
                "risk": level.name,
                "risk_score": int(level),
                "risk_label": str(level.name).replace("_", " ").title(),
                "components": comps,
                "segment_mi": round(seg, 2),
            })

        avg_risk = (risk_weighted_sum / risk_weight_total) if risk_weight_total > 0 else 0.0
        has_no_travel = any(c["risk"] == "NO_TRAVEL" for c in checkpoints_out)

        # heatmap frames for this route's corridor
        frames = []
        grid = rd["grid"]
        # ensure weather for grid coords
        grid_weather = {}
        for (la, lo) in grid:
            key = (round(la,4), round(lo,4))
            w = weather_map.get(key)
            if w is None:
                for k, v in weather_map.items():
                    if abs(k[0]-la) < 1e-3 and abs(k[1]-lo) < 1e-3:
                        w = v
                        break
            grid_weather[(la, lo)] = w or {"times": [], "wind": [], "rain": [], "snow": []}

        for h in range(0, 49):
            target_time = departure + timedelta(hours=h)
            pts = []
            for (la, lo) in grid:
                w = grid_weather[(la, lo)]
                idx = _nearest_index(w["times"], target_time)
                level, *_ = _score_at(w, idx, load_lb) if False else (None, 0, 0, 0, {})
                if idx is None:
                    score = 0
                else:
                    ww = w["wind"][idx] or 0.0
                    rr = w["rain"][idx] or 0.0
                    ss = (w["snow"][idx] or 0.0) / 2.54
                    lvl, _ = classify(ww, rr, ss, load_lb)
                    score = int(lvl)
                pts.append([round(lo, 5), round(la, 5), score])
            frames.append(pts)

        result_routes.append({
            "id": rt["id"],
            "geometry": rt["geometry"],
            "distance_mi": round(total_m, 1),
            "duration_s": round(total_s, 0),
            "duration_min": round(total_s / 60, 1),
            "eta": (departure + timedelta(seconds=total_s)).isoformat(),
            "checkpoints": checkpoints_out,
            "severe_miles": round(severe_miles, 1),
            "high_miles": round(high_miles, 1),
            "no_travel_miles": round(no_travel_miles, 1),
            "avg_risk": round(avg_risk, 3),
            "has_no_travel": has_no_travel,
            "heatmap_frames": frames,
        })

    ranked = rank_routes(result_routes)
    # preserve geometry etc already in dicts
    payload = {
        "origin": origin,
        "destination": destination,
        "departure": departure.isoformat(),
        "load_lb": load_lb,
        "interval_mi": interval_mi,
        "routes": ranked,
        "recommended_id": ranked[0]["id"] if ranked else None,
    }
    cache.set(cache_key, payload, settings.CACHE_TTL_SECONDS)
    return JsonResponse(payload)
