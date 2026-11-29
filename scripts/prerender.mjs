import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {daysAgo,dateKey,filterEvents} from '../public/assets/model.js';
import {createEventRenderer,escape} from '../public/assets/render.js';
import {INTERFACE_ZONES,translate} from '../public/assets/i18n.js';
import {validatePricing} from '../public/assets/pricing.js';
import {generateSite} from './ssg.mjs';

export function renderInitialFeed(events,catalog,now=new Date(),language='zh',options={}) {
  const zone=INTERFACE_ZONES[language] || 'Asia/Shanghai';
  const filtered=filterEvents(events,catalog,{category:'all',from:daysAgo(6,now,zone),to:daysAgo(0,now,zone)},zone);
  const renderer=createEventRenderer(catalog,language,new Set(),options);
  let lastDate='',html='';
  for(const event of filtered.slice(0,18)) {
    const date=dateKey(event.published_at,zone);
    if(date!==lastDate){html+=`<div class="date-heading">${escape(date.replaceAll('-','.'))}</div>`;lastDate=date;}
    html+=renderer.card(event);
  }
  return html || `<div class="empty-state"><div class="empty-mark" aria-hidden="true">∅</div><h3>${translate(language,'noUpdatesTitle')}</h3><p>${translate(language,'noUpdatesCopy')}</p></div>`;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const destination=process.argv[2];
  const readJSON=async path=>JSON.parse(await readFile(join(destination,'data',path),'utf8'));
  const index=await readJSON('index.json');
  const catalog=await readJSON('catalog.json');
  const monthsData=await Promise.all(index.months.map(month=>readJSON(month.path)));
  const pricing=validatePricing(await readJSON('pricing.json'));
  const stats=await generateSite({destination,index,catalog,monthsData,pricing,renderInitialFeed});
  console.log(`站点预渲染完成：${stats.routes} 个页面（${stats.events} 条事件、${stats.entities} 个关注对象、${stats.people} 位人物、${stats.archives} 个月度归档、双语首页与计费页）+ llms.txt`);
}
