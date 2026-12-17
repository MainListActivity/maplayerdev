# MaPlayer 插件协议 v1

MaPlayer 核心只提供本地文件播放、插件安装/管理、权限执行宿主和本地缓存；核心不内置任何影视站或网盘 API。所有第三方内容逻辑都在插件里。

## 插件类型

| type | 职责 |
| --- | --- |
| `source` | 来源插件。整理片库数据：首页/分类/搜索/详情、标题、图片、简介、年份、标签、资源 URL。它不保证 URL 可播，也不直接生成播放地址。 |
| `storage` | 存储插件。识别资源 URL，列出其中的视频文件并分配不透明 `fileId`；播放时按 `fileId` 解析成可直接拉流的 URL、请求头和可选清晰度。 |

一个资源 URL 只表达“存储位置”（如网盘分享、直链、种子页面）；一个 fileId 只表达“该存储内的一个可播放文件”。

## 仓库与目录

推荐插件集合仓库结构：

```text
plugins/
  sources/<source-id>/plugin.json + index.js
  storages/<storage-id>/plugin.json + index.js
```

也支持单插件仓库：`plugin.json` 在仓库根目录。公开 GitHub 仓库添加 topic `maplayer` 后可被客户端发现；安装器只接受包含合法 MaPlayer manifest 的仓库。

`plugins/index.json` 是集合仓库的可选索引：

```json
{
  "sources": ["plugins/sources/wogg"],
  "storages": ["plugins/storages/quark"]
}
```

## plugin.json

```json
{
  "id": "wogg",
  "type": "source",
  "name": "玩偶哥哥",
  "version": "0.1.0",
  "minHostVersion": "1",
  "main": "index.js",
  "homepage": "https://www.wogg.net/",
  "permissions": {
    "network": ["www.wogg.net", "*.wogg.net"]
  },
  "settings": [
    { "key": "baseUrl", "label": "站点地址", "default": "https://www.wogg.net/" }
  ]
}
```

规则：

- `id` 只能含小写字母、数字、`.`、`_`、`-`，在已安装插件中全局唯一。
- `type` 必须是 `source` 或 `storage`。
- `main` 必须是插件目录内的单个 JavaScript ESM 文件；v1 不支持相对 import 和原生模块。
- `permissions.network` 是 host 允许列表：`example.com` 只匹配该 host，`*.example.com` 匹配子域，`*` 仅用于公开 demo/直链插件。
- 插件拿不到宿主环境变量、文件系统、进程或任意 native API。

## 宿主 host API

插件内唯一特权入口是全局 `host`：

```js
await host.fetch({
  url, method = 'GET', headers = {}, body, followRedirects = true
})
// -> { status, headers, body }，body 是 UTF-8 文本

await host.browse({ url, waitMs = 800 })
// -> { url, title, html }；由宿主用真实/headless browser 打开，
//    用于 Cloudflare、JS 渲染或必须携带浏览器 cookie 的页面。

host.setting(key, fallback)       // plugin.json settings 的用户配置
host.storage.get(key, fallback)
host.storage.set(key, value)   // value 必须可 JSON 序列化
host.storage.remove(key)
host.log(message)
```

宿主按 manifest 的 network 权限同时约束 `fetch` 和 `browse`。`browse` 是通用浏览器能力，不包含任何站点专属逻辑。

## source 插件导出

所有导出都可选，但至少应实现 `home`、`detail` 之一：

```js
export async function home({ page = 1 } = {}) {}
export async function category({ url, page = 1 }) {}
export async function search({ query, page = 1 }) {}
export async function detail({ url }) {}
```

`home/category/search` 返回统一列表页：

```js
{
  sections: [
    {
      title: '最新影片',
      items: [
        { title, url, cover, remark }
      ]
    }
  ],
  categories: [{ name, url }],
  searchAction: 'https://example.com/search',
  next: 'https://example.com/page/2'
}
```

`detail` 返回：

```js
{
  title, cover, intro, meta, remark, year,
  tags: [],
  lines: [
    {
      label: '夸克 4K',
      shareUrl: 'https://pan.quark.cn/s/...',
      storage: 'quark' // 可选提示；最终仍由存储插件 canHandle 判定
    }
  ]
}
```

这些字段会进入 MaPlayer 本地 canonical 片库；来源插件只负责摄取，前端永远从本地库读取。

## storage 插件导出

```js
export function canHandle({ url }) {}
export async function list({ url, title }) {}
export async function resolve({ url, fileId, title }) {}
```

`canHandle` 返回 boolean。

`list` 返回：

```js
{
  files: [
    { id: 'opaque-file-id', name: '第01集.mp4', size: 123456, mime: 'video/mp4' }
  ]
}
```

`resolve` 返回：

```js
{
  url: 'https://cdn.example/video.mp4',
  headers: { 'User-Agent': '...', Referer: '...' },
  subtitle: null,
  variants: [
    {
      resolution: 'raw',
      url,
      headers,
      sizeBytes: 123,
      // 可选：帮助宿主选择浏览器/播放器可解码的变体
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      browserPlayable: true
    }
  ],
  selectedVariant: { resolution: 'raw', url, headers }
}
```

播放调用只承诺传入 `url + fileId`；如果 token 会过期，插件应在 `resolve` 内重新 list/刷新，不应要求宿主保存插件私有结构。


可选授权导出（需要扫码/登录的存储插件实现）：

```js
export async function beginAuth() {}
export async function pollAuth({ state }) {}
export async function logoutAuth() {}
```

`beginAuth` 返回 `{ qrUrl, state, expiresIn? }`；`state` 是对宿主不透明的 JSON 对象。宿主展示 `qrUrl` 并周期性调用 `pollAuth({ state })`。`pollAuth` 返回：

```js
{
  status: 'pending' | 'scanned' | 'success' | 'expired' | 'error',
  state,
  message: '',
  account: null
}
```

授权成功时插件必须自行把后续 `list/resolve` 所需凭据写入 `host.storage`；宿主只负责轮询 UI，不理解第三方账号体系。

## 错误约定

插件抛出 `Error` 时可设置 `code`：

- `AUTH_REQUIRED`：需要登录/授权。
- `CHALLENGE_REQUIRED`：需要人机验证。
- `UNSUPPORTED`：插件不能处理该输入。
- `UNAVAILABLE`：远端暂时不可用。

宿主保留其他错误信息用于诊断，不把账号类错误当成资源失效。

## 安全边界

- 插件是网络代码，必须显式声明 host 权限；安装/启用前展示权限。
- 核心不会因为插件声明而获得新的第三方硬编码逻辑。
- 存储插件返回的播放 URL 可带短期签名；代理缓存键使用 `pluginId + url + fileId`，不记录明文凭证。
