"""Pack approved station/cabin MP3s and the two performance layers of Soundplan 19.

Arguments are the originals directory and a Soundplan v0.5.0 source checkout.
"""
from hashlib import sha256
from pathlib import Path
from importlib import import_module
import argparse
import json
import subprocess

import numpy as np
import soundfile as sf

music = import_module('import')
STATION = '25-station-synth-v01'
ROTATION = [
    ('25-station-synth-a2-v01', '25 · Station synth · A2 · v01'),
    ('25-cabin-a3-v01', '25 · Cabin · A3 · v01'),
]


def combat(source, row):
    # Use the same individual performances and fade settings as the transition demo.
    bank = source / 'phrases'
    hashes = {x['file']: x['sha256'] for x in json.loads((bank / 'ledger.json').read_text())['files']}
    score = json.loads((source / 'examples/19-riff-combat.song.json').read_text())
    layers = score['recording'][1:]
    assert [x['name'] for x in layers] == ['Guitar', 'Percussion']
    for layer in layers:
        parts = []
        for clip in layer['clips']:
            path = bank / clip['file']
            assert sha256(path.read_bytes()).hexdigest() == hashes[clip['file']]
            data, rate = sf.read(path, always_2d=True)
            assert data.shape == (clip['frames'], 2) and rate == music.RATE
            parts.append(data)
        audio = np.concatenate(parts)
        assert len(audio) == 60 * music.RATE
        layer['clips'] = music.encode_clips(audio, 20)[0]
        layer['gain'] = round(10 ** (row['gainDb'] / 20), 7)
    base = json.loads((music.PUBLIC / row['score']).read_text())
    base['recording'] = layers
    return music.store((json.dumps(base, indent=2) + '\n').encode(), '.song.json')


def publish(originals, source):
    rows = json.loads(music.INDEX.read_text())
    existing = {r['id']: r for r in rows}
    station = existing[STATION]
    station['tracker']['enabled'] = True
    fight = existing['19-riff-combat-v01']
    fight['layers'] = combat(source, fight)
    for offset, (name, title) in enumerate(ROTATION, 1):
        ledger = json.loads((originals / f'ledger-{name}.json').read_text())
        entry = next(x for x in ledger if x['file'] == name + '.mp3')
        assert entry['model'] == 'OpenAI Sound'
        row = music.pack(dict(id=name, title=title, bpm=80, tag=station['tag'],
                              sourceHash=entry['sha256']), [originals])
        if name in existing:
            assert existing[name]['sourceHash'] == row['sourceHash']
            rows.remove(existing[name])
            if 'tracker' in existing[name]:
                row['tracker'] = existing[name]['tracker']
        rows.insert(rows.index(station) + offset, row)
    music.INDEX.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + '\n')
    subprocess.run(['npx', '--no-install', 'prettier', '--write', str(music.INDEX)], cwd=music.ROOT, check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('originals', type=Path)
    parser.add_argument('source', type=Path)
    args = parser.parse_args()
    publish(args.originals, args.source)
