import {createEventRenderer,escape,safeURL} from './render.js';
import {dateKey,daysAgo,filterEvents,relevantMonths,coverageSummary,formatEventTime,formatClock,followingObjects,zoneAbbreviation} from './model.js';
import {LANGUAGES,alternatePath,coverageNote,INTERFACE_ZONES,LABELS,pathLanguage,rootPrefixForPath,translate} from './i18n.js';
import {createPrivacyPreferences,initCookieControls} from './privacy.js';
import {createPricingView} from './pricing.js';

const preferences=createPrivacyPreferences();
const pageMode=document.body?.dataset?.page || 'feed';
const currentPathLang=pathLanguage(location.pathname);
const basePrefix=rootPrefixForPath(location.pathname);
const langPrefix=currentPathLang==='en'?`${basePrefix}en/`:basePrefix;

// Smooth redirects for legacy ?lang= links and /#pricing hash URLs.
(function handleLegacyRedirects() {
  const url=new URL(location.href);
  const requestedLang=url.searchParams.get('lang');
  if(pageMode==='feed' && url.hash==='#pricing') {
    const targetLang=LANGUAGES.includes(requestedLang)?requestedLang:currentPathLang;
    url.searchParams.delete('lang');
    url.pathname=alternatePath('/pricing/',targetLang);
    url.hash='';
    location.replace(url.href);
    return;
  }
  if(LANGUAGES.includes(requestedLang)) {
    url.searchParams.delete('lang');
    if(requestedLang!==currentPathLang) {
      url.pathname=alternatePath(url.pathname,requestedLang);
      location.replace(url.href);
      return;
    }
    history.replaceState(null,'',url);
  }
})();

const showSources=new URLSearchParams(location.search).get('showSources')==='1';
let language=currentPathLang;
const cookieControls=initCookieControls(preferences,()=>language);
const t=(key,values)=>translate(language,key,values);
const zone=()=>INTERFACE_ZONES[language] || 'Asia/Shanghai';
const zoneOfDay=value=>dateKey(value,zone());
const name=record=>language==='en' ? record.name_en || record.name : record.name;
const labels=()=>LABELS[language];
const failure=(key,values)=>Object.assign(new Error(key),{key,values});
const $ = id => document.getElementById(id);
const pricingView=pageMode==='pricing'?createPricingView(()=>language,{basePrefix}):null;
const formatDate = value => {const d = zoneOfDay(value);return d ? d.replaceAll('-','.') : t('dateUnknown');};
const eventTime = event => formatEventTime(event.published_at,event.date_precision,language);
let clockTimer;
function renderClock(){const el=$('footer-clock');if(el)el.textContent=t('clock',{time:formatClock(new Date(),zone())});}
function scheduleClock(){clearTimeout(clockTimer);if(document.hidden)return;renderClock();clockTimer=setTimeout(scheduleClock,60000-Date.now()%60000+50);}
const state = {expanded:new Set(),catalog:null,index:null,coverage:null,events:new Map(),loaded:new Set(),filters:{category:'all',entity:'',kind:'',query:'',from:daysAgo(6,undefined,zone()),to:daysAgo(0,undefined,zone())},presetDays:7,visible:18,request:0,view:pageMode,detailId:null,error:null,ready:false,unavailable:false};

async function json(path, suffix='') {
  const response = await fetch(new URL(`${basePrefix}data/${path}${suffix}`,location.href),{cache:'no-cache'});
  if (!response.ok) throw failure('httpError',{status:response.status});
  return response.json();
}
function checkSnapshot(value) {if (value.snapshot_id !== state.index.snapshot_id) throw failure('snapshotError');}
function error(value) {state.error=value;if($('error-box')){$('error-box').hidden=false;$('error-box').textContent=t(value.key || 'loadError',value.values);}}
function renderer() {return createEventRenderer(state.catalog,language,state.expanded,{basePrefix,langPrefix});}
function tags(event) {return renderer().tags(event);}
function eventDetails(event,options) {return renderer().eventDetails(event,options);}
function card(event) {return renderer().card(event);}

