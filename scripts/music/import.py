"""Pack stereo listening masters as short stereo Opus phrases.

Run with the exported source list and directories of original MP3s.
Requires numpy, soundfile and ffmpeg. Never writes to the input folders.
"""
import argparse
from hashlib import sha256
from pathlib import Path
from io import BytesIO
from concurrent.futures import ThreadPoolExecutor
import json
import re
import subprocess

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / 'apps/client/public/music'
INDEX = ROOT / 'packages/render/src/music-catalogue.json'
RATE = 48000
GUARD = 5760  # 120 ms of real context around each cut, excluded at playback.


def end_at(data, frames):
    """Keep the encoder's right guard for analysis but end decoding on the exact cut.

    ffmpeg writes a single Opus stream in whole packets. Mark the page containing
    the cut as the last page and use its granule position to discard the tail.
    This prevents a browser from playing an extra sample of the next phrase.
    """
    assert data[28:36] == b'OpusHead'
    target = frames + int.from_bytes(data[38:40], 'little')
    pos = 0
    while pos < len(data):
        assert data[pos:pos+4] == b'OggS'
        header = 27 + data[pos+26]
        end = pos + header + sum(data[pos+27:pos+header])
        if int.from_bytes(data[pos+6:pos+14], 'little') >= target:
            page = bytearray(data[pos:end])
            page[5] |= 4
            page[6:14] = target.to_bytes(8, 'little')
            page[22:26] = bytes(4)
            # Ogg page CRC, non-reflected, initial register zero.
            crc = 0
            for byte in page:
                crc = ((crc << 8) & 0xffffffff) ^ CRC[(crc >> 24) ^ byte]
            page[22:26] = crc.to_bytes(4, 'little')
            return data[:pos] + page
        pos = end
    raise ValueError('Opus stream shorter than score')


def crc_entry(value):
    value <<= 24
    for _ in range(8):
        value = ((value << 1) ^ (0x04c11db7 if value & 0x80000000 else 0)) & 0xffffffff
    return value


CRC = [crc_entry(i) for i in range(256)]


def store(data, suffix):
    filename = sha256(data).hexdigest() + suffix
    path = PUBLIC / filename
    if not path.exists():
        path.write_bytes(data)
    assert path.read_bytes() == data
    return filename


def encode_clips(audio, bars):
    clips = []
    size = 0
    error = 0
    energy = 0
    for i in range(0, bars, 4):
        start = round(i * len(audio) / bars)
        end = round(min(bars, i + 4) * len(audio) / bars)
        block = audio[start:end]
        first, last = max(0, start - GUARD), min(len(audio), end + GUARD)
        skip = start - first
        data = subprocess.run([
            'ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'f32le', '-ar', str(RATE),
            '-ac', '2', '-i', '-', '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', '160k',
            '-vbr', 'constrained', '-threads', '1', '-fflags', '+bitexact', '-flags:a', '+bitexact',
            '-f', 'opus', '-'], input=audio[first:last].astype('<f4').tobytes(),
            check=True, stdout=subprocess.PIPE).stdout
        data = end_at(data, end - first)
        name = store(data, '.opus')
        size += len(data)
        decoded, sr = sf.read(BytesIO(data))
        assert sr == RATE and len(decoded) == end - first
        decoded = decoded[skip:skip+len(block)]
        error += np.sum((block - decoded) ** 2)
        energy += np.sum(block ** 2)
        clips.append(dict(file=name, step=i * 384, frames=len(block), offset=skip / RATE))
    return clips, size, error, energy


def pack(row, folders):
    source = row['id'] + '.mp3'
    path = next(f / source for f in folders if (f / source).is_file())
    assert sha256(path.read_bytes()).hexdigest() == row['sourceHash'], source
    audio, rate = sf.read(path, always_2d=True)
    assert rate == RATE and audio.shape[1] == 2
    report = subprocess.run(['ffmpeg', '-nostdin', '-i', str(path), '-af', 'ebur128=peak=true',
                             '-f', 'null', '-'], check=True, capture_output=True, text=True).stderr
    loudness = float(re.findall(r'I:\s*([-.0-9]+) LUFS', report)[-1])
    peak = float(re.findall(r'Peak:\s*([-.0-9]+) dBFS', report)[-1])
    # The existing game master handles short transients after the volume buses.
    gain = max(-21.9 - loudness, min(-20 - loudness, -1 - peak))
    headroom = max(1.0, 0.87 / np.max(np.abs(audio)))
    audio *= headroom
    seconds = len(audio) / RATE
    bars = round(seconds * row['bpm'] / 240)
    bpm = bars * 240 / seconds
    clips, size, error, energy = encode_clips(audio, bars)
    section = dict(name='performance', entry=0, exit=bars, repeat=True)
    if row['id'] in ('22-quantum-v02', '22-quantum-v03'):
        section.update(name='travel', entry=7, exit=23)
    score = dict(name=row['id'], bpm=bpm, stepsPerBeat=96, beatsPerBar=4, loopBars=bars, swing=0,
                 masterGainDb=0, channels=[], patterns={}, sections=[section],
                 recording=[dict(name='Performance', floor=1, quantize='beat', fadeBeats=1,
                                 gain=round(10 ** (gain / 20) / headroom, 7), clips=clips)])
    data = (json.dumps(score, indent=2) + '\n').encode()
    result = dict(**{k:row[k] for k in ("id","title","tag","bpm","sourceHash")}, format="interim", seconds=seconds, score=store(data, '.song.json'), bytes=size + len(data),
                  sourceLufs=loudness, gainDb=round(gain, 1), pcmScale=round(headroom, 8), snrDb=round(10 * np.log10(energy / error), 2))
    print(source, result['bytes'], result['snrDb'], round(gain + loudness, 1), flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('listing', type=Path)
    parser.add_argument('folders', nargs='+', type=Path)
    args = parser.parse_args()
    rows = json.loads(args.listing.read_text())
    assert len({r['id'] for r in rows}) == len(rows)
    with ThreadPoolExecutor(max_workers=3) as workers:
        results = list(workers.map(lambda row: pack(row, args.folders), rows))
    previous = {row['id']: row for row in json.loads(INDEX.read_text())}
    for row in results:
        old = previous.get(row['id'], {})
        if 'flightSystems' in old:
            row['flightSystems'] = old['flightSystems']
        if 'tracker' in old and old['sourceHash'] == row['sourceHash']:
            row['tracker'] = old['tracker']
        if 'layers' in old and old['sourceHash'] == row['sourceHash']:
            row['layers'] = old['layers']
    INDEX.write_text(json.dumps(results, indent=2, ensure_ascii=False) + '\n')
    subprocess.run(['npx', '--no-install', 'prettier', '--write', str(INDEX)], cwd=ROOT, check=True)
