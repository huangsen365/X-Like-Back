# X 互动账本 (X Interaction Ledger)

本地静默记录你在 X（原 Twitter）网页上的真实互动——点赞 / 转发 / 评论 / 引用 / 收藏，
帮你看清「把互动价值贡献给了谁」。**数据仅存浏览器本地，不上传，不做任何自动互动，不采集私信。**

## 安装（开发者模式加载未打包扩展）

1. 打开 Chrome / Edge，地址栏进入 `chrome://extensions`
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」，选择本项目根目录（含 `manifest.json` 的那一层）
4. 打开 `https://x.com`，照常浏览和互动
5. 点工具栏的扩展图标打开侧边栏：实时查看记录列表、账号统计、诊断日志、按账号/类型/时间筛选、导出 JSON/CSV

## 工作原理

- `content` 脚本在 `document` 上挂一个**捕获阶段**的全局点击监听，天然适配 X 的 SPA 动态加载。
- 通过稳定的 `data-testid` 锚点识别互动按钮，再用 DOM 状态翻转确认是否生效。
- 全部记录写入 `chrome.storage.local`。
- 侧边栏保持打开时会监听 `chrome.storage.local` 变化并实时刷新。
- 侧边栏「诊断」页会显示 content script 启动、按钮命中、记录写入等最近事件，便于排查真实 X 页面结构变化。

## 可靠性说明（如实告知）

| 操作 | 可靠性 | 说明 |
|---|---|---|
| 点赞 / 收藏 / 转发 / 各类撤销 | 强 | 单击锚点 + DOM 翻转可验证 |
| 评论 / 引用 | 尽力而为 | 多步流程，靠「目标暂存 + 发帖按钮收尾」推断；中途取消、切换到新推文发帖等边角场景可能漏记或误记 |

X 前端结构若调整 `data-testid`，需同步更新 `src/content/capture.js` 与 `extractor.js` 的选择器。

## 本地测试

```bash
node --test tests/*.test.js
```

当前测试覆盖：点赞 / 延迟点赞确认 / 无法确认翻转时保留记录 / 绝对状态链接解析 / 取消点赞 / 收藏 / 取消收藏 / 转发 / 取消转发 / 回复图标发起回复 / 详情页直接回复 / 键盘快捷键回复 / 引用，以及侧边栏实时刷新。

## 目录

```
manifest.json
src/
  common/schema.js     数据工厂 + 中文标签
  common/storage.js    storage.local 封装(串行写队列)
  content/extractor.js DOM → 上下文
  content/capture.js   点击捕获 + 状态机 + 翻转确认 + 去重
  content/content.js   入口
  background/           侧边栏入口配置
  popup/               面板 UI
```

## 后续扩展位

- **互惠评分 / 关系权重**：当前只记「我→对方」的出向互动；接入「对方→我」即可算双向比。
- **趋势分析**：记录含 `createdAt`，可按时间窗聚合。
- 数据量大时可将 `storage.js` 后端从 `storage.local` 换为 IndexedDB（接口已抽象）。

## License

MIT
