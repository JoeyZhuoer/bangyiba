# 邦一把完成计划

## 弗一把的工程结构

原作 [csgofriberg v0.3.10](https://github.com/shnlfriberg/csgofriberg/commit/4ef158e81cad607bbea1d52764a55a688a0fdc39) 是 CS:GO／CS2 Major 选手猜谜。玩家搜索选手，系统逐项比较国籍、队伍、年龄等属性，服务端负责选题、判定和结算。`client/src` 按页面、状态、API 和界面组件组织，`server/src` 按路由、判题服务、数据库和实时房间组织，选手资料另有数据仓库。源码入口见[单人页面](https://github.com/shnlfriberg/csgofriberg/blob/4ef158e81cad607bbea1d52764a55a688a0fdc39/client/src/pages/SingleGame.tsx)、[对局路由](https://github.com/shnlfriberg/csgofriberg/blob/4ef158e81cad607bbea1d52764a55a688a0fdc39/server/src/routes/game.ts)和[属性比较服务](https://github.com/shnlfriberg/csgofriberg/blob/4ef158e81cad607bbea1d52764a55a688a0fdc39/server/src/services/gameService.ts)。

原作使用 pnpm 工作区，前端为 React、Vite 和 TypeScript，服务端为 Express 和 TypeScript。开发可用 SQLite，生产使用 PostgreSQL，Redis 存储实时局面，Socket.IO 负责联机。原作采用 AGPL-3.0。参见 [仓库架构](https://github.com/shnlfriberg/csgofriberg#项目结构)、[部署说明](https://github.com/shnlfriberg/csgofriberg/tree/main/deploy)和[许可证](https://github.com/shnlfriberg/csgofriberg/blob/main/LICENSE)。

## 邦一把首版

1. **整理资料。** 用独立 JSON 存放角色和曲目。角色字段包括简体中文名、日文名、常用别名、所属乐队、乐器和生日。角色事实以官方网站为准，以萌娘百科辅助核对中文名。曲目使用官方曲名和乐队归属，音频映射独立维护。
2. **猜角色。** 可勾选一支或多支乐队，答案与搜索候选来自所选范围。六次机会，接受中文、日文和别名搜索。反馈包含乐队、共同担当和生日方向。同月时给出日期方向。猜中、用完机会或主动揭晓后提供下一题。
3. **分轨猜曲。** 开始前可选全曲池、BanG Dream!、Our Notes 或单支乐队。每首题固定使用 15 秒，先播放鼓，猜错一次叠入贝斯，再猜错一次叠入吉他。只从所选池中抽取三条分轨齐全的曲目。由维护者在本地准备音轨并入库。
4. **浏览器验收。** 检查键盘搜索、多别名、重复猜测、结算、窄屏、曲池筛选、三阶段播放和刷新续局。检查本地入库、部署清单和服务器音频资源。
5. **服务器部署。** Worker 托管联机 API，D1 保留排队和房间状态。网站端加载预先切好的音频片段。先验证部署和匹配，再开放访问。

## 联机大厅和对局

开屏可直接进入单人猜角色、分轨猜曲或联机对战。联机先选玩法、BO 和对应题池，随机匹配按这三项配对。六位房间码和邀请链接可直接加入。房主在两人到齐后开局，随机匹配成功后自动开局。

每回合限时 120 秒，先猜中者得分。支持 BO1、BO3、BO5、BO7，超时或双方用完机会可平局。服务器抽题和判分，进行中仅提供各自的猜测反馈及对手的提交次数。浏览器在刷新后用原身份回到房间。并发匹配、加入和判分由 D1 原子更新保护。

大厅显示匹配耗时、两方席位和准备状态。每局结束后可以复盘双方的猜测。页面只有在新猜测被接受、对局阶段切换或结果出现时播放相关动画。系统的减少动态效果偏好适用于这些动画。

## 每日挑战与乐队主题

每日挑战按新加坡时间零点更新。在同一日期、同一题库下，所有玩家遇到同一个角色。每个浏览器独立保存当天进度。单人猜角色按所选乐队组合保存进度。

乐队主题覆盖题库中的 12 支乐队，深色和浅色使用各自的对比色。配色和图形构成参考官方乐队标识及演出造型，页面纹样为对应乐队新绘制。Our Notes 新增梦限大MewType、millsage 和一家 Dumb Rock!。 [Our Notes 首发阵容](https://bang-dream-on.bushimo.jp/news/post-8) · [官方乐队标识发布稿](https://storage.googleapis.com/disclosed-file-bucket-d4575ee/20260113532391/1/general.pdf)

## 界面和目录

界面参考弗一把的 Blast 深色主题，使用深酒红底色、荧光黄绿操作色和几何形提示格。两种玩法共用顶部导航、机会条和底部输入区，可切换浅色主题。角色线索同时用颜色和符号表达，听歌区域保留波形及播放键。参见[弗一把前端主题源码](https://github.com/shnlfriberg/csgofriberg/tree/4ef158e81cad607bbea1d52764a55a688a0fdc39/client/src/styles/themes)。

当前 React 前端位于 [frontend/](../frontend/)，使用弗一把的页面骨架、入口卡、输入框、反馈表、结算弹窗和样式源码。对局页面通过邦一把的题库和联机接口运行。组件来源与许可见 [前端授权说明](../frontend/NOTICE.md)。

`dist/data/` 存题库，`dist/audio/` 存可部署的音频，`server/` 存联机 API、房间存储和对局规则。单人局面保存在当前浏览器，单人模式可以从浏览器调试工具看到答案。

## 音源资料

- [Bushiroad 著作物利用指南](https://bang-dream.com/bdp-guideline/)规定了二次创作的使用范围。公开部署时应先确认实际使用的官方素材是否有适用许可。
- [MyGO!!!!! 伴奏发布说明](https://bang-dream.com/mygo_inst)针对翻唱发布，官方伴奏也通常包含多件乐器。游戏真题使用另行取得许可的独立分轨。
- 已获许可的混音可在本地预处理。 [Demucs 的六轨模型](https://github.com/facebookresearch/demucs#separating-tracks)提供吉他、鼓和贝斯的分离输出，须试听确认串音、切入点和音量。
