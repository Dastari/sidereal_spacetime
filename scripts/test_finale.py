import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from music import finale


class FinaleTests(unittest.TestCase):
    def setUp(self):
        self.song = json.loads(finale.SCORE.read_text())

    def test_score_has_only_playable_parts(self):
        song = self.song
        self.assertNotIn('recording', song)
        self.assertNotIn('stingers', song)
        samples = {'grand', 'cellos', 'violins', 'picked', 'riff', 'drumKit'}
        self.assertEqual({c['sample'] for c in song['channels']}, samples)
        pads = set()
        for channel in song['channels']:
            if channel['sample'] == 'riff':
                effects = [fx['type'] for fx in channel['inserts']]
                self.assertLess(effects.index('highGain'), effects.index('cabinet'))
            for ref in channel['patterns']:
                pattern = song['patterns'][ref]
                for start, key, duration, velocity, *effects in pattern['notes']:
                    self.assertGreaterEqual(start, 0)
                    self.assertGreater(duration, 0)
                    self.assertLessEqual(start + duration, pattern['steps'])
                    self.assertTrue(0 < velocity <= 1)
                    for fx in effects:
                        self.assertNotIn('sample', fx)
                    if channel['sample'] == 'drumKit':
                        pads.add(key)
        self.assertTrue({'C2', 'D2', 'F#2', 'A#2', 'C#3', 'D#3', 'F2'} <= pads)

    def test_original_piano_and_string_pickup(self):
        patterns = self.song['patterns']
        opening = patterns['Grand - intro']['notes']
        self.assertEqual(len(opening), 291)
        self.assertEqual(len(patterns['Grand']['notes']), 73)
        # The D chord rings across the gap. Only the two original inner notes
        # sound before the piano returns on G.
        self.assertEqual([n[:2] for n in opening if 3460 <= n[0] < 3844],
                         [[3703, 'B3'], [3794, 'A3']])
        self.assertTrue(any(3460 < n[0] < 3844 for n in patterns['Strings - intro']['notes']))

    def test_band_lands_together_and_uses_row_articulation(self):
        patterns = self.song['patterns']
        for name in ('Rhythm L', 'Rhythm R', 'Bass', 'Kick', 'Cymbals'):
            self.assertLessEqual(patterns[name]['notes'][0][0], 2)
        for name in ('Rhythm L', 'Rhythm R'):
            notes = patterns[name]['notes']
            self.assertTrue(any(fx['damping'] >= .75 and fx['releaseMs'] <= 30
                                for _, _, _, _, fx in notes))
            self.assertTrue(any(fx['damping'] < .1 and length >= 90
                                for _, _, length, _, fx in notes))
        cymbals = next(c for c in self.song['channels'] if c['patterns'][-1] == 'Cymbals')
        self.assertEqual(cymbals['articulation'], 'ring')

    def test_template_is_empty_and_playable_from_step_zero(self):
        template = finale.band_template(self.song)
        self.assertTrue(all(not p['notes'] for p in template['patterns'].values()))
        self.assertNotIn('tempo', template)
        self.assertEqual(len(template['patterns']), len(self.song['channels']))
        for channel in template['channels']:
            self.assertEqual(len(channel['patterns']), 1)
            self.assertEqual(template['patterns'][channel['patterns'][0]]['steps'], 8 * 384)
            if 'automation' in channel:
                points = channel['automation']['volume']
                self.assertEqual(len(points), 1)
                self.assertEqual(points[0][0], 0)
                self.assertGreater(points[0][1], 0)
        self.assertEqual(self.song, json.loads(finale.SCORE.read_text()))

    def test_pad_offsets_are_specific_to_the_padded_bank(self):
        with tempfile.TemporaryDirectory() as directory:
            bank = Path(directory)
            name = 'single.mp3'
            data = b'test strike'
            (bank / name).write_bytes(data)
            kit = {'zones': [{'root': 36, 'file': name}]}
            (bank / 'instruments.json').write_text(json.dumps({'drumKit': kit}))
            entry = dict(file=name, licence='CC0-1.0', sha256=hashlib.sha256(data).hexdigest())
            (bank / 'ledger.json').write_text(json.dumps([entry]))
            for padded in (True, False):
                dest = bank / f'{padded}.zip'
                fingerprint = hashlib.sha256(name.encode()).hexdigest() if padded else 'other'
                with patch.object(finale, 'PADDED_KIT', fingerprint):
                    finale.project(self.song, bank, dest)
                with ZipFile(dest) as archive:
                    meta = json.loads(archive.read('project.json'))
                    self.assertEqual(archive.read('samples/' + name), data)
                    zone = meta['instruments'][finale.KIT]['zones'][0]
                    self.assertEqual(zone.get('offset', 0), finale.SKIP if padded else 0)
                    song = json.loads(archive.read(meta['score']))
                    self.assertIn(finale.KIT, [c['sample'] for c in song['channels']])
            (bank / name).write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                finale.project(self.song, bank, bank / 'broken.zip')
            self.assertFalse((bank / 'broken.zip').exists())


if __name__ == '__main__':
    unittest.main()
