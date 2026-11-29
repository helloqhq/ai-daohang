import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {renderInitialFeed} from '../scripts/prerender.mjs';
import {generateSite,generateLlmsTxt} from '../scripts/ssg.mjs';
import {createEventRenderer,safeURL} from '../public/assets/render.js';

const catalog={entities:[{id:'agent',name:'工具',name_en:'Agent',category:'agent'}],sources:[{id:'official',name:'官方',name_en:'Official'}]};
const event={id:'one',entity_ids:['agent'],kind:'update',topics:[],title_zh:'更新 <script>',summary_zh:'摘要 & 说明',key_points_zh:['修复'],title_en:'Update',summary_en:'Summary',key_points_en:['Fix'],importance_reason_zh:'重要修复',importance_reason_en:'Important fix',published_at:'2026-10-03T08:00:00Z',date_precision:'datetime',sources:[{source_id:'official',url:'https://example.com/update',material_scope:'full_text'}]};

test('external links add the site source while preserving query encoding, fragments and existing attribution',()=>{
  assert.equal(safeURL('https://example.com/watch?v=123&q=a%20b#t=30'),'https://example.com/watch?v=123&q=a%20b&utm_source=go2-ai.com#t=30');
  assert.equal(safeURL('http://example.com/'),'http://example.com/?utm_source=go2-ai.com');
  const attributed='https://example.com/?utm_source=partner&utm_medium=referral#details';
  assert.equal(safeURL(attributed),attributed);
  const once=safeURL('https://example.com/');
  assert.equal(safeURL(once),once);
  for(const url of ['https://go2-ai.com/?lang=en#pricing','https://www.go2-ai.com/friends.html']) assert.equal(safeURL(url),url);
  for(const url of ['javascript:alert(1)','data:text/html,hello','mailto:hello@example.com','invalid']) assert.equal(safeURL(url),'#');
});

test('initial HTML contains the same first-page cards, grouping and seven-day range as the client',()=>{
  const events=Array.from({length:20},(_,i)=>({...event,id:`item-${i}`}));
  events.push({...event,id:'old',published_at:'2026-09-26T00:00:00Z'});
  events.push({...event,id:'future',published_at:'2026-10-05T00:00:00Z'});
  const html=renderInitialFeed(events,catalog,new Date('2026-10-04T00:00:00Z'));
  assert.equal((html.match(/<article /g)||[]).length,18);
  assert.equal((html.match(/class="date-heading"/g)||[]).length,1);
  assert.ok(html.includes(createEventRenderer(catalog,'zh').card(events[0])));
  assert.ok(html.includes('摘要 &amp; 说明'));
  assert.ok(html.includes('href="https://example.com/update?utm_source=go2-ai.com"'));
  assert.ok(!html.includes('data-event-id="old"'));
  assert.ok(!html.includes('data-event-id="future"'));
  assert.ok(!html.includes('<script>'));
});

test('shared card rendering preserves language, expanded state and unsafe-link protection',()=>{
  const html=createEventRenderer(catalog,'en',new Set(['one'])).card({...event,sources:[{...event.sources[0],url:'javascript:alert(1)'}]});
  assert.ok(html.includes('data-event-id="one" open'));
  assert.ok(html.includes('lang="en">Update'));
  assert.ok(html.includes('href="#"'));
  assert.ok(!html.includes('javascript:'));
});

test('an empty current range renders the existing empty state without stale news',()=>{
  const html=renderInitialFeed([event],catalog,new Date('2026-11-01T00:00:00Z'));
  assert.ok(html.includes('class="empty-state"'));
  assert.ok(!html.includes('<article'));
  assert.ok(!html.includes('loading-state'));
});

test('article semantics describe the rendered language, source date and citations without invented claims',()=>{
  const html=createEventRenderer(catalog,'en').card(event);
  assert.ok(html.includes('itemscope itemtype="https://schema.org/NewsArticle"'));
  assert.ok(html.includes('itemprop="headline" lang="en">Update'));
  assert.ok(html.includes('itemprop="description" lang="en">Summary'));
  assert.ok(html.includes('itemprop="inLanguage" content="en"'));
  assert.ok(html.includes('itemprop="datePublished" datetime="2026-10-03T08:00:00Z"'));
  assert.ok(html.includes('itemprop="citation" href="https://example.com/update?utm_source=go2-ai.com"'));
  assert.ok(!html.includes('itemprop="author"'));
  assert.ok(!html.includes('itemprop="dateModified"'));
  const fallback=createEventRenderer(catalog,'en').card({...event,key_points_en:[]});
  assert.ok(fallback.includes('itemprop="inLanguage" content="zh-CN"'));
  assert.ok(fallback.includes('itemprop="headline" lang="zh">更新 &lt;script&gt;'));
});

