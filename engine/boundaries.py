"""Representative rope positions, metres from mid-pitch, most of them estimates from published ground guides."""
from __future__ import annotations

from dataclasses import replace
from functools import lru_cache
from math import sqrt

from .ballmodel import winning_delivery
from .ballphys import CENTRE_Z, ROPE, Oval, STANDARD
from .conditions import venue_key

# Left, right and straight. Keep aliases together, including historical scorecard names.
PROFILES = {
    venue_key(alias): dims
    for names, dims in [
        ("Adelaide Oval", (63, 63, 82)),
        ("Melbourne Cricket Ground", (75, 75, 65)),
        ("Sydney Cricket Ground", (68, 68, 77.5)),
        ("Hagley Oval", (66, 66, 70)),
        ("Basin Reserve", (65, 65, 68)),
        ("Lord's|Lord's Cricket Ground", (63, 63, 72)),
        ("Newlands|Newlands Cricket Ground", (65, 65, 72)),
        ("Galle International Stadium", (65, 65, 72)),
        ("Himachal Pradesh Cricket Association Stadium|HPCA Stadium", (63, 65, 72)),
        ("Narendra Modi Stadium", (61, 67, 73)),
        ("Dubai International Cricket Stadium|Dubai International Stadium", (62, 74, 82)),
        ("Warner Park|Warner Park Sporting Complex", (58, 58, 63)),
        ("Shere Bangla National Stadium|Sher e Bangla National Stadium", (65, 65, 70)),
        ("National Stadium|National Bank Cricket Arena", (66, 66, 72)),
        ("Rajiv Gandhi International Stadium|Rajiv Gandhi International Cricket Stadium", (68, 68, 74)),
        ("M Chinnaswamy Stadium", (61, 61, 68)),
        ("Grange Cricket Club Ground|The Grange Club", (60, 60, 63)),
        ("The Oval|Kennington Oval", (68, 68, 76)),
        ("Moosa Cricket Stadium", (67, 67, 72)),
        ("Bay Oval", (65, 65, 71)),
        ("Seddon Park", (62, 62, 67)),
        ("University Oval", (60, 60, 70)),
        ("Saxton Oval", (62, 62, 66)),
        ("John Davies Oval|Queenstown Events Centre", (62, 62, 66)),
        ("Eden Gardens", (67, 67, 71)),
        ("Rawalpindi Cricket Stadium", (64, 64, 70)),
        ("Al Amerat Cricket Ground Oman Cricket (Ministry Turf 1)", (62, 62, 67)),
        ("Sabina Park", (63, 63, 68)),
        ("Grand Prairie Stadium", (62, 62, 68)),
        ("Queens Sports Club", (65, 65, 70)),
        ("Tribhuvan University International Cricket Ground", (63, 63, 68)),
        ("The Village|Malahide Cricket Club Ground", (62, 62, 68)),
        ("Wankhede Stadium", (65, 65, 70)),
        ("Kabul International Cricket Stadium", (62, 62, 66)),
        ("Harare Sports Club", (66, 66, 71)),
        ("Gaddafi Stadium", (68, 68, 73)),
        ("R Premadasa Stadium", (67, 67, 73)),
        ("Kensington Oval", (66, 66, 70)),
        ("Providence Stadium|Guyana National Stadium", (66, 66, 73)),
        ("Sheikh Zayed Stadium|Zayed Cricket Stadium", (70, 70, 75)),
        ("Bayuemas Oval", (78, 78, 73)),
        ("Wanderers Cricket Ground", (60, 60, 64)),
        ("SuperSport Park", (66, 66, 72)),
        ("Maharashtra Cricket Association Stadium", (67, 67, 73)),
        ("Amini Park", (68, 68, 81)),
        ("Gahanga International Cricket Stadium|Gahanga International Cricket Stadium Rwanda", (62, 62, 66)),
        ("Sano International Cricket Ground", (67, 67, 66)),
        ("Maple Leaf North-West Ground|Maple Leaf Cricket Club", (60, 60, 64)),
        ("Gymkhana Club Ground|Nairobi Gymkhana Club", (62, 62, 66)),
        ("West End Park International Cricket Stadium", (68, 68, 72)),
        ("Mission Road Ground", (66, 66, 57)),
        ("Terdthai Cricket Ground", (76, 76, 75)),
        ("Sharjah Cricket Stadium|Sharjah Cricket Association Stadium", (60, 60, 66)),
        ("Edgbaston", (63, 63, 70)),
        ("Trent Bridge", (62, 62, 69)),
        ("Headingley", (64, 64, 68)),
        ("The Gabba|Brisbane Cricket Ground", (69, 69, 76)),
        ("Perth Stadium|Optus Stadium", (65, 65, 78)),
        ("Bellerive Oval", (62, 62, 75)),
        ("Eden Park", (65, 65, 55)),
        ("MA Chidambaram Stadium|M A Chidambaram Stadium", (67, 67, 73)),
        ("Arun Jaitley Stadium|Feroz Shah Kotla", (62, 62, 68)),
        ("Wanderers Stadium|The Wanderers Stadium|New Wanderers Stadium", (64, 64, 70)),
        ("Kingsmead", (64, 64, 70)),
        ("Pallekele International Cricket Stadium", (66, 66, 74)),
        ("Sophia Gardens", (71, 71, 62)),
        ("Zahur Ahmed Chowdhury Stadium", (64, 64, 69)),
        ("The Rose Bowl|The Ageas Bowl|Utilita Bowl", (68, 68, 75)),
        ("Sylhet International Cricket Stadium", (65, 65, 70)),
        ("Old Trafford|Emirates Old Trafford", (65, 65, 73)),
        ("Grace Road", (70, 70, 72)),
        ("Docklands Stadium|Marvel Stadium|Etihad Stadium|Telstra Dome", (62, 62, 75)),
        ("The Cooper Associates County Ground|The County Ground Taunton", (61, 61, 63)),
        ("St Lawrence Ground", (62, 62, 66)),
        ("Daren Sammy National Cricket Stadium|Beausejour Stadium", (66, 66, 72)),
        ("Brian Lara Stadium|Brian Lara Cricket Academy", (68, 68, 73)),
        ("Holkar Cricket Stadium", (59, 59, 68)),
        ("Saurashtra Cricket Association Stadium|Niranjan Shah Stadium", (66, 66, 71)),
        ("Punjab Cricket Association IS Bindra Stadium|Punjab Cricket Association Stadium", (70, 70, 75)),
        ("Mahinda Rajapaksa International Cricket Stadium", (72, 72, 76)),
        ("Central Broward Regional Park Stadium Turf Ground|Central Broward Park", (63, 63, 69)),
        ("Barabati Stadium", (65, 65, 70)),
        ("Sydney Showground Stadium|ENGIE Stadium", (62, 62, 70)),
        ("Sir Vivian Richards Stadium", (68, 68, 73)),
        ("JSCA International Stadium Complex", (68, 68, 73)),
        ("Multan Cricket Stadium", (68, 68, 74)),
        ("Buffalo Park", (64, 64, 68)),
        ("McLean Park", (60, 60, 73)),
        ("Wellington Regional Stadium|Sky Stadium|Westpac Stadium", (63, 63, 65)),
        ("Rangiri Dambulla International Stadium", (68, 68, 74)),
        ("Windsor Park", (65, 65, 70)),
        ("Arnos Vale Ground", (62, 62, 68)),
        ("Coolidge Cricket Ground", (62, 62, 66)),
        ("National Cricket Stadium", (64, 64, 70)),
        ("Queen's Park Oval", (67, 67, 74)),
        ("ICC Academy|ICC Academy Ground", (62, 62, 68)),
        ("Riverside Ground|Riverside Stadium", (66, 66, 71)),
        ("Sawai Mansingh Stadium", (68, 68, 68)),
        ("Bharat Ratna Shri Atal Bihari Vajpayee Ekana Cricket Stadium|Ekana Cricket Stadium", (76, 76, 75)),
    ]
    for alias in names.split("|")
}


