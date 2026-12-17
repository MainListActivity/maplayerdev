const BASE = 'https://1.star2.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const CATEGORIES = [
  { id: 'ju', name: '双星国剧' },
  { id: 'zy', name: '双星综艺' },
  { id: 'mv', name: '双星电影' },
  { id: 'dm', name: '双星动漫' },
  { id: 'rh', name: '双星韩日' },
  { id: 'ym', name: '双星英美' },
  { id: 'wj', name: '双星外剧' },
  { id: 'dj', name: '双星短剧' },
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
  if (response.status >= 400) throw pluginError(`双星站点响应失败 (${response.status})`, 'SOURCE_FAILED');
  const html = response.body || '';
  if (html.length < 800) throw pluginError('双星站点返回内容为空', 'EMPTY');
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
  doc.querySelectorAll('ul.erx-list li[class*="item"],ul.erx-list li').forEach((li) => {
    const a = li.querySelector('a[href]');
    if (!a) return;
    const rawUrl = a.getAttribute('href') || '';
    if (!rawUrl || rawUrl.startsWith('javascript')) return;
    const url = abs(rawUrl, base);
    let name = txt(a).replace(/【[^】]*】/g, '').trim();
    if (!name || seen.has(url)) return;
    seen.add(url);
    const time = li.querySelector('.erx-num-font.time,.time,time');
    items.push({ title: name.slice(0, 80), url, cover: '', remark: txt(time).slice(0, 30) });
  });
  const page = Number(/_(\d+)(?:[/?#]|$)/.exec(base)?.[1] || 1);
  const catId = /star2\.cn\/([a-z]+)_\d+/i.exec(base)?.[1] || '';
  return {
    sections: [{ title, items }],
    categories: CATEGORIES.map((cat) => ({ name: cat.name, url: `${BASE}/${cat.id}_1` })),
    next: catId && items.length >= 20 ? `${BASE}/${catId}_${page + 1}` : '',
  };
}
function extractLines(doc, base) {
  const names = { quark: '夸克网盘', uc: 'UC网盘', xunlei: '迅雷网盘', ali: '阿里云盘', baidu: '百度网盘', tianyi: '天翼云盘', yidong: '移动云盘', guangya: '光鸭网盘', pan115: '115网盘', pan123: '123网盘' };
  const lines = [];
  const seen = new Set();
  doc.querySelectorAll('a[href^="http"]').forEach((a) => {
    const url = abs(a.getAttribute('href'), base).replace(/&amp;/g, '&');
    const storage = storageForShare(url);
    if (!storage || seen.has(url)) return;
    seen.add(url);
    const raw = txt(a).slice(0, 30);
    lines.push({ label: raw && !/^https?:/i.test(raw) ? raw : (names[storage] || `${storage} 线路`), shareUrl: url, storage });
  });
  const text = txt(doc.body) || '';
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
  const sections = [];
  for (const cat of CATEGORIES.slice(0, 4)) {
    try {
      const { doc } = await fetchDoc(`${BASE}/${cat.id}_1`);
      const parsed = parseListing(doc, `${BASE}/${cat.id}_1`, cat.name);
      if (parsed.sections[0].items.length) sections.push({ title: cat.name, items: parsed.sections[0].items.slice(0, 16) });
    } catch (_) {}
  }
  if (!sections.length) throw pluginError('双星首页没有抓到片单', 'EMPTY');
  return { sections, categories: CATEGORIES.map((cat) => ({ name: cat.name, url: `${BASE}/${cat.id}_1` })) };
}
export async function category({ url }) {
  const target = abs(url || `${BASE}/ju_1`, BASE);
  const { doc } = await fetchDoc(target);
  const id = /star2\.cn\/([a-z]+)_\d+/i.exec(target)?.[1] || '';
  const cat = CATEGORIES.find((item) => item.id === id);
  return parseListing(doc, target, cat ? cat.name : '分类');
}
export async function search({ query }) {
  const target = `${BASE}/search/?keyword=${encodeURIComponent(String(query || '').trim())}`;
  const { doc } = await fetchDoc(target);
  return parseListing(doc, target, '搜索结果');
}
export async function detail({ url }) {
  const target = abs(url, BASE);
  const { doc } = await fetchDoc(target);
  const lines = extractLines(doc, target);
  if (!lines.length) throw pluginError('双星详情没有可用网盘链接', 'EMPTY');
  const text = txt(doc.body);
  return {
    title: txt(doc.querySelector('h1')).slice(0, 80),
    cover: '',
    intro: text.slice(0, 500),
    meta: `资源ID: ${target}`,
    lines,
  };
}
