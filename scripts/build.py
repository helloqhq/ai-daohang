#!/usr/bin/env python3
"""Validate one local snapshot and build bilingual static pages, GEO assets and sitemaps into dist/."""
import shutil
import subprocess
from pathlib import Path
from collector.pipeline import Pipeline
from build_seo import build_sitemaps

root = Path(__file__).resolve().parents[1]
result = Pipeline(root).validate()
destination = root / 'dist'
if destination.exists():
    shutil.rmtree(destination)
shutil.copytree(root / 'public', destination)
subprocess.run(['node', str(root / 'scripts/build-pricing.mjs'), str(destination)], check=True)
subprocess.run(['node', str(root / 'scripts/prerender.mjs'), str(destination)], check=True)
build_sitemaps(root, destination)
(destination / '.nojekyll').touch()
print(f"构建完成：{result['events']} 条事件 → dist/（双语静态多页 + llms.txt + 分片 Sitemap）")
