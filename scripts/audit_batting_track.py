"""Check a single bat track in Train Matricx COCO format, without source video."""
import argparse
import json
import math
import statistics
from pathlib import Path


def audit(data):
    frames = {im["id"]: im["video_frame"] for im in data["images"]}
    category, = data["categories"]
    names = category["keypoints"]
    lengths = {}
    toes = {}
    for row in data["annotations"]:
        frame = frames[row["image_id"]]
        if frame in lengths or row["category_id"] != category["id"]:
            raise ValueError("Expected one bat per frame")
        points = row["keypoints"]
        def point(name):
            i = 3 * names.index(name)
            x, y, visible = points[i:i+3]
            if visible != 2 or not all(map(math.isfinite, (x, y))):
                raise ValueError(f"Check {name} at frame {frame}")
            return x, y
        toes[frame] = point("bat-bottom")
        lengths[frame] = math.dist(point("handle-top"), toes[frame])
    order = sorted(lengths)
    if len(order) < 2:
        raise ValueError("At least two labelled frames required")
    gaps = [{"missing": [a+1, b-1], "toe_displacement_px": round(math.dist(toes[a], toes[b]), 1)}
            for a, b in zip(order, order[1:]) if b > a+1]
    return dict(labelled=len(order), source_range=[order[0], order[-1]],
                gaps_inclusive=gaps, shortest_frame=min(order, key=lengths.get),
                projected_length_px=[round(fn(lengths.values()), 1)
                                     for fn in (min, statistics.median, max)])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, nargs="?",
                        default=Path("data/raw/mocap/batting_study/annotations.coco.json"))
    print(json.dumps(audit(json.loads(parser.parse_args().file.read_bytes())), indent=2))
