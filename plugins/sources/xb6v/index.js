const BASE = 'https://www.xb6v.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const CATEGORIES = [
  { name: '最新50部', url: `${BASE}/qian50m.html` },
  { name: '喜剧片', url: `${BASE}/xijupian/` },
  { name: '动作片', url: `${BASE}/dongzuopian/` },
  { name: '爱情片', url: `${BASE}/aiqingpian/` },
  { name: '科幻片', url: `${BASE}/kehuanpian/` },
  { name: '恐怖片', url: `${BASE}/kongbupian/` },
  { name: '剧情片', url: `${BASE}/juqingpian/` },
  { name: '纪录片', url: `${BASE}/jilupian/` },
  { name: '动画片', url: `${BASE}/donghuapian/` },
  { name: '国剧', url: `${BASE}/dianshiju/guoju/` },
  { name: '短剧', url: `${BASE}/dianshiju/duanju/` },
  { name: '日韩剧', url: `${BASE}/dianshiju/rihanju/` },
  { name: '欧美剧', url: `${BASE}/dianshiju/oumeiju/` },
  { name: '综艺', url: `${BASE}/ZongYi/` },
];
const STORAGE_NAMES = {
  quark: '夸克网盘', uc: 'UC网盘', xunlei: '迅雷网盘', ali: '阿里云盘',
  baidu: '百度网盘', tianyi: '天翼云盘', yidong: '移动云盘', guangya: '光鸭网盘',
  pan115: '115网盘', pan123: '123网盘',
};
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
function cleanEntities(text) {
  return String(text || '')
    .replace(/&middot;/g, '·')
    .replace(/&hellip;/g, '…')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ');
}
async function fetchHtml(url, options = {}) {
  const response = await host.fetch({
    url,
    method: options.method || 'GET',
    body: options.body,
    headers: {
      'User-Agent': UA,
      Referer: `${BASE}/`,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(options.headers || {}),
    },
    followRedirects: options.followRedirects !== false,
  });
  return response;
}
async function fetchDoc(url) {
  const response = await fetchHtml(url);
  if (response.status >= 400) throw pluginError(`新版6V响应失败 (${response.status})`, 'SOURCE_FAILED');
  const html = response.body || '';
  if (html.length < 1000) throw pluginError('新版6V返回内容为空', 'EMPTY');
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
function detailUrl(url) {
  return /\.html(?:$|[?#])/.test(url) && !/qian50m\.html/.test(url);
}
function parseListing(doc, base, title) {
  const items = [];
  const seen = new Set();
  const cards = [...doc.querySelectorAll('#post_container .post_hover,li.post .post_hover,.post.box .post_hover')];
  for (const card of cards) {
    const a = card.querySelector('a.zoom[href],h2 a[href],a[href]');
    if (!a) continue;
    const url = abs(a.getAttribute('href'), base);
    if (!detailUrl(url) || seen.has(url)) continue;
    const name = (txt(card.querySelector('h2')) || txt(a)).replace(/<[^>]+>/g, '').trim();
    if (!name || name.length > 90) continue;
    seen.add(url);
    const img = card.querySelector('img');
    const cat = card.querySelector('[rel="category tag"],.info_category a');
    items.push({
      title: name.slice(0, 80),
      url,
      cover: abs((img && (img.getAttribute('src') || img.getAttribute('data-src'))) || '', base),
      remark: txt(cat).slice(0, 30),
    });
  }
  // qian50m.html is a plain tabbed <ul><li><a> list rather than the
  // thumbnail card markup used by category pages.
  if (!items.length) {
    doc.querySelectorAll('#tab-content li a[href],.widget li a[href]').forEach((a) => {
      const url = abs(a.getAttribute('href'), base);
      const name = txt(a);
      if (!detailUrl(url) || !name || name.length > 90 || seen.has(url)) return;
      seen.add(url);
      items.push({ title: name.slice(0, 80), url, cover: '', remark: '' });
    });
  }
  let next = '';
  if (!/qian50m\.html/.test(base)) {
    const links = [...doc.querySelectorAll('.pagination a[href],.wp-pagenavi a[href],.pagenavi a[href]')];
    let maxPage = 1;
    for (const a of links) {
      const n = Number(/index_(\d+)\.html/.exec(a.getAttribute('href') || '')?.[1] || 0);
      if (n > maxPage) maxPage = n;
    }
    const current = Number(/index_(\d+)\.html/.exec(base)?.[1] || 1);
    if (current < maxPage) {
      next = current === 1
        ? `${base.replace(/\/$/, '')}/index_2.html`
        : base.replace(/index_\d+\.html/, `index_${current + 1}.html`);
    }
  }
  return {
    sections: [{ title, items }],
    categories: CATEGORIES,
    searchAction: `${BASE}/e/search/so.php`,
    next,
  };
}
function fieldFromParagraphs(paragraphs, names) {
  for (const p of paragraphs) {
    const compact = txt(p).replace(/[\s　]+/g, '');
    for (const name of names) {
      const key = name.replace(/[\s　]+/g, '');
      const at = compact.indexOf(key);
      if (at >= 0) return compact.slice(at + key.length).trim().slice(0, 240);
    }
  }
  return '';
}
function qualityPrefix(text) {
  const clean = String(text || '').replace(/ /g, ' ').trim();
  const first = clean.split(/\s+/)[0] || '';
  return /^([0-9]{3,4}p|4k|8k|hd)/i.test(first) ? first.slice(0, 28) : '';
}
function appendLine(lines, seen, count, url, storage, context) {
  if (!storage || seen.has(url)) return;
  seen.add(url);
  const quality = qualityPrefix(context);
  const baseLabel = [quality, STORAGE_NAMES[storage] || `${storage} 线路`].filter(Boolean).join(' ');
  count[baseLabel] = (count[baseLabel] || 0) + 1;
  const label = count[baseLabel] > 1 ? `${baseLabel} ${count[baseLabel]}` : baseLabel;
  lines.push({ label: label.slice(0, 42), shareUrl: url, storage });
}
function extractLines(doc, base, html = '') {
  const lines = [];
  const seen = new Set();
  const count = {};
  doc.querySelectorAll('#post_content a[href],.context a[href],table a[href]').forEach((a) => {
    const url = abs(a.getAttribute('href'), base).replace(/&amp;/g, '&');
    const block = a.closest('p,td,tr,div');
    appendLine(lines, seen, count, url, storageForShare(url), block ? txt(block) : '');
  });
  // Some WebView DOMParser versions drop malformed table rows used by xb6v.
  // URLs themselves are plain ASCII, so a raw-anchor pass is a safe fallback.
  if (!lines.length && html) {
    const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi;
    for (let match; (match = anchorRe.exec(html));) {
      const url = abs(cleanEntities(match[1]), base).replace(/&amp;/g, '&');
      const context = html.slice(Math.max(0, match.index - 500), match.index).replace(/<[^>]+>/g, ' ');
      appendLine(lines, seen, count, url, storageForShare(url), cleanEntities(context));
    }
  }
  return lines;
}
export async function home() {
  const { doc } = await fetchDoc(BASE);
  return parseListing(doc, BASE, '最新影片');
}
export async function category({ url }) {
  const target = abs(url || CATEGORIES[0].url, BASE);
  const { doc } = await fetchDoc(target);
  const cat = CATEGORIES.find((item) => target.startsWith(item.url));
  return parseListing(doc, target, cat ? cat.name : '分类');
}
export async function search({ query }) {
  const body = `show=title&tempid=1&tbname=article&mid=1&dopost=search&submit=&keyboard=${encodeURIComponent(String(query || '').trim())}`;
  const response = await fetchHtml(`${BASE}/e/search/so.php`, {
    method: 'POST',
    body,
    followRedirects: false,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE },
  });
  let target = '';
  if (response.status >= 300 && response.status < 400 && response.headers && response.headers.location) {
    target = abs(response.headers.location, `${BASE}/e/search/so.php`);
  } else if ((response.body || '').includes('post_hover')) {
    target = `${BASE}/e/search/so.php`;
  }
  if (!target) throw pluginError(`新版6V搜索失败 (${response.status})`, 'EMPTY');
  const result = target.includes('so.php') ? { doc: parseHtml(response.body || '') } : await fetchDoc(target);
  return parseListing(result.doc, target, '搜索结果');
}
export async function detail({ url }) {
  const target = abs(url, BASE);
  const { doc, html } = await fetchDoc(target);
  const lines = extractLines(doc, target, html);
  if (!lines.length) throw pluginError('新版6V详情没有可用网盘链接', 'EMPTY');
  const paragraphs = [...doc.querySelectorAll('#post_content p')];
  const field = (names) => fieldFromParagraphs(paragraphs, names);
  const year = field(['年　　代', '年代']).match(/(19|20)\d{2}/)?.[0] || '';
  let intro = '';
  for (let i = 0; i < paragraphs.length; i++) {
    if (txt(paragraphs[i]).includes('简') && txt(paragraphs[i]).includes('介')) {
      intro = paragraphs.slice(i + 1).map(txt).find((t) => t && !t.includes('获奖情况')) || '';
      break;
    }
  }
  const director = field(['导　　演', '导演']);
  const actors = field(['主　　演', '演　　员', '主演']);
  const area = field(['产　　地', '地区']);
  const category = txt(doc.querySelector('[rel="category tag"]'));
  const image = doc.querySelector('#post_content img');
  return {
    title: cleanEntities(txt(doc.querySelector('.article_container h1') || doc.querySelector('h1'))).slice(0, 80),
    cover: image ? abs(image.getAttribute('src') || '', target) : '',
    intro: cleanEntities(intro).slice(0, 500),
    meta: cleanEntities([director && `导演 ${director}`, actors && `主演 ${actors}`, area, category].filter(Boolean).join(' · ')).slice(0, 240),
    year,
    tags: [category].filter(Boolean).slice(0, 8),
    lines,
  };
}
