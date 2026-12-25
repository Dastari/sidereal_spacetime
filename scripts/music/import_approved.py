"""Import the seven approved replacement recordings and the existing cabin tracker.

Pass the archived music directory containing SHA256SUMS, the revision MP3
directory and the approved cabin song. Station and cabin use the same bank.
"""
from pathlib import Path
import sys
import json
from hashlib import sha256
from importlib import import_module

music = import_module('import')
archive, source, cabin = map(Path, sys.argv[1:])
hashes = {k: h for h, k in (line.split('  ', 1) for line in
          (archive / 'SHA256SUMS').read_text().splitlines())}
rows = json.loads(music.INDEX.read_text())
targets = {'16-violin-synth': '02', '17-string-harmonics': '03',
           '18-classical-guitar': '03', '19-riff-combat': '02',
           '21-station': '02', '21-station-quiet': '03', '22-quantum': '03'}
for index, old in enumerate(rows):
    stem = old['id'].rsplit('-v', 1)[0]
    if stem not in targets:
        continue
    version = 'v' + targets.pop(stem)
    name = stem + '-' + version
    path = name + '.mp3'
    digest = hashes['./revisions-02/' + path]
    assert sha256((archive / 'revisions-02' / path).read_bytes()).hexdigest() == digest
    row = music.pack(dict(id=name, title=old['title'][:-3]+version, tag=old['tag'],
                          bpm=old['bpm'], sourceHash=digest), [source])
    if stem == '19-riff-combat':
        # The approved revision is a single performance. Share the same
        # phrases with the adaptive mix instead of replaying older stems.
        score = json.loads((music.PUBLIC / row['score']).read_text())
        score['recording'][0].update(name='Combat', floor=0, quantize='bar', fadeBeats=4)
        row['layers'] = music.store((json.dumps(score, indent=2)+'\n').encode(), '.song.json')
    rows[index] = row
assert not targets
station = next(r for r in rows if r['id'] == '25-station-synth-v01')['tracker']
doc = json.loads((music.PUBLIC / station['file']).read_text())
song = json.loads(cabin.read_text())
assert song['name'] == '25-cabin-a3-v01' and song['patterns'] == doc['song']['patterns']
row = next(r for r in rows if r['id'] == song['name'])
doc['song'] = song
doc['origin']['arrangement'] = dict(sourceHash=row['sourceHash'], songHash=sha256(cabin.read_bytes()).hexdigest())
data = (json.dumps(doc, separators=(',', ':'))+'\n').encode()
row['tracker'] = dict(enabled=True, file=music.store(data, '.tracker.json'),
                      bytes=len(data)+sum((music.PUBLIC / f).stat().st_size for f in doc['origin']['edits']))
music.INDEX.write_text(json.dumps(rows, indent=2, ensure_ascii=False)+'\n')

