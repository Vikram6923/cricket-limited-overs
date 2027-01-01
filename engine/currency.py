"""Money in a career as one player, in the currency of his country. The career counts in lakh of Indian rupees (fees, staff, the
IPL's prices); only what is shown is changed. The rates are round middles of the mid-2020s and do not move (ASSUMED). Pakistan and
Bangladesh count in lakh and crore as India does. West Indies cricket is paid in US dollars."""
from __future__ import annotations

# nation -> (sign, Indian rupees to one of it, counted in lakh and crore?)
CURRENCY = {"India": ("₹", 1.0, True), "Australia": ("A$", 57.0, False), "England": ("£", 112.0, False), "New Zealand": ("NZ$", 51.0, False),
            "South Africa": ("R", 4.8, False), "Pakistan": ("PKR ", 0.31, True), "Sri Lanka": ("LKR ", 0.29, False),
            "Bangladesh": ("Tk ", 0.72, True), "West Indies": ("US$", 87.0, False)}


def cash(lakh: float, nation: str = "India") -> str:
    """"₹25 lakh", "A$43,900", "£1.34 million". The page does the same (pcCash in webui/playercareer.js)."""
    sign, rate, indian = CURRENCY.get(nation, CURRENCY["India"])
    v = lakh * 1e5 / rate
    if indian and v >= 1e7:
        return f"{sign}{v / 1e7:.2f} crore"
    if indian and v >= 1e5:
        return f"{sign}{_three(v / 1e5):g} lakh"
    if not indian and v >= 1e6:
        return f"{sign}{v / 1e6:.2f} million"
    return f"{sign}{_three(v):,.0f}"


def _three(v: float) -> float:
    """Three figures are enough."""
    if v <= 0:
        return 0.0
    k = 10 ** max(0, len(str(int(v))) - 3)
    return int(v / k + 0.5) * k if v >= 100 else int(v * 10 + 0.5) / 10 if v >= 10 else int(v * 100 + 0.5) / 100


def spec(nation: str) -> dict:
    sign, rate, indian = CURRENCY.get(nation, CURRENCY["India"])
    return {"sign": sign, "rate": rate, "indian": indian}
