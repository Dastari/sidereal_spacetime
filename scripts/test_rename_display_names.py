import contextlib
import io
import json
import re
import unittest
from pathlib import Path
from unittest import mock

import rename_display_names as names

SERVER = ['--server', 'http://127.0.0.2:1', '--database', 'world']
CONTENT = names.__file__.rsplit('/scripts/', 1)[0] + '/packages/content/src/'


class World:
    """Answers the few statements of the tool."""

    def __init__(self):
        self.ships = {'a': 'Wren', 'b': 'Wren', 'c': 'My Wren', 'd': 'Bastion', 'e': 'Wren'}
        self.layouts = dict(self.ships)
        design = {'a': 'fed.s.wren', 'b': 'fed.s.wren-plan', 'c': 'fed.s.wren', 'd': 'fed.l.bastion', 'e': 'fed.s.wren'}
        self.blueprints = {ship: f'trusted-prefab:{name}:r9' for ship, name in design.items()}
        self.revision = 4
        self.document = json.dumps({'name': 'Helion system', 'radius': 1.5, 'fields': [{'name': 'Frost'}], 'bodies': [
            {'id': 's', 'name': 'Helion'}, {'id': 'p', 'name': 'Cinder II'}, {'id': 'q', 'name': "Miner's rock"}]})
        self.writes = 0

    def sql(self, _server, _database, query):
        table = query.split(' FROM ')[1]
        return {
            'ship': [{'id': k, 'name': v} for k, v in self.ships.items()],
            'construction_instance': [{'id': k, 'blueprint_id': v} for k, v in self.blueprints.items()],
            'edit_receipt': [{'ship_id': 'e'}],
            'system_map_definition': [{'id': 'home', 'revision': self.revision, 'document_json': self.document}],
            'content_definition': [{'definition_ref': 'item:x@2', 'status': 'published',
                                    'payload_json': '{"name": "Vantage"}'}],
        }[table]

    def cli(self, args):
        self.writes += 1
        query = args[-1]
        if 'system_map_definition' in query:
            self.document = re.search(r"document_json = '(.*)', revision = \d+ WHERE", query)[1].replace("''", "'")
            self.revision = int(re.search(r', revision = (\d+) WHERE', query)[1])
            return
        table, new, ship, old = re.fullmatch(r"UPDATE (\w+) SET name = '(.*)' WHERE id = '(.*)' AND name = '(.*)'", query).groups()
        rows = self.ships if table == 'ship' else self.layouts
        if rows[ship] == old:
            rows[ship] = new


class RenameTests(unittest.TestCase):
    def run_tool(self, world, *args):
        out = io.StringIO()
        with mock.patch.multiple(names, cli=world.cli, sql=world.sql), contextlib.redirect_stdout(out):
            names.main([*args, *SERVER])
        return out.getvalue()

    def test_new_names_match_the_game(self):
        listed = dict(re.findall(r'^  "([a-z.-]+)": "(.+)",$', Path(CONTENT, 'display-names.ts').read_text(), re.M))
        self.assertEqual({key: new for key, (_, new) in names.SHIPS.items()}, listed)
        planets = set(re.findall(r'"name": "([^" ]+)"', Path(CONTENT, 'solar-system.json').read_text()))
        self.assertLessEqual(set(names.BODIES.values()), planets)
        self.assertFalse(set(names.BODIES) & planets)

    def test_show_writes_nothing(self):
        world = World()
        out = self.run_tool(world, 'show')
        self.assertIn('3 ships and 1 maps would change', out)
        self.assertIn('item item:x@2: published as "Vantage"', out)
        self.assertEqual(world.writes, 0)

    def test_apply_leaves_names_that_players_gave_and_undo_restores(self):
        world, sure = World(), ('--confirm-database', 'world')
        before = (dict(world.ships), json.loads(world.document))
        self.run_tool(world, 'apply', *sure)
        self.assertEqual(world.ships, {'a': 'Teal', 'b': 'Teal', 'c': 'My Wren', 'd': 'Minots', 'e': 'Wren'})
        self.assertEqual(world.layouts, world.ships)
        saved = json.loads(world.document)
        self.assertEqual([saved['name'], *(b['name'] for b in saved['bodies'])],
                         ['Bosona system', 'Bosona', 'Leste II', "Miner's rock"])
        self.assertEqual(saved['fields'], [{'name': 'Frost'}])
        writes = world.writes
        self.assertIn('0 ships and 0 maps changed', self.run_tool(world, 'apply', *sure))
        self.assertEqual(world.writes, writes)
        self.run_tool(world, 'undo', *sure)
        self.assertEqual((world.ships, json.loads(world.document)), before)

    def test_a_replaced_ship_takes_the_name_of_its_new_design(self):
        ships = [{'id': 'x', 'name': 'Wren'}, {'id': 'y', 'name': 'Wren'}, {'id': 'z', 'name': 'Telum'}]
        layouts = [{'id': ship['id'], 'blueprint_id': 'trusted-prefab:au.s.lumen-plan:r1'} for ship in ships]
        self.assertEqual(names.ship_plan(ships, layouts, [{'ship_id': 'y'}]), ([('x', 'Wren', 'Telum')], [('y', 'Wren')]))

    def test_nothing_is_written_without_the_name_repeated(self):
        world = World()
        with self.assertRaises(SystemExit):
            self.run_tool(world, 'apply')
        self.assertEqual(world.writes, 0)


if __name__ == '__main__':
    unittest.main()
