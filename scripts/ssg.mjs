import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {dateKey,daysAgo,eventObjectIds,filterEvents,followingObjects,formatEventTime} from '../public/assets/model.js';
import {createEventRenderer,escape,safeURL} from '../public/assets/render.js';
import {INTERFACE_ZONES,LABELS,alternatePath,eventContent,rootPrefixForPath,translate} from '../public/assets/i18n.js';
import {renderPricing} from '../public/assets/pricing.js';
import {renderOfferPanels} from '../public/assets/pricing-offers.js';

export const ORIGIN='https://go2-ai.com';
const PUBLISHER={'@type':'Organization',name:'AI 简报',alternateName:'AI Brief',url:`${ORIGIN}/`};
const safeJsonLd=data=>JSON.stringify(data).replace(/</g,'\\u003c');

function toIsoLastmod(value,fallback) {
  if(!value) return fallback;
  if(/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00+08:00`;
  const parsed=new Date(value);
  return Number.isNaN(parsed.getTime())?fallback:parsed.toISOString();
}

function maxLastmod(values,fallback) {
  const valid=values.map(v=>toIsoLastmod(v,null)).filter(Boolean);
  if(!valid.length) return fallback;
  return valid.reduce((a,b)=>(new Date(a)>=new Date(b)?a:b));
}

function localizedName(record,language) {
  return language==='en'?record.name_en || record.name:record.name;
}

function entityCategoryLabel(entity,language) {
  if(entity.kind==='api_platform') return translate(language,'categoryPlatformLabel');
  return translate(language,entity.category==='model'?'categoryModelLabel':'categoryAgentLabel');
}

function translateStaticHtml(html,language) {
  const t=(key,values)=>translate(language,key,values);
  const labels=LABELS[language];
  const zone=INTERFACE_ZONES[language] || 'Asia/Shanghai';
  const abbr=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'short'}).formatToParts(new Date()).find(p=>p.type==='timeZoneName')?.value || '';
  let out=html.replace(/<html lang="[^"]*">/i,`<html lang="${language==='en'?'en':'zh-CN'}">`);
  out=out.replace(/(<([a-z0-9]+)([^>]*)\bdata-i18n="([^"]+)"([^>]*)>)([^<]*)(<\/\2>)/gi,(m,open,tag,pre,key,post,text,close)=>{
    const value=key==='timezone'?t('timezone',{zone:abbr}):t(key);
    return `${open}${escape(value)}${close}`;
  });
  out=out.replace(/(<([a-z0-9]+)([^>]*)\bdata-i18n-kind="([^"]+)"([^>]*)>)([^<]*)(<\/\2>)/gi,(m,open,tag,pre,kind,post,text,close)=>{
    return `${open}${escape(labels.kind[kind] || text)}${close}`;
  });
  for(const attr of ['aria-label','placeholder']) {
    const re=new RegExp(`data-i18n-${attr}="([^"]+)"([^>]*?)${attr}="[^"]*"`,'gi');
    out=out.replace(re,(m,key,mid)=>`data-i18n-${attr}="${key}"${mid}${attr}="${escape(t(key))}"`);
    const re2=new RegExp(`${attr}="[^"]*"([^>]*?)data-i18n-${attr}="([^"]+)"`,'gi');
    out=out.replace(re2,(m,mid,key)=>`${attr}="${escape(t(key))}"${mid}data-i18n-${attr}="${key}"`);
  }
  out=out.replace(/<button([^>]*?)data-language="zh"([^>]*?)aria-pressed="[^"]*"/gi,`<button$1data-language="zh"$2aria-pressed="${language==='zh'}"`);
  out=out.replace(/<button([^>]*?)data-language="en"([^>]*?)aria-pressed="[^"]*"/gi,`<button$1data-language="en"$2aria-pressed="${language==='en'}"`);
  out=out.replace(/(<span class="brand-name">)[^<]*(<\/span>)/gi,`$1${language==='en'?'AI Brief':'AI 简报'}$2`);
  out=out.replace(/(<b class="brand-name">)[^<]*(<\/b>)/gi,`$1${language==='en'?'AI Brief':'AI 简报'}$2`);
  return out;
}

function headHtml({title,description,path,zhPath,enPath,language,basePrefix,ogType='website',jsonLd=[],extraHead=''}) {
  const canonical=`${ORIGIN}${path}`;
  const zhUrl=`${ORIGIN}${zhPath}`;
  const enUrl=`${ORIGIN}${enPath}`;
  const siteName=language==='en'?'AI Brief':'AI 简报';
  const ldBlocks=(Array.isArray(jsonLd)?jsonLd:[jsonLd]).filter(Boolean).map(item=>`<script type="application/ld+json">${safeJsonLd(item)}</script>`).join('\n  ');
  return `<!doctype html>
<html lang="${language==='en'?'en':'zh-CN'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#101216">
  <meta name="description" content="${escape(description)}">
  <title>${escape(title)}</title>
  <link rel="canonical" href="${escape(canonical)}">
  <link rel="alternate" hreflang="zh-CN" href="${escape(zhUrl)}">
  <link rel="alternate" hreflang="en" href="${escape(enUrl)}">
  <link rel="alternate" hreflang="x-default" href="${escape(zhUrl)}">
  <meta property="og:type" content="${escape(ogType)}">
  <meta property="og:site_name" content="${escape(siteName)}">
  <meta property="og:title" content="${escape(title)}">
  <meta property="og:description" content="${escape(description)}">
  <meta property="og:url" content="${escape(canonical)}">
  <meta property="og:locale" content="${language==='en'?'en_US':'zh_CN'}">
  <meta property="og:locale:alternate" content="${language==='en'?'zh_CN':'en_US'}">
  ${ldBlocks}
  <link rel="icon" href="${basePrefix}assets/mark.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${basePrefix}assets/style.css">
  ${extraHead}
  <script type="module" src="${basePrefix}assets/app.js"></script>
</head>`;
}

function headerHtml({language,basePrefix,langPrefix,activeNav=''}) {
  const t=key=>translate(language,key);
  const brandName=language==='en'?'AI Brief':'AI 简报';
  return `<header class="site-header">
    <a class="brand" href="${langPrefix}" aria-label="${escape(t('home'))}"><img src="${basePrefix}assets/mark.svg" width="34" height="34" alt=""><span><span class="brand-name">${escape(brandName)}</span><span class="brand-en">AI BRIEF</span></span></a>
    <nav aria-label="${escape(t('navigation'))}"><a class="nav-button${activeNav==='feed'?' selected':''}" id="feed-nav" href="${langPrefix}"${activeNav==='feed'?' aria-current="page"':''}><span>${escape(t('feed'))}</span></a><a class="nav-button${activeNav==='pricing'?' selected':''}" id="pricing-nav" href="${langPrefix}pricing/"${activeNav==='pricing'?' aria-current="page"':''}><span>${escape(t('pricing'))}</span></a></nav>
    <div class="header-actions"><div class="language-switch" role="group" aria-label="${escape(t('language'))}"><button type="button" data-language="zh" lang="zh-CN" aria-pressed="${language==='zh'}">中文</button><button type="button" data-language="en" lang="en" aria-pressed="${language==='en'}">EN</button></div></div>
  </header>`;
}

function archiveLinksHtml({language,langPrefix,months}) {
  return months.map(m=>`<a href="${langPrefix}archive/${escape(m.month)}/">${escape(m.month)}</a>`).join('');
}

function footerHtml({language,basePrefix,langPrefix,months}) {
  const t=key=>translate(language,key);
  const brandName=language==='en'?'AI Brief':'AI 简报';
  return `<footer><b class="brand-name">${escape(brandName)}</b><nav class="footer-links" aria-label="${escape(t('footerNavigation'))}">${archiveLinksHtml({language,langPrefix,months})}<a href="${langPrefix}privacy.html" data-legal-link>${escape(t('privacy'))}</a><a href="${langPrefix}disclaimer.html" data-legal-link>${escape(t('disclaimer'))}</a><a href="${langPrefix}contact.html" data-legal-link>${escape(t('contact'))}</a><a href="${langPrefix}friends.html" data-legal-link>${escape(t('friends'))}</a><button type="button" data-cookie-settings hidden>${escape(t('cookieSettings'))}</button></nav><span class="footer-clock" id="footer-clock"></span><a href="#content"><span>${escape(t('top'))}</span> ↑</a></footer>`;
}

function breadcrumbHtml(items) {
  return `<nav class="breadcrumb" aria-label="Breadcrumb">${items.map((item,i)=>i<items.length-1?`<a href="${escape(item.href)}">${escape(item.label)}</a><span aria-hidden="true">/</span>`:`<span aria-current="page">${escape(item.label)}</span>`).join('')}</nav>`;
}

function breadcrumbJsonLd(items) {
  return {
    '@context':'https://schema.org',
    '@type':'BreadcrumbList',
    itemListElement:items.map((item,index)=>({'@type':'ListItem',position:index+1,name:item.label,item:`${ORIGIN}${item.absPath}`})),
  };
}

function renderEventList(events,catalog,language,basePrefix) {
  const zone=INTERFACE_ZONES[language] || 'Asia/Shanghai';
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const renderer=createEventRenderer(catalog,language,new Set(),{basePrefix,langPrefix});
  let lastDate='',html='';
  for(const event of events) {
    const d=dateKey(event.published_at,zone) || '';
    const dateLabel=d?d.replaceAll('-','.'):translate(language,'dateUnknown');
    if(dateLabel!==lastDate){html+=`<div class="date-heading">${escape(dateLabel)}</div>`;lastDate=dateLabel;}
    html+=renderer.card(event);
  }
  return html;
}

function entityHubLinksHtml(catalog,language,langPrefix) {
  const objects=followingObjects(catalog);
  const label=translate(language,'featuredEntities');
  const links=objects.map(obj=>{
    const href=obj.id.startsWith('person:')?`${langPrefix}people/${encodeURIComponent(obj.id.slice(7))}/`:`${langPrefix}entities/${encodeURIComponent(obj.id)}/`;
    return `<a href="${escape(href)}">${escape(localizedName(obj,language))}</a>`;
  }).join('');
  return `<div class="entity-hub-links" aria-label="${escape(label)}"><span class="entity-hub-label">${escape(label)}</span>${links}</div>`;
}

function renderHomePage({templateHtml,events,catalog,months,language,now,renderInitialFeed}) {
  const path=language==='en'?'/en/':'/';
  const basePrefix=rootPrefixForPath(path);
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const zone=INTERFACE_ZONES[language] || 'Asia/Shanghai';
  const feedHtml=renderInitialFeed(events,catalog,now,language,{basePrefix,langPrefix});
  const t=key=>translate(language,key);
  let html=translateStaticHtml(templateHtml,language);
  // Rewrite root-relative paths for /en/
  if(language==='en') {
    html=html
      .replace(/href="\.\/assets\//g,'href="../assets/')
      .replace(/src="\.\/assets\//g,'src="../assets/')
      .replace(/href="\.\/data\//g,'href="../data/')
      .replace(/href="\.\/pricing\/"/g,'href="./pricing/"')
      .replace(/<link rel="canonical" href="[^"]+">/,`<link rel="canonical" href="${ORIGIN}/en/">`)
      .replace(/<meta property="og:url" content="[^"]+">/,`<meta property="og:url" content="${ORIGIN}/en/">`)
      .replace(/<meta property="og:locale" content="[^"]+">/,`<meta property="og:locale" content="en_US">`)
      .replace(/<meta property="og:locale:alternate" content="[^"]+">/,`<meta property="og:locale:alternate" content="zh_CN">`)
      .replace(/<meta property="og:site_name" content="[^"]+">/,`<meta property="og:site_name" content="AI Brief">`)
      .replace(/<title>[^<]*<\/title>/,`<title>${escape(t('seoTitle'))}</title>`)
      .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${escape(t('description'))}">`)
      .replace(/<meta property="og:title" content="[^"]*">/,`<meta property="og:title" content="${escape(t('seoTitle'))}">`)
      .replace(/<meta property="og:description" content="[^"]*">/,`<meta property="og:description" content="${escape(t('description'))}">`)
      .replace(/title="AI 简报 · 计费快照"/,`title="${escape(t('pricingRSS'))}"`)
      .replace(/href="\.\/(privacy|disclaimer|contact|friends)\.html"/g,'href="./$1.html"');
  }
  const initialEvents=filterEvents(events,catalog,{category:'all',from:daysAgo(6,now,zone),to:daysAgo(0,now,zone)},zone).slice(0,18);
  const homeLd={
    '@context':'https://schema.org',
    '@type':'CollectionPage',
    name:t('seoTitle'),
    description:t('description'),
    url:`${ORIGIN}${path}`,
    inLanguage:language==='en'?'en':'zh-CN',
    mainEntity:{
      '@type':'ItemList',
      itemListElement:initialEvents.map((ev,i)=>({
        '@type':'ListItem',
        position:i+1,
        url:`${ORIGIN}${path}events/${encodeURIComponent(ev.id)}/`,
        name:eventContent(ev,language).title,
      })),
    },
  };
  html=html.replace('</head>',`  <script type="application/ld+json">${safeJsonLd(homeLd)}</script>\n</head>`);
  html=html
    .replace(/<!-- feed:start -->[\s\S]*?<!-- feed:end -->/,`<!-- feed:start -->${feedHtml}<!-- feed:end -->`)
    .replace(/<!-- entity-links:start -->[\s\S]*?<!-- entity-links:end -->/,`<!-- entity-links:start -->${entityHubLinksHtml(catalog,language,langPrefix)}<!-- entity-links:end -->`)
    .replace(/<!-- archive-links:start -->[\s\S]*?<!-- archive-links:end -->/,`<!-- archive-links:start -->${archiveLinksHtml({language,langPrefix,months})}<!-- archive-links:end -->`);
  return html;
}

