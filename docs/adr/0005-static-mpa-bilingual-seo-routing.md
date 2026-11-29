# ADR 0005：采用双语静态多页（MPA / SSG）路由与增量索引发布

状态：已采纳，2026-11-29。

本站最初采用单页应用（SPA）架构，仅向搜索引擎暴露首页及 4 个法务/友链页面；计费方案隐藏在 `/#pricing` hash 中，几百条事件详情、关注对象、AI 人物与历史月度归档没有独立规范 URL，英文内容也依赖客户端 `?lang=en` 切换而缺乏独立可索引页面。

为了在不引入第三方运行时框架的前提下显著提升搜索引擎（SEO）与生成式搜索引擎（GEO）收录质量，决定将构建输出由“单一预渲染首页”升级为“双语静态多页（SSG）+ 客户端渐进增强”：

1. **双语规范路径与 `hreflang` 严格绑定**：中文保留根路径（`/`、`/pricing/`、`/events/<id>/`、`/entities/<id>/`、`/people/<id>/`、`/archive/YYYY-MM/`、`privacy.html` 等），英文在 `/en/` 下生成镜像静态路径（`/en/`、`/en/pricing/`、`/en/events/<id>/` 等）。所有配对页面双向声明 `hreflang="zh-CN"`、`hreflang="en"`、`hreflang="x-default"` 与各自 `canonical`。点击语言切换按钮直接跳转对应规范路径，不再在中文 URL 上用 JS 原地改写为英文，确保爬虫与用户所见一致；同时兼容旧版 `?lang=` 与 `/#pricing` 分享链接平滑跳转。此举同时也以高质量官方英文页覆盖历史遗留的失效 `/en/` 缓存。
2. **保留首页快速阅读并打通真实内链网**：首页继续保留原位 `<details>` 展开体验与筛选交互，但去掉内联隐藏的计费大表以聚焦主题、减小首屏体积；卡片内的关注对象/人物标签、详情直达入口、关联事件及页脚月度归档均输出真实 `<a href>` 内链。信息源页面继续保持默认隐藏与 `noindex`。
3. **增量结构化元数据与 GEO 产物**：不强制回填海量历史事件字段，改为在 `config/entities.json` 与 `config/sources.json`（`people`）增加可选的双语 `description_zh`/`description_en` 与 `official_url`，为专题页首屏及 JSON-LD `sameAs` 提供权威实体锚点。构建时自动生成根目录 `/llms.txt`、分片 `sitemap_index.xml`（`pages`、`entities`、`events` 三个分片，采用数据级精准 `lastmod`）以及数据级增量 IndexNow 推送清单。

相较于引入 SSR 服务或全量静态框架，本方案继续保持 Python 3.11+ 与 Node 20+ 零第三方依赖，构建产物 `dist/` 仍完全兼容免费 GitHub Pages 静态托管，且源目录 `public/data/` 的既有 JSON 契约保持向后兼容。
