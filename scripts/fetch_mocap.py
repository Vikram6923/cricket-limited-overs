"""Download the free motion-capture clips used for fielding and running into data/raw/mocap/.

Every clip comes from the CMU Graphics Lab Motion Capture Database, in Bruce Hahne's BVH conversion
(mirrored at github.com/meshula/cmu-mocap). CMU allows research and commercial products and prohibits
direct resale of its data; the conversion adds no further terms. The game shows the credit below. The CMU copy inside
AMASS is NOT used: AMASS has its own non-commercial licence.

No suitable freely usable cricket bowling capture has been identified, and baseball and golf swings are left
out because the movements differ too much from cricket. The bowling actions come from a separate Unity Asset
Store pack that has to be added with the owner's own Unity account (see the README).

The list below is also the licence record: each clip's source, CMU's own description and what we use it for.
Files that already exist are not downloaded again unless --refresh is given.

    python scripts/fetch_mocap.py            # download whatever is missing
    python scripts/fetch_mocap.py --refresh  # download everything again
"""
from __future__ import annotations

import argparse
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "mocap" / "cmu"
BASE = "https://raw.githubusercontent.com/meshula/cmu-mocap/master/data"
LICENCE = "CMU Graphics Lab Motion Capture Database: free for research and commercial products, no direct resale"
CREDIT = ("The data used in this project was obtained from mocap.cs.cmu.edu. "
          "The database was created with funding from NSF EIA-0196217.")

# clip -> (CMU's description, what the game uses it for)
CLIPS: dict[str, tuple[str, str]] = {
    "124_01": ("Baseball pitch", "long return"),
    "124_12": ("Underhand toss", "short return"),
    "09_01": ("Run", "fielder controlled approach"),
    "91_14": ("DepressedWalk", "a batter who is out, walking off"),
    "142_08": ("Happy", "walking to a partner or a team-mate in the celebrations"),
    "79_69": ("very happy", "a batter's roar, the arms thrown up"),
    "141_16": ("Wave Hello", "the bat-raise arc for batting milestones"),
    "20_12": ("low-five, walk (subject A)", "first batter's glove touch"),
    "21_12": ("low-five, walk (subject B)", "partner's glove touch"),
    "19_10": ("quarrel - angry hand gestures (subject B)", "appeal and boundary frustration"),
    "18_10": ("quarrel - angry hand gestures (subject A)", "forward caught-behind appeal"),
    "20_11": ("high-five, walk (subject A)", "overhead lift for a five-wicket ball salute"),
    "80_43": ("happy", "short burst of applause for a five-wicket haul"),
    "127_03": ("Run", "fielder running"),
    "127_04": ("Walk to Run", "fielder setting off"),
    "127_05": ("Run to Quick Stop", "fielder stopping at the ball"),
    "127_06": ("Run", "fielder running"),
    "127_07": ("Run", "fielder running"),
    "127_08": ("Run", "fielder running"),
    "127_09": ("Run Right", "fielder running to the side"),
    "127_10": ("Run Right", "fielder running to the side"),
    "127_11": ("Run Left", "fielder running to the side"),
    "127_12": ("Run Left", "fielder running to the side"),
    "127_13": ("Run Side Step Left", "fielder side step"),
    "127_14": ("Run Side Step Right", "fielder side step"),
    "127_15": ("Run Turn Left", "fielder turning; batter turning for a second run"),
    "127_16": ("Run Turn Right", "fielder turning; batter turning for a second run"),
    "127_17": ("Run Stop Run", "batter turning at the crease"),
    "127_18": ("Run Stop Run", "batter turning at the crease"),
    "127_19": ("Run Quick Stop Run", "batter turning at the crease"),
    "143_03": ("Start to Run", "batter accelerating from a stationary stance"),
    "127_20": ("Run Quick Stop Run", "batter turning at the crease"),
    "127_21": ("Run Jump Stop Run", "fielder gathering"),
    "127_22": ("Run Jump Stop Run", "fielder gathering"),
    "127_23": ("Run Dive Over Roll Run", "fielder dive push-off before the roll"),
    "127_24": ("Run Dive Over Roll Run", "fielder diving stop"),
    "128_05": ("Run Stop Run", "batter turning at the crease"),
    "128_06": ("Run Stop Run", "batter turning at the crease"),
    "128_07": ("Run Stop Run", "batter turning at the crease"),
    "128_08": ("Run Stop Run", "batter turning at the crease"),
    "128_09": ("Run Roll Underneath", "lower-body descent for the boundary slide"),
    "128_10": ("Run Dive Over Roll Run", "fielder diving stop"),
    "128_11": ("Run Dive Over Roll Run", "fielder diving stop"),
    "140_01": ("Get Up Face Down", "getting up after a dive"),
    "140_02": ("Get Up Face Down", "getting up after a dive"),
    "140_03": ("Get Up Laying on Side", "getting up after a dive"),
    "140_04": ("Get Up Laying on Side", "getting up after a dive"),
    "140_08": ("Get Up From Ground Laying on Back", "getting up after a dive"),
    "140_09": ("Get Up From Ground Laying on Back", "getting up after a dive"),
    "33_01": ("football - throw, catch (subject A)", "fielder throwing in; catching"),
    "33_02": ("football - throw, catch, jump around (subject A)", "fielder throwing in; catching"),
    "34_01": ("football - throw, catch (subject B)", "fielder throwing in; catching"),
    "34_02": ("football - throw, catch, jump around (subject B)", "fielder throwing in; catching"),
    "111_33": ("Throwing", "fielder throwing in"),
    "113_24": ("Throw", "fielder throwing in"),
    "22_22": ("walk; B catches keys thrown by A (subject A)", "fielder catching"),
    "22_23": ("walk; A catches keys thrown by B (subject A)", "fielder catching"),
    "22_24": ("walk; B catches wallet thrown by A (subject A)", "fielder catching"),
    "22_25": ("walk; A catches wallet thrown by B (subject A)", "fielder catching"),
    "23_22": ("walk; B catches keys thrown by A (subject B)", "fielder catching"),
    "23_23": ("walk; A catches keys thrown by B (subject B)", "fielder catching"),
    "23_24": ("walk; B catches wallet thrown by A (subject B)", "fielder catching"),
    "23_25": ("walk; A catches wallet thrown by B (subject B)", "fielder catching"),
    "104_56": ("RunStop", "fielder stopping at the ball"),
    "104_57": ("RunStop", "fielder stopping at the ball"),
    "16_08": ("run/jog, sudden stop", "fielder stopping at the ball"),
    "16_57": ("run/jog, sudden stop", "fielder stopping at the ball"),
    "13_29": ("jumping jacks, side twists, bend over, squats", "wicket-keeper crouch (the squats)"),
}


def url(clip: str) -> str:
    return f"{BASE}/{int(clip.split('_')[0]):03d}/{clip}.bvh"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--refresh", action="store_true", help="download every clip again")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    got = 0
    for clip in CLIPS:
        path = OUT / f"{clip}.bvh"
        if path.exists() and not args.refresh:
            continue
        r = requests.get(url(clip), timeout=60)
        r.raise_for_status()
        if not r.content.startswith(b"HIERARCHY"):
            raise SystemExit(f"{clip}: not a BVH file")
        path.write_bytes(r.content)
        got += 1
    print(f"{len(CLIPS)} clips in {OUT} ({got} downloaded)")


if __name__ == "__main__":
    main()
