const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const NETDISK_UA = 'netdisk';
const VIDEO_RE = /\.(mp4|mkv|ts|m3u8|mov|avi|flv|webm|m4v|rmvb|wmv|mpg|mpeg|m2ts|f4v)(?:[?#].*)?$/i;
const SHARE_CACHE = new Map();

function pluginError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}
function parseJson(text) {
  try { return JSON.parse(text || '{}'); } catch (_) { return {}; }
}
function headerValue(headers, name) {
  const n = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === n) return String(value);
  }
  return '';
}
function splitSetCookie(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.flatMap(splitSetCookie);
  return String(raw).split(/,\s*(?=[^;,\s]+=)/g).map((x) => x.trim()).filter(Boolean);
}
function parseCookieString(cookie) {
  const jar = new Map();
  for (const part of String(cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (name) jar.set(name, part.slice(index + 1).trim());
  }
  return jar;
}
function serializeCookieJar(jar) {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}
function mergeCookies(existing, headers) {
  const jar = parseCookieString(existing);
  for (const cookie of splitSetCookie(headerValue(headers, 'set-cookie'))) {
    const first = cookie.split(';', 1)[0];
    const index = first.indexOf('=');
    if (index <= 0) continue;
    const name = first.slice(0, index).trim();
    if (name) jar.set(name, first.slice(index + 1).trim());
  }
  return serializeCookieJar(jar);
}
function cookieValue(cookie, key) {
  return parseCookieString(cookie).get(key) || '';
}
async function fetchRaw(url, { method = 'GET', headers = {}, body, followRedirects = true } = {}) {
  return host.fetch({ url, method, headers, body, followRedirects });
}
async function fetchJson(url, options = {}) {
  const response = await fetchRaw(url, options);
  return { status: response.status, headers: response.headers || {}, json: parseJson(response.body), text: response.body || '' };
}
function normalizeShareUrl(raw) {
  const text = String(raw || '').trim();
  try {
    const url = new URL(text.startsWith('http') ? text : `https://${text}`);
    let shorturl = '';
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 's' && parts[1]) shorturl = parts[1];
    if (!shorturl) shorturl = url.searchParams.get('surl') || '';
    if (shorturl && !shorturl.startsWith('1')) shorturl = `1${shorturl}`;
    const pwd = url.searchParams.get('pwd') || url.searchParams.get('password') || '';
    if (!shorturl) return null;
    return { shorturl, pwd, url: `https://pan.baidu.com/s/${shorturl}${pwd ? `?pwd=${encodeURIComponent(pwd)}` : ''}` };
  } catch (_) {
    return null;
  }
}
async function storedCookie(required = false) {
  const cookie = String(await host.storage.get('cookie', '') || '').trim();
  if (!cookie && required) throw pluginError('百度网盘需要扫码登录后播放', 'AUTH_REQUIRED');
  return cookie;
}
function authCookieValue(cookie) {
  return cookieValue(cookie, 'BDUSS');
}
async function openShare(share, cookie) {
  let current = share.url;
  let jar = cookie || '';
  let finalResponse = null;
  for (let hop = 0; hop < 6; hop++) {
    const response = await fetchRaw(current, {
      headers: { 'User-Agent': WEB_UA, Cookie: jar },
      followRedirects: false,
    });
    jar = mergeCookies(jar, response.headers || {});
    finalResponse = response;
    const location = headerValue(response.headers || {}, 'location');
    if (!(response.status >= 300 && response.status < 400 && location)) break;
    current = new URL(location, current).toString();
  }
  return { cookie: jar, response: finalResponse };
}
async function wxlist(share, context, body) {
  const params = new URLSearchParams({ channel: 'weixin', version: '2.2.2', clienttype: '25', web: '1' });
  const response = await fetchJson(`https://pan.baidu.com/share/wxlist?${params}`, {
    method: 'POST',
    headers: {
      'User-Agent': NETDISK_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: share.url,
      Cookie: context.cookie || '',
    },
    body: new URLSearchParams(body).toString(),
  });
  context.cookie = mergeCookies(context.cookie || '', response.headers || {});
  const json = response.json || {};
  if (json.errno !== 0) {
    const message = json.errmsg || json.show_msg || `百度分享目录加载失败 (${json.errno || response.status})`;
    const code = Number(json.errno) === 9019 ? 'CHALLENGE_REQUIRED' : 'LIST_FAILED';
    throw pluginError(message, code);
  }
  return json.data || {};
}
async function walkDir(share, context, dir, root, pathPrefix, files, depth) {
  if (depth > 5 || files.length >= 300) return;
  for (let page = 1; page <= 12 && files.length < 300; page++) {
    const data = await wxlist(share, context, {
      dir,
      num: '100',
      order: 'time',
      page: String(page),
      pwd: share.pwd,
      root: root ? '1' : '0',
      shorturl: share.shorturl,
    });
    const list = Array.isArray(data.list) ? data.list : [];
    if (!list.length) break;
    if (!context.shareid && data.shareid) context.shareid = String(data.shareid);
    if (!context.uk && data.uk) context.uk = String(data.uk);
    if (!context.seckey && data.seckey) context.seckey = String(data.seckey);
    for (const item of list) {
      const name = String(item.server_filename || item.name || '');
      const isDir = String(item.isdir ?? '') === '1';
      if (!name) continue;
      if (isDir) {
        await walkDir(share, context, item.path || `${dir}/${name}`, false, `${pathPrefix}/${name}`, files, depth + 1);
      } else if (VIDEO_RE.test(name)) {
        files.push({
          id: String(item.fs_id ?? item.fsid ?? ''),
          name: `${pathPrefix}/${name}`.replace(/^\//, ''),
          size: Number(item.size || 0) || 0,
          mime: 'video/*',
          path: item.path || '',
          dlink: item.dlink || '',
        });
      }
      if (files.length >= 300) break;
    }
    if (!data.has_more || list.length < 100) break;
  }
}
async function shareContext(url) {
  const share = normalizeShareUrl(url);
  if (!share) throw pluginError('不是有效的百度分享链接', 'INVALID_URL');
  const cacheKey = `${share.shorturl}|${share.pwd}`;
  const cached = SHARE_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const auth = await storedCookie(false);
  const opened = await openShare(share, auth);
  const context = { share, cookie: opened.cookie, shareid: '', uk: '', seckey: '', files: [] };
  const root = await wxlist(share, context, { pwd: share.pwd, root: '1', shorturl: share.shorturl });
  context.shareid = String(root.shareid || '');
  context.uk = String(root.uk || '');
  context.seckey = String(root.seckey || '');
  const first = Array.isArray(root.list) ? root.list[0] : null;
  if (!first) throw pluginError('百度分享中没有文件', 'EMPTY');
  if (String(first.isdir ?? '') === '1') {
    await walkDir(share, context, first.path || '', false, '', context.files, 0);
  } else {
    const name = String(first.server_filename || '');
    if (VIDEO_RE.test(name)) {
      context.files.push({
        id: String(first.fs_id ?? ''),
        name,
        size: Number(first.size || 0) || 0,
        mime: 'video/*',
        path: first.path || '',
        dlink: first.dlink || '',
      });
    }
  }
  context.files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
  SHARE_CACHE.set(cacheKey, { value: context, expiresAt: Date.now() + 5 * 60 * 1000 });
  return context;
}
async function signConfig(share, context) {
  const query = new URLSearchParams({
    fields: 'sign,timestamp', channel: 'chunlei', web: '1', app_id: '250528', clienttype: '0', surl: share.shorturl,
  });
  const response = await fetchJson(`https://pan.baidu.com/share/tplconfig?${query}`, {
    headers: { 'User-Agent': NETDISK_UA, Referer: share.url, Cookie: context.cookie || '' },
  });
  context.cookie = mergeCookies(context.cookie || '', response.headers || {});
  if (response.json.errno !== 0 || !response.json.data) return null;
  return response.json.data;
}
async function shareDownloadUrl(share, context, file, cookie) {
  if (file.dlink) return file.dlink;
  const sign = await signConfig(share, context);
  if (!sign) return '';
  const body = new URLSearchParams({
    encrypt: '0',
    extra: JSON.stringify({ sekey: context.seckey || cookieValue(cookie, 'BDCLND') }),
    fid_list: `[${file.id}]`,
    primaryid: context.shareid,
    product: 'share',
    type: 'nolimit',
    uk: context.uk,
  }).toString();
  const query = new URLSearchParams({
    app_id: '250528', channel: 'chunlei', clienttype: '12', web: '1',
    sign: sign.sign || '', timestamp: String(sign.timestamp || ''),
  });
  const response = await fetchJson(`https://pan.baidu.com/api/sharedownload?${query}`, {
    method: 'POST',
    headers: {
      'User-Agent': NETDISK_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: share.url,
      Cookie: context.cookie || cookie,
    },
    body,
  });
  const item = Array.isArray(response.json.list) ? response.json.list[0] : null;
  return item && item.dlink ? String(item.dlink) : '';
}
export function canHandle({ url }) {
  return !!normalizeShareUrl(url || '');
}
export async function list({ url }) {
  const context = await shareContext(url);
  if (!context.files.length) throw pluginError('百度分享中没有可播放视频', 'EMPTY');
  return { files: context.files.map(({ path, dlink, ...file }) => file) };
}
export async function resolve({ url, fileId }) {
  const context = await shareContext(url);
  const file = context.files.find((item) => item.id === String(fileId));
  if (!file) throw pluginError('分享中不存在该文件，请重新列出资源', 'EPISODE_STALE');
  const cookie = await storedCookie(true);
  if (!authCookieValue(cookie)) throw pluginError('百度网盘登录态无效，请重新扫码授权', 'AUTH_REQUIRED');
  const directUrl = await shareDownloadUrl(context.share, context, file, cookie);
  if (!directUrl) throw pluginError('百度下载地址解析失败', 'RESOLVE_FAILED');
  const headers = {
    'User-Agent': NETDISK_UA,
    Referer: 'https://pan.baidu.com/',
    Cookie: cookie,
  };
  return {
    url: directUrl,
    headers,
    variants: [{ resolution: 'raw', url: directUrl, headers }],
    selectedVariant: { resolution: 'raw', url: directUrl, headers },
  };
}
function guid() {
  return 'xxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    return (ch === 'x' ? r : (r & 3) | 8).toString(16);
  }).toUpperCase();
}
function parseJsonp(text) {
  const raw = String(text || '').trim();
  const start = raw.indexOf('(');
  const end = raw.lastIndexOf(')');
  return parseJson(start >= 0 && end > start ? raw.slice(start + 1, end) : raw);
}
export async function beginAuth() {
  const now = Date.now();
  // Mirror the working 摸鱼/Baidu flow exactly: the QR content is the full
  // wappass login URL, not merely a bare sign parameter.
  const query = new URLSearchParams({ lp: 'pc', _: String(now) });
  const response = await fetchJson(`https://passport.baidu.com/v2/api/getqrcode?${query}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 12; SM-X800) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.40 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://pan.baidu.com',
      Referer: 'https://pan.baidu.com/',
    },
  });
  const json = response.json || {};
  if (json.errno !== 0 || !json.sign || !json.imgurl) throw pluginError('百度二维码获取失败', 'AUTH_BEGIN_FAILED');
  const sign = encodeURIComponent(json.sign);
  const qrUrl = `https://wappass.baidu.com/wp/?qrlogin&t=${now}&error=0&sign=${sign}&cmd=login&lp=pc&tpl=netdisk&uaonly=&client_id=&adapter=3&client=&qrloginfrom=pc&wechat=0&traceid=`;
  return { qrUrl, state: { sign: json.sign }, expiresIn: 120 };
}
export async function pollAuth({ state } = {}) {
  if (!state?.sign) return { status: 'error', state, message: '授权状态无效' };
  const now = Date.now();
  const query = new URLSearchParams({
    channel_id: state.sign,
    tpl: 'netdisk',
    callback: '',
    apiver: 'v3',
    tt: String(now),
    _: String(now),
  });
  let json;
  try {
    const response = await fetchRaw(`https://passport.baidu.com/channel/unicast?${query}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 12; SM-X800) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.40 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://pan.baidu.com',
        Referer: 'https://pan.baidu.com/',
      },
    });
    json = parseJsonp(response.body);
  } catch (_) {
    return { status: 'pending', state };
  }
  if (Number(json.errno) !== 0) return { status: 'pending', state };
  let channel = {};
  try { channel = JSON.parse(json.channel_v || '{}'); } catch (_) {}
  if (!channel.v) return { status: Number(channel.status) > 0 ? 'scanned' : 'pending', state };
  const loginTime = Date.now();
  const loginQuery = new URLSearchParams({
    v: String(loginTime),
    bduss: String(channel.v),
    u: '',
    loginVersion: 'v4',
    qrcode: '1',
    tpl: 'netdisk',
    apiver: 'v3',
    tt: String(loginTime),
    traceid: '',
    callback: 'bd__cbs__cupstt',
  });
  const login = await fetchRaw(`https://passport.baidu.com/v3/login/main/qrbdusslogin?${loginQuery}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 12; SM-X800) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.40 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://pan.baidu.com',
      Referer: 'https://pan.baidu.com/',
    },
    followRedirects: false,
  });
  const cookie = mergeCookies('', login.headers || {});
  const bduss = cookieValue(cookie, 'BDUSS') || String(channel.v || '');
  if (!bduss) return { status: 'error', state, message: '百度登录票据兑换失败' };
  const finalCookie = cookieValue(cookie, 'BDUSS') ? cookie : `BDUSS=${bduss}`;
  await host.storage.set('cookie', finalCookie);
  return { status: 'success', state, account: { name: '百度网盘用户' } };
}
export async function logoutAuth() {
  await host.storage.remove('cookie');
  return { ok: true };
}
