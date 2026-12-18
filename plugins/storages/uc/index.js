const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) uc-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';
const VIDEO_RE = /\.(mp4|mkv|avi|mov|wmv|flv|rmvb|rm|3gp|ts|m2ts|webm|mpg|mpeg|m4v|iso|zip|tar|tgz|gz)(\?|#|$)/i;
const API = 'https://pc-api.uc.cn/1/clouddrive/';

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function jsonBody(response) {
  try {
    return JSON.parse(response.body || '{}');
  } catch (_) {
    return {};
  }
}

function apiHeaders(extra = {}) {
  return {
    'User-Agent': UA,
    Referer: 'https://drive.uc.cn/',
    ...extra,
  };
}

function parseShare(url) {
  const match = /^https?:\/\/drive\.uc\.cn\/s\/([^/?#]+)/i.exec(url || '');
  if (!match) throw err('INVALID_SHARE_URL', '不是有效的 UC 网盘分享链接');
  let passcode = '';
  try {
    const parsed = new URL(url);
    passcode = parsed.searchParams.get('pwd') || parsed.searchParams.get('passcode') || '';
  } catch (_) {}
  return { pwdId: match[1], passcode };
}

async function apiJson(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await host.fetch({
    url: `${API}${path}`,
    method,
    headers: apiHeaders(method === 'POST' ? { 'Content-Type': 'application/json', ...headers } : headers),
    body: body == null ? undefined : JSON.stringify(body),
    followRedirects: false,
  });
  const data = jsonBody(response);
  if (response.status >= 400) {
    throw err('UC_API_FAILED', `UC 接口请求失败 (${response.status})`);
  }
  if (data.status && Number(data.status) > 200) {
    throw err('UC_API_FAILED', data.message || `UC 接口返回错误 (${data.status})`);
  }
  return data;
}

async function shareToken(share) {
  const data = await apiJson(`share/sharepage/token?pr=UCBrowser&fr=pc&uc_param_str=&__dt=&__t=${Date.now()}`, {
    method: 'POST',
    body: { pwd_id: share.pwdId, passcode: share.passcode || '' },
  });
  const stoken = data?.data?.stoken || '';
  if (!stoken) throw err('SHARE_TOKEN_FAILED', data.message || '获取 UC 分享令牌失败');
  return { stoken, title: data?.data?.title || '' };
}

function isVideoEntry(entry) {
  const name = entry.file_name || entry.name || '';
  return VIDEO_RE.test(name) || Number(entry.category) === 1 || String(entry.format_type || '').toLowerCase().startsWith('video');
}

function isDirectoryEntry(entry) {
  if (entry.dir === true || entry.dir === 'true') return true;
  if (entry.file_type === 0 || entry.file_type === '0') return true;
  return !isVideoEntry(entry) && !entry.share_fid_token;
}

async function listFolder({ share, stoken, folderId, path, depth, out, seen }) {
  if (depth > 5 || seen.has(folderId)) return;
  seen.add(folderId);
  for (let page = 1; page <= 50; page++) {
    const query = new URLSearchParams({
      pr: 'UCBrowser',
      fr: 'pc',
      pwd_id: share.pwdId,
      stoken,
      pdir_fid: folderId,
      force: '0',
      _page: String(page),
      _size: '100',
      _sort: 'file_type:asc,file_name:asc',
    });
    const data = await apiJson(`share/sharepage/detail?${query}`);
    const list = data?.data?.list;
    if (!Array.isArray(list)) throw err('SHARE_LIST_FAILED', 'UC 分享目录响应缺少文件列表');
    for (const entry of list) {
      const name = entry.file_name || '';
      if (!name) continue;
      if (isDirectoryEntry(entry) && entry.fid) {
        await listFolder({
          share,
          stoken,
          folderId: entry.fid,
          path: `${path}/${name}`,
          depth: depth + 1,
          out,
          seen,
        });
      } else if (isVideoEntry(entry) && entry.fid) {
        out.push({
          fileId: entry.fid,
          name,
          size: Number(entry.size || 0),
          path: `${path}/${name}`.replace(/^\//, ''),
          shareFidToken: entry.share_fid_token || '',
          formatType: entry.format_type || '',
        });
      }
    }
    const total = Number(data?.metadata?._total ?? -1);
    if ((total >= 0 && page * 100 >= total) || list.length < 100) break;
  }
}

async function shareContext(url) {
  const share = parseShare(url);
  const token = await shareToken(share);
  const files = [];
  await listFolder({
    share,
    stoken: token.stoken,
    folderId: '0',
    path: '',
    depth: 0,
    out: files,
    seen: new Set(),
  });
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }));
  return { share, stoken: token.stoken, shareTitle: token.title, files };
}

function playbackHeaders() {
  return {
    'User-Agent': UA,
    Referer: 'https://drive.uc.cn/',
    'Accept-Encoding': 'identity',
  };
}

export function canHandle({ url }) {
  return /^https?:\/\/drive\.uc\.cn\/s\//i.test(url || '');
}

export async function list({ url }) {
  const context = await shareContext(url);
  return {
    title: context.shareTitle || undefined,
    files: context.files.map((file) => ({
      id: file.fileId,
      name: file.name,
      size: file.size,
      path: file.path,
    })),
  };
}

export async function resolve({ url, fileId }) {
  const context = await shareContext(url);
  const file = context.files.find((entry) => entry.fileId === fileId) || context.files.find((entry) => entry.name === fileId);
  if (!file) throw err('EPISODE_STALE', '分享中找不到该文件，请重新列出资源');
  const query = new URLSearchParams({
    pr: 'UCBrowser',
    fr: 'pc',
    pwd_id: context.share.pwdId,
    stoken: context.stoken,
    fid: file.fileId,
    fid_token: file.shareFidToken || '',
  });
  const data = await apiJson(`share/sharepage/rich_text/preview?${query}`);
  const downloadUrl = data?.data?.download_url || '';
  if (!/^https?:\/\//i.test(downloadUrl)) throw err('PLAYABLE_FAILED', 'UC 播放地址解析失败');
  return {
    url: downloadUrl,
    headers: playbackHeaders(),
    variants: [{ resolution: 'raw', url: downloadUrl, headers: playbackHeaders() }],
    selectedVariant: { resolution: 'raw', url: downloadUrl, headers: playbackHeaders() },
  };
}
