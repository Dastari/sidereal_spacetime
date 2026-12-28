"""Export Finale and a reusable band for Composer with Soundplan 0.17.

    python3 scripts/music/finale.py /path/to/soundplan-composer/public/bank /tmp/listen

The source score is independent of the bank's encoder delay. Projects carry the
kit with its own pad offsets, including for notes added after import.
"""
import argparse
import copy
import hashlib
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

SCORE = Path(__file__).with_name('scores') / 'finale.song.json'
KIT = 'Finale Kit'
# Fingerprint the affected bank rather than skipping attacks in later banks.
PADDED_KIT = '22c11ee88d3f08ba22c231f5c021be3e2057ee2665480168d1555d7a08850a75'
SKIP = 0.023
PADS = {
    35: 'Concert bass drum', 36: 'Kick', 37: 'Side stick', 38: 'Snare',
    39: 'Clap', 40: 'Rimshot', 41: 'Floor tom', 42: 'Closed hat',
    43: 'High floor tom', 44: 'Pedal hat', 45: 'Low tom', 46: 'Open hat',
    47: 'Mid tom', 48: 'High mid tom', 49: 'Crash', 50: 'High tom',
    51: 'Ride', 52: 'Dark crash', 53: 'Ride bell', 54: 'Tambourine',
    55: 'Splash', 56: 'Cowbell', 57: 'Crash 2', 58: 'Vibraslap', 59: 'Ride 2',
    60: 'High bongo', 61: 'Low bongo', 62: 'Muted conga', 63: 'High conga',
    64: 'Low conga', 67: 'High agogo', 68: 'Low agogo', 69: 'Cabasa',
    70: 'Shaker', 75: 'Claves', 76: 'High block', 77: 'Low block',
    80: 'Muted triangle', 81: 'Triangle', 82: 'Light shaker', 83: 'Sleigh bells',
}


def band_template(score):
    """A blank 8-bar tracker with the band's playing levels, free of song fades."""
    song = copy.deepcopy(score)
    song.update(name='Finale Band', loopBars=8, loop=True, patterns={})
    song.pop('tempo')
    bar = song['stepsPerBeat'] * song['beatsPerBar']
    band = score['patterns']['rest']['steps']
    for channel in song['channels']:
        name = channel['patterns'][-1]
        channel['patterns'] = [name]
        song['patterns'][name] = dict(steps=8 * bar, notes=[])
        if 'automation' in channel:
            # Volume is post-amp. Folding it into vol changes the distortion.
            points = channel['automation']['volume']
            level = next(value for step, value in reversed(points) if step <= band + bar)
            channel['automation'] = {'volume': [[0, level]]}
    return song


def project(song, bank, dest):
    """Portable kit, plus the standard Composer grand, strings and direct inputs."""
    song = copy.deepcopy(song)
    instruments = json.loads((bank / 'instruments.json').read_text())
    kit = instruments['drumKit']
    files = sorted({z['file'] for z in kit['zones']})
    fingerprint = hashlib.sha256('\n'.join(files).encode()).hexdigest()
    if fingerprint == PADDED_KIT:
        for zone in kit['zones']:
            zone.setdefault('offset', SKIP)
    for channel in song['channels']:
        if channel['sample'] == 'drumKit':
            channel['sample'] = KIT
    name = dest.stem + '.song.json'
    meta = dict(format='soundplan-composer', version=1, title=song['name'],
                score=name, instruments={KIT: kit}, kits={KIT: PADS}, conditions=[])
    ledger = {row['file']: row for row in json.loads((bank / 'ledger.json').read_text())}
    # Validate the complete pack before creating a file in the output directory.
    buffer = BytesIO()
    with ZipFile(buffer, 'w', compression=ZIP_DEFLATED) as archive:
        archive.writestr(name, json.dumps(song))
        archive.writestr('project.json', json.dumps(meta))
        archive.writestr('ledger.json', json.dumps([ledger[f] for f in files]))
        for file in files:
            if Path(file).name != file or ledger[file].get('licence') != 'CC0-1.0':
                raise ValueError(f'Unexpected kit asset {file}')
            data = (bank / file).read_bytes()
            if hashlib.sha256(data).hexdigest() != ledger[file]['sha256']:
                raise ValueError(f'Kit checksum mismatch for {file}')
            archive.writestr('samples/' + file, data)
    with dest.open('xb') as output:
        output.write(buffer.getbuffer())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bank', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    score = json.loads(SCORE.read_text())
    project(score, args.bank, args.output / 'Finale.zip')
    project(band_template(score), args.bank, args.output / 'Finale-Band.zip')
