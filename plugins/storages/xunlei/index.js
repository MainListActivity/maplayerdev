function md5(input) {
  const bytes = Array.from(new TextEncoder().encode(String(input)));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(i < 4 ? (bitLen >>> (i * 8)) & 255 : 0);
  const K = [
    0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,
    0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,
    0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,0xd8a1e681,0xe7d3fbc8,
    0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,
    0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,
    0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,
    0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,
    0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391,
  ];
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const add=(x,y)=>{const l=(x&65535)+(y&65535);const m=(x>>16)+(y>>16)+(l>>16);return (m<<16)|(l&65535)};
  const rot = (x,n) => (x << n) | (x >>> (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      M[i] = (bytes[j] | (bytes[j+1] << 8) | (bytes[j+2] << 16) | (bytes[j+3] << 24)) >>> 0;
    }
    let a=a0,b=b0,c=c0,d=d0;
    for (let i=0;i<64;i++) {
      let f,g;
      if (i<16) { f=(b&c)|((~b)&d); g=i; }
      else if (i<32) { f=(d&b)|((~d)&c); g=(5*i+1)%16; }
      else if (i<48) { f=b^c^d; g=(3*i+5)%16; }
      else { f=c^(b|(~d)); g=(7*i)%16; }
      const tmp=d;
      d=c; c=b;
      b=add(b,rot(add(add(a,f),add(K[i],M[g])),S[i]));
      a=tmp;
    }
    a0=add(a0,a);b0=add(b0,b);c0=add(c0,c);d0=add(d0,d);
  }
  let out='';
  for (const x of [a0,b0,c0,d0]) for (let i=0;i<4;i++) out += ((x >>> (i*8)) & 255).toString(16).padStart(2,'0');
  return out;
}

