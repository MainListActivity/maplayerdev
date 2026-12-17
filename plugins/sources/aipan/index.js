async function baseUrl() {
  const configured = await host.setting('baseUrl', 'https://www.aipan.me/');
  return configured || 'https://www.aipan.me/';
}
function abs(url, base) {
  try { return url ? new URL(url, base).href : ''; } catch (_) { return ''; }
}
function txt(el) {
  return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
const rawHtmlByDocument = new WeakMap();
function parseHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  rawHtmlByDocument.set(doc, html);
  return doc;
}
async function load(url) {
  const res = await host.fetch({ url, headers: { 'User-Agent': 'Mozilla/5.0 MaPlayer/1.0' } });
  if (res.status < 200 || res.status >= 300) {
    const e = new Error(`爱盼页面 HTTP ${res.status}`);
    e.code = 'UNAVAILABLE';
    throw e;
  }
  return parseHtml(res.body);
}
function parseCards(doc, base) {
  const items = [];
  const seen = new Set();
  const cards = [...doc.querySelectorAll('a.v2-cd[href]')];
  const fallback = cards.length ? [] : [...doc.querySelectorAll('main a[href^="/movie/"],main a[href^="/tv/"],main a[href^="/anime/"]')];
  for (const a of [...cards, ...fallback]) {
    const href = abs(a.getAttribute('href'), base);
    if (!href || seen.has(href) || !/\/(movie|tv|anime)\//.test(href)) continue;
    const title = txt(a.querySelector('.n,.name,.title')) || (a.getAttribute('aria-label') || '').replace(/^查看\s*/, '').trim() || txt(a);
    if (!title || title.length > 100) continue;
    const img = a.querySelector('img');
    const cover = img ? abs(img.getAttribute('src') || '', base) : '';
    const remark = txt(a.querySelector('.m,.remark,.meta'));
    seen.add(href);
    items.push({ title: title.slice(0, 80), url: href, cover, remark: remark.slice(0, 30) });
  }
  return items;
}
function pageShape(doc, base, items) {
  const cats = [
    { name: '最新发布', url: abs('/browse/latest', base) },
    { name: '华语热门', url: abs('/browse/huayu', base) },
    { name: '高分精选', url: abs('/browse/latest?imdbMin=8', base) },
    { name: '动画电影', url: abs('/browse/latest?genre=动画', base) },
    { name: 'Top250', url: abs('/top250', base) },
  ];
  let next = '';
  const nextA = [...doc.querySelectorAll('a[href]')].find((a) => /^›|^下一页$/.test(txt(a)));
  if (nextA) next = abs(nextA.getAttribute('href'), base);
  return {
    sections: items.length ? [{ title: '最新入库', items }] : [],
    categories: cats,
    searchAction: abs('/search', base),
    next,
  };
}
export async function home({ page = 1 } = {}) {
  const base = await baseUrl();
  const url = abs(page > 1 ? `/?page=${page}` : '/', base);
  const doc = await load(url);
  return pageShape(doc, url, parseCards(doc, url));
}
export async function category({ url }) {
  const doc = await load(url);
  return pageShape(doc, url, parseCards(doc, url));
}
export async function search({ query, page = 1 }) {
  const base = await baseUrl();
  const url = abs(`/search?q=${encodeURIComponent(query)}${page > 1 ? `&page=${page}` : ''}`, base);
  const doc = await load(url);
  return pageShape(doc, url, parseCards(doc, url));
}
export async function detail({ url }) {
  const doc = await load(url);
  const title = txt(doc.querySelector('h1')).slice(0, 80);
  const poster = doc.querySelector('.v2d-poster img,.poster img,img');
  const cover = poster ? abs(poster.getAttribute('src') || '', url) : '';
  const intro = txt(doc.querySelector('.v2d-syn,.synopsis,.intro')).slice(0, 600);
  const facts = txt(doc.querySelector('.v2d-facts'));
  const tags = [...doc.querySelectorAll('.v2d-tagrow a,.v2-tg')]
    .map((e) => txt(e)).filter((t) => t && t.length <= 20).slice(0, 10);
  const year = (facts.match(/(?:19|20)\d{2}/) || [tags.find((t) => /^(19|20)\d{2}$/.test(t)) || ''])[0];
  const lines = [];
  const seen = new Set();
  const raw = rawHtmlByDocument.get(doc) || '';
  const rowRe = /<div class="v2d-rrow"[\s\S]*?(?=<div class="v2d-rrow"|<\/div><\/section>|<\/section>|$)/g;
  for (const match of raw.matchAll(rowRe)) {
    const chunk = match[0];
    const href = (chunk.match(/href="(https?:\/\/pan\.quark\.cn\/s\/[^"?#<]+)[^"]*"/) || [])[1];
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const labelHtml = (chunk.match(/<span class="t">([\s\S]*?)<\/span>/) || [])[1] || '';
    const label = labelHtml.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() || `夸克线路 ${lines.length + 1}`;
    lines.push({ label: label.slice(0, 40), shareUrl: href, storage: 'quark' });
  }
  for (const a of doc.querySelectorAll('a[href*="pan.quark.cn/s/"]')) {
    const shareUrl = abs(a.getAttribute('href'), url).replace(/\\$/, '');
    if (!shareUrl || seen.has(shareUrl)) continue;
    seen.add(shareUrl);
    const structured = a.closest('.v2d-rrow,.resource-row');
    const row = structured || a.closest('li,div');
    let label = txt(structured && structured.querySelector('.t,.title,.name')) || txt(row && row.querySelector('.t,.title,.name')) || txt(structured) || txt(a);
    label = label.replace(/打开|复制|显示二维码|反馈失效/g, '').replace(/\s+/g, ' ').trim();
    if (!label || label.length > 40) label = `夸克线路 ${lines.length + 1}`;
    lines.push({ label: label.slice(0, 40), shareUrl, storage: 'quark' });
  }
  return {
    title,
    cover,
    intro,
    meta: facts.slice(0, 200),
    remark: '',
    year,
    tags,
    lines,
  };
}