function renderPricingPage({pricing,months,language,now}) {
  const path=language==='en'?'/en/pricing/':'/pricing/';
  const zhPath='/pricing/';
  const enPath='/en/pricing/';
  const basePrefix=rootPrefixForPath(path);
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const t=key=>translate(language,key);
  const title=t('pricingSeoTitle');
  const description=t('pricingDescription');
  const jsonLd=[
    {
      '@context':'https://schema.org',
      '@type':'CollectionPage',
      name:title,
      description,
      url:`${ORIGIN}${path}`,
      inLanguage:language==='en'?'en':'zh-CN',
      dateModified:pricing.checked_at,
      mainEntity:{
        '@type':'ItemList',
        numberOfItems:pricing.plans.length,
        itemListElement:pricing.plans.slice(0,50).map((plan,i)=>({
          '@type':'ListItem',
          position:i+1,
          name:`${plan.provider} · ${plan.name}`,
          url:plan.source_url,
        })),
      },
    },
    breadcrumbJsonLd([
      {label:t('feed'),absPath:language==='en'?'/en/':'/'},
      {label:t('pricing'),absPath:path},
    ]),
  ];
  const extraHead=`<link rel="alternate" type="application/rss+xml" title="${escape(t('pricingRSS'))}" href="${basePrefix}data/pricing.xml">`;
  const offersHtml=renderOfferPanels(pricing.plans,language,'all',now);
  const listHtml=renderPricing(pricing.plans,language,now,{offer:'all'});
  return `${headHtml({title,description,path,zhPath,enPath,language,basePrefix,jsonLd,extraHead})}
<body data-page="pricing">
  <a class="skip" href="#content"><span>${escape(t('skip'))}</span></a>
  ${headerHtml({language,basePrefix,langPrefix,activeNav:'pricing'})}
  <main id="content">
    ${breadcrumbHtml([{label:t('feed'),href:langPrefix},{label:t('pricing'),href:`${langPrefix}pricing/`}])}
    <section id="pricing-view" aria-labelledby="pricing-title">
      <div class="pricing-hero"><div><h1 id="pricing-title">${escape(t('pricingTitle'))}</h1></div><div class="pricing-subscribe" hidden><a href="${basePrefix}data/pricing.xml"><span aria-hidden="true">◔</span> <span>${escape(t('pricingRSS'))}</span> ↗</a><small>${escape(t('pricingRSSCopy'))}</small></div></div>
      <div id="pricing-offer-panels" class="pricing-offer-panels" role="group" aria-label="${escape(t('pricingOfferPanels'))}">${offersHtml}</div>
      <p class="pricing-offer-note">${escape(t('pricingOfferNote'))}</p>
      <div id="pricing-offer-controls" class="pricing-offer-controls" hidden><label><span class="sr-only">${escape(t('pricingOfferKind'))}</span><select id="pricing-offer-kind" aria-label="${escape(t('pricingOfferKind'))}"></select></label><label class="pricing-unavailable"><input type="checkbox" id="pricing-include-unavailable"><span>${escape(t('pricingOfferIncludeUnavailable'))}</span></label></div>
      <section class="pricing-filters" aria-label="${escape(t('pricingFilters'))}">
        <div class="category-buttons" role="group" aria-label="${escape(t('pricingFilters'))}"><button type="button" class="category selected" data-pricing-category="all" aria-pressed="true"><span>${escape(t('pricingAll'))}</span><span data-pricing-count>${pricing.plans.length}</span></button><button type="button" class="category" data-pricing-category="api" aria-pressed="false"><span>${escape(t('pricingAPI'))}</span><span data-pricing-count>—</span></button><button type="button" class="category" data-pricing-category="token-plan" aria-pressed="false"><span>${escape(t('pricingTokenPlan'))}</span><span data-pricing-count>—</span></button><button type="button" class="category" data-pricing-category="chat" aria-pressed="false"><span>${escape(t('pricingChat'))}</span><span data-pricing-count>—</span></button><button type="button" class="category" data-pricing-category="agent" aria-pressed="false"><span>${escape(t('pricingAgent'))}</span><span data-pricing-count>—</span></button></div>
        <div class="pricing-controls"><label class="search"><input id="pricing-search" type="search" placeholder="${escape(t('pricingSearch'))}" aria-label="${escape(t('pricingSearch'))}"></label><label><span class="sr-only">${escape(t('pricingProvider'))}</span><select id="pricing-provider" aria-label="${escape(t('pricingProvider'))}"><option value="">${escape(t('pricingAllProviders'))}</option></select></label><label><span class="sr-only">${escape(t('pricingCurrency'))}</span><select id="pricing-currency" aria-label="${escape(t('pricingCurrency'))}"><option value="">${escape(t('pricingAllCurrencies'))}</option><option value="USD">USD · $</option><option value="CNY">CNY · ¥</option><option value="CREDITS">Credits</option></select></label><button type="button" id="pricing-reset" class="text-button">${escape(t('reset'))}</button><span id="pricing-result-count" aria-live="polite">${escape(translate(language,'pricingResults',{count:pricing.plans.length}))}</span></div>
      </section>
      <p id="pricing-scroll-hint" class="pricing-scroll-hint" hidden>${escape(t('pricingScroll'))}</p>
      <div id="pricing-list" aria-busy="false">${listHtml}</div>
    </section>
  </main>
  ${footerHtml({language,basePrefix,langPrefix,months})}
</body>
</html>`;
}

