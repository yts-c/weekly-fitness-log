# 每周训练记录

按周记录体重、力量训练（动作/组数/重量/次数）与跑步机爬坡，估算活动热量，附热身/放松与每日饮食建议。数据保存在当前浏览器 localStorage，可用 CSV 导出/导入备份与迁移。单文件静态页，无构建、无后端，托管于 GitHub Pages。

线上地址：https://yts-c.github.io/weekly-fitness-log/

## 目录

- `dist/`：网页本体（`index.html` + `assets/` + `manifest.webmanifest` + `sw.js`）。本地开发直接看这里。
- 仓库根目录：发布内容（Pages 指向根），即 `dist/` 的内容加上 `tests/` 与本 README。
- `tests/`：六套无头 Chrome 回归测试。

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
node tests/p1-regression.cjs     # 离线、撤销、今天标识、无障碍和组数统计
node tests/polish-regression.cjs # 触控尺寸、备份文件名
node tests/trend-regression.cjs  # 体重趋势与七日均值
node tests/v12-regression.cjs    # 跨日撤销、多标签页、历史动作和录入进度
```

## 数据与备份

- 存储键 `weekly-fitness-log-v1`；损坏时页面提供「重置本地存储并恢复保存」，无法读取的旧数据备份到 `weekly-fitness-log-v1-corrupt-backup`。
- 点右上角「•••」导入、导出或清空当天记录。下载后检查文件，点「已保存文件」才更新备份时间。有变化时菜单会显示小圆点，选择「本周不再提醒」只会暂时隐藏圆点。
- 在支持 Web Locks 的浏览器上，多个标签页串行保存并合并不同字段。冲突时保留先提交的数据，另一个页面可以导出草稿。浏览器缺少 Web Locks 时仍会在写入前合并最新数据，但不能保证同时写入的原子性。
- 旧 CSV 中的腿举和坐姿腿弯举保留原名。2026-12-15 前只存动作序号的周四记录显示「待确认」，在详情中选择实际动作。若旧版导出的 CSV 已更改名称，只能依据文件中的名称导入。
- 只有同时填好重量（自重填 0）和次数的组才计入进度。爬坡需填好坡度、速度及时间。当日至少一组有效或爬坡信息完整时计作一次训练。
- 导出文件名含数据日期范围，便于区分批次。换设备/换浏览器/加主屏幕前先导出（不同入口数据不互通）。

## 发布

将 `dist/` 内容上传到仓库根（GitHub Contents / Trees API），等待 `pages-build-deployment` 工作流完成。修改 hero 图、图标等被 Service Worker 预缓存的资源时，需 bump `sw.js` 的 `VERSION` 以刷新离线缓存。

标准版标签为 `v1.0-baseline`，本轮更新前的标签为 `v1.0-pre-v1.1`。回退网页前请先导出记录。
