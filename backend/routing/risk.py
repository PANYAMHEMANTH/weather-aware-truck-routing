"""Pure, testable weather risk + load rules. No I/O."""

from enum import IntEnum
from typing import Tuple

class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

NAMES = {
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}

def wind_level(wind_mph: float) -> RiskLevel:
    if wind_mph >= 55:
        return RiskLevel.NO_TRAVEL
    if wind_mph >= 45:
        return RiskLevel.SEVERE
    if wind_mph >= 35:
        return RiskLevel.HIGH
    if wind_mph >= 25:
        return RiskLevel.MODERATE
    return RiskLevel.LOW

def rain_level(rain_in_hr: float) -> RiskLevel:
    if rain_in_hr > 1.00:
        return RiskLevel.NO_TRAVEL
    if rain_in_hr >= 0.50:
        return RiskLevel.SEVERE
    if rain_in_hr >= 0.25:
        return RiskLevel.HIGH
    if rain_in_hr >= 0.10:
        return RiskLevel.MODERATE
    return RiskLevel.LOW

def snow_level(snow_in_hr: float) -> RiskLevel:
    if snow_in_hr > 3.0:
        return RiskLevel.NO_TRAVEL
    if snow_in_hr >= 2.0:
        return RiskLevel.SEVERE
    if snow_in_hr >= 1.0:
        return RiskLevel.HIGH
    if snow_in_hr >= 0.5:
        return RiskLevel.MODERATE
    return RiskLevel.LOW

def apply_load_rules(base: RiskLevel, wind_mph: float, load_lb: float) -> RiskLevel:
    """Apply load-weight overrides. Strict > on load thresholds."""
    if wind_mph >= 55:
        return RiskLevel.NO_TRAVEL
    if 45 <= wind_mph < 55 and load_lb > 30000:
        return RiskLevel.NO_TRAVEL
    if 35 <= wind_mph < 45 and load_lb > 40000:
        return max(base, RiskLevel.SEVERE)
    return base

def classify(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lb: float) -> Tuple[RiskLevel, dict]:
    wl = wind_level(wind_mph)
    rl = rain_level(rain_in_hr)
    sl = snow_level(snow_in_hr)
    base = max(wl, rl, sl)
    final = apply_load_rules(base, wind_mph, load_lb)
    components = {
        "wind_level": wl.name,
        "rain_level": rl.name,
        "snow_level": sl.name,
    }
    return final, components

def level_name(level: RiskLevel) -> str:
    return NAMES[level]