function renderEventPage({event,catalog,months,language}) {
  const zhPath=`/events/${encodeURIComponent(event.id)}/`;
  const enPath=`/en/events/${encodeURIComponent(event.id)}/`;
  const path=language==='en'?enPath:zhPath;
  const basePrefix=rootPrefixForPath(path);
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const t=key=>translate(language,key);
  const labels=LABELS[language];
  const content=eventContent(event,language);
  const siteTitle=language==='en'?'AI Brief':'AI 简报';
  const title=`${content.title}｜${siteTitle}`;
  const description=content.summary.slice(0,220);
  const renderer=createEventRenderer(catalog,language,new Set(),{basePrefix,langPrefix});
  const objects=followingObjects(catalog);
  const objList=eventObjectIds(event,catalog).map(id=>objects.find(x=>x.id===id)).filter(Boolean);
  const primaryObj=objList[0];
  const crumbs=[{label:t('feed'),href:langPrefix,absPath:language==='en'?'/en/':'/'}];
  if(primaryObj) {
    const objSub=primaryObj.id.startsWith('person:')?`people/${encodeURIComponent(primaryObj.id.slice(7))}/`:`entities/${encodeURIComponent(primaryObj.id)}/`;
    crumbs.push({label:localizedName(primaryObj,language),href:`${langPrefix}${objSub}`,absPath:`${language==='en'?'/en':''}/${objSub}`});
  }
  crumbs.push({label:content.title,href:`${langPrefix}events/${encodeURIComponent(event.id)}/`,absPath:path});
  const citations=event.sources.map(s=>safeURL(s.url)).filter(u=>u!=='#');
  const articleLd={
    '@context':'https://schema.org',
    '@type':'NewsArticle',
    headline:content.title,
    description:content.summary,
    inLanguage:content.lang==='zh'?'zh-CN':'en',
    articleSection:labels.kind[event.kind],
    mainEntityOfPage:`${ORIGIN}${path}`,
    publisher:PUBLISHER,
    ...(event.published_at?{datePublished:event.published_at}:{}),
    ...(event.updated_at?{dateModified:event.updated_at}:{}),
    ...(objList.length?{about:objList.map(o=>({'@type':o.id.startsWith('person:')?'Person':'Thing',name:localizedName(o,language),url:`${ORIGIN}${language==='en'?'/en':''}/${o.id.startsWith('person:')?`people/${encodeURIComponent(o.id.slice(7))}/`:`entities/${encodeURIComponent(o.id)}/`}`}))}:{}),
    ...(citations.length?{citation:citations}:{}),
  };
  const jsonLd=[articleLd,breadcrumbJsonLd(crumbs)];
  const fullTime=formatEventTime(event.published_at,event.date_precision,language);
  return `${headHtml({title,description,path,zhPath,enPath,language,basePrefix,ogType:'article',jsonLd})}
<body data-page="static">
  <a class="skip" href="#content"><span>${escape(t('skip'))}</span></a>
  ${headerHtml({language,basePrefix,langPrefix,activeNav:'feed'})}
  <main id="content" class="event-page">
    ${breadcrumbHtml(crumbs)}
    <article itemscope itemtype="https://schema.org/NewsArticle">
      <meta itemprop="inLanguage" content="${content.lang==='zh'?'zh-CN':'en'}">
      <header class="event-page-header">
        <div class="event-page-meta">${renderer.tags(event)}<span class="kind-tag ${escape(event.kind)}" itemprop="articleSection">${escape(labels.kind[event.kind])}</span>${event.corrections?.length?`<span class="corrected-tag">${escape(t('corrected'))}</span>`:''}<time${event.published_at?` itemprop="datePublished" datetime="${escape(event.published_at)}"`:''}>${escape(fullTime)}</time></div>
        <h1 itemprop="headline" lang="${content.lang}">${escape(content.title)}</h1>
      </header>
      <div class="event-page-body">
        ${renderer.eventDetails(event,{standalone:true})}
        ${content.importance_reason?`<section class="event-importance"><h2>${escape(t('importanceReasonHeading'))}</h2><p lang="${content.lang}">${escape(content.importance_reason)}</p></section>`:''}
      </div>
    </article>
  </main>
  ${footerHtml({language,basePrefix,langPrefix,months})}
</body>
</html>`;
}