test('unknown dates and unsafe source URLs do not become structured date or citation claims',()=>{
  const html=createEventRenderer(catalog,'zh').card({...event,published_at:null,date_precision:'unknown',sources:[{...event.sources[0],url:'javascript:alert(1)'}]});
  assert.ok(!html.includes('itemprop="datePublished"'));
  assert.ok(!html.includes('itemprop="citation"'));
  assert.ok(html.includes('href="#"'));
  const dateOnly=createEventRenderer(catalog,'zh').card({...event,published_at:'2026-10-03',date_precision:'date'});
  assert.ok(dateOnly.includes('itemprop="datePublished" datetime="2026-10-03"'));
});

test('compact list times retain full accessible dates, literal date precision and standalone context',()=>{
  const renderer=createEventRenderer(catalog,'zh');
  const html=renderer.card(event);
  assert.match(html,/<time class="card-time" aria-label="2026-10-03 16时"[^>]*>16时<\/time>/);
  assert.ok(!renderer.eventDetails(event).includes('原始依据 · 2026-10-03'));
  assert.ok(renderer.eventDetails(event,{standalone:true}).includes('原始依据 · 2026-10-03 16时'));
  const dateOnly=renderer.card({...event,published_at:'2026-10-03',date_precision:'date'});
  assert.match(dateOnly,/<time class="card-time" aria-label="2026-10-03"[^>]*>仅日期<\/time>/);
  const unknown=renderer.card({...event,published_at:null,date_precision:'unknown'});
  assert.match(unknown,/<time class="card-time"[^>]*>日期待核实<\/time>/);
  const english=createEventRenderer(catalog,'en').card(event);
  assert.match(english,/<time class="card-time" aria-label="2026-10-03 01h"[^>]*>01h<\/time>/);
});

