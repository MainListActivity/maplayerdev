const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36 115Browser/26.0.7.2';
const VIDEO_RE = /\.(mp4|mkv|iso|avi|mov|wmv|flv|webm|m4v|rmvb|ts|m2ts|vob|f4v|mpg|mpeg|m3u8|zip|tar|tgz|gz)(?:[?#].*)?$/i;
const RSA_MODULUS = BigInt('0x8686980c0f5a24c4b9d43020cd2c22703ff3f450756529058b1cf88f09b8602136477198a6e2683149659bd122c33592fdb5ad47944ad1ea4d36c6b172aad6338c3bb6ac6227502d010993ac967d1aef00f0c8e038de2e4d3bc2ec368af2e9f10a6f1eda4f7262f136420c07c331b871bf139f74f3010e3c4fe57df3afb71683');
const RSA_EXPONENT = 0x10001n;
const RSA_BYTES = 128;
const XOR_TABLE = new Uint8Array([
  240,229,105,174,191,220,191,138,26,69,232,190,125,166,115,184,
  222,143,231,196,69,218,134,196,155,100,139,20,106,180,241,170,
  56,1,53,158,38,105,44,134,0,107,79,165,54,52,98,166,42,150,
  104,24,242,74,253,189,107,151,143,77,143,137,19,183,108,142,
  147,237,14,13,72,62,215,47,136,216,254,254,126,134,80,149,79,
  209,235,131,38,52,219,102,123,156,126,157,122,129,50,234,182,
  51,222,58,169,89,52,102,59,170,186,129,96,72,185,213,129,156,
  248,108,132,119,255,84,120,38,95,190,232,30,54,159,52,128,92,
  69,44,155,118,213,27,143,204,195,184,245
]);
const XOR_KEY = new Uint8Array([120,6,173,76,51,134,93,24,76,1,63,70]);
const SHARE_CACHE = new Map();

function utf8Bytes(text) {
  return new TextEncoder().encode(text);
}
function utf8Text(bytes) {
  return new TextDecoder().decode(bytes);
}
function randomBytes(length) {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}
function bytesToBigInt(bytes) {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}
function bigIntToBytes(value) {
  if (value === 0n) return new Uint8Array([0]);
  const out = [];
  while (value > 0n) {
    out.unshift(Number(value & 255n));
    value >>= 8n;
  }
  return new Uint8Array(out);
}
function modPow(base, exponent, modulus) {
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}
function deriveKey(length, seed) {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    const a = seed[i] || 0;
    const b = XOR_TABLE[length * i] || 0;
    const c = XOR_TABLE[(length - i - 1) * length] || 0;
    out[i] = ((a + b) & 255) ^ c;
  }
  return out;
}
function xorInPlace(data, key) {
  const remainder = data.length % 4;
  for (let i = 0; i < remainder; i++) data[i] ^= key[i % key.length];
  for (let i = remainder; i < data.length; i++) data[i] ^= key[(i - remainder) % key.length];
}
function concatBytes(...parts) {
  const total = parts.reduce((n, x) => n + x.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function base64Encode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
function base64Decode(text) {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
function rsaEncodeBlocks(input) {
  const output = [];
  const maxPlain = RSA_BYTES - 11;
  for (let offset = 0; offset < input.length; offset += maxPlain) {
    const chunk = input.slice(offset, Math.min(input.length, offset + maxPlain));
    const block = new Uint8Array(RSA_BYTES);
    block[0] = 0;
    block[1] = 2;
    const paddingLength = RSA_BYTES - chunk.length - 3;
    const padding = randomBytes(paddingLength);
    for (let i = 0; i < paddingLength; i++) block[i + 2] = padding[i] || 1;
    block[RSA_BYTES - chunk.length - 1] = 0;
    block.set(chunk, RSA_BYTES - chunk.length);
    const encoded = bigIntToBytes(modPow(bytesToBigInt(block), RSA_EXPONENT, RSA_MODULUS));
    const fixed = new Uint8Array(RSA_BYTES);
    fixed.set(encoded.slice(Math.max(0, encoded.length - RSA_BYTES)), RSA_BYTES - Math.min(encoded.length, RSA_BYTES));
    output.push(fixed);
  }
  return concatBytes(...output);
}
function rsaDecodeBlocks(input) {
  const chunks = [];
  for (let offset = 0; offset < input.length; offset += RSA_BYTES) {
    const end = Math.min(input.length, offset + RSA_BYTES);
    const decoded = bigIntToBytes(modPow(bytesToBigInt(input.slice(offset, end)), RSA_EXPONENT, RSA_MODULUS));
    for (let i = 0; i < decoded.length; i++) {
      if (decoded[i] === 0 && i !== 0) {
        chunks.push(decoded.slice(i + 1));
        break;
      }
    }
  }
  return concatBytes(...chunks);
}
function encryptRequest(data) {
  const key = randomBytes(16);
  const payload = utf8Bytes(JSON.stringify(data));
  xorInPlace(payload, deriveKey(4, key));
  payload.reverse();
  xorInPlace(payload, XOR_KEY);
  return { key, encrypted: base64Encode(rsaEncodeBlocks(concatBytes(key, payload))) };
}
function decryptResponse(encrypted, key) {
  const combined = rsaDecodeBlocks(base64Decode(encrypted));
  if (combined.length <= 16) return null;
  const serverKey = combined.slice(0, 16);
  const payload = combined.slice(16);
  xorInPlace(payload, deriveKey(12, serverKey));
  payload.reverse();
  xorInPlace(payload, deriveKey(4, key));
  try { return JSON.parse(utf8Text(payload)); } catch (_) { return null; }
}
function parseJson(body) {
  try { return JSON.parse(body || '{}'); } catch (_) { return {}; }
}
function parseShare(rawUrl) {
  const text = rawUrl || '';
  const match = /(?:https?:\/\/)?(?:www\.|pan\.)?(?:115\.com|115cdn\.com)\/s\/([A-Za-z0-9]+)/i.exec(text);
  if (!match) return null;
  let receiveCode = '';
  try {
    const url = new URL(text.startsWith('http') ? text : `https://115cdn.com/s/${match[1]}`);
    receiveCode = url.searchParams.get('password') || url.searchParams.get('pwd') || url.searchParams.get('receive_code') || '';
    var rootCid = url.searchParams.get('cid') || '';
  } catch (_) {}
  if (typeof rootCid === 'undefined') rootCid = '';
  if (!receiveCode) {
    const pwd = /(?:password|pwd|pass|提取码|访问码|密码)\s*[=:=：\s]\s*([A-Za-z0-9]{4,})/i.exec(text);
    if (pwd) receiveCode = pwd[1];
  }
  return { shareCode: match[1], receiveCode, rootCid: rootCid || '' };
}
async function storedAuth() {
  const raw = await host.storage.get('auth', null);
  if (!raw || typeof raw !== 'object') return null;
  const cookie = raw.cookie || '';
  return cookie.includes('UID=') && cookie.includes('CID=') && cookie.includes('SEID=') ? { ...raw, cookie } : null;
}
function authHeaders(auth, share = null) {
  const headers = {
    'User-Agent': WEB_UA,
    Accept: 'application/json, text/plain, */*',
    Referer: share ? `https://115cdn.com/s/${share.shareCode}?password=${share.receiveCode}&` : 'https://115.com',
    Origin: share ? 'https://115cdn.com' : 'https://115.com',
  };
  if (auth?.cookie) headers.Cookie = auth.cookie;
  return headers;
}
async function fetchJson(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await host.fetch({ url, method, headers, body });
  const json = parseJson(res.body);
  return { status: res.status, json };
}
function pluginError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}
async function snapPage(share, cid, offset, limit, auth) {
  const params = new URLSearchParams({
    share_code: share.shareCode,
    receive_code: share.receiveCode || '',
    cid: cid || '',
    offset: String(offset),
    limit: String(limit),
    format: 'json',
  });
  const headers = authHeaders(auth, share);
  let result = await fetchJson(`https://webapi.115.com/share/snap?${params}`, { headers });
  let json = result.json;
  const ok = json.state === true || json.errno === 0 || (!json.error && json.data);
  if (!ok && (result.status >= 500 || result.status <= 0 || !resBodyUseful(result))) {
    result = await fetchJson(`https://115cdn.com/webapi/share/snap?${params}`, { headers });
    json = result.json;
  }
  if (!(json.state === true || json.errno === 0 || (!json.error && json.data))) {
    throw pluginError(json.error || json.message || json.msg || '115分享目录加载失败', 'LIST_FAILED');
  }
  return json.data && typeof json.data === 'object' ? json.data : json;
}
function resBodyUseful(result) {
  return result && result.json && Object.keys(result.json).length > 0;
}
function entryName(item) {
  return item.n || item.file_name || item.name || '';
}
function entrySize(item) {
  return Number(item.s ?? item.size ?? item.file_size ?? 0) || 0;
}
function isFolderEntry(item) {
  return !item.fid && !!(item.cid || item.cate_id || item.pid);
}
function folderId(item) {
  return String(item.cid || item.cate_id || item.pid || '');
}
function fileId(item) {
  return String(item.fid || item.file_id || '');
}
async function walkShare(share, cid, path, auth, files, depth) {
  if (depth > 5 || files.length >= 300) return;
  let offset = 0;
  for (let page = 0; page < 10 && files.length < 300; page++) {
    const data = await snapPage(share, cid, offset, 200, auth);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const list = Array.isArray(data.list) ? data.list : Array.isArray(data.files) ? data.files : Array.isArray(data.data) ? data.data : [];
    if (!list.length) break;
    for (const item of list) {
      const name = entryName(item);
      if (!name) continue;
      if (isFolderEntry(item)) {
        await walkShare(share, folderId(item), `${path}/${name}`, auth, files, depth + 1);
      } else {
        const id = fileId(item);
        if (id && VIDEO_RE.test(name)) {
          files.push({
            id,
            name: `${path}/${name}`.replace(/^\//, ''),
            size: entrySize(item),
            mime: 'video/*',
            pickcode: item.pc || item.pickcode || item.pick_code || '',
          });
        }
      }
      if (files.length >= 300) break;
    }
    offset += list.length;
    const count = Number(data.count ?? data.total ?? 0) || 0;
    if (list.length < 200 || (count && offset >= count)) break;
  }
}
async function shareContext(url) {
  const share = parseShare(url);
  if (!share) throw pluginError('不是有效的115分享链接', 'INVALID_URL');
  const key = `${share.shareCode}|${share.receiveCode}|${share.rootCid}`;
  const cached = SHARE_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const auth = await storedAuth();
  const files = [];
  await walkShare(share, share.rootCid || '', '', auth, files, 0);
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
  const value = { share, auth, files };
  SHARE_CACHE.set(key, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}
function findDownloadUrl(json) {
  if (!json || typeof json !== 'object') return '';
  if (json.url && typeof json.url === 'object' && /^https?:\/\//.test(json.url.url || '')) return json.url.url;
  for (const value of Object.values(json)) {
    if (value && typeof value === 'object' && value.url && /^https?:\/\//.test(value.url.url || '')) return value.url.url;
  }
  return '';
}
async function resolveShareDownload({ share, fileId, auth }) {
  const payload = {
    share_code: share.shareCode,
    receive_code: share.receiveCode || '',
    file_id: String(fileId),
    is_check: '0',
  };
  const { key, encrypted } = encryptRequest(payload);
  const body = new URLSearchParams({ data: encrypted }).toString();
  const headers = authHeaders(auth, share);
  headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const result = await fetchJson(`https://proapi.115.com/app/share/downurl?t=${Math.floor(Date.now() / 1000)}`, {
    method: 'POST',
    headers,
    body,
  });
  const encryptedData = result.json.data || '';
  if (!encryptedData) {
    throw pluginError(result.json.error || result.json.message || result.json.msg || '115分享未返回下载地址', 'RESOLVE_FAILED');
  }
  const plain = decryptResponse(encryptedData, key);
  const url = findDownloadUrl(plain);
  if (!url) throw pluginError('115下载地址解密后为空', 'RESOLVE_FAILED');
  return url;
}
export function canHandle({ url }) {
  return !!parseShare(url || '');
}
export async function list({ url }) {
  const context = await shareContext(url);
  if (!context.files.length) throw pluginError('115分享中没有可播放视频', 'EMPTY');
  return { files: context.files.map(({ pickcode, ...file }) => file) };
}
export async function resolve({ url, fileId }) {
  const context = await shareContext(url);
  const file = context.files.find((item) => item.id === String(fileId));
  if (!file) throw pluginError('分享中不存在该文件', 'FILE_NOT_FOUND');
  const auth = await storedAuth();
  if (!auth) throw pluginError('115网盘需要扫码登录后播放', 'AUTH_REQUIRED');
  const directUrl = await resolveShareDownload({ share: context.share, fileId, auth });
  const headers = authHeaders(auth, context.share);
  delete headers.Accept;
  return {
    url: directUrl,
    headers,
    variants: [{ resolution: 'raw', url: directUrl, headers, browserPlayable: true }],
    selectedVariant: { resolution: 'raw', url: directUrl, headers },
  };
}
export async function beginAuth() {
  const result = await fetchJson('https://qrcodeapi.115.com/api/1.0/alipaymini/1.0/token/', {
    headers: { 'User-Agent': WEB_UA, Accept: 'application/json' },
  });
  const data = result.json.data || {};
  if (!data.uid || !data.qrcode) throw pluginError('115二维码获取失败', 'AUTH_BEGIN_FAILED');
  return {
    qrUrl: data.qrcode,
    state: { uid: data.uid, time: data.time, sign: data.sign },
    expiresIn: 120,
  };
}
export async function pollAuth({ state }) {
  if (!state?.uid) return { status: 'error', state, message: '授权状态无效' };
  const params = new URLSearchParams({
    uid: state.uid,
    time: String(state.time || ''),
    sign: state.sign || '',
    _: `${Date.now()}.112`,
  });
  const result = await fetchJson(`https://qrcodeapi.115.com/get/status/?${params}`, {
    headers: { 'User-Agent': WEB_UA, Accept: 'application/json' },
  });
  const data = result.json.data || {};
  const status = Number(data.status);
  if (status === 0) return { status: 'pending', state };
  if (status === 1) return { status: 'scanned', state };
  if (status === -1) return { status: 'expired', state, message: '二维码已过期' };
  if (status === -2) return { status: 'error', state, message: '扫码登录已取消' };
  if (status !== 2) return { status: 'pending', state };
  const body = new URLSearchParams({ account: state.uid, app: 'web' }).toString();
  const login = await fetchJson('https://passportapi.115.com/app/1.0/alipaymini/1.0/login/qrcode/', {
    method: 'POST',
    headers: {
      'User-Agent': WEB_UA,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://cdnassets.115.com/',
      Origin: 'https://cdnassets.115.com/',
    },
    body,
  });
  const loginData = login.json.data || {};
  const c = loginData.cookie || {};
  const cookie = `UID=${c.UID || ''};CID=${c.CID || ''};SEID=${c.SEID || ''};KID=${c.KID || ''}`;
  if (!cookie.includes('UID=') || !cookie.includes('CID=') || !cookie.includes('SEID=') || cookie.includes('UID=;')) {
    return { status: 'error', state, message: '115登录票据兑换失败' };
  }
  await host.storage.set('auth', {
    cookie,
    userId: loginData.user_id || '',
    userName: loginData.user_name || '',
    updatedAt: Date.now(),
  });
  return {
    status: 'success',
    state,
    account: { name: loginData.user_name || loginData.user_id || '115用户' },
  };
}
export async function logoutAuth() {
  await host.storage.remove('auth');
  return { ok: true };
}
