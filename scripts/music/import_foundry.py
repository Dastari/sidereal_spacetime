"""Package the supplied Foundry score and its individual takes from a local Composer revision."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import struct
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / 'apps/client/public/music'
CATALOGUE = ROOT / 'packages/render/src/music-catalogue.json'
REV = '6fefdeb372f5136dd44af92f04690d86add27b20'


def compact(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()


def store(data, extension):
    file = sha256(data).hexdigest() + extension
    (PUBLIC / file).write_bytes(data)
    return file


def pcm(data):
    return subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-f', 's32le', 'pipe:1'],
        input=data, stdout=subprocess.PIPE, check=True,
    ).stdout


def package(archive, composer):
    def asset(path):
        return subprocess.check_output(['git', '-C', composer, 'show', f'{REV}:public/{path}'])

    project = json.loads(archive.read('project.json'))
    song = json.loads(archive.read(project['score']))
    demo = json.loads(asset('demos/soundplan-finale-foundry-29.json'))
    if song != demo['song'] or 'recording' in song:
        raise ValueError('Expected the original note-only Foundry 29 score')
    originals = {}
    for name, instrument in demo['instruments'].items():
        source = project['instruments'][name]
        for zone, original in zip(instrument['zones'], source['zones'], strict=True):
            originals[zone['file']] = original['file']
            if {**zone, 'file': original['file']} != original:
                raise ValueError(name)
        if {**instrument, 'zones': source['zones']} != source:
            raise ValueError(name)

    instruments = {**json.loads(asset('bank/instruments.json')), **demo['instruments']}
    # Retain zone order and alternate selection, but ship only the takes selected
    # by the compiled notes, including the releases of held keys.
    needed = json.loads(subprocess.run(
        ['node', '--input-type=module', '-e', """
          import {compileSong, SampleBank} from 'soundplan';
          import {readFileSync} from 'node:fs';
          const {song, instruments} = JSON.parse(readFileSync(0));
          console.log(JSON.stringify([...new SampleBank(instruments).files(compileSong(song))]));
        """], cwd=ROOT, input=compact(dict(song=song, instruments=instruments)),
        stdout=subprocess.PIPE, check=True,
    ).stdout)
    bank = bytearray()
    index = {}
    for file in sorted(needed):
        path = 'samples/' + originals.get(file, file)
        if file.endswith('.flac'):
            take = asset('demos/audio/' + file)
            if pcm(take) != pcm(archive.read(path)):
                raise ValueError('Changed PCM for ' + file)
        elif file.endswith('.mp3'):
            take = asset('bank/' + file)
            if path in archive.namelist() and take != archive.read(path):
                raise ValueError('Changed instrument take ' + file)
        else:
            raise ValueError(file)
        index[file] = [len(bank), len(take)]
        bank.extend(take)
    header = compact(dict(instruments=instruments, index=index))
    packed = struct.pack('<I', len(header)) + header + bank
    score = compact(song)
    rows = json.loads(CATALOGUE.read_text())
    rows[0] = dict(id='finale-foundry-29', title='Finale · Foundry 29', tag='Main theme',
                   bpm=song['bpm'], format='tracker', seconds=130.8,
                   sourceHash=sha256(archive.read(project['score'])).hexdigest(),
                   score=store(score, '.song.json'), bank=store(packed, '.bank'),
                   bytes=len(score) + len(packed), gainDb=0)
    CATALOGUE.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + '\n')
    print(len(index), 'instrument takes,', len(packed), 'bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    parser.add_argument('composer', type=Path)
    args = parser.parse_args()
    with ZipFile(args.bundle) as archive:
        package(archive, args.composer)