function renderEntityPage({entity,events,catalog,pricing,months,language}) {
  const zhPath=`/entities/${encodeURIComponent(entity.id)}/`;
  const enPath=`/en/entities/${encodeURIComponent(entity.id)}/`;
  const path=language==='en'?enPath:zhPath;
  const basePrefix=rootPrefixForPath(path);
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const t=key=>translate(language,key);
  const name=localizedName(entity,language);
  const title=translate(language,'entitySeoTitle',{name});
  const entityDesc=language==='en'?(entity.description_en || entity.description_zh):(entity.description_zh || entity.description_en);
  const description=entityDesc || translate(language,'entityDescription',{name,count:events.length});
  const entitySources=catalog.sources.filter(s=>s.entity_ids.includes(entity.id) && s.verification==='verified');
  const pricingProvider=entity.pricing_provider || '';
  const hasPricing=pricingProvider?pricing.plans.some(p=>p.provider===pricingProvider):(entity.pricing_product_ids||[]).some(pid=>pricing.plans.some(p=>p.product_id===pid));
  const pricingHref=pricingProvider?`${langPrefix}pricing/?provider=${encodeURIComponent(pricingProvider)}`:`${langPrefix}pricing/`;
  const schemaType=entity.kind==='application' || entity.kind==='runtime' || entity.kind==='framework'?'SoftwareApplication':'Organization';
  const sameAs=[entity.official_url,...entitySources.filter(s=>!s.person_id).map(s=>s.url)].filter(Boolean);
  const jsonLd=[
    {
      '@context':'https://schema.org',
      '@type':'CollectionPage',
      name:title,
      description,
      url:`${ORIGIN}${path}`,
      inLanguage:language==='en'?'en':'zh-CN',
      mainEntity:{
        '@type':schemaType,
        name,
        ...(entityDesc?{description:entityDesc}:{}),
        ...(entity.official_url?{url:entity.official_url}:{}),
        ...(sameAs.length?{sameAs:[...new Set(sameAs)]}:{}),
      },
    },
    breadcrumbJsonLd([
      {label:t('feed'),absPath:language==='en'?'/en/':'/'},
      {label:name,absPath:path},
    ]),
  ];
  const listHtml=events.length?renderEventList(events,catalog,language,basePrefix):`<div class="empty-state"><p>${escape(t('noEntityUpdates'))}</p></div>`;
  return `${headHtml({title,description,path,zhPath,enPath,language,basePrefix,jsonLd})}
<body data-page="static">
  <a class="skip" href="#content"><span>${escape(t('skip'))}</span></a>
  ${headerHtml({language,basePrefix,langPrefix,activeNav:'feed'})}
  <main id="content">
    ${breadcrumbHtml([{label:t('feed'),href:langPrefix},{label:name,href:`${langPrefix}entities/${encodeURIComponent(entity.id)}/`}])}
    <section class="entity-hero">
      <p class="legal-eyebrow">${escape(entityCategoryLabel(entity,language))}</p>
      <h1>${escape(name)}</h1>
      ${entityDesc?`<p class="entity-desc">${escape(entityDesc)}</p>`:''}
      <div class="entity-actions">
        ${entity.official_url?`<a class="entity-action-link" href="${escape(safeURL(entity.official_url))}" target="_blank" rel="noopener noreferrer">${escape(t('officialSite'))} ↗</a>`:''}
        ${hasPricing?`<a class="entity-action-link" href="${escape(pricingHref)}">${escape(t('relatedPricing'))} ↗</a>`:''}
        <span class="entity-stats">${escape(translate(language,'entityEventsCount',{count:events.length}))}</span>
      </div>
      ${entitySources.length?`<div class="entity-sources-bar" aria-label="${escape(t('verifiedSourcesLabel'))}">${entitySources.map(s=>`<a class="entity-source-pill" href="${escape(safeURL(s.url))}" target="_blank" rel="noopener noreferrer">${escape(localizedName(s,language))} ↗</a>`).join('')}</div>`:''}
    </section>
    <section class="feed-column" aria-label="${escape(t('updateList'))}">
      <div id="feed-list">${listHtml}</div>
    </section>
  </main>
  ${footerHtml({language,basePrefix,langPrefix,months})}
</body>
</html>`;
}

