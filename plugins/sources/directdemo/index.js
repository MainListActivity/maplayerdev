const ROOT = 'https://test-videos.co.uk/vids/';
const SITE = 'https://test-videos.co.uk';
const VIDEOS = [
  {
    title: 'Big Buck Bunny',
    file: 'bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_1MB.mp4',
    cover: SITE + '/user/pages/images/big_buck_bunny.jpg',
    intro: 'Blender Foundation 公开测试影片，用于验证直链来源插件与直链存储插件的端到端播放。',
    year: '2008',
    tags: ['动画', '短片', '公开测试'],
  },
  {
    title: 'Jellyfish',
    file: 'jellyfish/mp4/h264/1080/Jellyfish_1080_10s_1MB.mp4',
    cover: SITE + '/user/pages/images/jellyfish.jpg',
    intro: 'Blender Foundation 公开测试影片。',
    year: '2006',
    tags: ['动画', '短片', '公开测试'],
  },
  {
    title: 'Sintel',
    file: 'sintel/mp4/h264/1080/Sintel_1080_10s_1MB.mp4',
    cover: SITE + '/user/pages/images/sintel.jpg',
    intro: 'Blender Foundation 公开测试影片。',
    year: '2010',
    tags: ['奇幻', '短片', '公开测试'],
  },
];
function item(video) {
  const url = ROOT + video.file;
  return { title: video.title, url, cover: video.cover, remark: video.year };
}
function shape(items) {
  return {
    sections: [{ title: '公开直链影片', items }],
    categories: [],
    searchAction: ROOT,
    next: '',
  };
}
export async function home() {
  return shape(VIDEOS.map(item));
}
export async function category() {
  return home();
}
export async function search({ query }) {
  const q = String(query || '').toLowerCase();
  return shape(VIDEOS.filter((v) => v.title.toLowerCase().includes(q)).map(item));
}
export async function detail({ url }) {
  const video = VIDEOS.find((v) => ROOT + v.file === url);
  if (!video) {
    const e = new Error('未知公开直链影片');
    e.code = 'NOT_FOUND';
    throw e;
  }
  return {
    title: video.title,
    cover: video.cover,
    intro: video.intro,
    meta: '公开测试 · 直链 MP4',
    remark: video.year,
    year: video.year,
    tags: video.tags,
    lines: [{ label: '直链 MP4', shareUrl: url, storage: 'direct' }],
  };
}