@lru_cache(maxsize=1024)
def oval(venue: str | None) -> Oval | None:
    dims = PROFILES.get(venue_key(venue))
    return Oval(*dims) if dims else None


CONTACT = (0, 0, -1.05)


@lru_cache(maxsize=256)
def delta_bounds(field):
    # Enclose the offset ellipse in concentric circles. The longest
    # difference between two such ray lengths occurs on the square ray.
    offset = abs(field.cx)
    lo = min(field.rx, field.rz) - offset
    hi = max(field.rx, field.rz) + offset
    z = CONTACT[2] - CENTRE_Z
    ref = sqrt(ROPE**2 - z*z)
    return min(lo-ROPE, sqrt(lo*lo-z*z)-ref) - .00001, max(hi-ROPE, sqrt(hi*hi-z*z)-ref) + .00001


def distance_change(field, angle, hand):
    """Extra metres along the shot ray compared to the neutral scoring model."""
    return round(field.to_rope(CONTACT, angle, hand) - STANDARD.to_rope(CONTACT, angle, hand), 5)


def limits(o, loft, protected):
    """Return a signed reach beyond the reference rope and the two possible scores.

    The fitted model supplies a scoring band, not tracking data. Interpolate
    inside the band using its uniform draw. A just-cleared six may be caught
    on a larger ground, or bounce for four. Protect no-balls and free hits.
    """
    u = o.fraction
    if o.bat_runs == 6:
        # Partition the draw, keeping carry independent of a catching chance.
        chance, carry = divmod(u * 8, 1)
        return 36 * carry, 6, -1 if chance == 0 and not protected else 4
    if o.bat_runs == 4:
        if loft and u < .45:
            return -18 * (u / .45), 6, 4
        return 48 * ((u - .45) / .55 if loft else u), 4, 2
    return -(32 if o.bat_runs == 3 else 60) * u, 4, o.bat_runs


