const API_HOST = 'kanju.ai';
const BASE = `https://${API_HOST}`;
const SIGN_KEY = '557d0e4ae929f438da6bd84412374e6086b8af09b3fed54bf22601d5bf8c54a0';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const KINDS = [
  ['movie', '电影'], ['series', '电视剧'], ['anime', '动漫'],
  ['variety', '综艺'], ['documentary', '纪录片'],
];
const CATEGORIES = KINDS.map(([kind, name]) => ({ name, url: `${BASE}/browse/${kind}` }));

function pluginError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}
function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
function sha256Bytes(input) {
  const bytes = input.slice();
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLen / Math.pow(256, i)) & 255);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const w = new Array(64);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) |
        (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0;
      const s1 = (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ ((~e) & g)) >>> 0;
      const t1 = (h + s1 + ch + k[i] + w[i]) | 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  const out = [];
  for (const x of [h0, h1, h2, h3, h4, h5, h6, h7]) {
    for (let i = 3; i >= 0; i--) out.push((x >>> (i * 8)) & 255);
  }
  return out;
}
function asciiBytes(text) {
  return Array.from(String(text), (c) => c.charCodeAt(0) & 255);
}
function hex(bytes) {
  return bytes.map((x) => x.toString(16).padStart(2, '0')).join('');
}
function hmacSha256Hex(key, message) {
  let keyBytes = asciiBytes(key);
  if (keyBytes.length > 64) keyBytes = sha256Bytes(keyBytes);
  while (keyBytes.length < 64) keyBytes.push(0);
  const inner = keyBytes.map((x) => x ^ 0x36).concat(asciiBytes(message));
  const outer = keyBytes.map((x) => x ^ 0x5c).concat(sha256Bytes(inner));
  return hex(sha256Bytes(outer));
}
function nonce() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
}
async function apiGet(path) {
  const timestamp = String(Date.now());
  const n = nonce();
  const signature = hmacSha256Hex(SIGN_KEY, `GET\n${path}\n${timestamp}\n${n}`);
  const response = await host.fetch({
    url: `${BASE}${path}`,
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
      Referer: `${BASE}/`,
      'X-AI-Movie-Site-Host': API_HOST,
      'x-ai-movie-timestamp': timestamp,
      'x-ai-movie-nonce': n,
      'x-ai-movie-signature': signature,
      'x-ai-movie-client-name': 'dianyingtiantang-frontend',
      'x-ai-movie-client-version': '1.0.0',
      'x-ai-movie-protocol-version': '2026-07-05.library-v2.playback-v1',
    },
  });
  if (response.status >= 400) {
    throw pluginError(`流映接口响应失败 (${response.status})`, 'SOURCE_FAILED');
  }
  try {
    return JSON.parse(response.body || '{}');
  } catch (_) {
    throw pluginError('流映接口返回格式错误', 'SOURCE_FAILED');
  }
}
function variantIdFromUrl(url) {
  const u = new URL(url);
  const match = /^\/(?:v1\/)?catalog\/([^/?#]+)\/episodes/.exec(u.pathname);
  return u.host === API_HOST && match ? decodeURIComponent(match[1]) : '';
}
async function episodePage(variant, offset) {
  return apiGet(`/v1/catalog/${encodeURIComponent(variant)}/episodes?limit=48&offset=${offset}&fallback=default`);
}
export function canHandle({ url }) {
  return !!variantIdFromUrl(url || '');
}
export async function list({ url }) {
  const variant = variantIdFromUrl(url || '');
  if (!variant) throw pluginError('不是流映剧集资源地址', 'UNSUPPORTED');
  const files = [];
  const seen = new Set();
  for (let offset = 0; offset < 384; offset += 48) {
    const data = await episodePage(variant, offset);
    const episodes = Array.isArray(data.episodes) ? data.episodes : [];
    for (const ep of episodes) {
      const token = String(ep.token || '');
      if (!token || seen.has(token)) continue;
      seen.add(token);
      files.push({
        id: token,
        name: String(ep.title || ep.display_name || ep.episode_key || `第${files.length + 1}集`).slice(0, 120),
        mime: 'application/x-mpegURL',
      });
    }
    const pagination = data.episode_pagination || {};
    if (!pagination.has_more || !episodes.length) break;
  }
  if (!files.length) throw pluginError('流映剧集没有可播放集数', 'EMPTY');
  return { files };
}
function playableOptions(data) {
  const options = Array.isArray(data.line_options) ? data.line_options : [];
  return options.filter((option) => {
    const url = String(option.url || '');
    return url && option.resolved !== false &&
      (option.url_kind === 'm3u8' || /\.m3u8(?:[?#]|$)/i.test(url));
  }).sort((a, b) => {
    if (!!a.selected !== !!b.selected) return a.selected ? -1 : 1;
    return Number(b.preference_weight || 0) - Number(a.preference_weight || 0);
  });
}
async function resolveData(token) {
  return apiGet(`/v1/playback/resolve/${encodeURIComponent(token)}?view=compact`);
}
export async function resolve({ url, fileId, title }) {
  if (!variantIdFromUrl(url || '')) throw pluginError('不是流映剧集资源地址', 'UNSUPPORTED');
  let token = String(fileId || '').trim();
  if (!token) throw pluginError('缺少流映集数 token', 'EPISODE_STALE');
  let data;
  try {
    data = await resolveData(token);
  } catch (firstError) {
    // Episode tokens are opaque backend identifiers. If the backend rotates
    // one, refresh the share listing and rebind the episode by title instead
    // of requiring the host to understand plugin-private token structure.
    const wanted = String(title || '').trim();
    const files = (await list({ url })).files;
    const latest = files.find((file) => file.name === wanted) || files[0];
    if (!latest || latest.id === token) throw firstError;
    token = latest.id;
    data = await resolveData(token);
  }
  const options = playableOptions(data);
  if (!options.length) throw pluginError('流映播放线路解析失败', 'PLAYABLE_FAILED');
  const variants = options.map((option) => ({
    resolution: String(option.label || option.provider_id || option.play_from || '默认线路').slice(0, 40),
    url: String(option.url),
    headers: {},
    container: 'hls',
    browserPlayable: true,
  }));
  const selected = variants[0];
  return {
    url: selected.url,
    headers: {},
    variants,
    selectedVariant: selected,
  };
}
