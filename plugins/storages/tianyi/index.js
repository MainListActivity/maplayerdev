const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.51 Safari/537.36';
const API_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';
const VIDEO_RE = /\.(mp4|mkv|ts|m3u8|mov|avi|flv|webm|m4v|rmvb|wmv|mpg|mpeg|m2ts|f4v|iso|zip|tar|tgz|gz)(?:[?#].*)?$/i;
const RETURN_URL = 'https://m.cloud.189.cn/zhuanti/2020/loginErrorPc/index.html';
const SHARE_CACHE = new Map();

function pluginError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}
function parseJson(text) {
  try {
    const precise = String(text || '{}').replace(/("(?:id|fileId|shareId|shareDirFileId)"\s*:\s*)(\d{15,})/g, '$1"$2"');
    return JSON.parse(precise);
  } catch (_) { return {}; }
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
async function fetchRaw(url, { method = 'GET', headers = {}, body, followRedirects = true } = {}) {
  return host.fetch({ url, method, headers, body, followRedirects });
}
async function fetchJson(url, options = {}) {
  const response = await fetchRaw(url, options);
  return { status: response.status, headers: response.headers || {}, json: parseJson(response.body), text: response.body || '' };
}
function formBody(data) {
  return new URLSearchParams(data).toString();
}
function parseShare(rawUrl) {
  const text = String(rawUrl || '').trim();
  let code = '';
  let accessCode = '';
  try {
    const url = new URL(text.startsWith('http') ? text : `https://${text}`);
    if (/cloud\.189\.cn$/i.test(url.hostname) || /(^|\.)cloud\.189\.cn$/i.test(url.hostname)) {
      code = url.searchParams.get('code') || '';
      const parts = url.pathname.split('/').filter(Boolean);
      if (!code && parts[0] === 't' && parts[1]) code = parts[1];
      accessCode = url.searchParams.get('pwd') || url.searchParams.get('accessCode') || url.searchParams.get('access_code') || '';
    }
  } catch (_) {}
  if (!code) {
    const match = /cloud\.189\.cn\/(?:web\/share\?code=|t\/)([A-Za-z0-9_-]+)/i.exec(text);
    if (match) code = match[1];
  }
  if (!accessCode) {
    const match = /(?:访问码|提取码|密码|pwd|accessCode)\s*[=:=：\s]\s*([A-Za-z0-9]{4,})/i.exec(text);
    if (match) accessCode = match[1];
  }
  return code ? { code, accessCode } : null;
}
async function shareApi(path, params = {}) {
  const query = new URLSearchParams({ noCache: String(Math.random()), ...params });
  return fetchJson(`https://cloud.189.cn/api/open/share/${path}?${query}`, {
    headers: {
      'User-Agent': API_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      accept: 'application/json;charset=UTF-8',
    },
  });
}
async function shareInfo(share) {
  const first = await shareApi('getShareInfoByCodeV2.action', { shareCode: share.code });
  const json = first.json || {};
  if (Number(json.res_code) !== 0 || !json.fileId) {
    throw pluginError(json.res_message || json.errorCode || '天翼分享信息加载失败', 'LIST_FAILED');
  }
  let shareId = String(json.shareId || '');
  if (Number(json.needAccessCode) === 1 && share.accessCode) {
    const checked = await shareApi('checkAccessCode.action', { shareCode: share.code, accessCode: share.accessCode });
    if (checked.json && checked.json.shareId) shareId = String(checked.json.shareId);
  }
  if (shareId) json.shareId = shareId;
  return json;
}
async function listSharePage(info, share, fileId, isFolder, pageNum) {
  const params = {
    pageNum: String(pageNum),
    pageSize: '200',
    fileId: String(fileId),
    shareDirFileId: String(fileId),
    isFolder: String(!!isFolder),
    shareId: String(info.shareId || ''),
    shareMode: String(info.shareMode ?? 0),
    iconOption: '5',
    orderBy: 'filename',
    descending: 'false',
    accessCode: share.accessCode || '',
  };
  const query = new URLSearchParams(params);
  const response = await fetchJson(`https://cloud.189.cn/api/open/share/listShareDir.action?${query}`, {
    headers: {
      'User-Agent': API_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      accept: 'application/json;charset=UTF-8',
    },
  });
  if (Number(response.json.res_code) !== 0) {
    throw pluginError(response.json.res_message || response.json.errorCode || '天翼分享目录加载失败', 'LIST_FAILED');
  }
  return response.json.fileListAO || {};
}
async function walkShare(info, share, fileId, isFolder, path, files, depth) {
  if (depth > 5 || files.length >= 300) return;
  let pageNum = 1;
  while (files.length < 300 && pageNum <= 12) {
    const ao = await listSharePage(info, share, fileId, isFolder, pageNum);
    const fileList = Array.isArray(ao.fileList) ? ao.fileList : [];
    const folderList = Array.isArray(ao.folderList) ? ao.folderList : [];
    for (const item of fileList) {
      const name = String(item.name || '');
      const mediaType = Number(item.mediaType || 0);
      if (!name || (mediaType !== 3 && !VIDEO_RE.test(name))) continue;
      files.push({
        id: String(item.id || ''),
        name: `${path}/${name}`.replace(/^\//, ''),
        size: Number(item.size || 0) || 0,
        mime: 'video/*',
      });
      if (files.length >= 300) break;
    }
    const count = Number(ao.count || 0);
    const pageCount = fileList.length + folderList.length;
    if (count > pageNum * 200 && pageCount > 0) {
      pageNum += 1;
      continue;
    }
    for (const folder of folderList) {
      const name = String(folder.name || '');
      const id = String(folder.id || '');
      if (id) await walkShare(info, share, id, true, `${path}/${name}`, files, depth + 1);
      if (files.length >= 300) break;
    }
    break;
  }
}
async function shareContext(url) {
  const share = parseShare(url);
  if (!share) throw pluginError('不是有效的天翼云盘分享链接', 'INVALID_URL');
  const key = `${share.code}|${share.accessCode}`;
  const cached = SHARE_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const info = await shareInfo(share);
  const files = [];
  await walkShare(info, share, String(info.fileId || ''), info.isFolder === true || info.isFolder === 'true', '', files, 0);
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
  const value = { share, info, files };
  SHARE_CACHE.set(key, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}
async function storedAuth(required = false) {
  const raw = await host.storage.get('auth', null);
  if (raw && typeof raw === 'object' && (raw.sessionKey || raw.cookie)) return raw;
  if (required) throw pluginError('天翼云盘需要扫码登录后播放', 'AUTH_REQUIRED');
  return null;
}
async function portalSession(auth) {
  if (auth.portalSessionKey && Date.now() - Number(auth.portalSessionAt || 0) < 10 * 60 * 1000) return auth.portalSessionKey;
  const response = await fetchJson('https://cloud.189.cn/api/portal/v2/getUserBriefInfo.action', {
    headers: {
      'User-Agent': API_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      accept: 'application/json;charset=UTF-8',
      Cookie: auth.cookie || '',
      sessionKey: auth.portalSessionKey || auth.sessionKey || '',
    },
  });
  const key = String(response.json.sessionKey || '');
  if (key) {
    auth.portalSessionKey = key;
    auth.portalSessionAt = Date.now();
    await host.storage.set('auth', auth);
  }
  return key || auth.sessionKey || '';
}
async function playbackUrl(context, fileId, auth) {
  const sessionKey = await portalSession(auth);
  const params = new URLSearchParams({
    shareId: String(context.info.shareId || ''),
    dt: '1',
    fileId: String(fileId),
    type: '4',
    key: 'noCache',
  });
  if (context.share.accessCode) params.set('accessCode', context.share.accessCode);
  const response = await fetchJson(`https://cloud.189.cn/api/portal/getNewVlcVideoPlayUrl.action?${params}`, {
    headers: {
      'User-Agent': API_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      accept: 'application/json;charset=UTF-8',
      Cookie: auth.cookie || '',
      sessionKey,
    },
  });
  const json = response.json || {};
  if (Number(json.res_code) === 0) {
    const normal = json.normal && json.normal.url ? String(json.normal.url) : '';
    const high = json.high && json.high.url ? String(json.high.url) : '';
    return high || normal || '';
  }
  if (json.errorCode === 'InvalidSessionKey' || json.errorCode === 'SessionKeyInvalid') {
    throw pluginError('天翼云盘登录态已失效，请重新扫码授权', 'AUTH_REQUIRED');
  }
  return '';
}
export function canHandle({ url }) {
  return !!parseShare(url || '');
}
export async function list({ url }) {
  const context = await shareContext(url);
  if (!context.files.length) throw pluginError('天翼分享中没有可播放视频', 'EMPTY');
  return { files: context.files.map((file) => ({ id: file.id, name: file.name, size: file.size, mime: file.mime })) };
}
export async function resolve({ url, fileId }) {
  const context = await shareContext(url);
  const file = context.files.find((item) => item.id === String(fileId));
  if (!file) throw pluginError('分享中不存在该文件，请重新列出资源', 'EPISODE_STALE');
  const auth = (await storedAuth(false)) || { cookie: '', sessionKey: '' };
  const directUrl = await playbackUrl(context, fileId, auth);
  if (!directUrl) throw pluginError('天翼云盘播放地址解析失败', 'RESOLVE_FAILED');
  const headers = {
    'User-Agent': API_UA,
    Referer: 'https://cloud.189.cn/',
    Cookie: auth.cookie || '',
  };
  return {
    url: directUrl,
    headers,
    variants: [{ resolution: 'raw', url: directUrl, headers }],
    selectedVariant: { resolution: 'raw', url: directUrl, headers },
  };
}
function regexValue(text, pattern) {
  const match = pattern.exec(text || '');
  return match ? match[1] : '';
}
async function loginForm() {
  const query = new URLSearchParams({
    appId: '8025431004',
    clientType: '10020',
    returnURL: RETURN_URL,
    timeStamp: String(Date.now()),
  });
  const url = `https://cloud.189.cn/api/portal/unifyLoginForPC.action?${query}`;
  const response = await fetchRaw(url, { headers: { 'User-Agent': WEB_UA } });
  const html = response.body || '';
  const value = {
    lt: regexValue(html, /var\s+lt\s*=\s*"([^"]+)"/),
    reqId: regexValue(html, /reqId\s*=\s*"([^"]+)"/),
    paramId: regexValue(html, /paramId\s*=\s*"([^"]+)"/),
    captchaToken: regexValue(html, /'captchaToken' value='([^']+)'/),
    cookie: mergeCookies('', response.headers || {}),
  };
  if (!value.lt || !value.reqId || !value.paramId) throw pluginError('天翼登录参数获取失败', 'AUTH_BEGIN_FAILED');
  return value;
}
async function postAuth(action, form, state, cookie) {
  return fetchJson(`https://open.e.189.cn/api/logbox/oauth2/${action}`, {
    method: 'POST',
    headers: {
      'User-Agent': WEB_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: state?.referer || 'https://open.e.189.cn/',
      origin: 'https://open.e.189.cn',
      Lt: state?.lt || '',
      Reqid: state?.reqId || '',
      Cookie: cookie || state?.cookie || '',
    },
    body: formBody(form),
  });
}
export async function beginAuth() {
  const base = await loginForm();
  const uuidResponse = await postAuth('getUUID.do', { appId: 'cloud' }, base, base.cookie);
  const json = uuidResponse.json || {};
  if (!json.uuid || !json.encryuuid) throw pluginError('天翼二维码获取失败', 'AUTH_BEGIN_FAILED');
  return {
    qrUrl: json.uuid,
    state: {
      ...base,
      cookie: mergeCookies(base.cookie, uuidResponse.headers || {}),
      uuid: json.uuid,
      encryuuid: json.encryuuid,
      encodeuuid: json.encodeuuid || '',
    },
    expiresIn: 120,
  };
}
function authDate() {
  const now = new Date();
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}${Math.floor(Math.random() * 24)}`;
}
async function followRedirectCookies(startUrl, initialCookie) {
  let url = startUrl;
  let cookie = initialCookie || '';
  for (let hop = 0; hop < 8; hop++) {
    const response = await fetchRaw(url, {
      headers: { 'User-Agent': API_UA, Cookie: cookie },
      followRedirects: false,
    });
    cookie = mergeCookies(cookie, response.headers || {});
    const location = headerValue(response.headers || {}, 'location');
    if (!(response.status >= 300 && response.status < 400 && location)) break;
    url = new URL(location, url).toString();
  }
  return cookie;
}
async function exchangeSession(redirectUrl, cookie) {
  const rand = `${Math.floor(Math.random() * 100000)}_${Math.floor(Math.random() * 1e15)}`;
  const query = new URLSearchParams({
    clientType: 'TELEPC',
    version: '6.2',
    channelId: 'web_cloud.189.cn',
    rand,
    redirectURL: redirectUrl,
  });
  const response = await fetchJson(`https://api.cloud.189.cn/getSessionForPC.action?${query}`, {
    method: 'POST',
    headers: {
      'User-Agent': API_UA,
      Accept: 'application/json;charset=UTF-8',
      Cookie: cookie || '',
    },
    body: '',
  });
  const json = response.json || {};
  const ok = Number(json.resCode) === 0 || Number(json.res_code) === 0 || !!json.sessionKey;
  if (!ok || !json.sessionKey) return null;
  return {
    sessionKey: json.sessionKey || '',
    sessionSecret: json.sessionSecret || '',
    familySessionKey: json.familySessionKey || '',
    familySessionSecret: json.familySessionSecret || '',
    accessToken: json.accessToken || '',
    refreshToken: json.refreshToken || '',
    loginName: json.loginName || '',
  };
}
export async function pollAuth({ state } = {}) {
  if (!state?.uuid || !state?.encryuuid) return { status: 'error', state, message: '授权状态无效' };
  const response = await postAuth('qrcodeLoginState.do', {
    appId: 'cloud',
    encryuuid: state.encryuuid,
    uuid: state.uuid,
    date: authDate(),
    returnUrl: encodeURIComponent(RETURN_URL),
    clientType: '1',
    timeStamp: `${Math.floor(Date.now() / 1000) + 1}000`,
    cb_SaveName: '0',
    isOauth2: 'false',
    state: '',
    paramId: state.paramId,
  }, state, state.cookie);
  const json = response.json || {};
  const nextState = { ...state, cookie: mergeCookies(state.cookie || '', response.headers || {}) };
  const status = Number(json.status);
  if (status === -106) return { status: 'pending', state: nextState };
  if (status === -11002) return { status: 'scanned', state: nextState };
  if (status === -11001) return { status: 'expired', state: nextState, message: '二维码已过期' };
  if (status !== 0 || !json.redirectUrl) return { status: 'error', state: nextState, message: `天翼扫码登录失败 (${json.status ?? response.status})` };
  const cookie = await followRedirectCookies(json.redirectUrl, nextState.cookie || '');
  const session = await exchangeSession(json.redirectUrl, cookie);
  if (!session) return { status: 'error', state: nextState, message: '天翼登录票据兑换失败' };
  const auth = { ...session, cookie, updatedAt: Date.now() };
  await host.storage.set('auth', auth);
  try {
    const key = await portalSession(auth);
    if (key) {
      auth.portalSessionKey = key;
      auth.portalSessionAt = Date.now();
      await host.storage.set('auth', auth);
    }
  } catch (_) {}
  return { status: 'success', state: nextState, account: { name: auth.loginName || '天翼云盘用户' } };
}
export async function logoutAuth() {
  await host.storage.remove('auth');
  return { ok: true };
}
