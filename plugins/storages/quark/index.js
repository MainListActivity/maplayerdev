const BASES = [
  'https://drive-pc.quark.cn/1/clouddrive/',
  'https://drive.quark.cn/1/clouddrive/',
  'https://pan.quark.cn/1/clouddrive/',
];
const UC_PARAM = 'dndsfrpfbibdosvessbtbmnilauputogpintnwmtsvcppcprsnnnchmicckpua';
const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
const QUARK_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.0.1 Chrome/100.0.4896.160 Electron/18.3.5.12-a038f7b798 Safari/537.36 Channel/pckk_other_ch';
const VIDEO_RE = /\.(mp4|mkv|ts|m3u8|mov|avi|flv|webm|m4v|rmvb|wmv)(\?|#|$)/i;

function buildUrl(base, path, params = {}) {
  const u = new URL(path, base);
  const all = { pr: 'ucpro', fr: 'pc', uc_param_str: UC_PARAM, ...params };
  for (const [k, v] of Object.entries(all)) u.searchParams.set(k, String(v));
  return u.href;
}
function baseHeaders() {
  return {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7',
    Origin: 'https://pan.quark.cn',
    Referer: 'https://pan.quark.cn/',
    'User-Agent': DESKTOP_UA,
  };
}
async function storeGet(key, fallback) {
  const v = await host.storage.get(key, fallback);
  return v == null ? fallback : v;
}
async function authCookie(required = true) {
  const cookie = String(await storeGet('cookie', '') || '').trim();
  if (!cookie && required) {
    const e = new Error('夸克网盘需要登录');
    e.code = 'AUTH_REQUIRED';
    throw e;
  }
  return cookie;
}
function cookieValue(cookie, key) {
  for (const part of String(cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === key) return part.slice(i + 1).trim();
  }
  return '';
}
function upsertCookie(cookie, key, value) {
  const out = {};
  for (const part of String(cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  out[key] = value;
  return Object.entries(out).filter(([k]) => k).map(([k, v]) => `${k}=${v}`).join('; ');
}
function authHeaders(cookie, download = false) {
  const h = { 'Content-Type': 'application/json', ...baseHeaders() };
  if (download) h['User-Agent'] = QUARK_UA;
  if (cookie) {
    h.Cookie = cookie;
    const tfstk = cookieValue(cookie, 'tfstk');
    if (tfstk) h['x-csrf-token'] = tfstk;
  }
  return h;
}
async function fetchJson(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await host.fetch({ url, method, headers, body: body == null ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = JSON.parse(res.body || 'null'); } catch (_) {}
  return { status: res.status, headers: res.headers || {}, json, text: res.body || '' };
}
function headerValue(headers, name) {
  const n = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) if (k.toLowerCase() === n) return String(v);
  return '';
}
function cookieFromSetCookie(headers, name) {
  const sc = headerValue(headers, 'set-cookie');
  const m = sc.match(new RegExp('(?:^|,)\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;,\\s]+)', 'i'));
  return m ? m[1] : '';
}
function extractShareId(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts[0] === 's' ? parts[1] || '' : '';
  } catch (_) { return ''; }
}
function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
async function requestShareToken(pwdId) {
  const url = buildUrl(BASES[0], 'share/sharepage/token');
  const r = await fetchJson(url, {
    method: 'POST',
    headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
    body: { pwd_id: pwdId, passcode: '', support_visit_limit_private_share: true },
  });
  const stoken = r.json && r.json.data && r.json.data.stoken;
  if (r.status < 200 || r.status >= 300 || !stoken) {
    throw err('SHARE_TOKEN_FAILED', `夸克分享令牌获取失败 (${r.status})`);
  }
  return stoken;
}
async function listShareDir(pwdId, stoken, pdirFid) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const url = buildUrl(BASES[0], 'share/sharepage/detail', {
      pwd_id: pwdId,
      stoken,
      pdir_fid: pdirFid,
      force: 0,
      _page: page,
      _size: 50,
      _fetch_banner: 0,
      _fetch_share: 1,
      _fetch_total: 1,
      _sort: 'file_type:asc,updated_at:desc',
    });
    const r = await fetchJson(url, { headers: baseHeaders() });
    if (r.status < 200 || r.status >= 300 || !r.json || r.json.code !== 0) {
      throw err('SHARE_DETAIL_FAILED', `夸克分享列表读取失败 (${r.status})`);
    }
    const list = r.json.data && Array.isArray(r.json.data.list) ? r.json.data.list : [];
    if (!list.length) break;
    for (const item of list) {
      const fid = String(item.fid || '');
      const name = String(item.file_name || item.name || '');
      if (!fid || !name) continue;
      out.push({
        fid,
        name,
        pdirFid: String(item.pdir_fid || pdirFid),
        shareFidToken: String(item.share_fid_token || ''),
        isDirectory: item.dir === true || item.file === false,
        size: typeof item.size === 'number' ? item.size : undefined,
      });
    }
    if (list.length < 50) break;
  }
  return out;
}
async function collectShareFiles(pwdId, stoken) {
  const result = [];
  const queue = ['0'];
  const seen = new Set();
  while (queue.length && result.length < 1000) {
    const cur = queue.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    const list = await listShareDir(pwdId, stoken, cur);
    for (const item of list) {
      result.push(item);
      if (item.isDirectory) queue.push(item.fid);
    }
  }
  return result;
}
function naturalCompare(a, b) {
  const ta = a.split(/(\d+)/).filter(Boolean);
  const tb = b.split(/(\d+)/).filter(Boolean);
  for (let i = 0; i < Math.min(ta.length, tb.length); i++) {
    const x = ta[i], y = tb[i];
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    const c = Number.isNaN(nx) || Number.isNaN(ny) ? x.localeCompare(y) : nx - ny;
    if (c) return c;
  }
  return ta.length - tb.length;
}
async function refreshPuus(cookie) {
  if (!cookie) return cookie;
  try {
    const url = buildUrl(BASES[0], 'auth/pc/flush');
    const r = await fetchJson(url, { headers: authHeaders(cookie, true) });
    const puus = cookieFromSetCookie(r.headers, '__puus');
    if (!puus) return cookie;
    const next = upsertCookie(cookie, '__puus', puus);
    await host.storage.set('cookie', next);
    return next;
  } catch (_) {
    return cookie;
  }
}
function extractDownloadInfo(raw) {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const got = extractDownloadInfo(item);
      if (got.url) return got;
    }
    return { url: '' };
  }
  if (raw && typeof raw === 'object') {
    const url = raw.download_url || raw.downloadUrl || raw.url || '';
    if (url) return { url, sizeBytes: raw.size || raw.file_size || raw.fileSize };
    for (const key of ['data', 'list', 'files', 'download_list']) {
      const got = extractDownloadInfo(raw[key]);
      if (got.url) return got;
    }
  }
  return { url: '' };
}
async function resolveRaw({ cookie, fid, shareId, stoken, fidToken }) {
  const effective = await refreshPuus(cookie);
  const body = {
    fids: [fid],
    support_error_code: ['41060'],
    pwd_id: shareId,
    stoken,
    fids_token: [fidToken],
  };
  const url = buildUrl(BASES[0], 'file/download');
  const r = await fetchJson(url, {
    method: 'POST',
    headers: authHeaders(effective, true),
    body,
  });
  if (r.status < 200 || r.status >= 300 || !r.json || r.json.code !== 0) return null;
  const info = extractDownloadInfo(r.json.data);
  if (!info.url) return null;
  const headers = {
    Referer: 'https://pan.quark.cn/',
    'User-Agent': QUARK_UA,
  };
  if (effective) headers.Cookie = effective;
  return { resolution: 'raw', url: info.url, headers, sizeBytes: info.sizeBytes };
}
function normalizeResolution(v) {
  return String(v || 'unknown').trim().toLowerCase() || 'unknown';
}
function mergedPlayableHeaders(cookie, resolved = {}) {
  const h = { ...resolved };
  if (!Object.keys(h).some((k) => k.toLowerCase() === 'user-agent')) h['User-Agent'] = DESKTOP_UA;
  if (!Object.keys(h).some((k) => k.toLowerCase() === 'referer')) h.Referer = 'https://pan.quark.cn/';
  if (cookie) h.Cookie = cookie;
  return h;
}
async function playVariants({ cookie, fid, shareId, stoken, fidToken }) {
  const variants = [];
  for (const base of BASES) {
    const url = buildUrl(base, 'file/v2/play');
    const r = await fetchJson(url, {
      method: 'POST',
      headers: authHeaders(cookie),
      body: {
        fid,
        resolutions: 'normal,low,high,super,2k,4k',
        supports: 'fmp4,m3u8',
        pwd_id: shareId,
        stoken,
        fid_token: fidToken,
      },
    });
    if (r.status < 200 || r.status >= 300 || !r.json || r.json.code !== 0) continue;
    const data = r.json.data || {};
    const videoAuth = cookieFromSetCookie(r.headers, 'Video-Auth');
    const effectiveCookie = videoAuth ? upsertCookie(cookie, 'Video-Auth', videoAuth) : cookie;
    const dataHeaders = data.headers && typeof data.headers === 'object' ? data.headers : {};
    const list = Array.isArray(data.video_list) ? data.video_list : [];
    const seen = new Set();
    for (const item of list) {
      const info = item.video_info || {};
      const u = info.url || '';
      if (!u || seen.has(u)) continue;
      seen.add(u);
      const ih = info.headers && typeof info.headers === 'object' ? info.headers : {};
      variants.push({
        resolution: normalizeResolution(item.resolution || info.resolution || info.resoultion),
        url: u,
        headers: mergedPlayableHeaders(effectiveCookie, { ...dataHeaders, ...ih }),
        sizeBytes: info.size,
        width: info.width,
        height: info.height,
        audioCodec: info.audio && info.audio.codec,
      });
    }
    if (variants.length) break;
  }
  return variants;
}
function pickPreferred(variants) {
  for (const res of ['raw', '4k', '2k', 'super', 'high', 'normal', 'low']) {
    const hit = variants.find((v) => String(v.resolution).toLowerCase() === res);
    if (hit) return hit;
  }
  return variants[0];
}
async function shareContext(url) {
  const shareId = extractShareId(url);
  if (!shareId) throw err('SHARE_URL_INVALID', '不是有效的夸克分享链接');
  const stoken = await requestShareToken(shareId);
  const entries = await collectShareFiles(shareId, stoken);
  return { shareId, stoken, entries };
}

