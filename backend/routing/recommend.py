"""Route recommendation ordering."""

def rank_routes(routes):
    """routes: list of dicts with keys: has_no_travel, severe_miles, high_miles, avg_risk, duration_s, id"""
    def key(r):
        return (
            1 if r.get("has_no_travel") else 0,
            r.get("severe_miles", float("inf")),
            r.get("high_miles", float("inf")),
            r.get("avg_risk", float("inf")),
            r.get("duration_s", float("inf")),
            r.get("id", ""),
        )
    ordered = sorted(routes, key=key)
    if ordered:
        ordered[0]["recommended"] = True
        ordered[0]["recommendation_reason"] = (
            f"Lowest severe miles ({ordered[0].get('severe_miles',0):.1f} mi), "
            f"{ordered[0].get('duration_s',0)/60:.0f} min travel time"
        )
    for r in ordered[1:]:
        r["recommended"] = False
        r["recommendation_reason"] = ""
    return ordered
