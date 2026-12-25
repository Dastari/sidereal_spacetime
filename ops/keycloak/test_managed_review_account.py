"""The ordinary test logins survive a deleted login and never touch one that exists (#296)."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import urllib.error
import urllib.parse

spec = importlib.util.spec_from_file_location('managed_review_account', Path(__file__).with_name('managed-review-account.py'))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)
NAME = 'sidereal-shared-review'


class Provider:
    """The few admin calls the script makes, with the answers of the real one."""
    def __init__(self, *users):
        self.users = {user['id']: user for user in users}
        self.writes = []

    def __call__(self, path, data=None, method=None):
        path, _, query = path.removeprefix(review.USERS).partition('?')
        if method:
            self.writes.append((method, path, copy.deepcopy(data)))
        if method == 'POST':
            self.users['new'] = {'id': 'new', **data}
            return 201, {'Location': 'http://provider/users/new'}, None
        if query:
            wanted = urllib.parse.parse_qs(query)['username'][0]
            return 200, {}, [user for user in self.users.values() if user['username'] == wanted]
        user, _, rest = path.strip('/').partition('/')
        if user not in self.users:
            raise urllib.error.HTTPError(path, 404, 'Not Found', {}, None)
        if rest:
            return 200, {}, [{'name': name} for name in self.users[user].get('roles', ['default-roles-dastari'])]
        return 200, {}, copy.deepcopy(self.users[user])


class ManagedReviewLogin(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.path = self.folder / f'{NAME}.json'
        (self.folder / 'sidereal-review.json').write_text(json.dumps({'id': 'primary'}))
        self.login = {'id': 'old', 'username': NAME, 'enabled': True, 'email': NAME + '@example.invalid'}

    def store(self):
        self.path.write_text(json.dumps({'id': 'old', 'username': NAME, 'password': 'kept'}))

    def ensure(self, provider):
        return review.ensure_login(provider, 'shared', self.folder)

    def test_a_deleted_login_is_made_anew_and_its_credentials_are_kept_aside(self):
        self.store()
        provider = Provider()
        account, created = self.ensure(provider)
        self.assertTrue(created)
        self.assertEqual(account['id'], 'new')
        self.assertEqual(json.loads(self.path.read_text()), account)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(json.loads((self.folder / f'{NAME}.deleted-old.json').read_text())['password'], 'kept')
        self.assertEqual(self.ensure(provider), (account, False))
        self.assertEqual(len(provider.writes), 1)

    def test_a_login_that_exists_is_never_written(self):
        self.store()
        provider = Provider(self.login)
        self.assertEqual(self.ensure(provider)[0]['password'], 'kept')
        self.assertEqual(provider.writes, [])

    def test_the_name_with_another_id_is_refused_and_nothing_changes(self):
        for stored in (True, False):
            if stored:
                self.store()
            else:
                self.path.unlink()
            provider = Provider({**self.login, 'id': 'somebody'})
            with self.assertRaisesRegex(RuntimeError, 'refusing to reset'):
                self.ensure(provider)
            self.assertEqual(provider.writes, [])
            self.assertEqual(self.path.exists(), stored)

    def test_other_provider_errors_change_nothing(self):
        self.store()

        def broken(*_):
            raise urllib.error.HTTPError('', 503, 'Unavailable', {}, None)
        with self.assertRaises(urllib.error.HTTPError):
            self.ensure(broken)
        self.assertTrue(self.path.exists())

    def test_disabled_or_privileged_logins_are_refused(self):
        self.store()
        for change in ({'enabled': False}, {'roles': ['admin']}):
            with self.assertRaises(RuntimeError):
                self.ensure(Provider({**self.login, **change}))


if __name__ == '__main__':
    unittest.main()
