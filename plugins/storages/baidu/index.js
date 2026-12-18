const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 12; SM-X800) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.40 Safari/537.36';
const NETDISK_UA = 'netdisk';
const SHARE_API_UA = 'netdisk;P2SP;2.2.91.136;android-android;';
const PLAY_UA = 'netdisk;1.4.2;22021211RC;android-android;12;JSbridge4.4.0;jointBridge;1.1.0;';
const VIDEO_RE = /\.(mp4|mkv|ts|m3u8|mov|avi|flv|webm|m4v|rmvb|wmv|mpg|mpeg|m2ts|f4v|iso|zip|tar|tgz|gz)(?:[?#].*)?$/i;
const SHARE_CACHE = new Map();
const UID_CACHE = new Map();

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
function sha1Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const bitLength = bytes.length * 8;
  const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6;
  const msg = new Uint8Array(paddedLength);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  for (let offset = 0; offset < msg.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f;
      let k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
}
function withoutCookies(cookie, names) {
  const jar = parseCookieString(cookie);
  for (const name of names) jar.delete(name);
  return serializeCookieJar(jar);
}
function combineCookies(...cookies) {
  const jar = new Map();
  for (const cookie of cookies) {
    for (const [name, value] of parseCookieString(cookie)) jar.set(name, value);
  }
  return serializeCookieJar(jar);
}
function decodeRandsk(value) {
  const text = String(value || '');
  if (!text.includes('%')) return text;
  try {
    return decodeURIComponent(text.replace(/\+/g, '%2B'));
  } catch (_) {
    return text;
  }
}
function shortSurl(shorturl) {
  return shorturl.startsWith('1') && shorturl.length > 1 ? shorturl.slice(1) : shorturl;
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
function shareBaseHeaders(referer) {
  return {
    'User-Agent': ANDROID_UA,
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/x-www-form-urlencoded',
    Origin: 'https://pan.baidu.com',
    Referer: referer || 'https://pan.baidu.com/',
  };
}
async function verifyShare(share) {
  const surl = shortSurl(share.shorturl);
  let shareCookie = '';
  async function attempt() {
    const query = new URLSearchParams({
      t: String(Date.now()),
      surl,
      channel: 'chunlei',
      web: '1',
      app_id: '250528',
      bdstoken: '',
    });
    const headers = shareBaseHeaders(share.url);
    if (shareCookie) headers.Cookie = shareCookie;
    const response = await fetchJson(`https://pan.baidu.com/share/verify?${query}`, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ pwd: share.pwd || '' }).toString(),
    });
    shareCookie = mergeCookies(shareCookie, response.headers || {});
    return String(response.json.randsk || '');
  }
  let randsk = await attempt();
  if (!randsk) {
    // 摸鱼 fallback: open the share page once to seed PANWEB/BDCLND cookies,
    // then retry verify with that cookie jar.
    const headers = shareBaseHeaders(share.url);
    if (shareCookie) headers.Cookie = shareCookie;
    const page = await fetchRaw(share.url, { headers, followRedirects: true });
    shareCookie = mergeCookies(shareCookie, page.headers || {});
    randsk = await attempt();
  }
  if (!randsk) throw pluginError('百度分享提取码校验失败', 'VERIFY_FAILED');
  return { randsk: decodeRandsk(randsk), shareCookie };
}
function contextCookie(context, authCookie) {
  const jar = parseCookieString(combineCookies(authCookie || '', context.shareCookie || ''));
  if (context.randsk) jar.set('BDCLND', context.randsk);
  return serializeCookieJar(jar);
}
function shareApiHeaders(share, context, authCookie) {
  const headers = shareBaseHeaders(share.url);
  const cookie = contextCookie(context, authCookie);
  if (cookie) headers.Cookie = cookie;
  return headers;
}
async function shareList(share, context, authCookie, { dir = '', page = 1, root = false } = {}) {
  const params = new URLSearchParams({
    page: String(page),
    num: '9999',
    desc: '0',
    order: 'name',
  });
  if (root) {
    params.set('shorturl', shortSurl(share.shorturl));
    params.set('root', '1');
  } else {
    params.set('uk', context.uk);
    params.set('shareid', context.shareid);
    params.set('dir', dir);
  }
  const response = await fetchJson(`https://pan.baidu.com/share/list?${params}`, {
    headers: shareApiHeaders(share, context, authCookie),
  });
  context.shareCookie = mergeCookies(context.shareCookie || '', response.headers || {});
  const json = response.json || {};
  if (json.errno !== 0 && json.errno != null) {
    throw pluginError(json.errmsg || json.show_msg || `百度分享目录加载失败 (${json.errno})`, 'LIST_FAILED');
  }
  return json;
}
async function walkMoyuDir(share, context, authCookie, dir, pathPrefix, files, depth) {
  if (depth > 5 || files.length >= 300) return;
  for (let page = 1; page <= 12 && files.length < 300; page++) {
    const data = await shareList(share, context, authCookie, {
      dir,
      page,
      root: depth === 0 && !dir,
    });
    if (!context.shareid && (data.share_id || data.shareid)) context.shareid = String(data.share_id || data.shareid);
    if (!context.uk && data.uk) context.uk = String(data.uk);
    const list = Array.isArray(data.list) ? data.list : [];
    if (!list.length) break;
    for (const item of list) {
      const name = String(item.server_filename || item.name || '');
      const isDir = String(item.isdir ?? '') === '1';
      if (!name) continue;
      if (!context.shareid && (item.share_id || item.shareid)) context.shareid = String(item.share_id || item.shareid);
      if (!context.uk && item.uk) context.uk = String(item.uk);
      if (isDir) {
        await walkMoyuDir(
          share,
          context,
          authCookie,
          item.path || `${dir}/${name}`,
          `${pathPrefix}/${name}`,
          files,
          depth + 1,
        );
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
    const hasMore = data.has_more === true || Number(data.has_more) === 1;
    if (!hasMore || list.length < 9999) break;
  }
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
    if (!context.shareid && (data.share_id || data.shareid)) context.shareid = String(data.share_id || data.shareid);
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

  let primaryError = null;
  let verifiedRandsk = '';
  let verifiedShareCookie = '';
  try {
    const verified = await verifyShare(share);
    verifiedRandsk = verified.randsk;
    verifiedShareCookie = verified.shareCookie;
    const context = {
      share,
      authCookie: auth,
      shareCookie: verified.shareCookie,
      randsk: verified.randsk,
      cookie: verified.shareCookie,
      shareid: '',
      uk: '',
      seckey: verified.randsk,
      files: [],
    };
    await walkMoyuDir(share, context, auth, '', '', context.files, 0);
    if (!context.files.length) throw pluginError('百度分享中没有可播放视频', 'EMPTY');
    context.files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
    SHARE_CACHE.set(cacheKey, { value: context, expiresAt: Date.now() + 5 * 60 * 1000 });
    return context;
  } catch (error) {
    primaryError = error;
  }

  // Keep the previously working wxlist path as a compatibility fallback. The
  // primary path above intentionally mirrors 摸鱼's /share/verify + /share/list
  // flow because that is what its playback URL signing expects.
  try {
    const opened = await openShare(share, auth);
    const context = {
      share,
      authCookie: auth,
      shareCookie: mergeCookies(verifiedShareCookie, opened.cookie),
      randsk: verifiedRandsk,
      cookie: mergeCookies(verifiedShareCookie, opened.cookie),
      shareid: '',
      uk: '',
      seckey: verifiedRandsk,
      files: [],
    };
    const root = await wxlist(share, context, { pwd: share.pwd, root: '1', shorturl: share.shorturl });
    context.shareid = String(root.share_id || root.shareid || '');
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
    if (!context.files.length) throw pluginError('百度分享中没有可播放视频', 'EMPTY');
    context.files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
    SHARE_CACHE.set(cacheKey, { value: context, expiresAt: Date.now() + 5 * 60 * 1000 });
    return context;
  } catch (_) {
    throw primaryError;
  }
}
async function userUid(cookie) {
  const bduss = authCookieValue(cookie);
  if (!bduss) return '';
  if (UID_CACHE.has(bduss)) return UID_CACHE.get(bduss);
  const query = new URLSearchParams({
    appname: 'baiduboxapp',
    fields: '["uid"]',
  });
  const response = await fetchJson(`https://mbd.baidu.com/userx/v1/info/get?${query}`, {
    headers: {
      'User-Agent': ANDROID_UA,
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://pan.baidu.com',
      Referer: 'https://pan.baidu.com/',
      Cookie: cookie,
    },
  });
  const uid = String(response.json?.data?.fields?.uid || '');
  UID_CACHE.set(bduss, uid);
  return uid;
}
function mobileShareApiHeaders(cookie) {
  const stripped = withoutCookies(cookie, ['BDCLND', 'PANPSC']);
  return {
    'User-Agent': SHARE_API_UA,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept-Language': 'zh-CN,zh;q=0.8',
    Referer: 'https://pan.baidu.com',
    Cookie: stripped,
  };
}
async function mobileShareDownloadUrl(context, file, cookie) {
  const bduss = authCookieValue(cookie);
  const uid = await userUid(cookie);
  if (!bduss || !uid || !context.shareid || !context.uk || !context.randsk) return '';
  const time = String(Date.now());
  const devuid = '3399BC2DBB6771F9F2D07651CC5454AE|VCGPAMPTX';
  const version = '11.30.2';
  const rand = sha1Hex(
    sha1Hex(bduss) +
      uid +
      'ebrcUYiuxaZv2XGu7KIYKxUrqfnOfpDF' +
      time +
      devuid +
      version +
      'ae5821440fab5e1a61a025f014bd8972',
  );
  const params = new URLSearchParams({
    shareid: String(context.shareid),
    uk: String(context.uk),
    fid: String(file.id),
    sekey: String(context.randsk),
    origin: 'dlna',
    devuid,
    clienttype: '1',
    channel: 'android_12_aowu_bd-netdisk_1024266h',
    version,
    time,
    rand,
  });
  const response = await fetchJson(`https://pan.baidu.com/share/list?${params}`, {
    headers: mobileShareApiHeaders(cookie),
  });
  if (Number(response.json.errno ?? 0) !== 0) {
    const detail = response.json.errmsg || response.json.show_msg || `errno=${response.json.errno}`;
    throw pluginError(`移动分享接口失败：${detail}`, 'MOBILE_RESOLVE_FAILED');
  }
  const item = Array.isArray(response.json.list) ? response.json.list[0] : null;
  if (!item?.dlink) throw pluginError('移动分享接口未返回下载地址', 'MOBILE_RESOLVE_EMPTY');
  return String(item.dlink);
}
async function signConfig(share, context) {
  const query = new URLSearchParams({
    fields: 'sign,timestamp', channel: 'chunlei', web: '1', app_id: '250528', clienttype: '0', surl: share.shorturl,
  });
  const response = await fetchJson(`https://pan.baidu.com/share/tplconfig?${query}`, {
    headers: {
      'User-Agent': NETDISK_UA,
      Referer: share.url,
      Cookie: contextCookie(context, context.authCookie || ''),
    },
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
      Cookie: contextCookie(context, cookie || context.authCookie || ''),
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
  let directUrl = '';
  let mobileDetail = '';
  try {
    // 摸鱼 unlimited path: signed mobile /share/list lookup returns the raw
    // pcs dlink for this fid. Fall back to the web sharedownload API when a
    // share/account combination does not expose the mobile path.
    directUrl = await mobileShareDownloadUrl(context, file, cookie);
  } catch (error) {
    mobileDetail = error instanceof Error ? error.message : String(error || '');
  }
  if (!directUrl) directUrl = await shareDownloadUrl(context.share, context, file, cookie);
  if (!directUrl) {
    const suffix = mobileDetail ? `（${mobileDetail}）` : '';
    throw pluginError(`百度下载地址解析失败${suffix}`, 'RESOLVE_FAILED');
  }
  const headers = {
    'User-Agent': PLAY_UA,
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
  // The official imgurl QR encodes this compact form with a seconds-level
  // timestamp. Reproducing the image payload exactly matters: some Baidu app
  // versions reject hand-built wappass URLs with extra/stale parameters.
  const qrUrl = `https://wappass.baidu.com/wp/?qrlogin&t=${Math.floor(now / 1000)}&error=0&sign=${sign}&cmd=login&lp=pc&adapter=3`;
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
  const body = String(login.body || '');
  const errNo = /"errInfo"\s*:\s*\{\s*"no"\s*:\s*"(\d+)"/.exec(body)?.[1] || '';
  if (errNo && errNo !== '0') {
    return { status: 'error', state, message: '百度登录票据已过期，请重新扫码' };
  }
  const cookie = mergeCookies('', login.headers || {});
  // qrbdusslogin's Set-Cookie BDUSS is a passport cookie and is not always
  // accepted by pan.baidu.com. The netdisk credential is in the response
  // body's session object; prefer it and extract the netdisk STOKEN too.
  const sessionBduss = /"bduss"\s*:\s*"([^"]+)"/.exec(body)?.[1] || '';
  const netdiskStoken = /netdisk#([0-9a-f]{64})/i.exec(body)?.[1] || '';
  const jar = parseCookieString(cookie);
  const bduss = sessionBduss || cookieValue(cookie, 'BDUSS') || String(channel.v || '');
  if (!bduss) return { status: 'error', state, message: '百度登录票据兑换失败' };
  jar.set('BDUSS', bduss);
  if (netdiskStoken) jar.set('STOKEN', netdiskStoken);
  await host.storage.set('cookie', serializeCookieJar(jar));
  return { status: 'success', state, account: { name: '百度网盘用户' } };
}
export async function logoutAuth() {
  await host.storage.remove('cookie');
  return { ok: true };
}
