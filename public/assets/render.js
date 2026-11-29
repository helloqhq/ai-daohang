import {followingObjects,eventObjectIds,formatEventTime} from './model.js';
import {translate,LABELS,eventContent} from './i18n.js';
export const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const safeURL = value => {
  try {
    const u=new URL(value);
    if(!['http:','https:'].includes(u.protocol)) return '#';
    if(!['go2-ai.com','www.go2-ai.com'].includes(u.hostname) && !u.searchParams.has('utm_source')) {
      u.search+=(u.search?'&':'?')+'utm_source=go2-ai.com';
    }
    return u.href;
  } catch {return '#';}
};

export function createEventRenderer(catalog,language,expanded=new Set(),options={}) {
  const basePrefix=options.basePrefix ?? './';
  const langPrefix=options.langPrefix ?? basePrefix;
  const t=(key,values)=>translate(language,key,values);
  const name=record=>language==='en' ? record.name_en || record.name : record.name;
  const labels=()=>LABELS[language];
  const eventTime=event=>formatEventTime(event.published_at,event.date_precision,language);
  const objectHref=id=>id.startsWith('person:')?`${langPrefix}people/${encodeURIComponent(id.slice(7))}/`:`${langPrefix}entities/${encodeURIComponent(id)}/`;
  function tags(event) {const objects=followingObjects(catalog);return eventObjectIds(event,catalog).map(id=>{const e=objects.find(x=>x.id===id);return e ? `<a class="entity-tag" href="${escape(objectHref(id))}">${escape(name(e))}</a>`:'';}).join('');}
  function sourceName(sourceId) {const source=catalog.sources.find(s=>s.id===sourceId);return source ? name(source) : sourceId;}
  function eventDetails(event,{standalone=false}={}) {
    const content=eventContent(event,language);
    const detailLink=standalone?'':`<div class="event-detail-nav"><a class="detail-page-link" href="${escape(`${langPrefix}events/${encodeURIComponent(event.id)}/`)}">${t('viewDetail')} ↗</a></div>`;
    return `${language==='en'&&content.lang==='zh'?`<span class="translation-notice">${t('chineseOnly')}</span>`:''}<p class="event-summary" itemprop="description" lang="${content.lang}">${escape(content.summary)}</p><ul class="key-points" lang="${content.lang}">${content.key_points.map(p=>`<li>${escape(p)}</li>`).join('')}</ul>${content.translation?`<h3>${translate(content.lang,'translation')}</h3><p class="event-summary" lang="${content.lang}">${escape(content.translation)}</p>`:''}${(event.corrections||[]).map(c=>`<div class="correction">${escape(formatEventTime(c.at,'datetime',language))} ${t('correction')}: <span lang="${language==='en'&&c.reason_en?'en':'zh'}">${escape(language==='en'?c.reason_en || c.reason_zh:c.reason_zh)}</span> <a href="${escape(safeURL(c.url))}" target="_blank" rel="noopener noreferrer">${t('evidence')} ↗</a></div>`).join('')}<div class="topics">${event.topics.map(topic=>`<span class="topic">${escape(labels().topic[topic] || topic)}</span>`).join('')}</div><div class="related-links">${(event.related_event_ids||[]).map(related=>`<a class="related-link" href="${escape(`${langPrefix}events/${encodeURIComponent(related)}/`)}">${t('related')} ↗</a>`).join('')}</div><div class="event-sources"><h4>${t('sourceEvidence')}${standalone?' · '+escape(eventTime(event)):''}</h4>${event.sources.map(source=>`<a${safeURL(source.url)!=='#'?' itemprop="citation"':''} href="${escape(safeURL(source.url))}" target="_blank" rel="noopener noreferrer">${escape(sourceName(source.source_id))} ↗<small>${t(source.material_scope==='metadata_only'?'metadata':source.material_scope==='partial_text'?'partialText':'fullText')}${source.evidence_locator?.start_seconds!=null?' · '+t('seconds',{seconds:escape(source.evidence_locator.start_seconds)}):''}</small></a>`).join('')}</div>${detailLink}`;
  }
  function card(event) {
    const content=eventContent(event,language);
    const fullTime=eventTime(event);
    const shortTime=event.date_precision==='datetime'&&event.published_at?.length>10?fullTime.replace(/^\d{4}-\d{2}-\d{2} /,''):event.date_precision==='date'?t('dateOnly'):fullTime;
    return `<article data-event-id="${escape(event.id)}" itemscope itemtype="https://schema.org/NewsArticle"><meta itemprop="inLanguage" content="${content.lang==='zh'?'zh-CN':'en'}"><details class="event-card" data-event-id="${escape(event.id)}"${expanded.has(event.id)?' open':''}><summary><span class="expand-icon" aria-hidden="true">›</span><h3 class="event-title" itemprop="headline" lang="${content.lang}">${escape(content.title)}</h3><div class="card-meta">${tags(event)}<span class="kind-tag ${escape(event.kind)}" itemprop="articleSection">${labels().kind[event.kind]}</span>${event.corrections?.length?`<span class="corrected-tag">${t('corrected')}</span>`:''}</div><time class="card-time" aria-label="${escape(fullTime)}" title="${escape(fullTime)}"${event.published_at?` itemprop="datePublished" datetime="${escape(event.published_at)}"`:''}>${escape(shortTime)}</time></summary><div class="event-body">${eventDetails(event)}</div></details></article>`;
  }
  return {tags,eventDetails,card};
}
