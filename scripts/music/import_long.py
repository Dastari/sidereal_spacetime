"""Import approved scores for a long stay. Usage: import_long.py <partner release folder>.

Every piece keeps its original recording in the catalogue and names it as `recording`, which the
game plays when the score cannot be fetched. Then format music-catalogue.json with Prettier and
run pack_ci.py --new <archive name>.
"""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
site = root / 'apps/client/public/music'
index = root / 'packages/render/src/music-catalogue.json'
LONG = [
    ('26-flight-long-v01', '26 · Flight, long · v01', 'flight-long', '26-flight-synth-v01'),
    ('25-station-long-v01', '25 and 21 · Station, long · v01', 'station-long', '25-station-synth-v01'),
    ('21-cabin-long-v01', '21 and 25 · Cabin, long · v01', 'cabin-long', '21-station-quiet-v03'),
    ('22-hyperspace-long-v01', '22 · Hyperspace, long · v01', 'hyperspace', '22-quantum-v03'),
    ('23-field-long-v01', '23 · Field, far to near · v01', 'field-long', '23-uneasy-v01'),
    ('24-dark-bass-long-v01', '24 · Dark, bass, long · v01', 'dark-bass-long', '24-dark-bass-v03b'),
    ('24-dark-pulse-long-v01', '24 · Dark, pulse, long · v01', 'dark-pulse-long', '24-dark-pulse-v05'),
    ('16-violin-long-v01', '16 · Violin and synth, long · v01', 'violin-long', '16-violin-synth-v02'),
    # A new piece has no recording. It names its place in the library instead.
    ('28-conversation-v01', '28 · Conversation · v01', 'conversation', None),
]


def store(data, ext):
    name = hashlib.sha256(data).hexdigest() + ext
    (site / name).write_bytes(data)
    return name


rows = json.loads(index.read_text())
by_id = {row['id']: row for row in rows}
for track, title, package, recording in LONG:
    folder = Path(sys.argv[1]) / package
    if not folder.is_dir():
        continue
    sums = {file: digest for digest, file in
            (line.split('  ', 1) for line in (folder / 'SHA256SUMS').read_text().splitlines())}

    def verified(file):
        data = (folder / file).read_bytes()
        assert hashlib.sha256(data).hexdigest() == sums[file], file
        return data

    song = json.loads(verified(f'{package}.song.json'))
    song['name'] = track
    sizes = {}
    for clip in [*(c for layer in song['recording'] for c in layer['clips']), *song.get('stingers', {}).values()]:
        data = verified('opus/' + Path(clip['file']).stem + '.opus')
        clip['file'] = store(data, '.opus')
        sizes[clip['file']] = len(data)
    data = (json.dumps(song, separators=(',', ':')) + '\n').encode()
    old = by_id[recording or '27-story-v01']
    row = dict(id=track, title=title, tag=old['tag'], bpm=song['bpm'], format='tracker',
               seconds=song['loopBars'] * song['beatsPerBar'] * 60 / song['bpm'],
               score=store(data, '.song.json'), bytes=sum(sizes.values()) + len(data),
               gainDb=0)
    if recording:
        row['recording'] = recording
    if 'flightSystems' in by_id.get(track, {}):
        row['flightSystems'] = by_id[track]['flightSystems']
    if track in by_id:
        rows[rows.index(by_id[track])] = row
    else:
        rows.insert(rows.index(old), row)
    print(track, len(sizes), row['bytes'], round(row['seconds'], 1))
index.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + '\n')
