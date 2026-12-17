async function baseUrl() {
  const configured = await host.setting('baseUrl', 'https://www.hamsterpan.com/');
  return configured || 'https://www.hamsterpan.com/';
}
function abs(url, base) {
  try { return url ? new URL(url, base).href : ''; } catch (_) { return ''; }
}
function txt(el) {
  return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}
async function load(url) {
  const res = await host.fetch({
    url,
    headers: {
      'User-Agent': 'Mozilla/5.0 MaPlayer/1.0',
      Accept: 'text/html,application/xhtml+xml',
    },
  });
  if (res.status < 200 || res.status >= 300) {
    const e = new Error(`仓鼠盘页面 HTTP ${res.status}`);
    e.code = 'UNAVAILABLE';
    throw e;
  }
  return { doc: parseHtml(res.body || ''), url };
}
function cleanTitle(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^【[^】]+】\s*/, '');
  s = s.replace(/[（(]?更新至.*$/, '');
  s = s.replace(/\s*附[^。；;]*?(?:季|集|部|版|篇).*$/, '');
  s = s.replace(/全\s*\d+\s*集(?:完结)?.*$/, '');
  s = s.replace(/\s*夸克网盘.*$/, '');
  s = s.replace(/\s*(?:百度|迅雷|阿里|UC)网盘.*$/i, '');
  s = s.replace(/\s*\d{8}期.*$/, '');
  s = s.replace(/\s+(?:哔哩哔哩|腾讯视频|芒果TV|优酷|爱奇艺|Netflix|NF|Disney\+?|Amazon|Prime Video).*$/i, '');
  s = s.replace(/\s+(?:8K|4K|2160P|1080P|720P|高清|超清|全\s*\d+\s*集|完整版|无损|MP4|MKV).*$/i, '');
  s = s.replace(/[（(](?:19|20)\d{2}[）)]\s*$/, '');
  s = s.replace(/\s(?:19|20)\d{2}\s*$/, '');
  return s.replace(/\s+/g, ' ').replace(/[\s·:：,，.。!！?？\-—_]+$/, '').trim().slice(0, 80);
}
function progressOf(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ');
  const hit = s.match(/更新至\s*[^\s，。；;]{1,18}|S\d{1,2}E\d{1,2}|全\s*\d+\s*集|完结\s*\d*\s*集?/i);
  return hit ? hit[0].replace(/\s+/g, '').slice(0, 28) : '';
}
function qualityOf(raw) {
  const s = String(raw || '');
  const hit = s.match(/8K|4K|2160P|1080P|720P|HDR|HEVC|杜比|无损/i);
  return hit ? hit[0].toUpperCase() : '';
}
function yearOf(raw) {
  return (String(raw || '').match(/(?:19|20)\d{2}/) || [''])[0];
}
function categories(base) {
  return [
    { name: '影视', url: abs('/category/movie', base) },
    { name: '动漫', url: abs('/category/anime', base) },
    { name: '综艺', url: abs('/category/zong-yi', base) },
  ];
}
function videoCategory(category) {
  if (!category) return true;
  return /影视|电影|剧集|电视剧|动漫|动画|综艺|短剧|纪录片/.test(category);
}
function itemFromAnchor(a, base, seen) {
  const href = abs(a.getAttribute('href'), base);
  if (!/\/r\/[a-z0-9-]+/i.test(href) || seen.has(href)) return null;
  seen.add(href);
  const raw = txt(a.querySelector('h3')) || (a.querySelector('img') && a.querySelector('img').getAttribute('alt')) || txt(a);
  const title = cleanTitle(raw);
  if (!title) return null;
  const badge = txt(a.querySelector('.text-xs span'));
  if (!videoCategory(badge)) return null;
  const img = a.querySelector('img');
  const cover = img ? abs(img.getAttribute('src') || '', base) : '';
  const desc = txt(a.querySelector('p'));
  const remark = [progressOf(raw), qualityOf(raw)].filter(Boolean).join(' · ');
  return { title, url: href, cover, remark: (remark || desc).slice(0, 80) };
}
function nextPage(doc, base) {
  const a = [...doc.querySelectorAll('a[href]')].find((x) => txt(x) === '下一页');
  return a ? abs(a.getAttribute('href'), base) : '';
}
function parseListing(doc, base, title) {
  const seen = new Set();
  const items = [];
  for (const a of doc.querySelectorAll('a[href^="/r/"]')) {
    const item = itemFromAnchor(a, base, seen);
    if (item) items.push(item);
  }
  return {
    sections: items.length ? [{ title, items }] : [],
    categories: categories(base),
    searchAction: abs('/search', base),
    next: nextPage(doc, base),
  };
}
function metaContent(doc, name) {
  const el = doc.querySelector(`meta[property="${name}"],meta[name="${name}"]`);
  return el ? (el.getAttribute('content') || '') : '';
}
export async function home() {
  const base = await baseUrl();
  const { doc } = await load(abs('/', base));
  return parseListing(doc, base, '最新资源');
}
export async function category({ url }) {
  const { doc, url: finalUrl } = await load(url);
  const title = txt(doc.querySelector('h1')) || '分类资源';
  return parseListing(doc, finalUrl, title);
}
export async function search({ query }) {
  const base = await baseUrl();
  const url = abs(`/search?q=${encodeURIComponent(query)}`, base);
  const { doc } = await load(url);
  return parseListing(doc, url, `搜索：${query}`);
}
export async function detail({ url }) {
  const { doc } = await load(url);
  const rawTitle = txt(doc.querySelector('h1')) || metaContent(doc, 'og:title') || doc.title || '';
  const title = cleanTitle(rawTitle);
  const content = doc.querySelector('.rt-content');
  const firstImage = content && content.querySelector('img');
  const cover = firstImage
    ? abs(firstImage.getAttribute('src') || '', url)
    : abs(metaContent(doc, 'og:image'), url);
  const intro = txt(content && content.querySelector('p')).slice(0, 600);
  const category = txt(doc.querySelector('nav a[href^="/category/"]'));
  const headerText = txt(doc.querySelector('article header'));
  const published = (headerText.match(/(?:19|20)\d{2}-\d{1,2}-\d{1,2}/) || [''])[0];
  const lines = [];
  const seen = new Set();
  for (const a of doc.querySelectorAll('a[href*="pan.quark.cn/s/"]')) {
    const shareUrl = abs(a.getAttribute('href'), url);
    if (!shareUrl || seen.has(shareUrl)) continue;
    seen.add(shareUrl);
    const quality = qualityOf(rawTitle);
    lines.push({
      label: ['夸克', quality].filter(Boolean).join(' ') || '夸克网盘',
      shareUrl,
      storage: 'quark',
    });
  }
  const meta = [
    category ? `分类：${category}` : '',
    published ? `发布日期：${published}` : '',
  ].filter(Boolean).join(' · ');
  return {
    title,
    cover,
    intro,
    meta,
    remark: progressOf(rawTitle),
    year: yearOf(rawTitle) || yearOf(intro),
    tags: [category, qualityOf(rawTitle)].filter((x) => x && x.length <= 12).slice(0, 5),
    lines,
  };
}
