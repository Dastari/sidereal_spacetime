"""Create or align the local Blender MCP + Pillow art tooling virtual environment."""
import argparse
from pathlib import Path
import re
import subprocess
import venv

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_TARGET = ROOT / '.tools/art'
DEFAULT_LOCK = ROOT / 'assets/art_requirements.lock'
ART_REQUIREMENTS = ROOT / 'scripts/art_library/requirements.txt'
BLENDER_MCP_SOURCE = (
    'blender-mcp @ https://github.com/ahujasid/blender-mcp/archive/'
    'c5f35d9cc54451d785ac4c00c48bf9e98a2e8db9.zip'
    '#sha256=adc0097c88e6207d87ff203b9494653d163deec7f8926e50bd652fd9f667dd01'
)


def normalize_name(name: str) -> str:
    return re.sub(r'[-_.]+', '-', name.strip()).lower()


def parse_pinned_requirements(path: Path) -> dict[str, str]:
    pins: dict[str, str] = {}
    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if '==' in line:
            name, version = line.split('==', 1)
            pins[normalize_name(name)] = version.strip()
    return pins


def verify_lock_consistency(lock: Path, art_requirements: Path) -> None:
    lock_pins = parse_pinned_requirements(lock)
    art_pins = parse_pinned_requirements(art_requirements)
    mismatches = []
    for name, expected in sorted(art_pins.items()):
        actual = lock_pins.get(name)
        if actual != expected:
            mismatches.append(f'{name}: lock={actual!r}, art_requirements={expected!r}')
    if mismatches:
        raise ValueError(
            f'{lock} is out of sync with {art_requirements}: ' + '; '.join(mismatches)
        )


def build_install_args(lock: Path, art_requirements: Path) -> list[str]:
    if not art_requirements.is_file():
        raise FileNotFoundError(f'Missing art requirements file: {art_requirements}')
    if lock.exists():
        verify_lock_consistency(lock, art_requirements)
        return ['-r', str(lock), '-r', str(art_requirements)]
    return [BLENDER_MCP_SOURCE, '-r', str(art_requirements)]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Provision or align the Sidereal art Python venv.')
    parser.add_argument('--target', type=Path, default=DEFAULT_TARGET, help='Target virtualenv path.')
    parser.add_argument('--lock', type=Path, default=DEFAULT_LOCK, help='Art tooling lockfile path.')
    parser.add_argument(
        '--art-requirements',
        type=Path,
        default=ART_REQUIREMENTS,
        help='Art library requirements file (e.g. Pillow pin).',
    )
    parser.add_argument(
        '--write-lock',
        action='store_true',
        help='Write pip freeze back to the lockfile after installation.',
    )
    args = parser.parse_args(argv)

    lock_existed = args.lock.exists()
    install_args = build_install_args(args.lock, args.art_requirements)
    venv.EnvBuilder(with_pip=True).create(args.target)
    python = args.target / 'bin/python'
    subprocess.run(
        [str(python), '-m', 'pip', 'install', '--disable-pip-version-check', *install_args],
        check=True,
    )
    subprocess.run([str(python), '-m', 'pip', 'check'], check=True)
    if args.write_lock or not lock_existed:
        frozen = subprocess.check_output([str(python), '-m', 'pip', 'freeze'], text=True)
        args.lock.write_text(frozen, encoding='utf-8')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
