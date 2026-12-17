const API = 'https://vidsite.cloudseekr.com/vidsite/vs/';
const REFERER = 'https://vidsite.cloudseekr.com/vid/app/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const CATEGORIES = [
  { id: '1', name: '电影' },
  { id: '2', name: '电视剧' },
  { id: '3', name: '动漫' },
];
let fingerprint = '';

function pluginError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}
function fp() {
  if (!fingerprint) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    fingerprint = [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  return fingerprint;
}
async function api(endpoint, payload) {
  const response = await host.fetch({
    url: API + endpoint,
    method: 'POST',
    headers: {
      Origin: 'https://vidsite.cloudseekr.com',
      Accept: 'application/json, text/plain, */*',
      'User-Agent': UA,
      Referer: REFERER,
      'Content-Type': 'application/json;charset=UTF-8',
    },
    body: JSON.stringify(payload),
  });
  let json = {};
  try { json = JSON.parse(response.body || '{}'); } catch (_) {}
  if (json.code !== '000000') {
    throw pluginError(json.message || `移动4K接口失败 (${response.status})`, 'SOURCE_FAILED');
  }
  return json.data || {};
}
function itemOf(raw) {
  const id = String(raw.id || '');
  const title = String(raw.title || '').trim();
  if (!id || !title) return null;
  return {
    title: title.slice(0, 80),
    url: `https://vidsite.cloudseekr.com/vid/app/detail/${id}`,
    cover: raw.appCoverUrl || raw.pcCoverUrl || '',
    remark: String(raw.score || raw.updateTime || '').slice(0, 20),
  };
}
async function fetchCategory(columnId, page = 1, searchKey = '') {
  const payload = {
    columnId: Number(columnId),
    cateIdList: [0, 0, 0],
    pageIndex: Math.max(1, Number(page) || 1),
    pageSize: 24,
  };
  if (searchKey) payload.searchKey = searchKey;
  const data = await api('qryPageColumnVideo', payload);
  const items = (Array.isArray(data.list) ? data.list : []).map(itemOf).filter(Boolean);
  const category = CATEGORIES.find((item) => item.id === String(columnId));
  return {
    title: searchKey ? '搜索结果' : (category ? category.name : '最新'),
    items,
    total: Number(data.total || items.length) || items.length,
    page: payload.pageIndex,
    pages: Number(data.pages || payload.pageIndex) || payload.pageIndex,
  };
}
function parseDetailUrl(url) {
  const match = /\/vid\/app\/detail\/(\d+)/i.exec(String(url || ''));
  return match ? match[1] : '';
}
export async function home() {
  const sections = [];
  for (const category of CATEGORIES) {
    try {
      const data = await fetchCategory(category.id, 1);
      sections.push({ title: category.name, items: data.items.slice(0, 16) });
    } catch (_) {}
  }
  return {
    sections: sections.filter((section) => section.items.length),
    categories: CATEGORIES.map((category) => ({ name: category.name, url: `https://vidsite.cloudseekr.com/vid/app/category/${category.id}` })),
  };
}
export async function category({ url, page = 1 } = {}) {
  const match = /\/vid\/app\/category\/(\d+)/i.exec(String(url || ''));
  if (!match) throw pluginError('移动4K分类地址无效', 'INVALID_URL');
  const data = await fetchCategory(match[1], page);
  return {
    sections: [{ title: data.title, items: data.items }],
    categories: CATEGORIES.map((item) => ({ name: item.name, url: `https://vidsite.cloudseekr.com/vid/app/category/${item.id}` })),
    next: data.page < data.pages ? `https://vidsite.cloudseekr.com/vid/app/category/${match[1]}?page=${data.page + 1}` : '',
  };
}
export async function search({ query }) {
  const data = await fetchCategory(0, 1, String(query || '').trim());
  return { sections: [{ title: data.title, items: data.items }], categories: [] };
}
export async function detail({ url }) {
  const id = parseDetailUrl(url);
  if (!id) throw pluginError('移动4K详情地址无效', 'INVALID_URL');
  const payload = { videoId: Number(id), fprint: fp() };
  try { await api('addAccessRecord', payload); } catch (_) {}
  const data = await api('qryVideoDetail', payload);
  const shareUrl = String(data.resUrl || '').trim();
  if (!/^https?:\/\//i.test(shareUrl)) throw pluginError('移动4K详情没有资源链接', 'EMPTY');
  return {
    title: String(data.title || '').slice(0, 80),
    cover: data.appCoverUrl || data.pcCoverUrl || '',
    intro: String(data.remark || '').slice(0, 500),
    meta: [data.director, data.actor].filter(Boolean).join(' · ').slice(0, 200),
    year: (Array.isArray(data.cateNameList) ? data.cateNameList.find((x) => /^(19|20)\d{2}$/.test(x)) : '') || '',
    tags: Array.isArray(data.cateNameList) ? data.cateNameList.slice(0, 8) : [],
    remark: String(data.score ? `评分 ${data.score}` : '').slice(0, 20),
    lines: [{ label: '移动云盘', shareUrl, storage: 'yidong' }],
  };
}
