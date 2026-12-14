# 每周训练记录

按周记录体重、力量训练（动作/组数/重量/次数）与跑步机爬坡，估算活动热量，附热身/放松与每日饮食建议。数据保存在当前浏览器 localStorage，可用 CSV 导出/导入备份与迁移。单文件静态页，无构建、无后端，托管于 GitHub Pages。

线上地址：https://yts-c.github.io/weekly-fitness-log/

## 目录

- `dist/`：网页本体（`index.html` + `assets/` + `manifest.webmanifest` + `sw.js`）。本地开发直接看这里。
- 仓库根目录：发布内容（Pages 指向根），即 `dist/` 的内容加上 `tests/` 与本 README。
- `tests/`：无头 Chrome 回归脚本（功能 / P0 / P1 三套）。

## 本地运行

双击 `dist/index.html`，或起一个静态服务（Service Worker 离线能力需 http/https）：

```
python3 -m http.server 8000 -d dist
```

## 回归测试

需本机安装 Google Chrome。脚本会自起临时 HTTP 服务与无头浏览器，跑完自动清理：

```
node tests/core-regression.cjs   # 核心功能：计划/加组/动作库/CSV 兼容/临时训练/320px
node tests/p0-regression.cjs     # P0：坡度单位/损坏存储恢复/favicon/每周备份提醒
node tests/p1-regression.cjs     # P1：WebP hero/PWA 离线/删除撤销/今天标识/a11y/组数口径
```

## 数据与备份

- 存储键 `weekly-fitness-log-v1`；损坏时页面提供「重置本地存储并恢复保存」，无法读取的旧数据备份到 `weekly-fitness-log-v1-corrupt-backup`。
- 每周首次有数据未备份时显示导出提醒；任何导出记为已备份（键 `weekly-fitness-log-v1-remind`）。
- 导出文件名含数据日期范围，便于区分批次。换设备/换浏览器/加主屏幕前先导出（不同入口数据不互通）。

## 发布

将 `dist/` 内容上传到仓库根（GitHub Contents / Trees API），等待 `pages-build-deployment` 工作流完成。修改 hero 图、图标等被 Service Worker 预缓存的资源时，需 bump `sw.js` 的 `VERSION` 以刷新离线缓存。

回退点：tag `v1.0-baseline`（标准版）。
