const DEFAULT_BASE_URL = 'https://pomo4k.mom/';
const CATEGORIES = [
  ['huayurm', '华语热门'],
  ['jiating', '家庭影院'],
  ['donghuadadiany', '动画大电影'],
  ['lengmenjiapian', '热门佳作'],
  ['paihangbang', 'TOP250'],
  ['sort/12', '蓝光原盘'],
  ['dianshiju', '剧集'],
];
function abs(url, base) {
  try { return url ? new URL(url, base).href : ''; } catch (_) { return ''; }
}
function txt(el) {
  return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}
const MIRROR_BASE_URLS = [
  DEFAULT_BASE_URL,
  'https://pomo.mom/',
  'https://www.omo1.cc/',
  'https://www.omo2.cc/',
  'https://www.omo3.cc/',
];
function normalizeBaseUrl(url) {
  const trimmed = String(url || '').replace(/\/+$/, '');
  return trimmed ? trimmed + '/' : '';
}
async function baseUrlCandidates() {
  const configured = normalizeBaseUrl(await host.setting('baseUrl', DEFAULT_BASE_URL));
  if (configured && configured !== normalizeBaseUrl(DEFAULT_BASE_URL)) return [configured];
  const cached = normalizeBaseUrl(await host.storage.get('activeBaseUrl', ''));
  const out = [];
  for (const candidate of [cached, configured, ...MIRROR_BASE_URLS]) {
    const normalized = normalizeBaseUrl(candidate);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}
async function baseUrl() {
  return (await baseUrlCandidates())[0] || normalizeBaseUrl(DEFAULT_BASE_URL);
}
function mirrorUrl(url, base) {
  try {
    const source = new URL(url);
    const mirror = new URL(base);
    if (source.origin === mirror.origin) return source.href;
    source.protocol = mirror.protocol;
    source.host = mirror.host;
    return source.href;
  } catch (_) {
    return url;
  }
}
async function withUrlFallback(url, run) {
  const candidates = [url];
  for (const base of await baseUrlCandidates()) {
    const mirrored = mirrorUrl(url, base);
    if (!candidates.includes(mirrored)) candidates.push(mirrored);
  }
  if (candidates.length === 1) return run(candidates[0]);
  // Dead domains often drop packets instead of resetting quickly. Race the
  // mirrors so one silent candidate cannot consume the host's whole detail
  // timeout before a live mirror is even tried.
  return new Promise((resolve, reject) => {
    let remaining = candidates.length;
    let settled = false;
    let lastError;
    let challenge;
    for (const candidate of candidates) {
      Promise.resolve().then(() => run(candidate)).then((result) => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      }).catch((e) => {
        if (e && e.code === 'CHALLENGE_REQUIRED') challenge = challenge || e;
        else lastError = e;
        remaining--;
        if (!settled && remaining === 0) {
          settled = true;
          reject(challenge || lastError || new Error('片源站点不可达'));
        }
      });
    }
  });
}
async function withBaseUrlFallback(run) {
  const candidates = await baseUrlCandidates();
  if (candidates.length === 1) {
    const result = await run(candidates[0]);
    await host.storage.set('activeBaseUrl', candidates[0]);
    return result;
  }
  return new Promise((resolve, reject) => {
    let remaining = candidates.length;
    let settled = false;
    let lastError;
    let challenge;
    for (const base of candidates) {
      Promise.resolve().then(() => run(base)).then((result) => {
        if (!settled) {
          settled = true;
          host.storage.set('activeBaseUrl', base).catch(() => {});
          resolve(result);
        }
      }).catch((e) => {
        if (e && e.code === 'CHALLENGE_REQUIRED') challenge = challenge || e;
        else lastError = e;
        remaining--;
        if (!settled && remaining === 0) {
          settled = true;
          reject(challenge || lastError || new Error('片源站点不可达'));
        }
      });
    }
  });
}
function isChallengeHtml(title, html) {
  return /just a moment|performing security verification|security verification|浏览器安全验证|请稍等/i.test(String(title || '') + '\n' + String(html || '').slice(0, 2000));
}
async function fetchPage(url) {
  const response = await host.fetch({
    url,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    followRedirects: true,
  });
  const html = response.body || '';
  if (response.status >= 400) throw new Error(`泡沫站点响应失败 (${response.status})`);
  if (!html || html.length < 500 || isChallengeHtml('', html)) throw new Error('泡沫站点需要浏览器渲染');
  return { doc: parseHtml(html), url, html };
}
async function browse(url) {
  try { return await fetchPage(url); } catch (_) {}
  const page = await host.browse({ url, waitMs: 1800 });
  if (isChallengeHtml(page.title, page.html)) {
    const e = new Error('片源站点需要人机验证');
    e.code = 'CHALLENGE_REQUIRED';
    throw e;
  }
  return { doc: parseHtml(page.html), url: page.url || url, html: page.html };
}
function parseCards(doc, base) {
  const out = [];
  const seen = new Set();
  doc.querySelectorAll('div.bg-cardbg').forEach((card) => {
    const a = card.querySelector('a[href]');
    const titleEl = card.querySelector('h3');
    if (!a || !titleEl) return;
    const url = abs(a.getAttribute('href'), base);
    if (!/\/[0-9]+\/?(?:$|[?#])/.test(new URL(url).pathname + (new URL(url).hash || '')) && !/^https?:/.test(url)) return;
    const title = txt(titleEl);
    if (!title || seen.has(url)) return;
    seen.add(url);
    const img = card.querySelector('img');
    const tag = card.querySelector('.tag-container .tag');
    out.push({
      title: title.slice(0, 60),
      url,
      cover: img ? abs(img.getAttribute('src') || img.getAttribute('data-src') || '', base) : '',
      remark: txt(tag).slice(0, 20),
    });
  });
  return out;
}
function storageForShare(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('pan.quark.cn/s/')) return 'quark';
  if (u.includes('drive.uc.cn/s/')) return 'uc';
  if (u.includes('pan.xunlei.com/s/')) return 'xunlei';
  if (u.includes('pan.baidu.com/')) return 'baidu';
  return '';
}
function shareUrlsIn(value) {
  const text = String(value || '').replace(/&amp;/g, '&');
  const re = /https?:\/\/(?:pan\.quark\.cn|drive\.uc\.cn|pan\.baidu\.com|pan\.xunlei\.com)\/s\/[A-Za-z0-9_-]+(?:\?pwd=[A-Za-z0-9_-]+)?/gi;
  const out = [];
  for (const match of text.matchAll(re)) {
    const url = match[0];
    if (!out.includes(url)) out.push(url);
  }
  return out;
}
function labelFor(storage, index) {
  return { quark: '夸克', uc: 'UC', xunlei: '迅雷', baidu: '百度' }[storage] || `线路 ${index}`;
}
function nextPageUrl(doc, finalUrl, items) {
  const nextAnchor = [...doc.querySelectorAll('a[href]')].find((a) =>
    a.rel === 'next' || a.classList.contains('next') || /^下一页|^下页|^›$|^>$/.test(txt(a))
  );
  if (nextAnchor) return abs(nextAnchor.getAttribute('href'), finalUrl);
  if (items.length < 16) return '';
  try {
    const u = new URL(finalUrl);
    const pageMatch = u.pathname.match(/^(.*\/)page\/(\d+)\/?$/);
    if (pageMatch) u.pathname = `${pageMatch[1]}page/${Number(pageMatch[2]) + 1}/`;
    else u.pathname = `${u.pathname.replace(/\/+$/, '')}/page/2/`;
    return u.href;
  } catch (_) { return ''; }
}
async function listing(url, title) {
  const { doc, url: finalUrl } = await browse(url);
  const items = parseCards(doc, finalUrl);
  return {
    sections: [{ title, items }],
    categories: CATEGORIES.map(([path, name]) => ({ name, url: abs('/' + path, finalUrl) })),
    searchAction: abs('/', finalUrl),
    next: nextPageUrl(doc, finalUrl, items),
  };
}
export async function home() {
  return withBaseUrlFallback((base) => listing(base, '最新收录'));
}
export async function category({ url }) {
  return withUrlFallback(url, (candidate) => listing(candidate, '分类'));
}
export async function search({ query }) {
  return withBaseUrlFallback((base) => {
    const sep = base.includes('?') ? '&' : '?';
    return listing(`${base}${sep}keyword=${encodeURIComponent(query)}`, '搜索');
  });
}
async function loadDetail(url) {
  const { doc, url: finalUrl, html } = await browse(url);
  const title = txt(doc.querySelector('h2.x-dbjs-title')) || String(doc.title || '').trim();
  const img = doc.querySelector('.x-dbjs-poster img');
  const intro = txt(doc.querySelector('.x-dbjs-desc-block p'));
  const remark = txt(doc.querySelector('.rating-badge'));
  const meta = [...doc.querySelectorAll('.x-dbjs-meta .meta-row')].map(txt).filter(Boolean).join(' · ');
  const seen = new Set();
  const lines = [];
  for (const shareUrl of shareUrlsIn(html)) {
    if (seen.has(shareUrl)) continue;
    seen.add(shareUrl);
    const storage = storageForShare(shareUrl);
    lines.push({ label: labelFor(storage, lines.length + 1), shareUrl, storage });
  }
  return {
    title: title.slice(0, 80),
    cover: img ? abs(img.getAttribute('src') || img.getAttribute('data-src') || '', finalUrl) : '',
    intro: intro.slice(0, 500),
    meta: meta.slice(0, 200),
    remark,
    lines,
  };
}
export async function detail({ url }) {
  return withUrlFallback(url, loadDetail);
}
