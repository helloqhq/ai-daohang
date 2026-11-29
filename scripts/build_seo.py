"""Build sharded canonical sitemaps with hreflang links using content history, never the build clock."""
import json
import re
import subprocess
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

ORIGIN = 'https://go2-ai.com'
NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9'
XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'
ET.register_namespace('', NAMESPACE)
ET.register_namespace('xhtml', XHTML_NAMESPACE)


def page_inputs(root):
    shared = ['public/assets/' + name for name in
              ('style.css', 'i18n.js', 'privacy.js', 'analytics.js', 'mark.svg')]
    pages = {}
    for page in sorted((root / 'public').glob('*.html')):
        content = page.read_text()
        if (re.fullmatch(r'google[0-9a-f]+\.html', page.name)
                and content.strip() == f'google-site-verification: {page.name}'):
            continue
        canonical = re.search(r'<link rel="canonical" href="([^"]+)"', content)
        if not canonical:
            raise ValueError(f'Missing canonical: {page.name}')
        inputs = [page.relative_to(root).as_posix(), *shared]
        if page.name == 'index.html':
            inputs += ['public/assets/' + name for name in
                       ('app.js', 'model.js', 'render.js', 'pricing.js')]
            inputs += [path.relative_to(root).as_posix() for path in
                       (root / 'public/data').glob('*.json')]
            inputs += [path.relative_to(root).as_posix() for path in
                       (root / 'public/data/events').glob('*.json')]
            inputs += ['scripts/prerender.mjs', 'scripts/ssg.mjs', 'scripts/build-pricing.mjs']
        else:
            inputs += ['public/assets/legal.js']
        pages[canonical.group(1)] = inputs
    return pages


def last_modified(root, inputs, fallback):
    dates = [fallback] if fallback else []
    if inputs:
        history = subprocess.run(['git', 'log', '-1', '--format=%cI', '--', *inputs],
                                 cwd=root, capture_output=True, text=True)
        if history.returncode == 0 and history.stdout.strip():
            dates.append(history.stdout.strip())
        changed = subprocess.run(['git', 'status', '--porcelain', '--', *inputs],
                                 cwd=root, capture_output=True, text=True)
        if changed.returncode == 0:
            for line in changed.stdout.splitlines():
                path = root / line[3:]
                if path.is_file():
                    dates.append(datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat())
    if not dates:
        return datetime.now(timezone.utc).isoformat()
    return max(dates, key=lambda value: datetime.fromisoformat(value).astimezone(timezone.utc))


def _write_xml(path, tree):
    ET.indent(tree)
    ET.ElementTree(tree).write(path, encoding='UTF-8', xml_declaration=True)


def _add_url_node(urlset, loc, modified, zh_url=None, en_url=None):
    node = ET.SubElement(urlset, f'{{{NAMESPACE}}}url')
    ET.SubElement(node, f'{{{NAMESPACE}}}loc').text = loc
    ET.SubElement(node, f'{{{NAMESPACE}}}lastmod').text = modified
    if zh_url and en_url:
        for hreflang, href in (('zh-CN', zh_url), ('en', en_url), ('x-default', zh_url)):
            ET.SubElement(node, f'{{{XHTML_NAMESPACE}}}link', {
                'rel': 'alternate',
                'hreflang': hreflang,
                'href': href,
            })


def build_sitemaps(root, destination):
    fallback = {}
    for existing_path in sorted((root / 'public').glob('sitemap*.xml')):
        if existing_path.name == 'sitemap_index.xml':
            continue
        existing = ET.parse(existing_path)
        for node in existing.getroot():
            loc = node.find(f'{{{NAMESPACE}}}loc')
            mod = node.find(f'{{{NAMESPACE}}}lastmod')
            if loc is not None and mod is not None and loc.text and mod.text:
                fallback[loc.text] = mod.text

    manifest_path = destination / '.ssg-manifest.json'
    if not manifest_path.exists():
        sitemap = ET.Element(f'{{{NAMESPACE}}}urlset')
        dates = []
        for url, inputs in page_inputs(root).items():
            modified = last_modified(root, inputs, fallback.get(url))
            dates.append(modified)
            _add_url_node(sitemap, url, modified)
        index = ET.Element(f'{{{NAMESPACE}}}sitemapindex')
        node = ET.SubElement(index, f'{{{NAMESPACE}}}sitemap')
        ET.SubElement(node, f'{{{NAMESPACE}}}loc').text = f'{ORIGIN}/sitemap.xml'
        ET.SubElement(node, f'{{{NAMESPACE}}}lastmod').text = max(
            dates, key=lambda value: datetime.fromisoformat(value).astimezone(timezone.utc))
        for filename, tree in [('sitemap.xml', sitemap), ('sitemap_index.xml', index)]:
            _write_xml(destination / filename, tree)
        return

    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    shards = {'pages': [], 'entities': [], 'events': []}
    for entry in manifest['routes']:
        shard = entry['shard']
        zh_url = f"{ORIGIN}{entry['zh_path']}"
        en_url = f"{ORIGIN}{entry['en_path']}"
        modified = entry.get('lastmod')
        if entry.get('git_inputs'):
            modified = last_modified(root, entry['git_inputs'], modified or fallback.get(zh_url))
        elif not modified:
            modified = fallback.get(zh_url) or manifest['generated_at']
        shards.setdefault(shard, []).append((zh_url, en_url, modified))

    index = ET.Element(f'{{{NAMESPACE}}}sitemapindex')
    full_urlset = ET.Element(f'{{{NAMESPACE}}}urlset')
    for shard_name in ('pages', 'entities', 'events'):
        entries = shards.get(shard_name, [])
        if not entries:
            continue
        urlset = ET.Element(f'{{{NAMESPACE}}}urlset')
        dates = []
        for zh_url, en_url, modified in entries:
            dates.append(modified)
            _add_url_node(urlset, zh_url, modified, zh_url, en_url)
            _add_url_node(urlset, en_url, modified, zh_url, en_url)
            _add_url_node(full_urlset, zh_url, modified, zh_url, en_url)
            _add_url_node(full_urlset, en_url, modified, zh_url, en_url)
        filename = f'sitemap-{shard_name}.xml'
        _write_xml(destination / filename, urlset)
        s_node = ET.SubElement(index, f'{{{NAMESPACE}}}sitemap')
        ET.SubElement(s_node, f'{{{NAMESPACE}}}loc').text = f'{ORIGIN}/{filename}'
        ET.SubElement(s_node, f'{{{NAMESPACE}}}lastmod').text = max(
            dates, key=lambda value: datetime.fromisoformat(value).astimezone(timezone.utc))

    _write_xml(destination / 'sitemap.xml', full_urlset)
    _write_xml(destination / 'sitemap_index.xml', index)
    manifest_path.unlink()
