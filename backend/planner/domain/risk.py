"""Weather risk rules.

Thresholds from the brief:

    Condition  Low     Moderate    High        Severe      No Travel
    Wind       <25     25-34       35-44       45-54       >=55 mph
    Rain       <0.10   0.10-0.25   0.25-0.50   0.50-1.00   >1.00 in/hr
    Snow       <0.5    0.5-1.0     1.0-2.0     2.0-3.0     >3.0 in/hr

    Load rules (wind + load weight):
      >=55 mph                   -> No Travel for any load
      45-54 mph and >30,000 lb   -> No Travel
      35-44 mph and >40,000 lb   -> Severe

The table is written in whole mph, hundredths of an inch of rain and tenths
of an inch of snow, so forecast readings are rounded to that precision before
they are classified or shown (`round_reading`). The number a driver sees is
the number that was judged: a gust displayed as 45 mph is never treated as
44.6. Each band's lower bound is inclusive and it ends where the next band
starts (34 mph is Moderate, 35 mph is High; rain of exactly 0.25 in/hr is
High). The No Travel column is taken literally: wind is ">=", rain and snow
are ">".

A checkpoint's risk is the worst of its wind, rain and snow levels after the
load rules have been applied to wind.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from .models import RiskAssessment, RiskLevel, WeatherSample

LOW_RISK_REASON = "All conditions below advisory thresholds"

# Decimal places of a reading, matching how the table states each threshold.
WIND_DECIMALS = 0
RAIN_DECIMALS = 2
SNOW_DECIMALS = 1


def round_reading(value: float, decimals: int) -> float:
    """Rounds half up (Python's round() would send 44.5 to 44 but 45.5 to 46)."""
    scale = 10**decimals
    return math.floor(value * scale + 0.5) / scale


@dataclass(frozen=True)
class Scale:
    """Classifies one weather variable. `bounds` are where Moderate, High, Severe and No Travel begin."""

    bounds: tuple[float, float, float, float]
    no_travel_inclusive: bool

    def level(self, value: float) -> RiskLevel:
        moderate, high, severe, no_travel = self.bounds
        if value > no_travel or (self.no_travel_inclusive and value >= no_travel):
            return RiskLevel.NO_TRAVEL
        if value >= severe:
            return RiskLevel.SEVERE
        if value >= high:
            return RiskLevel.HIGH
        if value >= moderate:
            return RiskLevel.MODERATE
        return RiskLevel.LOW

    def score(self, value: float) -> float:
        """Continuous version of `level` for the heatmap: 2.5 is halfway through High."""
        level = self.level(value)
        if level is RiskLevel.NO_TRAVEL:
            return 4.0
        knots = (0.0, *self.bounds)
        low, high = knots[level], knots[level + 1]
        fraction = (max(value, 0.0) - low) / (high - low)
        return level + min(fraction, 0.999)


WIND = Scale(bounds=(25.0, 35.0, 45.0, 55.0), no_travel_inclusive=True)
RAIN = Scale(bounds=(0.10, 0.25, 0.50, 1.00), no_travel_inclusive=False)
SNOW = Scale(bounds=(0.5, 1.0, 2.0, 3.0), no_travel_inclusive=False)


@dataclass(frozen=True)
class LoadRule:
    """Escalates wind risk when the load is heavier than `load_over_lb`."""

    wind_from_mph: float
    wind_below_mph: float
    load_over_lb: float
    escalates_to: RiskLevel

    def applies(self, wind_mph: float, load_lb: float) -> bool:
        return self.wind_from_mph <= wind_mph < self.wind_below_mph and load_lb > self.load_over_lb


# ">=55 mph -> No Travel for any load" needs no entry: the wind scale already says so.
LOAD_RULES = (
    LoadRule(wind_from_mph=45.0, wind_below_mph=55.0, load_over_lb=30_000, escalates_to=RiskLevel.NO_TRAVEL),
    LoadRule(wind_from_mph=35.0, wind_below_mph=45.0, load_over_lb=40_000, escalates_to=RiskLevel.SEVERE),
)


def rule_wind_mph(sample: WeatherSample, basis: str = "gust") -> float:
    """The wind figure the rules are applied to.

    Gusts are what tip a high-sided trailer, and the brief's 55 mph No Travel
    line matches gust-based high-wind warnings, so gusts are the default.
    """
    if basis == "sustained":
        return sample.wind_mph
    return max(sample.wind_mph, sample.gust_mph)


def _matching_load_rule(wind_mph: float, load_lb: float) -> LoadRule | None:
    return next((rule for rule in LOAD_RULES if rule.applies(wind_mph, load_lb)), None)


def wind_level(wind_mph: float, load_lb: float) -> tuple[RiskLevel, LoadRule | None]:
    """Wind risk after load rules, plus the rule that raised it (if any)."""
    base = WIND.level(wind_mph)
    rule = _matching_load_rule(wind_mph, load_lb)
    if rule and rule.escalates_to > base:
        return rule.escalates_to, rule
    return base, None


def assess(sample: WeatherSample, load_lb: float, wind_basis: str = "gust") -> RiskAssessment:
    wind_mph = rule_wind_mph(sample, wind_basis)
    wind, load_rule = wind_level(wind_mph, load_lb)
    rain = RAIN.level(sample.rain_in_hr)
    snow = SNOW.level(sample.snow_in_hr)
    level = max(wind, rain, snow)

    if level is RiskLevel.LOW:
        reason = LOW_RISK_REASON
    else:
        wind_name = "Wind" if wind_basis == "sustained" else "Gusts"
        drivers = []
        if wind is level:
            text = f"{wind_name} {wind_mph:.0f} mph"
            if load_rule:
                text += f" with a load over {load_rule.load_over_lb:,.0f} lb"
            drivers.append(text)
        if rain is level:
            drivers.append(f"Rain {sample.rain_in_hr:.2f} in/hr")
        if snow is level:
            drivers.append(f"Snow {sample.snow_in_hr:.1f} in/hr")
        reason = " + ".join(drivers)

    return RiskAssessment(
        level=level,
        wind=wind,
        rain=rain,
        snow=snow,
        load_rule_applied=load_rule is not None,
        reason=reason,
    )


def wind_score(wind_mph: float, load_lb: float) -> float:
    """Continuous wind risk including load rules (for the heatmap)."""
    score = WIND.score(wind_mph)
    rule = _matching_load_rule(wind_mph, load_lb)
    if rule is None or rule.escalates_to <= WIND.level(wind_mph):
        return score
    if rule.escalates_to is RiskLevel.NO_TRAVEL:
        return 4.0
    progress = (wind_mph - rule.wind_from_mph) / (rule.wind_below_mph - rule.wind_from_mph)
    return rule.escalates_to + min(progress, 0.999)