function renderPersonPage({person,events,catalog,months,language}) {
  const zhPath=`/people/${encodeURIComponent(person.id)}/`;
  const enPath=`/en/people/${encodeURIComponent(person.id)}/`;
  const path=language==='en'?enPath:zhPath;
  const basePrefix=rootPrefixForPath(path);
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const t=key=>translate(language,key);
  const name=localizedName(person,language);
  const title=translate(language,'personSeoTitle',{name});
  const role=language==='en'?(person.role_en || person.role || ''):(person.role || '');
  const personDesc=language==='en'?(person.description_en || person.description_zh):(person.description_zh || person.description_en);
  const description=personDesc || translate(language,'personDescription',{name,count:events.length});
  const relatedEntities=(person.entity_ids||[]).map(id=>catalog.entities.find(e=>e.id===id)).filter(Boolean);
  const personSources=catalog.sources.filter(s=>s.person_id===person.id && s.verification==='verified');
  const sameAs=[person.official_url,...personSources.map(s=>s.url)].filter(Boolean);
  const jsonLd=[
    {
      '@context':'https://schema.org',
      '@type':'ProfilePage',
      name:title,
      description,
      url:`${ORIGIN}${path}`,
      inLanguage:language==='en'?'en':'zh-CN',
      mainEntity:{
        '@type':'Person',
        name,
        ...(personDesc?{description:personDesc}:{}),
        ...(role?{jobTitle:role}:{}),
        ...(sameAs.length?{sameAs:[...new Set(sameAs)]}:{}),
      },
    },
    breadcrumbJsonLd([
      {label:t('feed'),absPath:language==='en'?'/en/':'/'},
      {label:name,absPath:path},
    ]),
  ];
  const listHtml=events.length?renderEventList(events,catalog,language,basePrefix):`<div class="empty-state"><p>${escape(t('noEntityUpdates'))}</p></div>`;
  return `${headHtml({title,description,path,zhPath,enPath,language,basePrefix,jsonLd})}
<body data-page="static">
  <a class="skip" href="#content"><span>${escape(t('skip'))}</span></a>
  ${headerHtml({language,basePrefix,langPrefix,activeNav:'feed'})}
  <main id="content">
    ${breadcrumbHtml([{label:t('feed'),href:langPrefix},{label:name,href:`${langPrefix}people/${encodeURIComponent(person.id)}/`}])}
    <section class="entity-hero">
      <p class="legal-eyebrow">${escape(t('categoryPersonLabel'))}${role?` · ${escape(role)}`:''}</p>
      <h1>${escape(name)}</h1>
      ${personDesc?`<p class="entity-desc">${escape(personDesc)}</p>`:''}
      <div class="entity-actions">
        ${person.official_url?`<a class="entity-action-link" href="${escape(safeURL(person.official_url))}" target="_blank" rel="noopener noreferrer">${escape(t('officialSite'))} ↗</a>`:''}
        ${relatedEntities.map(e=>`<a class="entity-action-link" href="${escape(`${langPrefix}entities/${encodeURIComponent(e.id)}/`)}">${escape(localizedName(e,language))}</a>`).join('')}
        <span class="entity-stats">${escape(translate(language,'entityEventsCount',{count:events.length}))}</span>
      </div>
      ${personSources.length?`<div class="entity-sources-bar" aria-label="${escape(t('verifiedSourcesLabel'))}">${personSources.map(s=>`<a class="entity-source-pill" href="${escape(safeURL(s.url))}" target="_blank" rel="noopener noreferrer">${escape(localizedName(s,language))} ↗</a>`).join('')}</div>`:''}
    </section>
    <section class="feed-column" aria-label="${escape(t('updateList'))}">
      <div id="feed-list">${listHtml}</div>
    </section>
  </main>
  ${footerHtml({language,basePrefix,langPrefix,months})}
</body>
</html>`;
}

