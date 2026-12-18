const API_HOST = 'https://www.123pan.cn';
const SHARE_API_HOST = 'https://www.share.123pan.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const SIGN_TABLE = 'adefghlmyijnopkqrstubcvwsz';
const VIDEO_RE = /\.(mp4|mkv|avi|mov|wmv|flv|rmvb|rm|3gp|ts|m2ts|webm|mpg|mpeg|m4v|iso|zip|tar|tgz|gz)(\?|#|$)/i;
let crcTable = null;
function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
function crc32(text) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  const bytes = new TextEncoder().encode(String(text));
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function signPath(path) {
  const date = new Date(Date.now() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const nowText = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
  const transformed = [...nowText].map((ch) => SIGN_TABLE[Number(ch)]).join('');
  const timeSign = String(crc32(transformed));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const random = String(Math.round(1e7 * Math.random()));
  const dataSign = String(crc32([timestamp, random, path, 'web', '3', timeSign].join('|')));
  return [timeSign, `${timestamp}-${random}-${dataSign}`];
}
function withSign(rawUrl) {
  const url = new URL(rawUrl);
  const [key, value] = signPath(url.pathname);
  url.searchParams.set(key, value);
  return url.href;
}
async function requestJson(url, { method = 'GET', body, signed = true } = {}) {
  const response = await host.fetch({
    url: signed ? withSign(url) : url,
    method,
    headers: {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      Referer: 'https://www.123pan.cn/',
      Origin: 'https://www.123pan.cn',
      'app-version': '3',
      platform: 'web',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    followRedirects: false,
  });
  let data = {};
  try { data = JSON.parse(response.body || '{}'); } catch (_) {}
  return { status: response.status, data };
}
function parseShare(rawUrl) {
  const match = /(?:123pan\.cn|123pan\.com|123684\.com|123865\.com|123912\.com|123592\.com)\/(?:s|123pan)\/([^/?#\s]+)/i.exec(rawUrl || '');
  if (!match) throw err('INVALID_SHARE_URL', '不是有效的123云盘分享链接');
  const key = match[1].replace(/\.html$/i, '');
  let pwd = '';
  try {
    const u = new URL(rawUrl);
    pwd = u.searchParams.get('pwd') || u.searchParams.get('password') || '';
  } catch (_) {}
  return { shareKey: key, sharePwd: pwd };
}
function apiHeaders() {}
async function sharePage(share, parentFileId, page, next) {
  const params = new URLSearchParams({
    limit: '100',
    next: String(next ?? 0),
    orderBy: 'file_id',
    orderDirection: 'desc',
    parentFileId: String(parentFileId || 0),
    Page: String(page),
    shareKey: share.shareKey,
    SharePwd: share.sharePwd || '',
  });
  const result = await requestJson(`${API_HOST}/b/api/share/get?${params}`);
  if (result.status !== 200 || result.data.code !== 0) {
    throw err('SHARE_LIST_FAILED', result.data.message || `123云盘分享目录读取失败 (${result.status})`);
  }
  return result.data.data || {};
}
function isVideo(file) {
  const type = String(file.ContentType || '').toLowerCase();
  return file.Category === 2 || type.includes('video') || VIDEO_RE.test(file.FileName || '');
}
function cleanName(name) {
  return String(name || '').replace(/[#'"\[\]&<>]/g, '');
}
async function walk(share, parentFileId, path, out, depth) {
  if (depth > 5) return;
  let next = 0;
  for (let page = 1; page <= 100; page++) {
    const data = await sharePage(share, parentFileId, page, next);
    const list = data.InfoList || [];
    if (!list.length) return;
    for (const file of list) {
      const name = cleanName(file.FileName || '');
      if (!name) continue;
      if (file.Type === 1) {
        await walk(share, file.FileId, `${path}/${name}`, out, depth + 1);
      } else if (isVideo(file)) {
        out.push({
          id: String(file.FileId),
          name,
          size: Number(file.Size || 0),
          path: `${path}/${name}`.replace(/^\//, ''),
          etag: file.Etag || '',
          s3KeyFlag: file.S3KeyFlag || '',
        });
      }
    }
    if (String(data.Next) === '-1' || list.length < 100) return;
    next = data.Next;
  }
}
async function shareContext(rawUrl) {
  const share = parseShare(rawUrl);
  const files = [];
  await walk(share, 0, '', files, 0);
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }));
  return { share, files };
}
function playbackHeaders() {
  return {
    'User-Agent': UA,
    Referer: 'https://www.123pan.cn/',
    'Accept-Encoding': 'identity',
  };
}
export function canHandle({ url }) {
  return /(?:123pan\.cn|123pan\.com|123684\.com|123865\.com|123912\.com|123592\.com)\/(?:s|123pan)\//i.test(url || '');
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
  const result = await requestJson(`${SHARE_API_HOST}/api/v2/share/download/info`, {
    method: 'POST',
    signed: false,
    body: {
      Etag: file.etag,
      FileID: Number(file.id),
      S3keyFlag: file.s3KeyFlag,
      ShareKey: context.share.shareKey,
      SharePwd: context.share.sharePwd || '',
      Size: file.size,
    },
  });
  const data = result.data || {};
  if (result.status !== 200 || data.code !== 0) {
    const message = data.message || '123云盘下载地址获取失败';
    const code = /登录|付费|流量|额度/.test(message) ? 'AUTH_REQUIRED' : 'RESOLVE_FAILED';
    throw err(code, message);
  }
  const payload = data.data || {};
  const direct = payload.DownloadURL || payload.downloadURL || payload.downloadUrl || payload.downloadPath || '';
  if (!/^https?:\/\//i.test(direct)) throw err('RESOLVE_FAILED', '123云盘没有返回可播放地址');
  const headers = playbackHeaders();
  return {
    url: direct,
    headers,
    variants: [{ resolution: 'raw', url: direct, headers }],
    selectedVariant: { resolution: 'raw', url: direct, headers },
  };
}
