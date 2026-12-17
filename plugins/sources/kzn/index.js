const BASE = 'https://4kzn.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const CATEGORIES = [
  { id: 'top250', name: 'TOP250' },
  { id: 'dianying', name: '电影' },
  { id: 'juji', name: '剧集' },
  { id: 'zuixin', name: '最新' },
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
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    followRedirects: true,
  });
  if (response.status >= 400) throw pluginError(`指南4K站点响应失败 (${response.status})`, 'SOURCE_FAILED');
  const html = response.body || '';
  if (html.length < 1000) throw pluginError('指南4K站点返回内容为空', 'EMPTY');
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
function cleanShareUrl(url) {
  return String(url || '').replace(/&amp;/g, '&').replace(/[),;，。]+$/, '').trim();
}
function parseListing(doc, base, title) {
  const items = [];
  const seen = new Set();
  doc.querySelectorAll('article').forEach((article) => {
    const link = article.querySelector("a[href*='/book/']");
    if (!link) return;
    const url = abs(link.getAttribute('href'), base);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const titleEl = article.querySelector('h3 a,h3,.item-title a,.item-title');
    const img = article.querySelector('img');
    const note = article.querySelector('h3 + div,.book-badge,.text-muted');
    const name = txt(titleEl) || (link.getAttribute('title') || '').trim() || txt(link);
    if (!name) return;
    items.push({
      title: name.slice(0, 80),
      url,
      cover: img ? abs(img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '', base) : '',
      remark: txt(note).slice(0, 30),
    });
  });
  const nextA = [...doc.querySelectorAll('a[href]')].find((a) => a.classList.contains('next') || /加载更多|下一页/.test(txt(a)));
  return {
    sections: [{ title, items }],
    categories: CATEGORIES.map((cat) => ({ name: cat.name, url: `${BASE}/books/${cat.id}` })),
    next: nextA ? abs(nextA.getAttribute('href'), base) : '',
  };
}
function categoryTitle(url) {
  const id = /\/books\/([^/?#]+)/.exec(url || '')?.[1] || 'zuixin';
  return (CATEGORIES.find((cat) => cat.id === id) || {}).name || '最新';
}
function extractLines(doc, base) {
  const lines = [];
  const seen = new Set();
  const add = (rawUrl, label) => {
    const url = cleanShareUrl(abs(rawUrl, base));
    const storage = storageForShare(url);
    if (!storage || seen.has(url)) return;
    seen.add(url);
    lines.push({ label: (label || `${storage} 线路`).slice(0, 30), shareUrl: url, storage });
  };
  doc.querySelectorAll('.site-go a[href]').forEach((a) => {
    add(a.getAttribute('href'), txt(a.querySelector('.b-name')) || (a.getAttribute('title') || '').trim() || txt(a));
  });
  doc.querySelectorAll('a[href]').forEach((a) => {
    if (!a.closest('.site-go')) add(a.getAttribute('href'), txt(a));
  });
  const bodyText = txt(doc.querySelector('.content-wrap')) || '';
  const pwd = /(?:提取码|访问码|密码|code)\s*[:：]?\s*([A-Za-z0-9]{4,8})/i.exec(bodyText)?.[1] || '';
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
  const { doc } = await fetchDoc(`${BASE}/books/zuixin`);
  return parseListing(doc, BASE, '最新');
}
export async function category({ url }) {
  const target = abs(url || `${BASE}/books/zuixin`, BASE);
  const { doc } = await fetchDoc(target);
  return parseListing(doc, target, categoryTitle(target));
}
export async function search({ query }) {
  const target = `${BASE}/page/1/?post_type=book&s=${encodeURIComponent(String(query || '').trim())}`;
  const { doc } = await fetchDoc(target);
  return parseListing(doc, target, '搜索结果');
}
export async function detail({ url }) {
  const target = abs(url, BASE);
  const { doc } = await fetchDoc(target);
  const lines = extractLines(doc, target);
  if (!lines.length) throw pluginError('指南4K详情没有可用网盘链接', 'EMPTY');
  const cover = doc.querySelector('.book-cover img');
  const intro = txt(doc.querySelector('.content-wrap .panel-body.single,.content-wrap .panel-body,.content-wrap')).slice(0, 500);
  const meta = txt(doc.querySelector('.mt-n2 .book-info,.book-info')).slice(0, 200);
  const remark = txt(doc.querySelector('.mt-n2 p')).slice(0, 30);
  const title = txt(doc.querySelector('h1.site-name')) || txt(doc.querySelector('h1'));
  return {
    title: title.slice(0, 80),
    cover: cover ? abs(cover.getAttribute('data-src') || cover.getAttribute('src') || '', target) : '',
    intro,
    meta,
    remark,
    lines,
  };
}