function renderArchivePage({monthObj,events,catalog,months,monthIndex,language}) {
  const month=monthObj.month;
  const zhPath=`/archive/${month}/`;
  const enPath=`/en/archive/${month}/`;
  const path=language==='en'?enPath:zhPath;
  const basePrefix=rootPrefixForPath(path);
  const langPrefix=language==='en'?`${basePrefix}en/`:basePrefix;
  const t=key=>translate(language,key);
  const heading=translate(language,'archiveTitle',{month});
  const siteTitle=language==='en'?'AI Brief':'AI 简报';
  const title=`${heading}｜${siteTitle}`;
  const description=translate(language,'archiveDescription',{month,count:events.length});
  const newer=months[monthIndex-1];
  const older=months[monthIndex+1];
  const jsonLd=[
    {
      '@context':'https://schema.org',
      '@type':'CollectionPage',
      name:title,
      description,
      url:`${ORIGIN}${path}`,
      inLanguage:language==='en'?'en':'zh-CN',
      mainEntity:{
        '@type':'ItemList',
        numberOfItems:events.length,
        itemListElement:events.slice(0,50).map((ev,i)=>({
          '@type':'ListItem',
          position:i+1,
          url:`${ORIGIN}${language==='en'?'/en':''}/events/${encodeURIComponent(ev.id)}/`,
          name:eventContent(ev,language).title,
        })),
      },
    },
    breadcrumbJsonLd([
      {label:t('feed'),absPath:language==='en'?'/en/':'/'},
      {label:heading,absPath:path},
    ]),
  ];
  return `${headHtml({title,description,path,zhPath,enPath,language,basePrefix,jsonLd})}
<body data-page="static">
  <a class="skip" href="#content"><span>${escape(t('skip'))}</span></a>
  ${headerHtml({language,basePrefix,langPrefix,activeNav:'feed'})}
  <main id="content">
    ${breadcrumbHtml([{label:t('feed'),href:langPrefix},{label:heading,href:`${langPrefix}archive/${month}/`}])}
    <section class="entity-hero">
      <p class="legal-eyebrow">${escape(t('archiveBreadcrumb'))}</p>
      <h1>${escape(heading)}</h1>
      <p class="entity-desc">${escape(description)}</p>
    </section>
    <section class="feed-column" aria-label="${escape(t('updateList'))}">
      <div id="feed-list">${renderEventList(events,catalog,language,basePrefix)}</div>
      <nav class="archive-nav" aria-label="${escape(t('monthlyArchive'))}">
        ${older?`<a href="${langPrefix}archive/${escape(older.month)}/">← ${escape(t('prevMonth'))} (${escape(older.month)})</a>`:'<span></span>'}
        ${newer?`<a href="${langPrefix}archive/${escape(newer.month)}/">${escape(t('nextMonth'))} (${escape(newer.month)}) →</a>`:'<span></span>'}
      </nav>
    </section>
  </main>
  ${footerHtml({language,basePrefix,langPrefix,months})}
</body>
</html>`;
}

