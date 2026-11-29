import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLanguage,pathLanguage,alternatePath,rootPrefixForPath,translate,eventContent,coverageNote,CLOCK_ZONES} from '../public/assets/i18n.js';
import {filterEvents} from '../public/assets/model.js';

test('explicit URL language wins over saved preference and browser languages',()=>{
  assert.equal(resolveLanguage('?lang=en','zh',['zh-CN']),'en');
  assert.equal(resolveLanguage('?lang=zh','en',['en-US']),'zh');
  assert.equal(resolveLanguage('?lang=unknown','en',['zh-CN']),'en');
  assert.equal(resolveLanguage('','zh',['en-US']),'zh');
  assert.equal(resolveLanguage('','en',['zh-CN']),'en');
});
test('browser languages select the first supported language, including regional and script variants',()=>{
  for(const [languages,expected] of [
    [['zh-CN','en-US'],'zh'],
    [['en-US','zh-CN'],'en'],
    [['ja-JP','zh-CN','en-US'],'zh'],
    [['ja-JP','en-GB','zh-CN'],'en'],
    [['zh-TW'],'zh'],[['zh-HK'],'zh'],[['zh-Hant'],'zh'],
    [['ZH-hant-TW'],'zh'],[['EN-gb'],'en'],
    [['zh'],'zh'],[['en'],'en'],
  ]) assert.equal(resolveLanguage('','unknown',languages),expected,JSON.stringify(languages));
});
test('missing, invalid and unsupported language preferences fall back to English',()=>{
  assert.equal(resolveLanguage('','unknown'),'en');
  for(const languages of [[],['ja-JP'],['fr-FR','de-DE'],[undefined,null,'',42,'english','zho']]) {
    assert.equal(resolveLanguage('?lang=unknown',null,languages),'en');
  }
  assert.equal(resolveLanguage('?lang=unknown','unknown',['zh-CN']),'zh');
});
test('partial translations fall back as a complete article',()=>{
  const event={title_zh:'中文标题',summary_zh:'中文摘要',key_points_zh:['关键点'],importance_reason_zh:'入选理由',title_en:'English title'};
  assert.equal(eventContent(event,'en').lang,'zh');
  Object.assign(event,{summary_en:'Summary',key_points_en:['Key point'],importance_reason_en:'Impact'});
  assert.equal(eventContent(event,'en').title,'English title');
  assert.equal(eventContent(event,'zh').title,'中文标题');
  event.key_points_en=['  '];
  assert.equal(eventContent(event,'en').lang,'zh');
});
test('search finds both languages and translated topic labels without duplicating events',()=>{
  const catalog={entities:[{id:'moonshot',name:'月之暗面',name_en:'Moonshot AI',aliases:['kimi'],category:'model'}]};
  const event={id:'kimi-update',published_at:'2026-10-03',entity_ids:['moonshot'],kind:'update',topics:['critical_fix'],title_zh:'重要更新',summary_zh:'修复问题',key_points_zh:['授权'],title_en:'Important update',summary_en:'Fixes authentication',key_points_en:['OAuth']};
  for(const query of ['重要','authentication','OAuth','Moonshot','月之暗面','Critical fix','关键修复']) {
    assert.deepEqual(filterEvents([event],catalog,{category:'all',query}).map(e=>e.id),['kimi-update']);
  }
});
test('counts and source coverage notes use the selected language',()=>{
  assert.equal(translate('en','coverageSummary',{checked:2,total:3,failed:1}),'2 / 3 sources retrieved · 1 restricted');
  assert.equal(coverageNote({note:'RSS 订阅待配置'},'en'),'RSS feed not configured.');
  assert.equal(coverageNote({note:'RSS HTTP 403'},'en'),'RSS HTTP 403');
  assert.equal(coverageNote({note:'新的说明',note_en:'New note'},'en'),'New note');
});
test('footer clock label and zone follow the interface language',()=>{
  assert.equal(translate('zh','clock',{time:'10-17 14:32'}),'北京时间 10-17 14:32');
  assert.equal(translate('en','clock',{time:'10-16 23:32'}),'Pacific Time 10-16 23:32');
  assert.deepEqual(CLOCK_ZONES,{zh:'Asia/Shanghai',en:'America/Los_Angeles'});
  assert.equal(translate('zh','timezone'),'北京时间 UTC+8');
  assert.equal(translate('en','timezone',{zone:'PDT'}),'Pacific Time PDT');
});
test('pathLanguage, alternatePath and rootPrefixForPath map bilingual MPA routes deterministically',()=>{
  assert.equal(pathLanguage('/'),'zh');
  assert.equal(pathLanguage('/pricing/'),'zh');
  assert.equal(pathLanguage('/en'),'en');
  assert.equal(pathLanguage('/en/'),'en');
  assert.equal(pathLanguage('/en/events/foo/'),'en');
  assert.equal(alternatePath('/','en'),'/en/');
  assert.equal(alternatePath('/en/','zh'),'/');
  assert.equal(alternatePath('/pricing/','en'),'/en/pricing/');
  assert.equal(alternatePath('/en/pricing/','zh'),'/pricing/');
  assert.equal(alternatePath('/events/item-1/','en'),'/en/events/item-1/');
  assert.equal(alternatePath('/en/privacy.html','zh'),'/privacy.html');
  assert.equal(alternatePath('/privacy.html','en'),'/en/privacy.html');
  assert.equal(rootPrefixForPath('/'),'./');
  assert.equal(rootPrefixForPath('/en/'),'../');
  assert.equal(rootPrefixForPath('/pricing/'),'../');
  assert.equal(rootPrefixForPath('/en/pricing/'),'../../');
  assert.equal(rootPrefixForPath('/events/a/'),'../../');
  assert.equal(rootPrefixForPath('/en/events/a/'),'../../../');
  assert.equal(rootPrefixForPath('/privacy.html'),'./');
  assert.equal(rootPrefixForPath('/en/privacy.html'),'../');
});
