const DEFAULT_BASE_URL = 'http://xhban.xyz';
const MIRROR_BASE_URLS = [
  "http://xhban.xyz",
  "http://xhban.xyz:20720",
  "http://121.205.88.174:16969",
  "http://38.76.197.172:16969",
  "http://154.222.27.33:20720",
  "http://103.45.162.207:20720",
];
function normalizeBaseUrl(url) {
  return String(url || '').replace(/\/+$/, '');
}
async function baseUrlCandidates() {
  const configured = normalizeBaseUrl(await host.setting('baseUrl', ''));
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
function abs(url, base) {
  try { return url ? new URL(url, base).href : ''; } catch (_) { return ''; }
}
function txt(el) {
  return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}
function isChallengeHtml(title, html) {
  return /just a moment|performing security verification|security verification|浏览器安全验证|请稍等/i.test(String(title || '') + '\n' + String(html || '').slice(0, 2000));
}
async function fetchPage(url) {
  const response = await host.fetch({
    url,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    followRedirects: true,
  });
  const html = response.body || '';
  if (response.status >= 400) throw new Error(`片源站点响应失败 (${response.status})`);
  if (!html || html.length < 500 || isChallengeHtml('', html)) throw new Error('片源站点需要浏览器渲染');
  return { doc: parseHtml(html), url, html };
}
async function browse(url) {
  try {
    return await fetchPage(url);
  } catch (_) {}
  const page = await host.browse({ url, waitMs: 1800 });
  const title = String(page.title || '');
  if (isChallengeHtml(title, page.html)) {
    const e = new Error('片源站点需要人机验证');
    e.code = 'CHALLENGE_REQUIRED';
    throw e;
  }
  return { doc: parseHtml(page.html), url: page.url || url, html: page.html };
}
function parseListing(doc, base) {
  const detailRe = /voddetail|\/detail\/|\/vod\/\d|\/movie\/|\/tv\/|\/video\/\d/i;
  const cardSel = '.module-search-item,.module-card-item,.module-item,.video-card,.public-list-box,.card,li';
  const headSel = '.module-title,.module-heading-title,.module-heading h2,.title-box h2,h2,h3.title';
  const sections = new Map();
  const secOf = (card) => {
    for (let el = card.parentElement; el && el !== doc.body; el = el.parentElement) {
      const heads = [...el.querySelectorAll(headSel)].filter((h) => !card.contains(h) && !h.closest(cardSel));
      if (heads.length) {
        const t = txt(heads[0]).replace(/更多.*$/, '').trim();
        if (t && t.length <= 20) return t;
      }
    }
    return '';
  };
  doc.querySelectorAll('a[href]').forEach((a) => {
    const href = abs(a.getAttribute('href'), base);
    if (!detailRe.test(href)) return;
    const card = a.closest(cardSel);
    if (!card) return;
    const img = card.querySelector('img');
    const titleEl = card.querySelector('.module-item-title,.module-card-item-title,.video-card-title,.video-info-header h3,.card-title,.title,h3,h4');
    let title = txt(titleEl) || (a.getAttribute('title') || '').trim() || (img && img.getAttribute('alt') || '').trim() || txt(a);
    if (!title || title.length > 80) return;
    const note = card.querySelector('.module-item-note,.module-item-text,.video-card-remarks,.pic-text,.public-list-prb,.note,.remarks');
    const coverRaw = img ? (img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '') : '';
    const cover = abs(coverRaw, base);
    const sec = secOf(card);
    if (!sections.has(sec)) sections.set(sec, { title: sec, items: [], seen: new Set() });
    const s = sections.get(sec);
    if (s.seen.has(href)) return;
    s.seen.add(href);
    s.items.push({ title: title.slice(0, 60), url: href, cover: /^data:/.test(cover) ? '' : cover, remark: txt(note).slice(0, 20) });
  });

  const catRe = /vodtype|vodshow|\/type\/|\/show\/|\/list\//i;
  const cats = [];
  const catSeen = new Set();
  const navs = doc.querySelectorAll('header a[href],nav a[href],.nav a[href],.navbar a[href],.menu a[href],.header a[href],.module-menu a[href]');
  const pool = navs.length ? navs : doc.querySelectorAll('a[href]');
  pool.forEach((a) => {
    let href = abs(a.getAttribute('href'), base);
    const name = txt(a);
    if (!catRe.test(href) || !name || name.length > 6 || /首页|更多/.test(name) || catSeen.has(name)) return;
    // /vod/type/ pages are small curated landings (about sixteen cards) and
    // their own footer links to /vod/show/ for the complete paginated shelf.
    href = href.replace(/\/vod\/type\//i, '/vod/show/');
    catSeen.add(name);
    cats.push({ name, url: href });
  });

  let next = '';
  const nextA = [...doc.querySelectorAll('a[href]')].find((a) => a.rel === 'next' || /^下一页$|^下页$|^›$|^>$/.test(txt(a)) || a.classList.contains('page-next'));
  if (nextA) {
    const n = abs(nextA.getAttribute('href'), base);
    if (n && n !== base && !/javascript:/i.test(n)) next = n;
  }
  return {
    sections: [...sections.values()].map((s) => ({ title: s.title, items: s.items.slice(0, 60) })),
    categories: cats.slice(0, 12),
    searchAction: abs('/index.php/vod/search.html', base),
    next,
  };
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
function shareUrlsIn(value) {
  const text = String(value || '').replace(/&amp;/g, '&');
  const re = /https?:\/\/[^\s"'<>\\]+/gi;
  const out = [];
  for (const match of text.matchAll(re)) {
    let url = match[0].replace(/[),;，。]+$/, '');
    if (!storageForShare(url)) continue;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}
function parseDetail(doc, base) {
  const tabNames = [...doc.querySelectorAll('.module-tab-item [data-dropdown-value],.downtab-item [data-dropdown-value]')]
    .map((e) => (e.getAttribute('data-dropdown-value') || '').trim()).filter(Boolean);
  const generic = /^(打开|下载|播放|复制|复制链接|链接|地址|查看|点击|更多|详情|选集|立即播放|在线播放|资源|网盘)$/;
  const rows = [...doc.querySelectorAll('.module-row-one')];
  const seen = new Set();
  const lines = [];
  const candidates = [];
  doc.querySelectorAll('a[href],[data-clipboard-text]').forEach((el) => {
    for (const attr of ['href', 'data-clipboard-text']) {
      const raw = el.getAttribute(attr) || '';
      for (const shareUrl of shareUrlsIn(raw)) candidates.push({ el, shareUrl, attr });
    }
  });
  for (const rowText of doc.querySelectorAll('.module-row-text')) {
    for (const shareUrl of shareUrlsIn(rowText.textContent || '')) candidates.push({ el: rowText, shareUrl, attr: 'text' });
  }
  for (const item of candidates) {
    const shareUrl = item.shareUrl;
    if (!shareUrl || seen.has(shareUrl)) continue;
    seen.add(shareUrl);
    const el = item.el;
    let label = txt(el);
    if (label.length > 30) label = '';
    if (!label || generic.test(label)) {
      const row = el.closest('.module-row-one');
      const ri = rows.indexOf(row);
      label = rows.length === tabNames.length && ri >= 0 ? tabNames[ri] : '';
    }
    if (!label || generic.test(label)) {
      const row = el.closest('.module-row-one,.module-row,.scroll-content,li,tr,div');
      if (row) {
        const t = row.querySelector('h1,h2,h3,h4,.module-row-title,.title');
        if (t) label = txt(t);
      }
      if (label.length > 30) label = '';
    }
    const storage = storageForShare(shareUrl);
    if (!label || generic.test(label)) label = storage ? storage.toUpperCase() + ' 线路 ' + (lines.length + 1) : '线路 ' + (lines.length + 1);
    lines.push({ label: label.slice(0, 30), shareUrl, storage });
  }
  const labelCount = {};
  const labelSeen = {};
  for (const l of lines) labelCount[l.label] = (labelCount[l.label] || 0) + 1;
  for (const l of lines) {
    if (labelCount[l.label] > 1) {
      labelSeen[l.label] = (labelSeen[l.label] || 0) + 1;
      l.label = l.label + ' ' + labelSeen[l.label];
    }
  }
  const titleEl = doc.querySelector('h1,.page-title,.video-title,.module-info-heading h1');
  const title = txt(titleEl) || String(doc.title || '').replace(/剧情介绍.*$/i, '').trim();
  const img = doc.querySelector('.module-item-pic img,.video-cover img,.detail-pic img,.poster img,img[data-src]');
  const introEl = doc.querySelector('.module-info-introduction-content,.video-info-content,.detail-content,.desc,.introduction-content');
  const meta = [...doc.querySelectorAll('.module-info-item,.video-info-aux,.tag-link')]
    .map((e) => txt(e)).filter(Boolean).join(' · ');
  const tags = [...doc.querySelectorAll('.module-info-tag-link a,.video-info-aux a,.tag-link a')]
    .map((e) => txt(e)).filter((t) => t && t.length <= 10).slice(0, 8);
  const year = tags.find((t) => /^(19|20)\d{2}$/.test(t)) || '';
  const remarkEl = [...doc.querySelectorAll('.module-info-item')].find((e) => /更新|集数|连载|状态|备注/.test(e.textContent));
  const remark = remarkEl ? txt(remarkEl).replace(/^[^：:]*[：:]/, '').slice(0, 20) : '';
  return {
    year, tags, remark,
    title: title.slice(0, 80),
    cover: img ? abs(img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '', base) : '',
    intro: txt(introEl).slice(0, 500),
    meta: meta.slice(0, 200),
    lines,
  };
}
async function listing(url) {
  const { doc, url: finalUrl } = await browse(url);
  return parseListing(doc, finalUrl);
}
export async function home() {
  return withBaseUrlFallback((base) => listing(base));
}
export async function category({ url }) {
  return withUrlFallback(url, (candidate) => listing(candidate));
}
export async function search({ query }) {
  return withBaseUrlFallback((base) => {
    const action = abs(`/index.php/vod/search/wd/${encodeURIComponent(query)}.html`, base);
    return listing(action);
  });
}
export async function detail({ url }) {
  return withUrlFallback(url, async (candidate) => {
    const { doc, url: finalUrl } = await browse(candidate);
    return parseDetail(doc, finalUrl);
  });
}
