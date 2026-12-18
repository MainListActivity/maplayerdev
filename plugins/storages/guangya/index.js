const API = 'https://api.guangyapan.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const VIDEO_RE = /\.(mp4|mkv|avi|mov|wmv|flv|rmvb|rm|3gp|ts|m2ts|webm|mpg|mpeg|m4v|iso|zip|tar|tgz|gz)(\?|#|$)/i;
function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
async function post(path, body) {
  const response = await host.fetch({
    url: `${API}${path}`,
    method: 'POST',
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body || {}),
    followRedirects: false,
  });
  let data = {};
  try { data = JSON.parse(response.body || '{}'); } catch (_) {}
  return { status: response.status, data };
}
function parseShare(rawUrl) {
  const match = /guangyapan\.com\/s\/([^/?#\s]+)/i.exec(rawUrl || '');
  if (!match) throw err('INVALID_SHARE_URL', '不是有效的光鸭云盘分享链接');
  let code = '';
  try {
    const u = new URL(rawUrl);
    code = u.searchParams.get('code') || u.searchParams.get('pwd') || '';
  } catch (_) {}
  return { shareId: match[1], code };
}
async function shareAccessToken(share) {
  const result = await post('/userres/v1/get_share_access_token', { shareId: share.shareId, code: share.code || '' });
  const token = result.data?.data?.accessToken || '';
  if (!token) throw err('SHARE_TOKEN_FAILED', result.data?.msg || '光鸭云盘分享令牌获取失败');
  return token;
}
async function sharePage(token, parentId, page) {
  const result = await post('/userres/v1/get_share_page_files_list', {
    accessToken: token,
    parentId,
    page,
    pageSize: 100,
  });
  const data = result.data || {};
  if (!data.data) throw err('SHARE_LIST_FAILED', data.msg || '光鸭云盘分享目录读取失败');
  return data.data;
}
function isVideo(file) {
  return String(file.mineType || file.mimeType || '').includes('video') || file.fileType === 2 || VIDEO_RE.test(file.fileName || '');
}
function cleanName(name) {
  return String(name || '').replace(/[#'"\[\]&<>]/g, '');
}
async function walk(token, parentId, path, out, depth) {
  if (depth > 5) return;
  for (let page = 0; page < 100; page++) {
    const data = await sharePage(token, parentId, page);
    const list = data.list || [];
    if (!list.length) return;
    for (const file of list) {
      const name = cleanName(file.fileName || '');
      if (!name) continue;
      if (file.resType === 2) {
        await walk(token, file.fileId, `${path}/${name}`, out, depth + 1);
      } else if (file.resType === 1 && isVideo(file)) {
        out.push({
          id: String(file.fileId),
          name,
          size: Number(file.fileSize || 0),
          path: `${path}/${name}`.replace(/^\//, ''),
        });
      }
    }
    const total = Number(data.total || 0);
    if (list.length < 100 || (total && (page + 1) * 100 >= total)) return;
  }
}
async function shareContext(rawUrl) {
  const share = parseShare(rawUrl);
  const token = await shareAccessToken(share);
  const files = [];
  await walk(token, '', '', files, 0);
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }));
  return { share, token, files };
}
function playbackHeaders() {
  return {
    'User-Agent': UA,
    Referer: 'https://www.guangyapan.com/',
    'Accept-Encoding': 'identity',
  };
}
export function canHandle({ url }) {
  return /guangyapan\.com\/s\//i.test(url || '');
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
  const result = await post('/userres/v1/get_share_download_url', {
    accessToken: context.token,
    fileId: file.id,
  });
  const data = result.data || {};
  const direct = data?.data?.downloadUrl || '';
  if (!/^https?:\/\//i.test(direct)) {
    const message = data.msg || '光鸭云盘没有返回可播放地址';
    const code = /登录|下载|流量|付费|会员/.test(message) ? 'AUTH_REQUIRED' : 'RESOLVE_FAILED';
    throw err(code, message);
  }
  const headers = playbackHeaders();
  return {
    url: direct,
    headers,
    variants: [{ resolution: 'raw', url: direct, headers }],
    selectedVariant: { resolution: 'raw', url: direct, headers },
  };
}
