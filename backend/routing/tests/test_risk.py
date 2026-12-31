import pytest
from routing.risk import classify, RiskLevel, wind_level, rain_level, snow_level, apply_load_rules

@pytest.mark.parametrize("w,exp", [(0, RiskLevel.LOW),(24.9, RiskLevel.LOW),(25, RiskLevel.MODERATE),(34.9, RiskLevel.MODERATE),(35, RiskLevel.HIGH),(44.9, RiskLevel.HIGH),(45, RiskLevel.SEVERE),(54.9, RiskLevel.SEVERE),(55, RiskLevel.NO_TRAVEL)])
def test_wind(w, exp):
    assert wind_level(w) == exp

@pytest.mark.parametrize("r,exp", [(0, RiskLevel.LOW),(0.09, RiskLevel.LOW),(0.1, RiskLevel.MODERATE),(0.24, RiskLevel.MODERATE),(0.25, RiskLevel.HIGH),(0.49, RiskLevel.HIGH),(0.5, RiskLevel.SEVERE),(1.0, RiskLevel.SEVERE),(1.01, RiskLevel.NO_TRAVEL)])
def test_rain(r, exp):
    assert rain_level(r) == exp

@pytest.mark.parametrize("s,exp", [(0, RiskLevel.LOW),(0.4, RiskLevel.LOW),(0.5, RiskLevel.MODERATE),(0.9, RiskLevel.MODERATE),(1.0, RiskLevel.HIGH),(1.9, RiskLevel.HIGH),(2.0, RiskLevel.SEVERE),(3.0, RiskLevel.SEVERE),(3.1, RiskLevel.NO_TRAVEL)])
def test_snow(s, exp):
    assert snow_level(s) == exp

def test_load_rules():
    # 30000 exactly not no-travel; >30000 is
    assert apply_load_rules(RiskLevel.SEVERE, 46, 30000) == RiskLevel.SEVERE
    assert apply_load_rules(RiskLevel.SEVERE, 46, 30001) == RiskLevel.NO_TRAVEL
    # 35-44 + >40000 -> severe
    assert apply_load_rules(RiskLevel.HIGH, 40, 40001) == RiskLevel.SEVERE
    assert apply_load_rules(RiskLevel.HIGH, 40, 40000) == RiskLevel.HIGH
    # >=55 always no travel
    assert apply_load_rules(RiskLevel.LOW, 55, 1000) == RiskLevel.NO_TRAVEL

def test_classify_combined():
    lvl, comps = classify(30, 0.3, 0.1, 20000)
    assert lvl == RiskLevel.HIGH
    assert comps["rain_level"] == "HIGH"
