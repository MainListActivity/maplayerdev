const BASE = 'https://dyyjv.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const CATEGORIES = [
  { name: '电影', url: `${BASE}/category/dianying` },
  { name: '剧集', url: `${BASE}/category/%e5%89%a7%e9%9b%86` },
  { name: '短剧', url: `${BASE}/category/%e7%9f%ad%e5%89%a7` },
  { name: '动漫', url: `${BASE}/category/dongman` },
  { name: '综艺', url: `${BASE}/category/zongyi` },
  { name: '读物', url: `${BASE}/category/%e8%af%bb%e7%89%a9` },
  { name: '音频', url: `${BASE}/category/%e9%9f%b3%e9%a2%91` },
  { name: '学习', url: `${BASE}/category/xuexi` },
];
function pluginError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}
function abs(url, base = BASE) {
  try { return url ? new URL(url, base).href : ''; } catch (_) { return ''; }
}
function txt(el) {
  return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}
async function fetchDoc(url) {
  const response = await host.fetch({
    url,
    headers: { 'User-Agent': UA, Referer: BASE, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    followRedirects: true,
  });
  if (response.status >= 400) throw pluginError(`电影云集响应失败 (${response.status})`, 'SOURCE_FAILED');
  const html = response.body || '';
  if (html.length < 1000) throw pluginError('电影云集返回内容为空', 'EMPTY');
  return { doc: parseHtml(html), html };
}
function storageForShare(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('pan.quark.cn/s/')) return 'quark';
  if (u.includes('drive.uc.cn/s/')) return 'uc';
  if (u.includes('pan.xunlei.com/s/')) return 'xunlei';
  if (u.includes('aliyundrive.com/s/') || u.includes('alipan.com/s/')) return 'ali';
  if (u.includes('pan.baidu.com/')) return 'baidu';
  if (u.includes('cloud.189.cn/')) return 'tianyi';
  if (u.includes('yun.139') || u.includes('caiyun.139.com')) return 'yidong';
  if (u.includes('guangyapan.com/s/')) return 'guangya';
  if (u.includes('115.com/s/') || u.includes('115cdn.com/s/')) return 'pan115';
  if (/123pan\.com|123pan\.cn|share\.123pan\.cn|123684\.com|123865\.com|123912\.com|123592\.com/i.test(u)) return 'pan123';
  return '';
}
function parseListing(doc, base, title) {
  const items = [];
  const seen = new Set();
  doc.querySelectorAll('article').forEach((article) => {
    const link = article.querySelector('h2 a');
    if (!link) return;
    const url = abs(link.getAttribute('href'), base);
    const name = txt(link);
    if (!url || !name || seen.has(url)) return;
    seen.add(url);
    const bg = article.querySelector('a[data-bg]');
    const img = article.querySelector('img');
    const cat = article.querySelector("a[href*='/category/']");
    if (txt(cat) === '公告') return;
    const time = article.querySelector('time');
    items.push({
      title: name.slice(0, 80),
      url,
      cover: abs((bg && bg.getAttribute('data-bg')) || (img && (img.getAttribute('src') || img.getAttribute('data-src'))) || '', base),
      remark: (txt(cat) || txt(time)).slice(0, 30),
    });
  });
  const currentPage = Number(/\/page\/(\d+)/.exec(base)?.[1] || 1);
  const nextAnchor = [...doc.querySelectorAll('a[href]')].find((a) =>
    a.classList.contains('page-next') || a.rel === 'next' || /^下一页/.test(txt(a))
  );
  const explicitNext = nextAnchor ? abs(nextAnchor.getAttribute('href'), base) : '';
  const stem = base.replace(/\/page\/\d+/, '');
  const next = explicitNext || (items.length >= 20 ? `${stem}/page/${currentPage + 1}` : '');
  return {
    sections: [{ title, items }],
    categories: CATEGORIES,
    next,
  };
}
function metaText(text, pattern) {
  const match = pattern.exec(text || '');
  return match ? match[1].trim().slice(0, 200) : '';
}
function extractLines(doc, base) {
  const lines = [];
  const seen = new Set();
  doc.querySelectorAll('article a[href]').forEach((a) => {
    const url = abs(a.getAttribute('href'), base).replace(/&amp;/g, '&');
    const storage = storageForShare(url);
    if (!storage || seen.has(url)) return;
    seen.add(url);
    const names = { quark: '夸克网盘', uc: 'UC网盘', xunlei: '迅雷网盘', ali: '阿里云盘', baidu: '百度网盘', tianyi: '天翼云盘', yidong: '移动云盘', guangya: '光鸭网盘', pan115: '115网盘', pan123: '123网盘' };
    const rawLabel = txt(a).slice(0, 30);
    const label = /^https?:/i.test(rawLabel) || !rawLabel ? (names[storage] || `${storage} 线路`) : rawLabel;
    lines.push({ label, shareUrl: url, storage });
  });
  const text = txt(doc.querySelector('article')) || '';
  const pwd = /(?:提取码|访问码|密码|code)\s*[:：]?\s*([A-Za-z0-9]{4,8})/i.exec(text)?.[1] || '';
  if (pwd) {
    for (const line of lines) {
      if (!/[?&](pwd|code)=/.test(line.shareUrl) && /pan\.baidu\.com|123pan|guangyapan/.test(line.shareUrl)) {
        line.shareUrl += `${line.shareUrl.includes('?') ? '&' : '?'}pwd=${encodeURIComponent(pwd)}`;
      }
    }
  }
  return lines;
}
export async function home() {
  const { doc } = await fetchDoc(BASE);
  return parseListing(doc, BASE, '最新');
}
export async function category({ url }) {
  const target = abs(url || CATEGORIES[0].url, BASE);
  const { doc } = await fetchDoc(target);
  const cat = CATEGORIES.find((item) => target.startsWith(item.url));
  return parseListing(doc, target, cat ? cat.name : '分类');
}
export async function search({ query }) {
  const target = `${BASE}/?s=${encodeURIComponent(String(query || '').trim())}`;
  const { doc } = await fetchDoc(target);
  return parseListing(doc, target, '搜索结果');
}
export async function detail({ url }) {
  const target = abs(url, BASE);
  const { doc } = await fetchDoc(target);
  const article = doc.querySelector('article');
  const text = txt(article);
  const lines = extractLines(doc, target);
  if (!lines.length) throw pluginError('电影云集详情没有可用网盘链接', 'EMPTY');
  const img = article && article.querySelector('img');
  const intro = metaText(text, /剧情简介([\s\S]*)/).slice(0, 500);
  const director = metaText(text, /导演[：:\s]+(.*?)(?:\s+编剧|\s+主演|\s+类型|$)/);
  const actor = metaText(text, /主演[：:\s]+(.*?)(?:\s+类型|\s+制片|$)/);
  const area = metaText(text, /(?:制片国家\/地区|地区)[：:\s]+(.*?)(?:\s+语言|$)/);
  const date = metaText(text, /(?:首播|上映日期)[：:\s]+(.*?)(?:\s+片长|\(|$)/);
  return {
    title: txt(doc.querySelector('h1')).slice(0, 80),
    cover: img ? abs(img.getAttribute('src') || img.getAttribute('data-src') || '', target) : '',
    intro,
    meta: [director, actor, area, date].filter(Boolean).join(' · ').slice(0, 240),
    year: /(19|20)\d{2}/.exec(date)?.[0] || '',
    tags: [...doc.querySelectorAll("a[href*='/category/']")].map((el) => txt(el)).filter((x) => x && x.length <= 10).slice(0, 8),
    lines,
  };
}
