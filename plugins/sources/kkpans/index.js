async function baseUrl() {
  const configured = await host.setting('baseUrl', 'https://www.kkpans.com/');
  return configured || 'https://www.kkpans.com/';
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
    const e = new Error(`KK网盘页面 HTTP ${res.status}`);
    e.code = 'UNAVAILABLE';
    throw e;
  }
  return { doc: parseHtml(res.body || ''), html: res.body || '', url };
}
function stripNoise(raw) {
  return String(raw || '')
    .replace(/\[.*?网盘\]/g, ' ')
    .replace(/（.*?网盘）|\(.*?网盘\)/g, ' ')
    .replace(/更新至\s*(?:第\s*)?\d+\s*(?:集|期)/g, ' ')
    .replace(/更至\s*\d+\s*(?:集|期)/g, ' ')
    .replace(/附第\s*\d+\s*季/g, ' ')
    .replace(/(?:全|共)\s*\d+\s*(?:集|期|部)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function cleanTitle(raw) {
  let s = stripNoise(raw);
  const year = s.match(/\s((?:19|20)\d{2})(?:\s|$)/);
  if (year && year.index > 0) return s.slice(0, year.index).trim();
  const marker = s.match(/\s(?:S\d{1,2}|1080P|2160P|4K|8K|HDR|DV|WEB-DL|BluRay|NF|MP4|MKV|高码|高清|杜比|臻彩|内封|外挂|国语|英语|韩语|日语|中字|字幕|类型)/i);
  if (marker && marker.index > 0) return s.slice(0, marker.index).trim();
  return s.slice(0, 80).trim();
}
function yearOf(raw) {
  return (String(raw || '').match(/(?:19|20)\d{2}/) || [''])[0];
}
function progressOf(raw) {
  const s = String(raw || '');
  return (s.match(/(?:更新至\s*(?:第\s*)?\d+\s*(?:集|期)|更至\s*\d+\s*(?:集|期)|完结\s*\d*\s*(?:集|期)?|全\s*\d+\s*(?:集|期|部))/) || [''])[0]
    .replace(/\s+/g, '')
    .slice(0, 24);
}
function qualityOf(raw) {
  const s = String(raw || '');
  const parts = [];
  for (const re of [/(?:8K|4K|2160P|1080P|720P)/i, /(?:HDR|DV|杜比视界|SDR|高码|60Fps|50Fps)/i]) {
    const hit = s.match(re);
    if (hit && !parts.includes(hit[0])) parts.push(hit[0]);
  }
  return parts.join(' ');
}
function formatBytes(n) {
  const size = Number(n || 0);
  if (!size) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
function categories(base) {
  return [
    { name: '最新', url: abs('/collections/latest', base) },
    { name: '热门榜', url: abs('/hot', base) },
    { name: '精选', url: abs('/collections/featured', base) },
    { name: 'Top250', url: abs('/categories/top-250', base) },
    { name: '短剧', url: abs('/categories/short-drama', base) },
  ];
}
function nextPage(doc, base) {
  const a = [...doc.querySelectorAll('a[href]')].find((x) => /^下一页$/.test(txt(x)));
  return a ? abs(a.getAttribute('href'), base) : '';
}
function itemFromAnchor(a, base, seen) {
  const href = abs(a.getAttribute('href'), base);
  if (!/\/resources\/\d+/.test(href) || seen.has(href)) return null;
  const raw = (a.getAttribute('title') || txt(a)).replace(/\s+/g, ' ').trim();
  const title = cleanTitle(raw);
  if (!title || title.length > 100) return null;
  seen.add(href);
  const row = a.closest('.group');
  const rowText = txt(row);
  if (/(百度网盘|光鸭云盘|迅雷云盘|UC网盘)/.test(rowText) && !rowText.includes('夸克网盘')) return null;
  const size = (rowText.match(/\d+(?:\.\d+)?\s*[KMGT]B/i) || [''])[0];
  const time = (rowText.match(/\d+\s*(?:分钟|小时|天|月)前/) || [''])[0];
  const remark = [progressOf(raw), qualityOf(raw), size, time].filter(Boolean).join(' · ');
  return { title, url: href, cover: '', remark: remark.slice(0, 80) };
}
function parseRows(doc, base, sectionTitle) {
  const seen = new Set();
  const items = [];
  for (const a of doc.querySelectorAll('a[href*="/resources/"]')) {
    const item = itemFromAnchor(a, base, seen);
    if (item) items.push(item);
  }
  return {
    sections: items.length ? [{ title: sectionTitle, items }] : [],
    categories: categories(base),
    searchAction: abs('/?search=', base),
    next: nextPage(doc, base),
  };
}
function parseHome(doc, base) {
  const sections = [];
  for (const article of doc.querySelectorAll('section[data-homepage-resource-sections] article')) {
    const title = txt(article.querySelector('h2')) || '资源';
    const seen = new Set();
    const items = [];
    for (const a of article.querySelectorAll('a[href*="/resources/"]')) {
      const item = itemFromAnchor(a, base, seen);
      if (item) items.push(item);
    }
    if (items.length) sections.push({ title, items });
  }
  if (!sections.length) return parseRows(doc, base, '最新资源');
  return {
    sections,
    categories: categories(base),
    searchAction: abs('/?search=', base),
    next: '',
  };
}
function ssrData(html) {
  const match = String(html || '').match(/window\.__KKPAN_SSR_DATA__=(\{[\s\S]*?\});?\s*<\/script>/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch (_) { return null; }
}
function inferTags(raw) {
  const s = String(raw || '');
  const typePart = (s.match(/类型\s+([^4-9\[（(]{2,30})/) || [])[1] || '';
  const tags = typePart.split(/\s+/).filter((x) => x && x.length <= 8).slice(0, 5);
  for (const fallback of ['剧情', '动作', '喜剧', '爱情', '科幻', '悬疑', '惊悚', '恐怖', '动画', '纪录片', '古装', '真人秀']) {
    if (tags.length >= 5) break;
    if (!tags.includes(fallback) && s.includes(fallback)) tags.push(fallback);
  }
  return tags;
}
export async function home() {
  const base = await baseUrl();
  const { doc } = await load(abs('/', base));
  return parseHome(doc, base);
}
export async function category({ url }) {
  const { doc, url: finalUrl } = await load(url);
  const h1 = txt(doc.querySelector('h1')) || '资源列表';
  return parseRows(doc, finalUrl, h1);
}
export async function search({ query }) {
  const base = await baseUrl();
  const url = abs(`/?search=${encodeURIComponent(query)}`, base);
  const { doc } = await load(url);
  return parseRows(doc, url, `搜索：${query}`);
}
export async function detail({ url }) {
  const { doc, html } = await load(url);
  const data = ssrData(html) || {};
  const resource = data.resource && typeof data.resource === 'object' ? data.resource : {};
  const rawTitle = String(resource.file_name || txt(doc.querySelector('h1')) || doc.title || '').trim();
  const title = cleanTitle(rawTitle);
  const size = formatBytes(resource.file_size);
  const quality = qualityOf(rawTitle);
  const remark = progressOf(rawTitle);
  const year = yearOf(rawTitle);
  const lines = [];
  const seen = new Set();
  const pushLine = (shareUrl) => {
    if (!shareUrl || seen.has(shareUrl)) return;
    seen.add(shareUrl);
    const bits = ['夸克', quality, size].filter(Boolean);
    lines.push({ label: bits.join(' ').slice(0, 40) || '夸克线路', shareUrl, storage: 'quark' });
  };
  if (resource.target_platform === 'quark') pushLine(String(resource.share_link || ''));
  for (const a of doc.querySelectorAll('a[href*="pan.quark.cn/s/"]')) {
    pushLine(abs(a.getAttribute('href'), url));
  }
  const updated = String(resource.updated_at || '').slice(0, 10);
  const meta = [
    resource.file_type ? `资源类型：${resource.file_type}` : '',
    size ? `文件大小：${size}` : '',
    updated ? `更新时间：${updated}` : '',
    resource.availability_status === 'exists' ? '状态：链接有效' : '',
  ].filter(Boolean).join(' · ');
  return {
    title,
    cover: '',
    intro: String(resource.description || '').slice(0, 600),
    meta,
    remark,
    year,
    tags: inferTags(rawTitle),
    lines,
  };
}
