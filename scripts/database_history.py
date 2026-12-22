#!/usr/bin/env python3
"""Trim old SpacetimeDB history that no restart can need.

SpacetimeDB restarts from the newest snapshot plus the log written after it, but
never deletes older snapshots or log segments. This removes a segment only when
every transaction in it is older than the oldest snapshot kept. The newest
segment is never touched, so it is safe while the server runs.

Lists by default; pass --apply to delete.
"""
import argparse
import json
from pathlib import Path
import shutil
import sys
import time

KEEP_SNAPSHOTS = 3
SETTLED_SECONDS = 600


def _offset(path: Path):
    stem = path.name.split('.')[0]
    return int(stem) if stem.isdigit() else None


def finished_snapshots(replica: Path, settled_before: float):
    """Complete snapshots, oldest first. Unfinished, locked, invalid or very new ones do not count."""
    out = []
    folder = replica / 'snapshots'
    if not folder.is_dir():
        return out
    for path in folder.iterdir():
        offset = _offset(path)
        if offset is None or path.is_symlink() or not path.is_dir() or path.suffix != '.snapshot_dir':
            continue
        state = path / f'{path.stem}.snapshot_bsatn'
        if not state.is_file() or not state.stat().st_size or not (path / 'objects').is_dir():
            continue
        if any(folder.glob(f'{path.stem}*lock')) or state.stat().st_mtime > settled_before:
            continue
        out.append((offset, path))
    return sorted(out)


def plan(replica: Path, keep: int = KEEP_SNAPSHOTS, now: float | None = None):
    """Return (snapshot folders, log files) that may go. Both empty when unsure."""
    if keep < 2:
        raise ValueError('Keep at least two snapshots')
    snapshots = finished_snapshots(replica, (time.time() if now is None else now) - SETTLED_SECONDS)
    if len(snapshots) <= keep:
        return [], []
    oldest_kept = snapshots[-keep][0]
    logs = sorted((_offset(p), p) for p in (replica / 'clog').glob('*.stdb.log') if _offset(p) is not None)
    # The log must reach back to the oldest snapshot kept, or something else is wrong.
    if not logs or logs[0][0] > oldest_kept + 1:
        return [], []
    old_logs = []
    for (_, path), (next_start, _) in zip(logs, logs[1:]):
        if next_start > oldest_kept:
            break
        old_logs.append(path)
        index = path.with_suffix('.ofs')
        if index.is_file():
            old_logs.append(index)
    return [path for _, path in snapshots[:-keep]], old_logs


def trim(data_dir: Path, keep: int = KEEP_SNAPSHOTS, apply: bool = False):
    report = []
    for replica in sorted((data_dir / 'replicas').iterdir()):
        if replica.is_symlink() or not replica.is_dir():
            continue
        snapshots, logs = plan(replica, keep)
        if not logs:  # Snapshots alone are small; leave quiet databases alone.
            continue
        freed = sum(p.stat().st_blocks * 512 for p in logs)
        if apply:
            # Snapshots go first, oldest first: at every step each one left still has its log.
            for path in snapshots:
                shutil.rmtree(path)
            for path in logs:
                path.unlink()
        report.append({'replica': replica.name, 'snapshots': len(snapshots),
                       'logFiles': len(logs), 'logBytes': freed, 'deleted': apply})
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--data-dir', type=Path, required=True)
    parser.add_argument('--keep-snapshots', type=int, default=KEEP_SNAPSHOTS)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args(argv)
    if args.keep_snapshots < 2:
        parser.error('Keep at least two snapshots')
    if not (args.data_dir / 'control-db').is_dir() or not (args.data_dir / 'replicas').is_dir():
        parser.error('Not a SpacetimeDB data directory')
    json.dump(trim(args.data_dir, args.keep_snapshots, args.apply), sys.stdout, indent=2)
    print()


if __name__ == '__main__':
    main()
