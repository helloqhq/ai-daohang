"""Notify IndexNow after deployment with data-level incremental URL diffing."""
import argparse
import json
import os
import re
import subprocess
import time
from pathlib import Path
from urllib.error import URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

ORIGIN = 'https://go2-ai.com'
LEGAL_PAGES = ('privacy.html', 'disclaimer.html', 'contact.html', 'friends.html')
SHARED_TEMPLATE_PREFIXES = (
    'public/index.html',
    'public/assets/',
    'scripts/ssg.mjs',
    'scripts/prerender.mjs',
    'scripts/build_seo.py',
    'scripts/build-pricing.mjs',
)


def _read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def _git_json(root, rev, rel_path):
    res = subprocess.run(['git', 'show', f'{rev}:{rel_path}'],
                         cwd=root, capture_output=True, text=True)
    if res.returncode != 0:
        return None
    try:
        return json.loads(res.stdout)
    except json.JSONDecodeError:
        return None


def _pair_urls(zh_path):
    en_path = '/en/' if zh_path == '/' else f'/en{zh_path}'
    return [f'{ORIGIN}{zh_path}', f'{ORIGIN}{en_path}']


def all_canonical_urls(root):
    urls = []
    urls.extend(_pair_urls('/'))
    pricing_path = root / 'public/data/pricing.json'
    if pricing_path.exists():
        urls.extend(_pair_urls('/pricing/'))
    for page in LEGAL_PAGES:
        if (root / 'public' / page).exists():
            urls.extend(_pair_urls(f'/{page}'))

    index_path = root / 'public/data/index.json'
    catalog_path = root / 'public/data/catalog.json'
    if index_path.exists():
        index = _read_json(index_path)
        for month in index.get('months', []):
            urls.extend(_pair_urls(f"/archive/{month['month']}/"))
        for event_id in index.get('event_locations', {}):
            urls.extend(_pair_urls(f"/events/{quote(event_id, safe='')}/"))
    if catalog_path.exists():
        catalog = _read_json(catalog_path)
        for entity in catalog.get('entities', []):
            if entity.get('enabled', True):
                urls.extend(_pair_urls(f"/entities/{quote(entity['id'], safe='')}/"))
        for person in catalog.get('people', []):
            urls.extend(_pair_urls(f"/people/{quote(person['id'], safe='')}/"))
    # Deduplicate while preserving order.
    return list(dict.fromkeys(urls))


def _event_person_ids(event, source_person_map):
    people = set()
    for src in event.get('sources', []):
        pid = source_person_map.get(src.get('source_id'))
        if pid:
            people.add(pid)
    return people


def payload(root, base=''):
    key = (root / 'public/indexnow-key.txt').read_text(encoding='utf-8').strip()
    if not re.fullmatch(r'[a-zA-Z0-9-]{8,128}', key):
        raise ValueError('Invalid IndexNow key')

    all_urls = all_canonical_urls(root)
    if not base or set(base) == {'0'}:
        urls = all_urls
    else:
        diff = subprocess.run(['git', 'diff', '--name-only', base, 'HEAD', '--', 'public', 'scripts', 'config'],
                              cwd=root, capture_output=True, text=True, check=True)
        changed = [line.strip() for line in diff.stdout.splitlines() if line.strip()]
        if not changed:
            urls = []
        elif any(path.startswith(SHARED_TEMPLATE_PREFIXES) for path in changed):
            urls = all_urls
        else:
            picked = []
            catalog_path = root / 'public/data/catalog.json'
            catalog = _read_json(catalog_path) if catalog_path.exists() else {}
            source_person_map = {s['id']: s['person_id'] for s in catalog.get('sources', []) if s.get('person_id')}

            if 'public/data/pricing.json' in changed:
                picked.extend(_pair_urls('/pricing/'))

            for page in LEGAL_PAGES:
                if f'public/{page}' in changed:
                    picked.extend(_pair_urls(f'/{page}'))

            event_files = [p for p in changed if p.startswith('public/data/events/') and p.endswith('.json')]
            if event_files:
                picked.extend(_pair_urls('/'))
                for rel in event_files:
                    month = Path(rel).stem
                    cur_file = root / rel
                    cur_events = {e['id']: e for e in _read_json(cur_file).get('events', [])} if cur_file.exists() else {}
                    old_doc = _git_json(root, base, rel) or {}
                    old_events = {e['id']: e for e in old_doc.get('events', [])}
                    changed_events = [ev for eid, ev in cur_events.items() if old_events.get(eid) != ev]
                    if changed_events or set(old_events) - set(cur_events):
                        picked.extend(_pair_urls(f'/archive/{month}/'))
                    for ev in changed_events:
                        picked.extend(_pair_urls(f"/events/{quote(ev['id'], safe='')}/"))
                        for eid in ev.get('entity_ids', []):
                            picked.extend(_pair_urls(f"/entities/{quote(eid, safe='')}/"))
                        for pid in _event_person_ids(ev, source_person_map):
                            picked.extend(_pair_urls(f"/people/{quote(pid, safe='')}/"))

            if 'public/data/catalog.json' in changed:
                old_cat = _git_json(root, base, 'public/data/catalog.json') or {}
                old_entities = {e['id']: e for e in old_cat.get('entities', [])}
                for e in catalog.get('entities', []):
                    if e.get('enabled', True) and old_entities.get(e['id']) != e:
                        picked.extend(_pair_urls(f"/entities/{quote(e['id'], safe='')}/"))
                old_people = {p['id']: p for p in old_cat.get('people', [])}
                for p in catalog.get('people', []):
                    if old_people.get(p['id']) != p:
                        picked.extend(_pair_urls(f"/people/{quote(p['id'], safe='')}/"))

            allowed = set(all_urls)
            urls = [u for u in dict.fromkeys(picked) if u in allowed]

    return {'host': 'go2-ai.com', 'key': key,
            'keyLocation': f'{ORIGIN}/indexnow-key.txt', 'urlList': urls[:10000]}


def submit(data):
    # The new ownership file must already be public before sending a notification.
    for attempt in range(3):
        try:
            with urlopen(data['keyLocation'], timeout=15) as response:
                if response.read().decode().strip() != data['key']:
                    raise ValueError('Published IndexNow key does not match; deploy the current build first')
            break
        except URLError:
            if attempt == 2:
                raise
            time.sleep(5)
    request = Request('https://api.indexnow.org/indexnow',
                      data=json.dumps(data).encode(),
                      headers={'Content-Type': 'application/json; charset=utf-8'})
    with urlopen(request, timeout=30) as response:
        if response.status not in (200, 202):
            raise ValueError(f'Unexpected IndexNow response: {response.status}')
        return response.status


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    data = payload(Path(__file__).resolve().parents[1], os.environ.get('INDEXNOW_BASE', ''))
    if args.dry_run:
        print(json.dumps(data, indent=2))
    elif data['urlList']:
        status = submit(data)
        print(f'IndexNow HTTP {status}: {len(data["urlList"])} URLs received; indexing is not guaranteed')
    else:
        print('No changed canonical pages; skipping IndexNow')
