const VIDEO_RE = /\.(mp4|m4v|mkv|mov|avi|flv|ts|m3u8|webm|iso|zip|tar|tgz|gz)(\?|#|$)/i;

function idFor(url) {
  return 'direct:' + encodeURIComponent(url);
}
function urlFor(id) {
  if (!id.startsWith('direct:')) throw new Error('bad direct file id');
  return decodeURIComponent(id.slice('direct:'.length));
}
function nameFor(url) {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || 'video');
    return last || 'video';
  } catch (_) {
    return 'video';
  }
}

export function canHandle({ url }) {
  return /^https?:\/\//i.test(url || '') && VIDEO_RE.test(url);
}

export async function list({ url }) {
  if (!canHandle({ url })) {
    const e = new Error('不是可识别的直链视频 URL');
    e.code = 'UNSUPPORTED';
    throw e;
  }
  return { files: [{ id: idFor(url), name: nameFor(url), url }] };
}

export async function resolve({ url, fileId }) {
  const direct = fileId ? urlFor(fileId) : url;
  const headers = {};
  try { headers.Referer = new URL(direct).origin + '/'; } catch (_) {}
  const variant = { resolution: 'raw', url: direct, headers };
  return { url: direct, headers, variants: [variant], selectedVariant: variant };
}