function renderLegalMirror(sourceHtml,filename,language) {
  const pageKey=filename.replace('.html','');
  const zhPath=`/${filename}`;
  const enPath=`/en/${filename}`;
  const path=language==='en'?enPath:zhPath;
  const t=key=>translate(language,key);
  let out=translateStaticHtml(sourceHtml,language);
  const hreflangTags=`  <link rel="alternate" hreflang="zh-CN" href="${ORIGIN}${zhPath}">\n  <link rel="alternate" hreflang="en" href="${ORIGIN}${enPath}">\n  <link rel="alternate" hreflang="x-default" href="${ORIGIN}${zhPath}">`;
  out=out.replace(/<link rel="canonical" href="[^"]+">/,`<link rel="canonical" href="${ORIGIN}${path}">\n${hreflangTags}`);
  if(language==='en') {
    out=out
      .replace(/<title>[^<]*<\/title>/,`<title>${escape(`${t(pageKey)} · ${t('title')}`)}</title>`)
      .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${escape(t(`${pageKey}Description`))}">`)
      .replace(/href="\.\/assets\//g,'href="../assets/')
      .replace(/src="\.\/assets\//g,'src="../assets/');
  }
  return out;
}

export function generateLlmsTxt({catalog,index,pricing}) {
  const models=catalog.entities.filter(e=>e.enabled!==false && e.category==='model' && e.kind!=='api_platform');
  const agents=catalog.entities.filter(e=>e.enabled!==false && e.category==='agent');
  const platforms=catalog.entities.filter(e=>e.enabled!==false && e.kind==='api_platform');
  const people=catalog.people || [];
  const lineForEntity=e=>`- [${e.name_en || e.name} (${e.name})](${ORIGIN}/en/entities/${e.id}/) · [中文](${ORIGIN}/entities/${e.id}/): ${e.description_en || e.description_zh || ''}`;
  const lineForPerson=p=>`- [${p.name_en || p.name}](${ORIGIN}/en/people/${p.id}/) · [中文](${ORIGIN}/people/${p.id}/): ${p.description_en || p.description_zh || ''}`;
  return [
    '# AI 简报 · AI Brief (go2-ai.com)',
    '',
    '> Bilingual (Simplified Chinese & English) static AI intelligence brief tracking foundation model vendors, coding agents, API platforms, verified leadership accounts, and verified model/agent pricing plans.',
    '',
    `- Snapshot ID: \`${index.snapshot_id}\``,
    `- Total curated events: ${Object.keys(index.event_locations).length}`,
    `- Verified pricing plans: ${pricing.plans.length} (checked ${pricing.checked_at})`,
    '',
    '## Core Pages',
    '',
    `- [Updates Feed (中文)](${ORIGIN}/): Latest curated AI model, coding agent and platform releases.`,
    `- [Updates Feed (English)](${ORIGIN}/en/): English edition with Pacific Time timestamps.`,
    `- [Pricing & Free Allowances (中文)](${ORIGIN}/pricing/): API, Token Plan, Chat and Agent pricing comparison.`,
    `- [Pricing & Free Allowances (English)](${ORIGIN}/en/pricing/): English pricing comparison and offer tracker.`,
    ...index.months.map(m=>`- [Archive ${m.month}](${ORIGIN}/archive/${m.month}/) · [English](${ORIGIN}/en/archive/${m.month}/) (${m.count} events)`),
    '',
    '## Structured Data Endpoints',
    '',
    `- [Index JSON](${ORIGIN}/data/index.json): Snapshot version, month index, and event location map.`,
    `- [Catalog JSON](${ORIGIN}/data/catalog.json): Entities, verified sources, people, and platforms metadata.`,
    `- [Pricing JSON](${ORIGIN}/data/pricing.json): Verified API, token plan, chat and agent pricing snapshot.`,
    `- [Pricing RSS](${ORIGIN}/data/pricing.xml): Pricing and model rights update feed.`,
    `- [Coverage JSON](${ORIGIN}/data/coverage.json): Source collection status and review windows.`,
    `- [Subscriptions OPML](${ORIGIN}/data/subscriptions.opml): Enabled RSS/Atom feed list.`,
    '',
    '## Model Vendors & Brands',
    '',
    ...models.map(lineForEntity),
    '',
    '## Coding Agents & Frameworks',
    '',
    ...agents.map(lineForEntity),
    '',
    '## API & Routing Platforms',
    '',
    ...platforms.map(lineForEntity),
    '',
    '## AI Leaders & Researchers',
    '',
    ...people.map(lineForPerson),
    '',
  ].join('\n');
}

async function writeRoute(destination,routePath,html) {
  const rel=routePath.replace(/^\//,'');
  const file=rel.endsWith('.html')?join(destination,rel):join(destination,rel,'index.html');
  await mkdir(dirname(file),{recursive:true});
  await writeFile(file,html,'utf8');
}

export async function generateSite({destination,index,catalog,monthsData,pricing,renderInitialFeed,now=new Date()}) {
  const allEvents=monthsData.flatMap(m=>m.events);
  const months=index.months;
  const manifest=[];
  const templateHtml=await readFile(join(destination,'index.html'),'utf8');

  // 1. Home pages (/ and /en/)
  await writeRoute(destination,'/',renderHomePage({templateHtml,events:allEvents,catalog,months,language:'zh',now,renderInitialFeed}));
  await writeRoute(destination,'/en/',renderHomePage({templateHtml,events:allEvents,catalog,months,language:'en',now,renderInitialFeed}));
  manifest.push({shard:'pages',zh_path:'/',en_path:'/en/',lastmod:toIsoLastmod(index.generated_at,now.toISOString()),git_inputs:['public/index.html','public/data/index.json']});

  // 2. Pricing pages (/pricing/ and /en/pricing/)
  await writeRoute(destination,'/pricing/',renderPricingPage({pricing,months,language:'zh',now}));
  await writeRoute(destination,'/en/pricing/',renderPricingPage({pricing,months,language:'en',now}));
  manifest.push({shard:'pages',zh_path:'/pricing/',en_path:'/en/pricing/',lastmod:toIsoLastmod(pricing.checked_at,now.toISOString()),git_inputs:['public/data/pricing.json','public/assets/pricing.js']});

  // 3. Legal & friends pages (update zh canonical/hreflang + generate /en/*.html)
  for(const filename of ['privacy.html','disclaimer.html','contact.html','friends.html']) {
    const raw=await readFile(join(destination,filename),'utf8');
    await writeRoute(destination,`/${filename}`,renderLegalMirror(raw,filename,'zh'));
    await writeRoute(destination,`/en/${filename}`,renderLegalMirror(raw,filename,'en'));
    manifest.push({shard:'pages',zh_path:`/${filename}`,en_path:`/en/${filename}`,lastmod:null,git_inputs:[`public/${filename}`,'public/assets/legal.js','public/assets/i18n.js','public/assets/style.css']});
  }

  // 4. Archive pages (/archive/YYYY-MM/ and /en/archive/YYYY-MM/)
  for(let i=0;i<months.length;i++) {
    const monthObj=months[i];
    const monthEvents=monthsData[i].events.slice().sort((a,b)=>(b.published_at||'').localeCompare(a.published_at||''));
    const lastmod=maxLastmod(monthEvents.flatMap(e=>[e.updated_at,e.published_at]),toIsoLastmod(monthObj.max_date,index.generated_at));
    await writeRoute(destination,`/archive/${monthObj.month}/`,renderArchivePage({monthObj,events:monthEvents,catalog,months,monthIndex:i,language:'zh'}));
    await writeRoute(destination,`/en/archive/${monthObj.month}/`,renderArchivePage({monthObj,events:monthEvents,catalog,months,monthIndex:i,language:'en'}));
    manifest.push({shard:'pages',zh_path:`/archive/${monthObj.month}/`,en_path:`/en/archive/${monthObj.month}/`,lastmod,git_inputs:[]});
  }

  // 5. Entity pages (/entities/<id>/ and /en/entities/<id>/)
  const activeEntities=catalog.entities.filter(e=>e.enabled!==false);
  for(const entity of activeEntities) {
    const entityEvents=allEvents.filter(ev=>eventObjectIds(ev,catalog).includes(entity.id)).sort((a,b)=>(b.published_at||'').localeCompare(a.published_at||''));
    const lastmod=maxLastmod(entityEvents.flatMap(e=>[e.updated_at,e.published_at]),toIsoLastmod(index.generated_at,now.toISOString()));
    const zhPath=`/entities/${encodeURIComponent(entity.id)}/`;
    const enPath=`/en/entities/${encodeURIComponent(entity.id)}/`;
    await writeRoute(destination,zhPath,renderEntityPage({entity,events:entityEvents,catalog,pricing,months,language:'zh'}));
    await writeRoute(destination,enPath,renderEntityPage({entity,events:entityEvents,catalog,pricing,months,language:'en'}));
    manifest.push({shard:'entities',zh_path:zhPath,en_path:enPath,lastmod,git_inputs:[]});
  }

  // 6. People pages (/people/<id>/ and /en/people/<id>/)
  for(const person of (catalog.people || [])) {
    const personKey=`person:${person.id}`;
    const personEvents=allEvents.filter(ev=>eventObjectIds(ev,catalog).includes(personKey)).sort((a,b)=>(b.published_at||'').localeCompare(a.published_at||''));
    const lastmod=maxLastmod(personEvents.flatMap(e=>[e.updated_at,e.published_at]),toIsoLastmod(index.generated_at,now.toISOString()));
    const zhPath=`/people/${encodeURIComponent(person.id)}/`;
    const enPath=`/en/people/${encodeURIComponent(person.id)}/`;
    await writeRoute(destination,zhPath,renderPersonPage({person,events:personEvents,catalog,months,language:'zh'}));
    await writeRoute(destination,enPath,renderPersonPage({person,events:personEvents,catalog,months,language:'en'}));
    manifest.push({shard:'entities',zh_path:zhPath,en_path:enPath,lastmod,git_inputs:[]});
  }

  // 7. Event detail pages (/events/<id>/ and /en/events/<id>/)
  for(const event of allEvents) {
    const zhPath=`/events/${encodeURIComponent(event.id)}/`;
    const enPath=`/en/events/${encodeURIComponent(event.id)}/`;
    const lastmod=maxLastmod([event.updated_at,event.published_at],toIsoLastmod(index.generated_at,now.toISOString()));
    await writeRoute(destination,zhPath,renderEventPage({event,catalog,months,language:'zh'}));
    await writeRoute(destination,enPath,renderEventPage({event,catalog,months,language:'en'}));
    manifest.push({shard:'events',zh_path:zhPath,en_path:enPath,lastmod,git_inputs:[]});
  }

  // 8. GEO llms.txt & internal manifest for build_seo.py
  await writeFile(join(destination,'llms.txt'),generateLlmsTxt({catalog,index,pricing}),'utf8');
  await writeFile(join(destination,'.ssg-manifest.json'),JSON.stringify({generated_at:index.generated_at,routes:manifest},null,2),'utf8');

  return {
    routes:manifest.length*2,
    events:allEvents.length,
    entities:activeEntities.length,
    people:(catalog.people||[]).length,
    archives:months.length,
  };
}
