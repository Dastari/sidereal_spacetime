"""Build deterministic supplemental objects for scripts/prepare_ci_lfs_assets.py."""
from pathlib import Path
import json
import hashlib
import tarfile
import sys

root = Path(__file__).resolve().parents[2]
public = root / 'apps/client/public/music'
manifest = root / 'assets/ci/lfs-objects-r001.json'
index = json.loads((root / 'packages/render/src/music-catalogue.json').read_text())
rotation = {'25-station-synth-a2-v01', '25-cabin-a3-v01'}
additional = {row['score'] for row in index if row['id'] in rotation}
additional.update(row['layers'] for row in index if 'layers' in row)
extra_files = {clip['file'] for score in additional
               for layer in json.loads((public / score).read_text())['recording']
               for clip in layer['clips']}
files = {clip['file'] for row in index if row['id'] not in rotation and row['format'] != 'tracker'
         for layer in json.loads((public / row['score']).read_text())['recording']
         for clip in layer['clips']}
groups = [[]]
size = 0
for name in sorted(files):
    path = public / name
    if size + path.stat().st_size > 42000000:
        groups.append([])
        size = 0
    groups[-1].append(path)
    size += path.stat().st_size
# Keep the recording archives byte-identical when adding independent note banks.
samples = {zone['file'] for row in index if 'tracker' in row
           for part in json.loads((public / row['tracker']['file']).read_text())['instruments'].values()
           for zone in part['zones']}
archives = [(f'music-r001-{i}', group) for i, group in enumerate(groups)]
if samples - files:
    archives.append(('music-station-r001', [public / f for f in sorted(samples - files)]))
if extra_files - files - samples:
    archives.append(('music-rotation-r001', [public / f for f in sorted(extra_files - files - samples)]))
doc = json.loads(manifest.read_text())
supplements = [s for s in doc['supplements'] if not s['path'].startswith(('assets/ci/music-r001-', 'assets/ci/music-station-r001-', 'assets/ci/music-rotation-r001-'))]
# A revision can share samples and phrases with earlier packs. Leave
# existing archives intact and add only objects not already pinned.
phrases = {take['file'] for row in index if 'phrases' in row
           for layer in json.loads((public / row['phrases']['file']).read_text())['song']['recording']
           for clip in layer['clips'] for take in [clip, *clip.get('takes', [])]}
if '--phrases' in sys.argv:
    name = 'music-tracker-r002'
    supplements = [s for s in doc['supplements'] if s['path'] != f'assets/ci/{name}-lfs.tar.xz']
    pinned = {obj['sha256'] for pack in [doc, *supplements] for obj in pack['objects']}
    archives = [(name, [public / f for f in sorted(phrases) if Path(f).stem not in pinned])]
elif '--new' in sys.argv:
    # One new archive for the scores that no earlier one holds: pack_ci.py --new music-long-r001
    name = sys.argv[sys.argv.index('--new') + 1]
    supplements = [s for s in doc['supplements'] if s['path'] != f'assets/ci/{name}-lfs.tar.xz']
    pinned = {obj['sha256'] for pack in [doc, *supplements] for obj in pack['objects']}
    scores = [json.loads((public / row['score']).read_text()) for row in index if row['format'] == 'tracker' and 'bank' not in row]
    streamed = {clip['file'] for score in scores for clip in
                [*(c for layer in score['recording'] for c in layer['clips']), *score.get('stingers', {}).values()]}
    archives = [(name, [public / f for f in sorted(streamed) if Path(f).stem not in pinned])]
elif '--approved' in sys.argv:
    name = 'music-approved-r001'
    supplements = [s for s in doc['supplements'] if s['path'] != f'assets/ci/{name}-lfs.tar.xz']
    pinned = {obj['sha256'] for pack in [doc, *supplements] for obj in pack['objects']}
    archives = [(name, [public / f for f in sorted(files | samples | extra_files)
                       if Path(f).stem not in pinned])]
else:
    supplements = [s for s in supplements if 'music-approved-r001-' not in s['path']
                   and 'music-tracker-r002-' not in s['path'] and 'music-long-r001-' not in s['path']]
    remaining = phrases - files - samples - extra_files
    if remaining:
        archives.append(('music-tracker-r002', [public / f for f in sorted(remaining)]))
for name, group in archives:
    dest = root / f'assets/ci/{name}-lfs.tar.xz'
    objects = []
    with tarfile.open(dest, 'w:xz', preset=0) as bundle:
        for part in group:
            sha = hashlib.sha256(part.read_bytes()).hexdigest()
            assert sha == part.stem
            member = tarfile.TarInfo('objects/' + sha)
            member.size = part.stat().st_size
            with part.open('rb') as inp:
                bundle.addfile(member, inp)
            objects.append(dict(sha256=sha, bytes=member.size))
    supplements.append(dict(path=dest.relative_to(root).as_posix(), bytes=dest.stat().st_size,
                            sha256=hashlib.sha256(dest.read_bytes()).hexdigest(), objects=objects))
    print(dest.name, len(group), dest.stat().st_size, flush=True)
doc['supplements'] = supplements
manifest.write_text(json.dumps(doc, indent=2) + '\n')
