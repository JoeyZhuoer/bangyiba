# 邦一把完成计划

## 弗一把的工程结构

原作 [csgofriberg v0.3.10](https://github.com/shnlfriberg/csgofriberg/commit/4ef158e81cad607bbea1d52764a55a688a0fdc39) 是 CS:GO／CS2 Major 选手猜谜。玩家搜索选手，系统逐项比较国籍、队伍、年龄等属性，服务端负责选题、判定和结算。`client/src` 按页面、状态、API 和界面组件组织，`server/src` 按路由、判题服务、数据库和实时房间组织，选手资料另有数据仓库。源码入口见[单人页面](https://github.com/shnlfriberg/csgofriberg/blob/4ef158e81cad607bbea1d52764a55a688a0fdc39/client/src/pages/SingleGame.tsx)、[对局路由](https://github.com/shnlfriberg/csgofriberg/blob/4ef158e81cad607bbea1d52764a55a688a0fdc39/server/src/routes/game.ts)和[属性比较服务](https://github.com/shnlfriberg/csgofriberg/blob/4ef158e81cad607bbea1d52764a55a688a0fdc39/server/src/services/gameService.ts)。

原作使用 pnpm 工作区，前端为 React、Vite 和 TypeScript，服务端为 Express 和 TypeScript。开发可用 SQLite，生产使用 PostgreSQL，Redis 存储实时局面，Socket.IO 负责联机。原作采用 AGPL-3.0。参见 [仓库架构](https://github.com/shnlfriberg/csgofriberg#项目结构)、[部署说明](https://github.com/shnlfriberg/csgofriberg/tree/main/deploy)和[许可证](https://github.com/shnlfriberg/csgofriberg/blob/main/LICENSE)。

## 邦一把首版

1. **整理资料。** 用独立 JSON 存放角色和曲目。角色字段包括简体中文名、日文名、常用别名、所属乐队、乐器和生日。角色事实以官方网站为准，以萌娘百科辅助核对中文名。曲目使用官方曲名和乐队归属，音频映射独立维护。
2. **猜角色。** 六次机会，接受中文、日文和别名搜索。每猜一次，反馈同乐队、共同乐器和生日月份差异。猜中、用完机会或主动揭晓后提供下一题。
3. **分轨猜曲。** 可指定吉他、贝斯或鼓，也可随机。每次猜错后延长可听片段，最大片段为 12 秒。首次打开即可用原创练习题体验。由维护者在本地准备有发布许可的独立分轨，入库后随站点发布。只抽取服务器上已有对应音轨的曲目。
4. **浏览器验收。** 检查键盘搜索、多别名、重复猜测、结算、窄屏、三类分轨、播放时长和刷新续局。检查本地入库、部署清单和服务器音频资源。
5. **服务器部署。** 首版是静态应用，`dist/` 即部署目录。使用 HTTPS 私有预览验收，公开发布前确认曲目音轨和官方素材的使用授权。网站端加载预先切好的片段，服务器无需实时拆轨。

## 界面和目录

界面参考弗一把的 Blast 深色主题，使用深酒红底色、荧光黄绿操作色和几何形提示格。两种玩法共用顶部导航、机会条和底部输入区，可切换浅色主题。角色线索同时用颜色和符号表达，听歌区域保留波形及播放键。参见[弗一把前端主题源码](https://github.com/shnlfriberg/csgofriberg/tree/4ef158e81cad607bbea1d52764a55a688a0fdc39/client/src/styles/themes)。

`dist/data/` 存题库，`dist/audio/` 存可部署的音频，页面交互、判题和音频处理分在各自模块中。局面保存在当前浏览器，单人模式可以从浏览器调试工具看到答案。排行榜或多人局若以后需要，应把选题和判定移到服务器。

## 音源资料

- [Bushiroad 著作物利用指南](https://bang-dream.com/bdp-guideline/)规定了二次创作的使用范围。公开部署时应先确认实际使用的官方素材是否有适用许可。
- [MyGO!!!!! 伴奏发布说明](https://bang-dream.com/mygo_inst)针对翻唱发布，官方伴奏也通常包含多件乐器。游戏真题使用另行取得许可的独立分轨。
- 已获许可的混音可在本地预处理。 [Demucs 的六轨模型](https://github.com/facebookresearch/demucs#separating-tracks)提供吉他、鼓和贝斯的分离输出，须试听确认串音、切入点和音量。
