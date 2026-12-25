"""Import approved score packages. Usage: import_phrases.py <partner release folder>.

Then format packages/render/src/music-catalogue.json with Prettier and run
pack_ci.py --phrases. The recording scores and station bank stay unchanged.
"""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
site = root / 'apps/client/public/music'
catalogue = root / 'packages/render/src/music-catalogue.json'
rows = json.loads(catalogue.read_text())
packages = Path(sys.argv[1])


def store(data, ext):
    name = hashlib.sha256(data).hexdigest() + ext
    dest = site / name
    if dest.exists():
        assert dest.read_bytes() == data
    else:
        dest.write_bytes(data)
    return name


def install(track, package, score, start):
    row = next(row for row in rows if row['id'] == track)
    folder = packages / package
    checksums = {file: digest for digest, file in
                 (line.split('  ', 1) for line in (folder / 'SHA256SUMS').read_text().splitlines())}

    def verified(file):
        data = (folder / file).read_bytes()
        assert hashlib.sha256(data).hexdigest() == checksums[file], file
        return data

    song = json.loads(verified(score))
    sizes = {}
    for layer in song['recording']:
        for clip in layer['clips']:
            for take in [clip, *clip.get('takes', [])]:
                file = 'opus/' + Path(take['file']).stem + '.opus'
                data = verified(file)
                name = store(data, '.opus')
                sizes[name] = len(data)
                take['file'] = name
    seconds = song['loopBars'] * song['beatsPerBar'] * 60 / song['bpm']
    assert seconds >= row['seconds'] + start - 0.00001
    doc = dict(version=package, scoreHash=checksums[score], start=start, song=song)
    data = (json.dumps(doc, separators=(',', ':')) + '\n').encode()
    row['phrases'] = dict(file=store(data, '.tracker.json'), bytes=sum(sizes.values()) + len(data))
    print(package, len(sizes), sum(sizes.values()), 'Opus bytes, score', len(data))


# The theme export has a count-in before the archived opening B.
install('06-theme-finale-v02b', '06-theme-X', '06-theme.song.json', 1.845)
install('19-riff-combat-v02', '19-combat-Y', 'adaptive.json', 0)
catalogue.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + '\n')