export function canHandle({ url }) {
  return /^https?:\/\/(pan\.)?quark\.cn\/s\//i.test(url || '');
}

export async function list({ url }) {
  const { entries } = await shareContext(url);
  const videos = entries.filter((e) => !e.isDirectory && VIDEO_RE.test(e.name));
  videos.sort((a, b) => naturalCompare(a.name, b.name));
  return {
    files: videos.map((e) => ({
      id: e.fid,
      name: e.name,
      size: e.size,
      mime: VIDEO_RE.test(e.name) ? 'video/*' : undefined,
    })),
  };
}

export async function resolve({ url, fileId }) {
  const cookie = await authCookie(true);
  const { shareId, stoken, entries } = await shareContext(url);
  const latest = entries.find((e) => e.fid === fileId) || entries.find((e) => !e.isDirectory && e.name === fileId);
  if (!latest) throw err('EPISODE_STALE', '分享中找不到该文件，请重新列出资源');
  const variants = await playVariants({
    cookie,
    fid: latest.fid,
    shareId,
    stoken,
    fidToken: latest.shareFidToken,
  });
  const raw = await resolveRaw({
    cookie,
    fid: latest.fid,
    shareId,
    stoken,
    fidToken: latest.shareFidToken,
  });
  if (raw) variants.push(raw);
  if (!variants.length) throw err('PLAYABLE_FAILED', '夸克播放地址解析失败');
  const selected = pickPreferred(variants);
  return {
    url: selected.url,
    headers: selected.headers,
    variants,
    selectedVariant: selected,
  };
}
