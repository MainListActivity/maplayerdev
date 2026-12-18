const API = 'https://api.aliyundrive.com';
const PASSPORT = 'https://passport.aliyundrive.com';
const AUTH = 'https://auth.aliyundrive.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const VIDEO_RE = /\.(mp4|mkv|avi|mov|wmv|flv|rmvb|rm|3gp|ts|m2ts|webm|mpg|mpeg|m4v|iso|zip|tar|tgz|gz)(\?|#|$)/i;
function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
function b64decode(text) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = String(text || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const bits = [0, 1, 2, 3].map((j) => chars.indexOf(clean[i + j] || 'A'));
    const n = (bits[0] << 18) | (bits[1] << 12) | (bits[2] << 6) | bits[3];
    bytes.push((n >> 16) & 255);
    if (clean[i + 2] !== '=') bytes.push((n >> 8) & 255);
    if (clean[i + 3] !== '=') bytes.push(n & 255);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
async function requestJson(url, { method = 'GET', body, headers = {}, form } = {}) {
  const response = await host.fetch({
    url,
    method,
    headers: {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : form,
    followRedirects: false,
  });
  let data = {};
  try { data = JSON.parse(response.body || '{}'); } catch (_) {}
  return { status: response.status, data };
}
function parseShare(rawUrl) {
  const match = /(?:alipan\.com|aliyundrive\.com)\/s\/([^/?#\s]+)/i.exec(rawUrl || '');
  if (!match) throw err('INVALID_SHARE_URL', '不是有效的阿里云盘分享链接');
  let pwd = '';
  try {
    const u = new URL(rawUrl);
    pwd = u.searchParams.get('pwd') || u.searchParams.get('password') || '';
  } catch (_) {}
  return { shareId: match[1], sharePwd: pwd };
}
async function shareToken(share) {
  const result = await requestJson(`${API}/v2/share_link/get_share_token`, {
    method: 'POST',
    body: { share_id: share.shareId, share_pwd: share.sharePwd || '' },
  });
  const token = result.data.share_token || '';
  if (result.status !== 200 || !token) {
    throw err('SHARE_TOKEN_FAILED', result.data.message || '阿里云盘分享令牌获取失败');
  }
  return token;
}
async function sharePage(share, token, parentFileId, marker = '') {
  const result = await requestJson(`${API}/adrive/v3/file/list`, {
    method: 'POST',
    headers: { 'x-share-token': token, Referer: 'https://www.aliyundrive.com/' },
    body: {
      share_id: share.shareId,
      parent_file_id: parentFileId,
      limit: 100,
      marker,
      order_by: 'name',
      order_direction: 'ASC',
      fields: '*',
      url_expire_sec: 14400,
    },
  });
  if (result.status !== 200 || result.data.code) {
    throw err('SHARE_LIST_FAILED', result.data.message || `阿里云盘分享目录读取失败 (${result.status})`);
  }
  return result.data;
}
function isVideo(file) {
  return String(file.mime_type || file.file_type || '').includes('video') || VIDEO_RE.test(file.name || '');
}
function cleanName(name) {
  return String(name || '').replace(/[#'"\[\]&<>]/g, '');
}
async function walk(share, token, parentFileId, path, out, depth) {
  if (depth > 5) return;
  let marker = '';
  for (let guard = 0; guard < 100; guard++) {
    const data = await sharePage(share, token, parentFileId, marker);
    const items = data.items || [];
    if (!items.length) return;
    for (const file of items) {
      const name = cleanName(file.name || '');
      if (!name) continue;
      if (file.type === 'folder') {
        await walk(share, token, file.file_id, `${path}/${name}`, out, depth + 1);
      } else if (file.type === 'file' && isVideo(file)) {
        out.push({
          id: file.file_id,
          name,
          size: Number(file.size || 0),
          path: `${path}/${name}`.replace(/^\//, ''),
        });
      }
    }
    marker = data.next_marker || '';
    if (!marker) return;
  }
}
async function shareContext(rawUrl) {
  const share = parseShare(rawUrl);
  const token = await shareToken(share);
  const files = [];
  await walk(share, token, 'root', '', files, 0);
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }));
  return { share, token, files };
}
async function storedAuth() {
  const raw = await host.storage.get('auth', null);
  return raw && typeof raw === 'object' ? raw : null;
}
function tokenExpiring(auth) {
  return !auth || !auth.accessToken || (auth.expiresAt && Number(auth.expiresAt) < Date.now() + 600000);
}
async function refreshAuth() {
  const auth = await storedAuth();
  if (!auth) return null;
  if (!tokenExpiring(auth)) return auth;
  if (!auth.refreshToken) return null;
  const result = await requestJson(`${API}/token/refresh`, {
    method: 'POST',
    body: { refresh_token: auth.refreshToken },
  });
  const data = result.data || {};
  if (!data.access_token) return null;
  const next = {
    ...auth,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || auth.refreshToken,
    tokenType: data.token_type || 'Bearer',
    expiresAt: Date.now() + Number(data.expires_in || 7200) * 1000,
    userId: data.user_id || auth.userId || '',
    name: data.nick_name || data.user_name || auth.name || '',
  };
  await host.storage.set('auth', next);
  return next;
}
function authHeaders(auth, token) {
  return {
    Referer: 'https://www.aliyundrive.com/',
    'x-share-token': token,
    authorization: auth ? `${auth.tokenType || 'Bearer'} ${auth.accessToken}` : '',
  };
}
function playbackHeaders() {
  return {
    'User-Agent': UA,
    Referer: 'https://www.aliyundrive.com/',
    'Accept-Encoding': 'identity',
  };
}
function parseVariants(info) {
  const variants = [];
  const push = (resolution, url) => {
    if (url && /^https?:\/\//i.test(url) && !variants.some((v) => v.url === url)) variants.push({ resolution, url });
  };
  const list = info?.video_preview_play_info?.live_transcoding_task_list || [];
  for (const item of list) {
    push(item.template_name || item.template_id || item.resolution || 'transcode', item.url || '');
  }
  return variants;
}
export function canHandle({ url }) {
  return /(?:alipan\.com|aliyundrive\.com)\/s\//i.test(url || '');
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
  const context = await shareContext(url);
  const file = context.files.find((entry) => entry.id === String(fileId)) || context.files.find((entry) => entry.name === fileId);
  if (!file) throw err('EPISODE_STALE', '分享中找不到该文件，请重新列出资源');
  const auth = await refreshAuth();
  if (!auth) throw err('AUTH_REQUIRED', '阿里云盘播放需要扫码登录');
  const headers = authHeaders(auth, context.token);
  const preview = await requestJson(`${API}/v2/file/get_share_link_video_preview_play_info`, {
    method: 'POST',
    headers,
    body: { share_id: context.share.shareId, category: 'live_transcoding', file_id: file.id, template_id: '' },
  });
  const previewData = preview.data || {};
  const playShareId = previewData.share_id || context.share.shareId;
  const playFileId = previewData.file_id || file.id;
  const download = await requestJson(`${API}/v2/file/get_share_link_download_url`, {
    method: 'POST',
    headers,
    body: { expire_sec: 600, file_id: playFileId, share_id: playShareId },
  });
  const rawUrl = download.data.download_url || '';
  const variants = parseVariants(previewData);
  if (rawUrl && !variants.some((v) => v.url === rawUrl)) variants.unshift({ resolution: 'raw', url: rawUrl });
  if (!variants.length) {
    throw err('RESOLVE_FAILED', download.data.message || previewData.message || '阿里云盘没有返回可播放地址');
  }
  const outHeaders = playbackHeaders();
  const mapped = variants.map((v) => ({ ...v, headers: outHeaders }));
  return {
    url: mapped[0].url,
    headers: outHeaders,
    variants: mapped,
    selectedVariant: mapped[0],
  };
}
export async function beginAuth() {
  await requestJson(`${AUTH}/v2/oauth/authorize?client_id=25dzX3vbYqktVxyX&redirect_uri=https%3A%2F%2Fwww.aliyundrive.com%2Fsign%2Fcallback&response_type=code&login_type=custom&state=%7B%22origin%22%3A%22https%3A%2F%2Fwww.aliyundrive.com%22%7D`);
  const result = await requestJson(`${PASSPORT}/newlogin/qrcode/generate.do?appName=aliyun_drive&fromSite=52&appEntrance=web&isMobile=false&lang=zh_CN&returnUrl=&bizParams=&_bx-v=2.0.31`);
  const data = result.data?.content?.data || {};
  if (!data.t || !data.ck || !data.codeContent) throw err('AUTH_BEGIN_FAILED', '阿里云盘二维码生成失败');
  return {
    qrUrl: data.codeContent,
    state: { t: String(data.t), ck: String(data.ck) },
    expiresIn: 300,
  };
}
export async function pollAuth({ state } = {}) {
  if (!state || !state.t || !state.ck) {
    const e = new Error('阿里云盘扫码登录状态已失效，请重新生成二维码');
    e.code = 'AUTH_STATE_INVALID';
    throw e;
  }
  const form = new URLSearchParams({
    t: String(state.t),
    ck: String(state.ck),
    appName: 'aliyun_drive',
    appEntrance: 'web',
    isMobile: 'false',
    lang: 'zh_CN',
    returnUrl: '',
    fromSite: '52',
    bizParams: '',
    navlanguage: 'zh-CN',
    navPlatform: 'MacIntel',
  }).toString();
  const result = await requestJson(`${PASSPORT}/newlogin/qrcode/query.do?appName=aliyun_drive&fromSite=52&_bx-v=2.0.31`, { method: 'POST', form });
  const data = result.data?.content?.data || {};
  const status = data.qrCodeStatus || '';
  if (status === 'NEW' || status === 'SCANED') return { status: 'pending', state };
  if (status === 'EXPIRED' || status === 'CANCELED') return { status: 'expired', state, message: status === 'CANCELED' ? '扫码登录已取消' : '二维码已过期' };
  if (status !== 'CONFIRMED') return { status: 'error', state, message: '阿里云盘扫码状态异常' };
  let biz;
  try { biz = JSON.parse(b64decode(data.bizExt || '')); } catch (_) { biz = null; }
  const login = biz?.pds_login_result || {};
  if (!login.accessToken) return { status: 'error', state, message: '阿里云盘扫码结果缺少登录令牌' };
  const tokenLogin = await requestJson(`${AUTH}/v2/oauth/token_login`, {
    method: 'POST',
    body: { token: login.accessToken },
  });
  let code = '';
  try { code = new URL(tokenLogin.data.goto || '').searchParams.get('code') || ''; } catch (_) {}
  if (!code) return { status: 'error', state, message: '阿里云盘登录回调失败' };
  const tokenResult = await requestJson(`${API}/token/get`, {
    method: 'POST',
    body: { code, loginType: 'normal', deviceId: 'aliyundrive' },
  });
  const token = tokenResult.data || {};
  if (!token.access_token) return { status: 'error', state, message: token.message || '阿里云盘登录令牌兑换失败' };
  const auth = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token || '',
    tokenType: token.token_type || 'Bearer',
    expiresAt: Date.now() + Number(token.expires_in || 7200) * 1000,
    userId: token.user_id || login.userId || '',
    name: token.nick_name || token.user_name || login.nickName || login.userName || '阿里云盘用户',
  };
  await host.storage.set('auth', auth);
  return { status: 'success', state, account: { id: auth.userId, name: auth.name } };
}
export async function logoutAuth() {
  await host.storage.remove('auth');
  return { ok: true };
}
