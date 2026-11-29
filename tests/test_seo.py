import json
import os
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from build_seo import NAMESPACE, XHTML_NAMESPACE, build_sitemaps, page_inputs
from indexnow import payload, submit


class SEOTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        public = self.root / 'public'
        (public / 'data/events').mkdir(parents=True)
        (public / 'assets').mkdir()
        (public / 'index.html').write_text('<link rel="canonical" href="https://go2-ai.com/">')
        (public / 'contact.html').write_text('<link rel="canonical" href="https://go2-ai.com/contact.html">')
        (public / 'data/index.json').write_text(json.dumps({
            'snapshot_id': 's1',
            'generated_at': '2026-10-03T08:00:00+00:00',
            'months': [{'month': '2026-10', 'path': 'events/2026-10.json', 'count': 1}],
            'event_locations': {'ev-1': '2026-10'},
        }))
        (public / 'data/catalog.json').write_text(json.dumps({
            'entities': [{'id': 'openai', 'name': 'OpenAI', 'enabled': True}],
            'people': [{'id': 'sam', 'name': 'Sam'}],
            'sources': [{'id': 'sam-blog', 'person_id': 'sam', 'entity_ids': ['openai']}],
        }))
        (public / 'data/pricing.json').write_text('{"version":1,"checked_at":"2026-10-03","plans":[]}')
        (public / 'data/events/2026-10.json').write_text(json.dumps({
            'snapshot_id': 's1',
            'events': [{
                'id': 'ev-1', 'entity_ids': ['openai'],
                'sources': [{'source_id': 'sam-blog'}],
                'published_at': '2026-10-03T08:00:00Z',
            }],
        }))
        (public / 'indexnow-key.txt').write_text('12345678abcdef12')
        (public / 'sitemap.xml').write_text(f'<urlset xmlns="{NAMESPACE}"><url><loc>https://go2-ai.com/</loc><lastmod>2026-10-03</lastmod></url><url><loc>https://go2-ai.com/contact.html</loc><lastmod>2026-10-03</lastmod></url></urlset>')
        self.git('init', '-q')
        self.commit('initial', '2026-10-03T08:00:00+00:00')
        self.destination = self.root / 'dist'
        self.destination.mkdir()

    def git(self, *args, env=None):
        return subprocess.run(['git', *args], cwd=self.root, env=env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, message, at):
        self.git('add', 'public')
        env = dict(os.environ, GIT_AUTHOR_DATE=at, GIT_COMMITTER_DATE=at)
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.com',
                 'commit', '-qm', message, env=env)

    def sitemap(self):
        build_sitemaps(self.root, self.destination)
        return {node.find(f'{{{NAMESPACE}}}loc').text:
                node.find(f'{{{NAMESPACE}}}lastmod').text
                for node in ET.parse(self.destination / 'sitemap.xml').getroot()}

    def test_dates_survive_rebuild_and_unrelated_commits(self):
        first = self.sitemap()
        self.assertEqual(first, self.sitemap())
        (self.root / 'README.md').write_text('unrelated')
        self.git('add', 'README.md')
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.com',
                 'commit', '-qm', 'docs')
        self.assertEqual(first, self.sitemap())
        self.assertEqual({datetime.fromisoformat(value) for value in first.values()},
                         {datetime.fromisoformat('2026-10-03T08:00:00+00:00')})

    def test_sharded_sitemaps_include_hreflang_and_remove_manifest(self):
        manifest = {
            'generated_at': '2026-10-08T03:00:00+00:00',
            'routes': [
                {'shard': 'pages', 'zh_path': '/', 'en_path': '/en/', 'lastmod': '2026-10-08T03:00:00+00:00', 'git_inputs': []},
                {'shard': 'pages', 'zh_path': '/contact.html', 'en_path': '/en/contact.html', 'lastmod': None, 'git_inputs': ['public/contact.html']},
                {'shard': 'entities', 'zh_path': '/entities/openai/', 'en_path': '/en/entities/openai/', 'lastmod': '2026-10-07T00:00:00+00:00', 'git_inputs': []},
                {'shard': 'events', 'zh_path': '/events/ev-1/', 'en_path': '/en/events/ev-1/', 'lastmod': '2026-10-06T00:00:00+00:00', 'git_inputs': []},
            ],
        }
        (self.destination / '.ssg-manifest.json').write_text(json.dumps(manifest))
        build_sitemaps(self.root, self.destination)
        self.assertFalse((self.destination / '.ssg-manifest.json').exists())

        idx = ET.parse(self.destination / 'sitemap_index.xml').getroot()
        locs = [n.find(f'{{{NAMESPACE}}}loc').text for n in idx]
        self.assertEqual(locs, [
            'https://go2-ai.com/sitemap-pages.xml',
            'https://go2-ai.com/sitemap-entities.xml',
            'https://go2-ai.com/sitemap-events.xml',
        ])
        events_xml = ET.parse(self.destination / 'sitemap-events.xml').getroot()
        self.assertEqual(len(events_xml), 2)
        first_links = [l.attrib for l in events_xml[0].findall(f'{{{XHTML_NAMESPACE}}}link')]
        self.assertEqual([d['hreflang'] for d in first_links], ['zh-CN', 'en', 'x-default'])
        full_xml = ET.parse(self.destination / 'sitemap.xml').getroot()
        self.assertEqual(len(full_xml), 8)

    def test_event_data_diff_targets_only_changed_event_entities_person_and_archive(self):
        base = self.git('rev-parse', 'HEAD')
        (self.root / 'public/data/index.json').write_text(json.dumps({
            'snapshot_id': 's2',
            'generated_at': '2026-10-08T03:00:00+00:00',
            'months': [{'month': '2026-10', 'path': 'events/2026-10.json', 'count': 2}],
            'event_locations': {'ev-1': '2026-10', 'ev-2': '2026-10'},
        }))
        (self.root / 'public/data/events/2026-10.json').write_text(json.dumps({
            'snapshot_id': 's2',
            'events': [
                {'id': 'ev-1', 'entity_ids': ['openai'], 'sources': [{'source_id': 'sam-blog'}], 'published_at': '2026-10-03T08:00:00Z'},
                {'id': 'ev-2', 'entity_ids': ['openai'], 'sources': [], 'published_at': '2026-10-08T02:00:00Z'},
            ],
        }))
        self.commit('news', '2026-10-08T03:00:00+00:00')
        urls = payload(self.root, base)['urlList']
        self.assertEqual(set(urls), {
            'https://go2-ai.com/', 'https://go2-ai.com/en/',
            'https://go2-ai.com/archive/2026-10/', 'https://go2-ai.com/en/archive/2026-10/',
            'https://go2-ai.com/events/ev-2/', 'https://go2-ai.com/en/events/ev-2/',
            'https://go2-ai.com/entities/openai/', 'https://go2-ai.com/en/entities/openai/',
        })
        self.assertNotIn('https://go2-ai.com/pricing/', urls)
        self.assertNotIn('https://go2-ai.com/events/ev-1/', urls)
        self.assertEqual(payload(self.root, self.git('rev-parse', 'HEAD'))['urlList'], [])

    def test_pricing_and_template_changes_notify_expected_urls(self):
        base = self.git('rev-parse', 'HEAD')
        (self.root / 'public/data/pricing.json').write_text('{"version":1,"checked_at":"2026-10-09","plans":[]}')
        self.commit('pricing', '2026-10-09T03:00:00+00:00')
        self.assertEqual(set(payload(self.root, base)['urlList']),
                         {'https://go2-ai.com/pricing/', 'https://go2-ai.com/en/pricing/'})

        base2 = self.git('rev-parse', 'HEAD')
        (self.root / 'public/assets/i18n.js').write_text('updated translations')
        self.commit('translations', '2026-10-10T03:00:00+00:00')
        full = payload(self.root, base2)['urlList']
        self.assertIn('https://go2-ai.com/en/events/ev-1/', full)
        self.assertIn('https://go2-ai.com/people/sam/', full)

    def test_only_canonical_pages_are_submitted_and_ownership_is_checked_first(self):
        data = payload(self.root, '0' * 40)
        self.assertIn('https://go2-ai.com/', data['urlList'])
        self.assertIn('https://go2-ai.com/en/events/ev-1/', data['urlList'])
        self.assertTrue(all('?' not in url and '#' not in url for url in data['urlList']))
        with patch('indexnow.urlopen') as network:
            network.return_value.__enter__.return_value.read.return_value = b'wrong key'
            with self.assertRaises(ValueError):
                submit(data)
            self.assertEqual(network.call_count, 1)
        with patch('indexnow.urlopen') as network:
            response = network.return_value.__enter__.return_value
            response.read.return_value = data['key'].encode()
            response.status = 202
            self.assertEqual(submit(data), 202)
            request = network.call_args.args[0]
            self.assertEqual(json.loads(request.data), data)

    def test_source_snapshot_does_not_require_git(self):
        import shutil
        shutil.rmtree(self.root / '.git')
        self.assertEqual(set(self.sitemap().values()), {'2026-10-03'})

    def test_google_verification_file_is_not_submitted_as_a_content_page(self):
        verification = self.root / 'public/googleea1ae096c73c02af.html'
        verification.write_text(f'google-site-verification: {verification.name}')
        self.assertEqual(set(self.sitemap()),
                         {'https://go2-ai.com/', 'https://go2-ai.com/contact.html'})
        verification.write_text('<html>accidental content page</html>')
        with self.assertRaisesRegex(ValueError, 'Missing canonical'):
            page_inputs(self.root)

    def test_unpublished_key_retries_without_notifying_search_engines(self):
        with patch('indexnow.urlopen', side_effect=URLError('not published yet')) as network:
            with patch('indexnow.time.sleep') as sleep:
                with self.assertRaises(URLError):
                    submit(payload(self.root))
                self.assertEqual(network.call_count, 3)
                self.assertEqual(sleep.call_count, 2)
                self.assertTrue(all(isinstance(call.args[0], str) for call in network.call_args_list))


if __name__ == '__main__':
    unittest.main()
