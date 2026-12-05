# 邦一把 UI 重构交接

给 Claude 的任务是基于当前 Git 提交重构邦一把的界面。优先整理页面布局、选择卡、按钮层级和移动端交互。沿用现有题库、玩法、联机协议和用户进度，分阶段替换界面并对照现有页面验收。

## 本地启动

在仓库根目录使用 Node.js 22.13 或更高版本。

```sh
npm --prefix frontend ci
node scripts/build-worker.mjs
node scripts/dev-server.mjs --port 8790 --song-pack local-media/mygo
```

打开 [本地预览](http://127.0.0.1:8790/)。`local-media/mygo` 是当前电脑上的试听曲包。没有该目录时，启动命令去掉 `--song-pack local-media/mygo` 即可验证首页、角色题库和角色联机。默认联机数据库在内存中，可用 `--db .local-db/online.sqlite` 保留本地房间。双人验证请使用两个独立浏览器会话。

## 从这些文件读起

| 文件 | 职责 |
| --- | --- |
| [frontend/src/main.tsx](../frontend/src/main.tsx) | 首页、哈希路由、题库加载、主题和页面分发 |
| [frontend/src/SoloLobby.tsx](../frontend/src/SoloLobby.tsx) · [GameModePicker.tsx](../frontend/src/components/GameModePicker.tsx) · [CharacterPoolPicker.tsx](../frontend/src/components/CharacterPoolPicker.tsx) · [SongPoolPicker.tsx](../frontend/src/components/SongPoolPicker.tsx) | 单人统一设置页。玩法和题池选择卡由单人、联机共用 |
| [frontend/src/Solo.tsx](../frontend/src/Solo.tsx) · [Online.tsx](../frontend/src/Online.tsx) | 单人存档、答题、结算，以及联机大厅、匹配、候场、对局和复盘 |
| [frontend/src/components/](../frontend/src/components/) | 页框、首页卡片、搜索输入、线索表、音轨阶梯、结算弹窗 |
| [frontend/src/ui/](../frontend/src/ui/) | 设计令牌（深浅色、乐队派生色与纹样）、页框、控件、选择卡、首页、答题与联机样式 |
| [Appearance.tsx](../frontend/src/Appearance.tsx) · [BandArtwork.tsx](../frontend/src/BandArtwork.tsx) | 深浅色、主题切换、官方乐队标识、角色头像（[assets/characters/](../frontend/src/assets/characters/SOURCES.md) 的官方图片，缺图时回退为首字） |
| [dist/game.mjs](../dist/game.mjs) · [song-pools.mjs](../dist/song-pools.mjs) · [audio.mjs](../dist/audio.mjs) | 判题、题池、分轨播放，共用逻辑源文件 |
| [server/](../server/) · [drizzle/](../drizzle/) · [tests/](../tests/) | 在线 API、房间状态、数据库迁移和规则回归 |

React、Vite 和 TypeScript 的源码位于 `frontend/`。`dist/data/` 与上述 `dist/*.mjs` 是源文件，`dist/client/` 和 `dist/server/` 是构建产物。前端改编保留弗一把的 AGPL-3.0 版权声明，官方标志保留原色和透明背景。 [前端来源与许可证](../frontend/NOTICE.md) · [标志来源](../frontend/src/assets/band-logos/SOURCES.md)

## 玩法与接口

- 首页入口为单人模式、联机对战、排行榜、历史。单人从 `#solo` 在同一页选择玩法、歌曲难度和题池。`#character`、`#song` 可直接打开对应玩法的设置，每日挑战仍可通过 `#daily` 直达。
- 猜角色的 12 支乐队可独立勾选，也可用全角色、BanG Dream! 和 Our Notes 快速套用。MyGO!!!!! 在两个企划名单中，合并选队时只计一次。未选择时，开始按钮处于禁用状态。
- 角色题的搜索候选和答案均来自所选队伍，最多猜六次。担当部分重合时列出共同乐器。生日同月时提示答案日期更早或更晚，月份不同则提示月份方向。相同题池组合的顺序会规范化，组合可独立保存进度。单人存档读取 `bangyiba.rounds.v1`，需兼容旧的预设和单队题池。
- 分轨猜曲从 `#song` 多选曲池，组合曲目按 ID 去重。每题播放同起点的 15 秒，从鼓开始，按贝斯、键盘、吉他、人声顺序逐轨解锁。缺少的音轨直接越过，猜测机会随该曲的实际音轨数而定。猜错或点击跳过均消耗一次机会，跳过只解锁音轨。提交歌名还会比较乐队、录音室专辑归属和首发年份。曲包和原始音频位于 Git 忽略目录 `local-media/`。
- 联机从 `#online` 选择玩法、BO1/3/5/7 和题池。建房和匹配请求携带 `{ mode, bestOf, pool }`，匹配按三项区分。多队组合沿用 `pool` 字符串，缺省为全池。房间码和 `?room=XXXXXX#online` 为直接加入入口。
- 联机由服务器判题。对局中每位玩家只收到自己的猜测反馈和对手提交次数，分轨按各自的有效错误解锁。保留正在匹配、取消、房主等人、比赛、刷新重连与复盘的输入和状态。

## 重构顺序

1. 先统一字体、间距、深浅色与操作层级。首页保留三张入口卡，切换乐队主题时仍同步更换卡片底色。保留官方透明 Logo。
2. 从两种单人选池和联机大厅开始，复用选择卡的外观和焦点态。角色和歌曲的乐队卡使用实际复选框，BO 使用单选语义。保留数量、勾选和必要状态，布局能表达的信息交给布局。
3. 整理答题页。保留顶部导航、线索表和底部输入的关系。小屏软键盘弹出时，输入框和建议项可见且可提交。线索颜色配合短文字或方向符号，支持减少动态效果。
4. 最后整理候场、对局和复盘。用两个独立浏览器真实验证创建房间、邀请、按题池匹配、断开后恢复，以及各方音轨独立解锁。

角色题库使用单一岁数。补录的 12 名角色按官方档案里的年级及生日，以该学年 7 月 25 日为参考日。MyGO!!!!! 和 Ave Mujica 的参考日来自《It’s MyGO!!!!!》第 13 话的首演海报。其余三人按各自官方档案所列学年的同一月日计算。推算日期在答案详情里显示，角色来源随条目保存。[角色题库](../dist/data/characters.json) · [剧情日期考据](https://note.com/crow_o/n/na3608c087250) · [日本文部科学省学年规定](https://www.mext.go.jp/a_menu/shotou/shugaku/detail/1422233.htm) · [标准学龄图](https://www.mext.go.jp/content/20240531-mxt_chousa01-000036236-20.pdf)

## 验收与 Git

```sh
git status --short --branch
git log -1 --oneline
node --test tests/*.test.mjs
node scripts/check-site.mjs
node scripts/build-worker.mjs
```

浏览器至少核对 320 px、390 px 和桌面宽度。走通首页切主题、角色多队与空选状态、角色名称搜索和线索、分轨解锁、房间码加入、匹配与刷新恢复。构建成功后用实际预览检查选中态、键盘焦点和移动端溢出。

Git 基线包含这份交接文档。可用 `git remote -v` 核对远程仓库。保留工作区已有改动，新增界面改动按功能提交。发布时的源码提供包由 `node scripts/build-worker.mjs --source-offer` 从干净的 Git 提交生成。构建产物、本机音频、依赖与数据库由 Git 忽略。
