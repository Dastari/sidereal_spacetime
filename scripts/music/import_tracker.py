"""Import a sampled transcription into the catalogue, leaving recording playback selected."""
from hashlib import sha256
from pathlib import Path
import argparse
import json
import subprocess

ROOT = Path(__file__).resolve().parents[2]
INDEX = ROOT / 'packages/render/src/music-catalogue.json'
PUBLIC = ROOT / 'apps/client/public/music'


def store(data, suffix):
    key = sha256(data).hexdigest() + suffix
    path = PUBLIC / key
    if not path.exists():
        path.write_bytes(data)
    assert path.read_bytes() == data
    return key


def publish(path):
    song = json.loads(path.read_text())
    assert not song.get('recording') and all(c.get('sample') for c in song['channels'])
    directory = path.parent / 'bank'
    instruments = json.loads((directory / 'instruments.json').read_text())
    ledger = {s['file']: s for s in json.loads((directory / 'ledger.json').read_text())}
    catalogue = json.loads(INDEX.read_text())
    row = next(r for r in catalogue if r['id'] == song['name'])
    edits = {}
    for part in instruments.values():
        for zone in part['zones']:
            name = zone['file']
            source = ledger[name]
            assert Path(name).name == name and name.endswith('.opus')
            assert source['sourceSha256'] == row['sourceHash']
            assert source['author'] == 'OpenAI Sound'
            data = (directory / name).read_bytes()
            assert sha256(data).hexdigest() == source['sha256']
            zone['file'] = store(data, '.opus')
            edits[zone['file']] = {k: source[k] for k in ('startFrame', 'endFrame', 'edit')}
    origin = dict(author='OpenAI Sound', sourceHash=row['sourceHash'], sampleRate=48000,
                  source=row['id'], link='https://wiki.sidereal.dastari.net/Systems/Audio/Music%20Library',
                  rights='Project-generated performance', edits=edits)
    doc = dict(song=song, instruments=instruments, origin=origin)
    data = (json.dumps(doc, separators=(',', ':')) + '\n').encode()
    row['tracker'] = dict(enabled=False, file=store(data, '.tracker.json'),
                          bytes=len(data) + sum((PUBLIC / f).stat().st_size for f in edits))
    INDEX.write_text(json.dumps(catalogue, indent=2, ensure_ascii=False) + '\n')
    subprocess.run(['npx', '--no-install', 'prettier', '--write', str(INDEX)], cwd=ROOT, check=True)
    print(row['tracker'], len(edits), 'samples')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('score', type=Path)
    publish(parser.parse_args().score)
