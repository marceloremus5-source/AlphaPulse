"""The website image (Dockerfile) copies a fixed list of files. Every module the server imports and every script the
page loads must be on that list, or the website fails to start or shows a broken page; personal files must not be.
Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER_ONLY = {"broker.js", "portfolio.js"}     # the personal app's brokerage and portfolio, which the website never serves


def read(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as f:
        return f.read()


def image_files():
    files = set()
    for line in read("Dockerfile").splitlines():
        if line.startswith("COPY "):
            files.update(line.split()[1:-1])
    return files


def local_imports(name, seen=None):
    """The project's own modules that a file imports, the ones they import, and so on."""
    seen = set() if seen is None else seen
    for mod in re.findall(r"^(?:import|from) (\w+)", read(name), re.M):
        f = mod + ".py"
        if f not in seen and os.path.exists(os.path.join(ROOT, f)):
            seen.add(f)
            local_imports(f, seen)
    return seen


class WebsiteImage(unittest.TestCase):
    def test_every_module_the_server_imports_is_copied(self):
        mods = local_imports("server.py")
        self.assertIn("world.py", mods)
        missing = mods - image_files()
        self.assertFalse(missing, "add to the Dockerfile's COPY line: " + " ".join(sorted(missing)))

    def test_every_script_the_page_loads_is_copied(self):
        page = read("index.html")
        scripts = set(re.findall(r'<script src="([\w.-]+\.js)"', page)) | set(re.findall(r"\.src = '([\w.-]+\.js)'", page))
        self.assertLessEqual({"paper.js", "guide.js", "world.js"}, scripts)
        missing = scripts - OWNER_ONLY - image_files()
        self.assertFalse(missing, "add to the Dockerfile's COPY line: " + " ".join(sorted(missing)))

    def test_personal_files_stay_out(self):
        self.assertFalse(image_files() & {"broker_keys.json", "watchlist.json", "alerts.json", "outlook_log.json",
                                          "recurring.json", "broker_state.json", "broker_log.jsonl"})


if __name__ == "__main__":
    unittest.main()
