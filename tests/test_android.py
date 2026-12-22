"""The Android app (android/), as far as it can be checked without Android's tools: the site's files get the right names
and types (Site.java, run with the JDK), the app's XML is sound, asks for no network, and all it names is there.

Run:  python tests/test_android.py
"""
from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "android" / "app" / "src" / "main"
JAVA = APP / "java" / "app" / "limitedovers" / "cricket"
A = "{http://schemas.android.com/apk/res/android}"

CHECK = """package app.limitedovers.cricket;
public class Check {
    static void is(Object a, Object b) { if (!java.util.Objects.equals(a, b)) throw new AssertionError(a + " is not " + b); }
    public static void main(String[] files) {
        is(Site.asset("/"), "index.html");
        is(Site.asset("/ui/offline/worker.js"), "ui/offline/worker.js");
        is(Site.asset("/data/../secret"), null);
        is(Site.asset(null), null);
        is(Site.type("cricket.wasm"), "application/wasm");
        is(Site.type("index.html"), "text/html");
        is(Site.chrome("Mozilla/5.0 (Linux; Android 16; Pixel 7; wv) Version/4.0 Chrome/143.0.7499.34 Mobile Safari/537.36"), 143);
        is(Site.chrome("something else"), 0);
        for (String f : files) System.out.println(f + " " + Site.type(f));
    }
}
"""


def test_the_files_types():
    if not shutil.which("javac"):
        print("skipped: needs a JDK")
        return
    names = sorted({f"x{p.suffix}" for p in (ROOT / "webui").rglob("*") if p.suffix and p.is_file()})
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "Check.java").write_text(CHECK, encoding="utf-8")
        subprocess.run(["javac", "-encoding", "UTF-8", "-d", d, str(JAVA / "Site.java"), str(Path(d) / "Check.java")], check=True)
        out = subprocess.run(["java", "-cp", d, "app.limitedovers.cricket.Check", *names], check=True, capture_output=True,
                             text=True).stdout
    plain = {line.split()[0] for line in out.splitlines() if line.endswith("application/octet-stream")}
    assert plain <= {"x.bin", "x.hdr"}, f"give these a type in Site.java: {plain}"


def test_the_xml():
    for p in APP.rglob("*.xml"):
        ET.parse(p)
    manifest = ET.parse(APP / "AndroidManifest.xml").getroot()
    asked = {e.get(A + "name") for e in manifest.iter("uses-permission")}
    assert asked == {"android.permission.VIBRATE"}, "the app works without a network, and says so in the store"
    values = ET.parse(APP / "res" / "values" / "values.xml").getroot()
    there = {("style" if e.tag == "style" else e.tag, e.get("name")) for e in values}
    there |= {(p.parent.name.split("-")[0], p.stem) for p in (APP / "res").rglob("*.xml")}
    text = "".join(p.read_text(encoding="utf-8") for p in APP.rglob("*.xml"))
    java = "".join(p.read_text(encoding="utf-8") for p in JAVA.glob("*.java"))
    used = set(re.findall(r'"@(\w+)/(\w+)"|>@(\w+)/(\w+)<', text))
    used = {(a or c, b or e) for a, b, c, e in used} | set(re.findall(r"(?<!android\.)\bR\.(\w+)\.(\w+)", java))
    assert used and used <= there, f"named but not there: {used - there}"


def test_one_name_for_the_app():
    """The page asks for its address by name, and the package is the same everywhere."""
    host = re.search(r'HOST = "([^"]+)"', (JAVA / "Site.java").read_text(encoding="utf-8")).group(1)
    assert f"'{host}'" in (ROOT / "webui" / "offline" / "page.js").read_text(encoding="utf-8")
    gradle = (ROOT / "android" / "app" / "build.gradle").read_text(encoding="utf-8")
    package = re.search(r"namespace = '([^']+)'", gradle).group(1)
    assert all(f"package {package};" in p.read_text(encoding="utf-8") for p in JAVA.glob("*.java"))
    assert "window.appBack" in (ROOT / "webui" / "offline" / "page.js").read_text(encoding="utf-8")


def main() -> None:
    for name, f in sorted(globals().items()):
        if name.startswith("test_") and callable(f):
            f()
            print("ok  ", name)


if __name__ == "__main__":
    main()
