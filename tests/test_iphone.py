"""The iPhone app (ios/), as far as it can be checked without a Mac: the site's files get the right types (App.swift), the
project names only what is there, and the icon is one Apple takes. .github/workflows/ios.yml builds and starts it.

Run:  python tests/test_iphone.py
"""
from __future__ import annotations

import json
import plistlib
import re
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IOS = ROOT / "ios"
APP = IOS / "LimitedOvers"
CODE = (APP / "App.swift").read_text(encoding="utf-8")
PROJECT = (IOS / "LimitedOvers.xcodeproj" / "project.pbxproj").read_text(encoding="utf-8")


def test_the_files_types():
    types = dict(re.findall(r'"(\w+)": "(\w+/[^"]+)"', CODE))
    there = {p.suffix[1:] for p in (ROOT / "webui").rglob("*") if p.suffix and p.is_file()} | {"wasm"}
    assert there - set(types) <= {"bin", "hdr"}, f"give these a type in App.swift: {there - set(types)}"
    assert types["wasm"] == "application/wasm"
    java = (ROOT / "android/app/src/main/java/app/limitedovers/cricket/Site.java").read_text(encoding="utf-8")
    android = dict(re.findall(r'Map\.entry\("(\w+)", "([^"]+)"\)', java))
    assert android == {k: v.split(";")[0] for k, v in types.items()}, "not the same as in the Android app"


def test_the_project():
    ids = re.findall(r"^\t\t(\w{24}) = \{isa", PROJECT, re.M)
    assert len(ids) == len(set(ids)) and set(re.findall(r"\b[0-9A-F]{24}\b", PROJECT)) == set(ids)
    assert PROJECT.count("{") == PROJECT.count("}") and PROJECT.count("(") == PROJECT.count(")")
    for name in re.findall(r'path = ([\w.]+); sourceTree = "<group>"; *}', PROJECT):
        assert (APP / name).exists() or (IOS / name).exists(), name
    assert "path = ../dist/web; sourceTree = SOURCE_ROOT" in PROJECT, "the app takes the site as it is"
    package = re.search(r"namespace = '([^']+)'", (ROOT / "android/app/build.gradle").read_text(encoding="utf-8")).group(1)
    assert PROJECT.count(f"PRODUCT_BUNDLE_IDENTIFIER = {package};") == 2
    assert package in (ROOT / ".github/workflows/ios.yml").read_text(encoding="utf-8")


def test_the_details():
    info = plistlib.loads((APP / "Info.plist").read_bytes())
    asked = [k for k in info if k.endswith("UsageDescription")]
    assert not asked and "NSAppTransportSecurity" not in info, "the app asks for nothing, and works without a network"
    colours = {p.stem for p in (APP / "Assets.xcassets").glob("*.colorset")}
    assert info["UILaunchScreen"]["UIColorName"] in colours and set(re.findall(r'UIColor\(named: "(\w+)"', CODE)) <= colours
    icons = APP / "Assets.xcassets" / "AppIcon.appiconset"
    for i in json.loads((icons / "Contents.json").read_text(encoding="utf-8"))["images"]:
        w, h, _, colour = struct.unpack(">IIBB", (icons / i["filename"]).read_bytes()[16:26])
        assert (w, h, colour) == (1024, 1024, 2), "Apple refuses an icon with transparency"


def main() -> None:
    for name, f in sorted(globals().items()):
        if name.startswith("test_") and callable(f):
            f()
            print("ok  ", name)


if __name__ == "__main__":
    main()
