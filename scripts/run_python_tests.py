"""Run standard, Pillow-art and declared native-geometry Python test environments."""
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
art_python = ROOT / ".tools/art/bin/python"
interpreter = str(art_python) if art_python.is_file() else sys.executable
geometry_python = ROOT / ".runtime/construction-enclosure-python/bin/python"
if not geometry_python.is_file():
    raise SystemExit("Native geometry tests require their declared environment. Run: python3 -m venv .runtime/construction-enclosure-python && .runtime/construction-enclosure-python/bin/python -m pip install -r scripts/geometry_tests/requirements.txt")
# The numeric/CSG evidence is versioned. A different installed version is a new
# qualification, not a reason to silently skip tests or accept stale artifacts.
subprocess.run([str(geometry_python), "-c", "from importlib.metadata import version; from pathlib import Path; pins=[line.split('==') for line in Path('scripts/geometry_tests/requirements.txt').read_text().splitlines() if line and not line.startswith('#')]; assert all(version(name)==expected for name,expected in pins), 'Native geometry dependency versions differ from declared qualification environment'"], cwd=ROOT, check=True)

# The suites share nothing, so they run side by side. Each one's output is shown whole.
running = []
for python, folder in ((sys.executable, "scripts"), (interpreter, "scripts/art_library"), (str(geometry_python), "scripts/geometry_tests")):
    output = tempfile.TemporaryFile()
    running.append((folder, output, subprocess.Popen([python, "-m", "unittest", "discover", "-s", folder, "-p", "test_*.py"], cwd=ROOT, stdout=output, stderr=subprocess.STDOUT)))
failed = []
for folder, output, process in running:
    if process.wait() != 0:
        failed.append(folder)
    output.seek(0)
    print(f"== {folder}", flush=True)
    sys.stdout.buffer.write(output.read())
    sys.stdout.flush()
if failed:
    raise SystemExit("Python tests failed in: " + ", ".join(failed))