const CLIENT_ID = 'Xp6vsxz_7IYVw2BB';
const DEVICE_ID = '1bf91caf40093318e8040916eb7ad16a';
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const APP_UA = 'ANDROID-com.xunlei.downloadprovider/8.31.0.9726 netWorkType/5G appid/40 deviceName/Xiaomi_M2004j7ac deviceModel/M2004J7AC OSVersion/12 protocolVersion/301 platformVersion/10 sdkVersion/512000 Oauth2Client/0.9 (Linux 4_14_186-perf-gddfs8vbb238b) (JAVA 0)';
const CAPTCHA_SALTS = ['QG3/GhopO+5+T','1Sv94+ANND3lDmmw','q2eTxRva8b3B5d','m2','VIc5CZRBMU71ENfbOh0+RgWIuzLy','66M8Wpw6nkBEekOtL6e','N0rucK7S8W/vrRkfPto5urIJJS8dVY0S','oLAR7pdUVUAp9xcuHWzrU057aUhdCJrt','6lxcykBSsfI//GR9','r50cz+1I4gbU/fk8','tdwzrTc4SNFC4marNGTgf05flC85A','qvNVUDFjfsOMqvdi2gB8gCvtaJAIqxXs'];
const VIDEO_RE = /\.(mp4|mkv|avi|mov|wmv|flv|rmvb|rm|3gp|ts|m2ts|webm|mpg|mpeg|m4v|iso|zip|tar|tgz|gz)(\?|#|$)/i;

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
function jsonBody(response) {
  try { return JSON.parse(response.body || '{}'); } catch (_) { return {}; }
}
async function requestJson(url, { method = 'GET', body, headers = {} } = {}) {
  const response = await host.fetch({
    url,
    method,
    headers,
    body: body == null ? undefined : JSON.stringify(body),
    followRedirects: false,
  });
  const data = jsonBody(response);
  return { status: response.status, data, headers: response.headers || {} };
}
function parseShare(url) {
  const match = /pan\.xunlei\.com\/s\/([^?&#\s]+)/i.exec(url || '');
  if (!match) throw err('INVALID_SHARE_URL', '不是有效的迅雷网盘分享链接');
  let passCode = '';
  try { passCode = new URL(url).searchParams.get('pwd') || ''; } catch (_) {}
  return { shareId: match[1], passCode };
}
function captchaSign(timestamp) {
  let value = `Xqp0kJBXWhwaTpB61.92.9pan.xunlei.com${DEVICE_ID}${timestamp}`;
  for (const salt of CAPTCHA_SALTS) value = md5(value + salt);
  return `1.${value}`;
}
async function captchaToken() {
  const timestamp = String(Date.now());
  const result = await requestJson('https://xluser-ssl.xunlei.com/v1/shield/captcha/init', {
    method: 'POST',
    headers: { 'User-Agent': WEB_UA, 'Content-Type': 'application/json' },
    body: {
      client_id: 'Xqp0kJBXWhwaTpB6',
      action: 'get:/drive/v1/share',
      device_id: DEVICE_ID,
      captcha_token: '',
      meta: {
        username: '',
        phone_number: '',
        email: '',
        package_name: 'pan.xunlei.com',
        client_version: '1.92.9',
        captcha_sign: captchaSign(timestamp),
        timestamp,
        user_id: '',
      },
    },
  });
  const token = result.data.captcha_token || '';
  if (result.status !== 200 || !token) throw err('CAPTCHA_FAILED', '迅雷访问令牌初始化失败');
  return token;
}
function apiHeaders(token, authorization = '') {
  const headers = {
    'User-Agent': WEB_UA,
    'Content-Type': 'application/json',
    'accept-language': 'zh,en-GB;q=0.9,en-US;q=0.8,en;q=0.7,zh-CN;q=0.6',
    'x-client-id': 'Xqp0kJBXWhwaTpB6',
    'x-device-id': DEVICE_ID,
    'x-captcha-token': token,
    authorization: authorization || '',
  };
  return headers;
}
async function sharePage({ share, folderId = '', passCodeToken = '', pageToken = '', captcha, authorization = '' }) {
  const q = encodeURIComponent;
  const base = 'https://api-pan.xunlei.com/drive/v1/share';
  const url = folderId
    ? `${base}/detail?share_id=${q(share.shareId)}&parent_id=${q(folderId)}&pass_code_token=${q(passCodeToken)}&limit=100&page_token=${q(pageToken)}&thumbnail_size=SIZE_SMALL`
    : `${base}?share_id=${q(share.shareId)}&pass_code=${q(share.passCode || '')}&limit=100&page_token=${q(pageToken)}&thumbnail_size=SIZE_SMALL`;
  const result = await requestJson(url, { headers: apiHeaders(captcha, authorization) });
  if (result.status >= 400 || result.data.error) {
    throw err('SHARE_LIST_FAILED', result.data.error_description || result.data.message || `迅雷分享目录读取失败 (${result.status})`);
  }
  return result.data;
}
function isVideo(file) {
  const name = file.name || '';
  return file.file_category === 'VIDEO' || String(file.mime_type || '').includes('video') || VIDEO_RE.test(name);
}
function cleanName(name) {
  return String(name || '').replace(/[#'"\[\]&<>]/g, '');
}
async function walkShare({ share, folderId, path, passCodeToken, captcha, authorization, out, seen, depth }) {
  if (depth > 5 || seen.has(folderId)) return passCodeToken;
  seen.add(folderId);
  let pageToken = '';
  let token = passCodeToken;
  for (let guard = 0; guard < 100; guard++) {
    const data = await sharePage({ share, folderId, passCodeToken: token, pageToken, captcha, authorization });
    if (data.pass_code_token) token = data.pass_code_token;
    for (const file of data.files || []) {
      const name = cleanName(file.name || '');
      if (!name) continue;
      if (file.kind === 'drive#folder') {
        token = await walkShare({
          share,
          folderId: file.id,
          path: `${path}/${name}`,
          passCodeToken: token,
          captcha,
          authorization,
          out,
          seen,
          depth: depth + 1,
        }) || token;
      } else if (isVideo(file) && file.id) {
        out.push({
          id: file.id,
          name,
          size: Number(file.size || 0),
          path: `${path}/${name}`.replace(/^\//, ''),
          passCodeToken: token,
        });
      }
    }
    pageToken = data.next_page_token || '';
    if (!pageToken) break;
  }
  return token;
}
const SHARE_CONTEXT_CACHE = new Map();
async function shareContext(url, authorization = '', { force = false } = {}) {
  const cacheKey = `${url}|${authorization ? 'auth' : 'anon'}`;
  const cached = SHARE_CONTEXT_CACHE.get(cacheKey);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.value;
  const share = parseShare(url);
  const captcha = await captchaToken();
  const files = [];
  await walkShare({
    share,
    folderId: '',
    path: '',
    passCodeToken: '',
    captcha,
    authorization,
    out: files,
    seen: new Set(),
    depth: 0,
  });
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }));
  const value = { share, captcha, files };
  SHARE_CONTEXT_CACHE.set(cacheKey, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}
async function storedAuth() {
  const raw = await host.storage.get('auth', null);
  return raw && typeof raw === 'object' ? raw : null;
}
function tokenExpiring(auth) {
  return !auth || !auth.accessToken || (auth.expiresAt && Number(auth.expiresAt) < Date.now() + 60000);
}
async function refreshAuth() {
  const auth = await storedAuth();
  if (!auth) return null;
  if (!tokenExpiring(auth)) return auth;
  if (!auth.refreshToken) return null;
  const result = await requestJson('https://xluser-ssl.xunlei.com/v1/auth/token', {
    method: 'POST',
    headers: { 'User-Agent': APP_UA, 'Content-Type': 'application/json; charset=utf-8' },
    body: {
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: auth.refreshToken,
    },
  });
  if (!result.data.access_token) return null;
  const next = {
    ...auth,
    accessToken: result.data.access_token,
    refreshToken: result.data.refresh_token || auth.refreshToken,
    tokenType: result.data.token_type || 'Bearer',
    expiresAt: Date.now() + Number(result.data.expires_in || 0) * 1000,
    userId: result.data.user_id || result.data.sub || auth.userId || '',
  };
  await host.storage.set('auth', next);
  return next;
}
function authorizationValue(auth) {
  if (!auth || !auth.accessToken) return '';
  const type = auth.tokenType || 'Bearer';
  return `${type} ${auth.accessToken}`;
}
async function fileInfo({ share, file, captcha, authorization }) {
  const q = encodeURIComponent;
  const url = `https://api-pan.xunlei.com/drive/v1/share/file_info?pass_code_token=${q(file.passCodeToken || '')}&space=&file_id=${q(file.id)}&share_id=${q(share.shareId)}&pass_code=${q(share.passCode || '')}`;
  const result = await requestJson(url, { headers: apiHeaders(captcha, authorization) });
  if (result.status >= 400 || result.data.error) return null;
  return result.data.file_info || null;
}
function playableFromInfo(info) {
  if (!info) return { variants: [] };
  const variants = [];
  const push = (resolution, url, extra = {}) => {
    if (url && /^https?:\/\//i.test(url) && !variants.some((v) => v.url === url)) variants.push({ resolution, url, ...extra });
  };
  const links = info.links && typeof info.links === 'object' ? info.links : {};
  for (const value of Object.values(links)) {
    if (value && typeof value === 'object') push('raw', value.url || '');
  }
  push('raw', info.web_content_link || '');
  for (const media of info.medias || []) {
    const link = media.link && typeof media.link === 'object' ? media.link.url : media.url;
    push(media.resolution_name || media.media_name || 'transcode', link || '', {
      container: 'mpegts',
      videoCodec: 'hevc',
      browserPlayable: false,
    });
  }
  return { variants };
}
function playbackHeaders() {
  return {
    'User-Agent': WEB_UA,
    Referer: 'https://pan.xunlei.com/',
    'Accept-Encoding': 'identity',
  };
}

export function canHandle({ url }) {
  return /pan\.xunlei\.com\/s\//i.test(url || '');
}

export async function list({ url }) {
  const context = await shareContext(url);
  return {
    files: context.files.map((file) => ({
      id: file.id,
      name: file.name,
      size: file.size,
      path: file.path,
    })),
  };
}

export async function resolve({ url, fileId }) {
  let auth = await refreshAuth();
  let context = await shareContext(url, authorizationValue(auth));
  let file = context.files.find((entry) => entry.id === fileId) || context.files.find((entry) => entry.name === fileId);
  if (!file) throw err('EPISODE_STALE', '分享中找不到该文件，请重新列出资源');
  let info = await fileInfo({ share: context.share, file, captcha: context.captcha, authorization: authorizationValue(auth) });
  let playable = playableFromInfo(info);
  if (!playable.variants.length && !auth) {
    auth = await refreshAuth();
  }
  if (!playable.variants.length) {
    throw err('AUTH_REQUIRED', '迅雷该文件需要扫码登录或会员/流量配额后才能播放');
  }
  const selected = playable.variants.find((v) => v.resolution === 'raw') || playable.variants[0];
  const headers = playbackHeaders();
  return {
    url: selected.url,
    headers,
    variants: playable.variants.map((v) => ({ ...v, headers })),
    selectedVariant: { ...selected, headers },
  };
}

export async function beginAuth() {
  const result = await requestJson('https://xluser-ssl.xunlei.com/v1/auth/device/code', {
    method: 'POST',
    headers: { 'User-Agent': APP_UA, 'Content-Type': 'application/json' },
    body: { client_id: CLIENT_ID, scope: 'pan' },
  });
  const data = result.data || {};
  if (result.status !== 200 || !data.device_code) {
    throw err('AUTH_BEGIN_FAILED', data.error_description || data.error || '获取迅雷扫码登录令牌失败');
  }
  return {
    qrUrl: data.short_uri_complete || data.verification_uri_complete || data.verification_url,
    state: { deviceCode: data.device_code, interval: Number(data.interval || 2) },
    expiresIn: Number(data.expires_in || 120),
  };
}

export async function pollAuth({ state } = {}) {
  if (!state || !state.deviceCode) {
    const e = new Error('迅雷扫码登录状态已失效，请重新生成二维码');
    e.code = 'AUTH_STATE_INVALID';
    throw e;
  }
  const result = await requestJson('https://xluser-ssl.xunlei.com/v1/auth/token', {
    method: 'POST',
    headers: { 'User-Agent': APP_UA, 'Content-Type': 'application/json; charset=utf-8' },
    body: {
      client_id: CLIENT_ID,
      device_code: state.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    },
  });
  const data = result.data || {};
  if (data.access_token) {
    const auth = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      tokenType: data.token_type || 'Bearer',
      expiresAt: Date.now() + Number(data.expires_in || 0) * 1000,
      userId: data.user_id || data.sub || '',
    };
    await host.storage.set('auth', auth);
    return { status: 'success', state, account: { id: auth.userId, name: data.name || data.username || '迅雷用户' } };
  }
  if (data.error === 'authorization_pending' || data.error === 'slow_down') {
    return { status: 'pending', state };
  }
  if (data.error === 'expired_token' || data.error === 'invalid_grant' || data.error === 'access_denied') {
    return { status: 'expired', state, message: data.error_description || '二维码已过期或授权被拒绝' };
  }
  return { status: 'error', state, message: data.error_description || data.error || `迅雷扫码登录失败 (${result.status})` };
}

export async function logoutAuth() {
  await host.storage.remove('auth');
  return { ok: true };
}
