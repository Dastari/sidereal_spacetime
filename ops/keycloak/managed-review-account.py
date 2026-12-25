"""CT116 only: one of the two ordinary test logins, `shared` or `native-public`.

Called through scripts/dev.py. Never resets, adopts or replaces a login that exists. When the login
of the stored credentials was deleted at the provider, they are set aside and a new login is made.
Credentials never go to stdout.
"""
import json
import os
from pathlib import Path
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path('/root/dastari-keycloak')
BASE = 'http://127.0.0.1:8080'
USERS = '/admin/realms/dastari/users'
LOGINS = {
    'shared': ('sidereal-shared-review', 'shared-world-acceptance-r001', 'Shared'),
    'native-public': ('sidereal-native-public-review', 'native-starter-public-acceptance-r001', 'Native'),
}
PRIVILEGED = {'sidereal-construction-admin', 'admin', 'realm-admin'}


def stored_login(request, path, username, owner):
    """The stored credentials while their login exists, else None. Those of a deleted login are set aside."""
    if not path.exists():
        return None
    account = json.loads(path.read_text())
    if account.get('username') != username or account.get('managedBy', owner) != owner:
        raise RuntimeError('Stored credentials belong to another login; refusing changes')
    try:
        _, _, actual = request(f"{USERS}/{account['id']}")
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        refuse_taken_name(request, username)
        path.rename(path.with_name(f"{path.stem}.deleted-{account['id']}.json"))
        return None
    if actual['username'] != username or not actual['enabled']:
        raise RuntimeError('Managed review login is disabled or renamed; refusing changes')
    # The provider's profile policy may omit attributes it does not know. Ownership is the root-only
    # credential file with the exact ID.
    if not actual.get('email'):
        request(f"{USERS}/{account['id']}", {'email': username + '@example.invalid', 'emailVerified': False}, 'PUT')
    return account


def refuse_taken_name(request, username):
    _, _, found = request(USERS + '?' + urllib.parse.urlencode({'username': username, 'exact': 'true'}))
    if found:
        raise RuntimeError('This username exists with another ID than the stored one, or without stored credentials; '
                           'refusing to reset it. An administrator has to look at that login.')


def ensure_login(request, kind, folder):
    """Returns the stored account and whether it is new."""
    username, owner, first_name = LOGINS[kind]
    path = folder / f'{username}.json'
    primary = json.loads((folder / 'sidereal-review.json').read_text())
    account = stored_login(request, path, username, owner)
    created = account is None
    if created:
        refuse_taken_name(request, username)
        password = secrets.token_urlsafe(36)
        status, headers, _ = request(USERS, {
            'username': username, 'enabled': True, 'emailVerified': False,
            'firstName': first_name, 'lastName': 'Review', 'email': username + '@example.invalid',
            'attributes': {'sidereal_review_owner': [owner]}, 'requiredActions': [],
            'credentials': [{'type': 'password', 'value': password, 'temporary': False}],
        }, 'POST')
        if status != 201:
            raise RuntimeError('Review login was not created')
        account = {'id': headers['Location'].rsplit('/', 1)[1], 'username': username, 'password': password, 'managedBy': owner}
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
            json.dump(account, stream)
    if account['id'] == primary['id']:
        raise RuntimeError('This is the primary review login')
    _, _, roles = request(f"{USERS}/{account['id']}/role-mappings/realm")
    if PRIVILEGED & {role['name'] for role in roles}:
        raise RuntimeError('An ordinary review login has a privileged role')
    path.chmod(0o600)
    return account, created


def provider():
    admin = json.loads((ROOT / 'bootstrap-admin.json').read_text())
    with urllib.request.urlopen(urllib.request.Request(
        BASE + '/realms/master/protocol/openid-connect/token',
        data=urllib.parse.urlencode({'client_id': 'admin-cli', 'grant_type': 'password', **admin}).encode(),
    ), timeout=20) as response:
        headers = {'Authorization': 'Bearer ' + json.load(response)['access_token'], 'Content-Type': 'application/json'}

    def request(path, data=None, method=None):
        with urllib.request.urlopen(urllib.request.Request(
            BASE + path, headers=headers, method=method,
            data=json.dumps(data).encode() if data is not None else None,
        ), timeout=20) as response:
            body = response.read()
            return response.status, response.headers, json.loads(body) if body else None
    return request


if __name__ == '__main__':
    account, created = ensure_login(provider(), sys.argv[1], ROOT)
    print(json.dumps({'username': account['username'], 'created': created, 'privilegedRolesAssigned': False}))