test('SSG generates bilingual pages, symmetric hreflang, JSON-LD, internal links and llms.txt',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ai-ssg-'));
  try {
    await cp(new URL('../public',import.meta.url),root,{recursive:true});
    const sampleCatalog={
      entities:[
        {id:'openai',name:'OpenAI',name_en:'OpenAI',category:'model',kind:'vendor',enabled:true,official_url:'https://openai.com/',description_zh:'OpenAI 简介',description_en:'OpenAI description',pricing_provider:'OpenAI'},
        {id:'codex',name:'Codex',name_en:'Codex',category:'agent',kind:'application',enabled:true,official_url:'https://github.com/openai/codex',description_zh:'Codex 简介',description_en:'Codex description'},
      ],
      people:[
        {id:'tibo',name:'Tibo',name_en:'Tibo',entity_ids:['openai','codex'],role:'负责人',role_en:'Lead',official_url:'https://x.com/thsottiaux',description_zh:'Tibo 简介',description_en:'Tibo bio'},
      ],
      sources:[
        {id:'tibo-x',name:'Tibo X',name_en:'Tibo X',entity_ids:['openai','codex'],person_id:'tibo',url:'https://x.com/thsottiaux',verification:'verified'},
      ],
      platforms:[],
    };
    const sampleEvents=[
      {
        id:'ev-1',entity_ids:['openai','codex'],kind:'update',topics:['feature'],
        title_zh:'测试动态一',summary_zh:'摘要一',key_points_zh:['要点一'],importance_reason_zh:'重要一',
        title_en:'Test Update 1',summary_en:'Summary 1',key_points_en:['Point 1'],importance_reason_en:'Reason 1',
        published_at:'2026-11-27T10:00:00Z',date_precision:'datetime',first_collected_at:'2026-11-27T10:05:00Z',updated_at:'2026-11-27T11:00:00Z',
        sources:[{source_id:'tibo-x',url:'https://x.com/thsottiaux/status/1',material_scope:'full_text'}],
      },
    ];
    const sampleIndex={snapshot_id:'snap1',generated_at:'2026-11-27T12:00:00Z',months:[{month:'2026-11',path:'events/2026-11.json',count:1,min_date:'2026-11-27',max_date:'2026-11-27T10:00:00Z'}],event_locations:{'ev-1':'2026-11'}};
    const samplePricing={version:1,checked_at:'2026-11-27',plans:[{id:'gpt-api',category:'api',provider:'OpenAI',name:'GPT API',currency:'USD',billing:'token',status:'verified',price:{input:1,output:2,cached:0.5,cache_write:null},scope_zh:'按量',scope_en:'Pay as you go',note_zh:'说明',note_en:'Note',source_url:'https://openai.com/api/pricing/',checked_at:'2026-11-27',updated_at:'2026-11-27'}]};

    const stats=await generateSite({
      destination:root,index:sampleIndex,catalog:sampleCatalog,
      monthsData:[{month:'2026-11',events:sampleEvents}],pricing:samplePricing,
      renderInitialFeed,now:new Date('2026-11-28T00:00:00Z'),
    });
    assert.equal(stats.events,1);

    // Check Chinese and English pairs & hreflang symmetry
    const checks=[
      ['index.html','zh-CN','https://go2-ai.com/','https://go2-ai.com/en/','href="./assets/style.css"'],
      ['en/index.html','en','https://go2-ai.com/en/','https://go2-ai.com/','href="../assets/style.css"'],
      ['pricing/index.html','zh-CN','https://go2-ai.com/pricing/','https://go2-ai.com/en/pricing/','href="../assets/style.css"'],
      ['en/pricing/index.html','en','https://go2-ai.com/en/pricing/','https://go2-ai.com/pricing/','href="../../assets/style.css"'],
      ['events/ev-1/index.html','zh-CN','https://go2-ai.com/events/ev-1/','https://go2-ai.com/en/events/ev-1/','href="../../assets/style.css"'],
      ['en/events/ev-1/index.html','en','https://go2-ai.com/en/events/ev-1/','https://go2-ai.com/events/ev-1/','href="../../../assets/style.css"'],
      ['entities/openai/index.html','zh-CN','https://go2-ai.com/entities/openai/','https://go2-ai.com/en/entities/openai/','href="../../assets/style.css"'],
      ['en/people/tibo/index.html','en','https://go2-ai.com/en/people/tibo/','https://go2-ai.com/people/tibo/','href="../../../assets/style.css"'],
      ['archive/2026-11/index.html','zh-CN','https://go2-ai.com/archive/2026-11/','https://go2-ai.com/en/archive/2026-11/','href="../../assets/style.css"'],
      ['en/privacy.html','en','https://go2-ai.com/en/privacy.html','https://go2-ai.com/privacy.html','href="../assets/style.css"'],
    ];
    for(const [rel,lang,canonical,alt,assetHref] of checks) {
      const html=await readFile(join(root,rel),'utf8');
      assert.ok(html.includes(`<html lang="${lang}">`),rel);
      assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`),rel);
      assert.ok(html.includes(`href="${alt}"`),rel);
      assert.ok(html.includes(assetHref),rel);
    }

    // Event detail page JSON-LD and body completeness
    const evZh=await readFile(join(root,'events/ev-1/index.html'),'utf8');
    assert.ok(evZh.includes('"@type":"NewsArticle"'));
    assert.ok(evZh.includes('"@type":"BreadcrumbList"'));
    assert.ok(evZh.includes('入选理由'));
    assert.ok(evZh.includes('重要一'));
    assert.ok(evZh.includes('href="../../entities/openai/"'));

    // Entity page excludes person social URL from Organization sameAs
    const entZh=await readFile(join(root,'entities/openai/index.html'),'utf8');
    assert.ok(entZh.includes('"@type":"Organization"'));
    assert.ok(!entZh.includes('"sameAs":["https://openai.com/","https://x.com/thsottiaux"]'));
    assert.ok(entZh.includes('../../pricing/?provider=OpenAI'));

    // English home page keeps static entity and archive links inside /en/
    const homeEn=await readFile(join(root,'en/index.html'),'utf8');
    assert.ok(homeEn.includes('href="../en/entities/openai/"'));
    assert.ok(homeEn.includes('href="../en/archive/2026-11/"'));
    assert.ok(!homeEn.includes('href="../entities/openai/"'));

    // llms.txt & manifest
    const llms=await readFile(join(root,'llms.txt'),'utf8');
    assert.ok(llms.includes('https://go2-ai.com/en/entities/openai/'));
    assert.ok(llms.includes('https://go2-ai.com/data/pricing.json'));
    const manifest=JSON.parse(await readFile(join(root,'.ssg-manifest.json'),'utf8'));
    assert.equal(manifest.routes.length,11);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
