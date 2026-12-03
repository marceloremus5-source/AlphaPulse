"""The page's JavaScript tests (tests/js), run in the JavaScript engine that ships with macOS (jsc).

The page's pure helpers (market calendar, New York time, feed status, chart change) are cut out of index.html
by their first and last lines, so the tests always run the code that ships; paper.js, guide.js and world.js are
run whole (World from a small saved snapshot, tests/js/world_fixture.json). Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import json
import os
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc"


def read(*path):
    with open(os.path.join(*path), encoding="utf-8") as f:
        return f.read()


def cut(src, start, end, include_end_line=False):
    """The text from the line that starts with `start` up to the line that starts with `end`."""
    i = src.index(start)
    j = src.index(end, i)
    if include_end_line:
        k = src.find("\n", j + len(end))
        j = len(src) if k < 0 else k + 1
    return src[i:j]


def page_core():
    src = read(ROOT, "index.html")
    return "\n".join([
        cut(src, "const RANGES = [", "const ivOf", include_end_line=True),
        cut(src, "const NY = 'America/New_York';", "/* ---------- data ---------- */"),
        cut(src, "function indicators(bars, warm){", "// Round price-axis steps"),
    ])


def run(parts):
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "test.js")
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n;\n".join(parts))
        r = subprocess.run([JSC, path], capture_output=True, text=True, timeout=120)
    return r.stdout + r.stderr


@unittest.skipUnless(os.path.exists(JSC), "needs macOS's JavaScriptCore (jsc)")
class PageJS(unittest.TestCase):
    def passed(self, out):
        fails = [line for line in out.splitlines() if line.startswith("FAIL")]
        self.assertFalse(fails, "\n".join(fails))
        self.assertRegex(out, r"done \d+ passed, 0 failed", out[-3000:])

    def test_calendar_time_and_chart_change(self):
        self.passed(run([read(HERE, "js", "harness.js"), "var S = {set: {}, ext: false};", page_core(),
                         read(HERE, "js", "page_core_test.js"), "done();"]))

    def test_paper_trading_rules(self):
        self.passed(run([read(HERE, "js", "harness.js"), read(HERE, "js", "fake_dom.js"), read(ROOT, "paper.js"),
                         read(HERE, "js", "paper_test.js"), "done();"]))

    def test_world_view(self):
        # world_test.js calls done() itself, once the loading tests' promises have settled.
        self.passed(run([read(HERE, "js", "harness.js"), read(HERE, "js", "fake_dom.js"),
                         "var FIXTURE = " + read(HERE, "js", "world_fixture.json") + ";", read(ROOT, "world.js"),
                         read(HERE, "js", "world_test.js")]))


@unittest.skipUnless(os.path.exists(JSC), "needs macOS's JavaScriptCore (jsc)")
class GuideIndex(unittest.TestCase):
    """index.html carries a small index of the tutorials (GUIDE_INDEX) so it can show the Learn list and the
    Guide buttons without loading guide.js. It must match the tutorials guide.js really has."""

    def test_index_matches_the_tutorials(self):
        src = read(ROOT, "guide.js")
        tuts = cut(src, "const st = ", "\n];", include_end_line=True)
        out = run(["var AP = {}, SNAP = null, $ = () => null, esc = s => s, store = {get(){ return null; }, set(){}};",
                   tuts, "print(JSON.stringify(ALL_GUIDES.map(g => [g.key, g.title, g.sec, g.tuts.map(t => t.title)])));"])
        real = json.loads(out.strip().splitlines()[-1])
        line = next(ln for ln in read(ROOT, "index.html").splitlines() if ln.startswith("const GUIDE_INDEX = "))
        index = json.loads(line[len("const GUIDE_INDEX = "):].rstrip().rstrip(";"))
        self.assertEqual(index, real)


if __name__ == "__main__":
    unittest.main()