async function loadMonths(from,to) {
  const requested=relevantMonths(state.index,from,to,zone());
  for (const month of requested) {
    if(state.loaded.has(month.month)) continue;
    const value=await json(month.path,`?v=${encodeURIComponent(state.index.snapshot_id)}`);
    checkSnapshot(value);
    for(const event of value.events) state.events.set(event.id,event);
    state.loaded.add(month.month);
  }
}
function updateCounts() {
  const all=[...state.events.values()];
  for(const [id,category] of [['count-all','all'],['count-model','model'],['count-agent','agent'],['count-platform','platform'],['count-person','person']]) {
    if($(id)) $(id).textContent=filterEvents(all,state.catalog,{...state.filters,category,entity:'',kind:'',query:''},zone()).length;
  }
}
function renderFeed() {
  const events=filterEvents([...state.events.values()],state.catalog,state.filters,zone());
  $('result-count').textContent=events.length ? String(events.length).padStart(2,'0') : '00';
  updateCounts();
  let lastDate='',out='';
  for(const event of events.slice(0,state.visible)) {
    const d=zoneOfDay(event.published_at);
    if(d!==lastDate){out+=`<div class="date-heading">${escape(formatDate(d))}</div>`;lastDate=d;}
    out+=card(event);
  }
  if(!out){
    const filtered=state.filters.query || state.filters.entity || state.filters.kind || state.filters.category!=='all';
    out=`<div class="empty-state"><div class="empty-mark" aria-hidden="true">∅</div><h3>${t(filtered?'noMatchesTitle':'noUpdatesTitle')}</h3><p>${t(filtered?'noMatchesCopy':'noUpdatesCopy')}</p>${filtered||showSources?`<button id="empty-reset">${t(filtered?'clearConditions':'coverageLink')}</button>`:''}${state.filters.from||state.filters.to?`<button id="empty-history">${t('viewAllHistory')}</button>`:''}</div>`;
  }
  $('feed-list').innerHTML=out;$('feed-list').setAttribute('aria-busy','false');
  $('more-button').hidden=events.length<=state.visible;
  $('empty-history')?.addEventListener('click',()=>setDateRange('all'));
  $('empty-reset')?.addEventListener('click',()=>{
    if(state.filters.query || state.filters.entity || state.filters.kind || state.filters.category!=='all') resetFilters();else switchView('sources');
  });
}
async function refreshFeed() {
  const request=++state.request;
  $('feed-list').setAttribute('aria-busy','true');
  try {await loadMonths(state.filters.from,state.filters.to);if(request===state.request) renderFeed();}
  catch(e){if(request===state.request){error(e);$('feed-list').setAttribute('aria-busy','false');}}
}
function fillEntities() {
  const values=followingObjects(state.catalog).filter(e=>e.category===state.filters.category);
  if(!values.some(e=>e.id===state.filters.entity)) state.filters.entity='';
  $('entity-filter').hidden=state.filters.category==='all';
  $('entity-filter').innerHTML=[{id:'',name:t('allEntities'),name_en:t('allEntities')},...values].map(e=>`<button type="button" data-entity="${escape(e.id)}" aria-pressed="${e.id===state.filters.entity}">${escape(name(e))}</button>`).join('');
}
function resetFilters() {
  Object.assign(state.filters,{category:'all',entity:'',kind:'',query:''});
  $('search-input').value='';$('kind-filter').value='';
  document.querySelectorAll('[data-category]').forEach(b=>{b.classList.toggle('selected',b.dataset.category==='all');b.setAttribute('aria-pressed',String(b.dataset.category==='all'));});
  fillEntities();state.visible=18;refreshFeed();
}
function setDateRange(days) {
  state.presetDays=days==='all'?null:Number(days);
  state.filters.from=days==='all'?'':daysAgo(Number(days)-1,undefined,zone());
  state.filters.to=days==='all'?'':daysAgo(0,undefined,zone());
  document.querySelectorAll('[data-days]').forEach(button=>{const selected=button.dataset.days===String(days);button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));});
  $('date-from').value=state.filters.from;$('date-to').value=state.filters.to;state.visible=18;refreshFeed();
}
function switchView(view) {
  if(view==='sources'&&!showSources) return;
  if($('feed-snapshot')) $('feed-snapshot').hidden=view!=='feed';
  state.view=view;
  if($('feed-view')) $('feed-view').hidden=view!=='feed';
  if($('sources-view')) $('sources-view').hidden=view!=='sources';
  const url=new URL(location.href);url.hash=view==='sources'?'sources':'';history.replaceState(null,'',url);
  for(const [id,name] of [['feed-nav','feed'],['sources-nav','sources']]){if($(id)){$(id).classList.toggle('selected',view===name);if(view===name)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current');}}
  if(view==='sources') renderSources();
}
function sourceStatus(info) {
  if(info.verification!=='verified') return [t('unverified'),'limited'];
  if(['failed','blocked'].includes(info.status)) return [t('restricted'),'failed'];
  if(info.pending_count) return [t('pendingCount',{count:info.pending_count}),'limited'];
  if(info.status==='success' && info.reviewed_through) return [t('reviewed'),''];
  if(info.status==='partial') return [t('partial'),'limited'];
  return [t(info.note==='RSS 订阅待配置'?'feedPending':'notCollected'),'limited'];
}
function renderSources() {
  if(!$('source-list') || !state.catalog || !state.coverage) return;
  const query=$('source-search').value.trim().toLowerCase();
  const coverage=new Map(state.coverage.sources.map(s=>[s.source_id,s]));
  $('source-list').innerHTML=state.catalog.sources.filter(s=>!query || [s.name,s.name_en,...s.entity_ids.flatMap(id=>{const entity=state.catalog.entities.find(e=>e.id===id);return entity?[entity.name,entity.name_en,...entity.aliases]:[id];})].join(' ').toLowerCase().includes(query)).map(s=>{
    const info=coverage.get(s.id)||{status:'not_attempted',verification:s.verification,pending_count:0};
    const [label,cls]=sourceStatus(info);
    return `<article class="source-card"><div class="source-platform">${escape(labels().platform[s.platform]||s.platform)}</div><h3>${escape(name(s))}</h3><span class="source-state ${cls}">● ${escape(label)}</span><p>${escape(coverageNote(info,language))}</p>${s.subscription_note?`<p>${escape(language==='en'?s.subscription_note_en || t('noteUnavailable'):s.subscription_note)}</p>`:''}<p>${t('lastAttempt')}: ${escape(info.last_attempt_at?formatDate(info.last_attempt_at):'—')}<br>${t('reviewCompleted')}: ${escape(info.reviewed_through?formatDate(info.reviewed_through):t('unconfirmed'))}</p><a href="${escape(safeURL(s.url))}" target="_blank" rel="noopener noreferrer">${t('original')} ↗</a>${s.feed_url?` · <a href="${escape(safeURL(s.feed_url))}" target="_blank" rel="noopener noreferrer">${t('rss')} ↗</a>`:` · <span class="source-platform">${t(s.feed_provider==='offline'?'offlineRSS':'rssPending')}</span>`}</article>`;
  }).join('') || `<p class="range-note">${t('noSources')}</p>`;
  $('platform-notes').innerHTML=state.catalog.platforms.map(p=>{
    const count=state.catalog.sources.filter(s=>s.platform===p.id && s.verification==='verified').length;
    return `<span class="platform-note">${escape(name(p))} · ${count?t('verifiedCount',{count}):t('accountsPending')}</span>`;
  }).join('');
}
async function detail(id) {
  try {
    let event=state.events.get(id);
    if(!event){const month=state.index.event_locations[id];if(!month)throw failure('relatedUnavailable');const file=state.index.months.find(m=>m.month===month);if(!file)throw failure('relatedIncomplete');const value=await json(file.path,`?v=${encodeURIComponent(state.index.snapshot_id)}`);checkSnapshot(value);value.events.forEach(e=>state.events.set(e.id,e));event=state.events.get(id);}
    if(!event) throw failure('relatedUnavailable');
    state.detailId=id;
    const content=eventContent(event,language);
    $('dialog-content').innerHTML=`<div class="card-meta">${tags(event)}<span class="kind-tag ${escape(event.kind)}">${labels().kind[event.kind]}</span></div><h2 id="dialog-title" class="dialog-title" lang="${content.lang}">${escape(content.title)}</h2>${eventDetails(event,{standalone:true})}`;
    if(!$('event-dialog').open) $('event-dialog').showModal();
  }catch(e){error(e);}
}
function applyLanguage() {
  document.documentElement.lang=language==='zh'?'zh-CN':'en';
  if(pageMode==='feed') {
    document.title=t('seoTitle');
    const desc=document.querySelector('meta[name="description"]');if(desc)desc.content=t('description');
    const ogTitle=document.querySelector('meta[property="og:title"]');if(ogTitle)ogTitle.content=t('seoTitle');
    const ogDesc=document.querySelector('meta[property="og:description"]');if(ogDesc)ogDesc.content=t('description');
    const ogLocale=document.querySelector('meta[property="og:locale"]');if(ogLocale)ogLocale.content=language==='zh'?'zh_CN':'en_US';
  }
  if(pageMode!=='static') {
    document.querySelectorAll('[data-i18n]').forEach(el=>el.textContent=t(el.dataset.i18n));
    document.querySelectorAll('[data-i18n="timezone"]').forEach(el=>el.textContent=t('timezone',{zone:zoneAbbreviation(zone())}));
    for(const attribute of ['aria-label','placeholder']) document.querySelectorAll(`[data-i18n-${attribute}]`).forEach(el=>el.setAttribute(attribute,t(el.getAttribute(`data-i18n-${attribute}`))));
    document.querySelectorAll('[data-i18n-kind]').forEach(el=>el.textContent=labels().kind[el.dataset.i18nKind]);
  }
  document.querySelectorAll('[data-language]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.language===language)));
  document.querySelectorAll('.brand-name').forEach(el=>el.textContent=language==='en'?'AI Brief':'AI 简报');
  cookieControls.refresh();
  if(pageMode==='pricing' && pricingView) pricingView.render();
  if(state.error && $('error-box') && !$('error-box').hidden) error(state.error);
  if(state.unavailable){if($('snapshot-time'))$('snapshot-time').textContent=t('unavailable');if($('feed-list'))$('feed-list').textContent=t('retry');}
}
function renderSnapshot() {
  if(!$('snapshot-time') || !state.index || !state.catalog || !state.coverage) return;
  const fullTime=formatEventTime(state.index.generated_at,'datetime',language);
  $('snapshot-time').innerHTML=`<span aria-hidden="true">${escape(t('snapshot',{time:fullTime.slice(5)}))}</span><span class="sr-only">${escape(t('snapshot',{time:fullTime}))}</span>`;
  $('snapshot-time').title=fullTime;
  if($('source-count')) $('source-count').textContent=state.catalog.sources.length;
  const summary=coverageSummary(state.coverage.sources);
  const stale=Date.now()-new Date(state.index.generated_at).getTime()>48*3600000;
  const incomplete=summary.failed||summary.pending||summary.complete<summary.total;
  if($('coverage-status')) $('coverage-status').textContent=t(stale?'stale':incomplete?'incomplete':'complete');
  if($('coverage-description')) $('coverage-description').textContent=t('coverageSummary',summary)+(summary.pending?t('pendingSuffix',{count:summary.pending}):'');
}
function setLanguage(next) {
  preferences.rememberLanguage(next);
  const target=new URL(location.href);
  target.searchParams.delete('lang');
  const nextPath=alternatePath(target.pathname,next);
  if(nextPath!==target.pathname || location.search.includes('lang=')) {
    target.pathname=nextPath;
    location.assign(target.href);
    return;
  }
}
function bindCommon() {
  document.addEventListener('visibilitychange',scheduleClock);
  document.querySelectorAll('[data-language]').forEach(button=>button.addEventListener('click',()=>setLanguage(button.dataset.language)));
  document.addEventListener('keydown',e=>{
    if(e.key==='/'&&!document.querySelector('dialog[open]')&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)){
      if(pageMode==='pricing' && $('pricing-search')){e.preventDefault();$('pricing-search').focus();}
      else if(pageMode==='feed' && $('search-input')){e.preventDefault();switchView('feed');$('search-input').focus();}
    }
  });
}
function bindFeed() {
  if($('sources-nav')) $('sources-nav').hidden=!showSources;
  if($('event-dialog')) {
    $('event-dialog').addEventListener('close',()=>{state.detailId=null;});
    $('dialog-close')?.addEventListener('click',()=>$('event-dialog').close());
    $('event-dialog').addEventListener('click',e=>{if(e.target===$('event-dialog')){const r=$('event-dialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('event-dialog').close();}});
  }
  $('sources-nav')?.addEventListener('click',()=>switchView('sources'));
  window.addEventListener('hashchange',()=>{if(location.hash==='#sources'&&showSources&&state.ready)switchView('sources');else if(state.view==='sources')switchView('feed');});
  $('filter-reset')?.addEventListener('click',resetFilters);
  document.querySelectorAll('[data-category]').forEach(button=>button.addEventListener('click',()=>{state.filters.category=button.dataset.category;state.filters.entity='';document.querySelectorAll('[data-category]').forEach(b=>{b.classList.toggle('selected',b===button);b.setAttribute('aria-pressed',String(b===button));});fillEntities();state.visible=18;refreshFeed();}));
  $('entity-filter')?.addEventListener('click',e=>{const button=e.target.closest('[data-entity]');if(!button)return;state.filters.entity=button.dataset.entity;$('entity-filter').querySelectorAll('[data-entity]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));state.visible=18;refreshFeed();});
  $('kind-filter')?.addEventListener('change',e=>{state.filters.kind=e.target.value;state.visible=18;refreshFeed();});
  $('feed-list')?.addEventListener('toggle',e=>{if(!e.target.matches('details[data-event-id]'))return;const id=e.target.dataset.eventId;if(e.target.open)state.expanded.add(id);else state.expanded.delete(id);},true);
  let debounce; $('search-input')?.addEventListener('input',e=>{clearTimeout(debounce);debounce=setTimeout(()=>{state.filters.query=e.target.value;state.visible=18;refreshFeed();},160);});
  document.querySelectorAll('[data-days]').forEach(button=>button.addEventListener('click',()=>setDateRange(button.dataset.days)));
  $('custom-date')?.addEventListener('click',()=>{$('custom-range').hidden=!$('custom-range').hidden;$('custom-date').setAttribute('aria-expanded',String(!$('custom-range').hidden));});
  $('date-apply')?.addEventListener('click',()=>{const from=$('date-from').value,to=$('date-to').value;if(from&&to&&from>to){error(failure('dateError'));return;}$('error-box').hidden=true;state.filters.from=from;state.filters.to=to;state.presetDays=null;document.querySelectorAll('[data-days]').forEach(b=>{b.classList.remove('selected');b.setAttribute('aria-pressed','false');});state.visible=18;refreshFeed();});
  $('more-button')?.addEventListener('click',()=>{state.visible+=18;renderFeed();});
  $('source-search')?.addEventListener('input',renderSources);
  document.addEventListener('click',e=>{const button=e.target.closest('[data-detail]');if(button) detail(button.dataset.detail);});
}
async function init() {
  bindCommon();
  applyLanguage();
  scheduleClock();
  if(pageMode==='pricing') {
    await pricingView.load();
    return;
  }
  if(pageMode==='static') {
    return;
  }
  bindFeed();
  if($('date-from')) $('date-from').value=state.filters.from;
  if($('date-to')) $('date-to').value=state.filters.to;
  for(let attempt=0;attempt<2;attempt++){
    try {
      const suffix=attempt?`?refresh=${Date.now()}`:'';
      [state.index,state.catalog,state.coverage]=await Promise.all([json('index.json',suffix),json('catalog.json',suffix),json('coverage.json',suffix)]);
      checkSnapshot(state.catalog);checkSnapshot(state.coverage);break;
    }catch(e){if(attempt===1){error(e);state.unavailable=true;$('snapshot-time').textContent=t('unavailable');$('feed-list').textContent=t('retry');$('feed-list').setAttribute('aria-busy','false');return;}}
  }
  state.ready=true;renderSnapshot();
  if(location.hash==='#sources' && showSources) switchView('sources');
  fillEntities();await refreshFeed();
}
init().catch(e=>error(e));