def settle(inn, o, shot, bowled, preview=None):
    """Resolve a live ball before the winning-run cap. A preview has no
    angle yet, so retain both outcomes only when direction can matter."""
    def finish(result):
        return winning_delivery(result, inn.target - inn.runs) if inn.target is not None else result

    if o.wicket or o.bat_runs not in (2, 3, 4, 6) or not (shot or bowled):
        return finish(o)
    if shot and (shot.get("contact") != "middle" or shot["intent"] not in ("ground", "loft")):
        return finish(o)
    field = oval(inn.m.venue)
    if not field:
        return finish(o)
    if shot:
        angle, loft = shot.get("angle"), shot["intent"] == "loft"
        if angle is None and preview is None:
            return finish(o)
    else:
        # When the user bowls, place short balls squarer and fuller ones
        # straighter. Use separate digits of the same uniform draw for range.
        sector, fraction = divmod(o.fraction * 100, 1)
        spread = 95 if bowled["y"] >= 7 else 52
        angle = round((sector - 49.5) * spread / 50 + 36 * bowled["line"], 1)
        o = replace(o, direction=angle, fraction=fraction)
        loft = o.bat_runs == 6
    limit, near, far = limits(o, loft, inn.free_hit or o.extra == "nb")

    def score(r):
        if r == o.bat_runs:
            return finish(o)
        if r < 0:
            return finish(replace(o, bat_runs=0, ran=0, wicket="caught_fielder"))
        return finish(replace(o, bat_runs=r, ran=r if r < 4 else 0))

    if preview is not None:
        low, high = delta_bounds(field)
        if limit < low:
            return score(far)
        if limit >= high:
            return score(near)
        preview.append((limit, score(near), score(far)))
        return finish(o)
    hand = -1 if inn.striker.p.bat_hand == "left" else 1
    return score(near if distance_change(field, angle, hand) <= limit else far)
