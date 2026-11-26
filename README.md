# 邦一把

邦多利猜谜网页，提供单人猜角色、每日挑战、分轨猜曲和双人对战。角色题库收录 12 支乐队、60 名角色。联机可随机匹配，也可用六位房间码邀请朋友，支持 BO1、BO3、BO5 和 BO7。每支乐队都有可切换的深浅色主题。

[原作架构调研与完成计划](docs/PLAN.md)

[Claude UI 重构交接](docs/HANDOFF.md)

## 本地预览

使用 Node.js 22.13 或更新版本。前端基于弗一把的 React 组件和样式源码，许可证与来源见 [frontend/NOTICE.md](frontend/NOTICE.md)。默认在内存中保存联机对局，可传 `--db .local-db/online.sqlite` 保留重启前的对局。

```sh
npm --prefix frontend ci
node scripts/build-worker.mjs
node scripts/dev-server.mjs --port 8787
```

打开 `http://127.0.0.1:8787`。本地双人联机请用两个独立的浏览器配置或会话，每个浏览器身份各自保存在本机。

使用 `node scripts/dev-server.mjs --port 8788 --song-pack local-media/mygo` 可以在本机试玩分轨。曲包根目录的 `catalog.json` 保存曲目，`preview/audio/catalog/` 存放同一起点的 15 秒 Opus 片段。每题从鼓开始，每次有效猜错加入下一条已准备好的音轨，顺序为贝斯、键盘、吉他、人声。

已准备多个曲包时可重复传入 `--song-pack`，例如 `--song-pack local-media/mygo --song-pack local-media/ave-mujica --song-pack local-media/millsage --song-pack local-media/roselia`。

曲包分轨在本机离线完成。把音源放在 `local-media/mygo/sources/<曲目 ID>.<扩展名>`，安装支持 libopus 的 FFmpeg，并在 Python 3.11 虚拟环境中安装 Demucs 4.0.1 和 SoundFile。将 [Demucs 六轨模型](https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th) 保存到 `local-media/mygo/models/` 后运行 `python scripts/separate-mygo.py <曲目 ID>`。脚本输出鼓、贝斯和吉他的完整分轨及 15 秒片段，压缩格式为 WebM Opus 128 kb/s 可变码率。确认片段中有实际的键盘或人声后，可添加 `--include keys` 或 `--include vocals` 生成对应分轨。已有 WAV 可用 `--reuse-wav <曲目 ID>=<目录>` 直接转码。

有完整分轨时，运行 `python3 scripts/separate-mygo.py --previews-only` 可以更新整包试听。脚本核对完整分轨的哈希，沿用符合 15 秒长度的原起点，更新后刷新浏览器即可。

## 维护音轨与部署

1. 在本地准备可随站点发布的分轨。鼓轨为必需，其他轨道按实际音源提供。选择各轨共用的起点，确认其后均有至少 15 秒音频。曲目 ID 见 [曲库](dist/data/songs.json)。
2. 将完整分轨按乐器命名为 `drums.webm`、`bass.webm`、`keys.webm`、`guitar.webm`、`vocals.webm`，也可使用对应的 WAV 或 FLAC。脚本校验每段有 15 秒可解码音频，随后写入 `dist/audio/catalog/` 并更新 `dist/data/published-tracks.json`。

   ```sh
   python3 scripts/prepare-track.py funeuta all /path/to/full-stems --start 14.5
   ```

   单独更换一轨时，传入轨道名和完整文件，并沿用其他轨道的起点。`all` 会用目录实际包含的分轨替换整首歌的清单。旧清单中的 MP3 路径仍可读取。

3. 运行 `node --test tests/*.test.mjs` 和 `node scripts/check-site.mjs`。用于公开发布的构建从已提交的源码运行 `node scripts/build-worker.mjs --source-offer`，产物为 `dist/server/` 和 `dist/client/`，`drizzle/` 随包发布并应用到 D1。
4. 发布后验证 `/api/online/health` 和双浏览器对局。播放器从服务器读取已入库分轨。`published-tracks.json` 为空时，分轨猜曲显示待准备。

## 资料

角色事实来自 [BanG Dream! Girl’s Band Party! 角色资料](https://bang-dream-gbp-en.bushiroad.com/character/)及 [BanG Dream! Our Notes 角色资料](https://bang-dream-on.bushimo.jp/character/)。简体姓名及别名参考[萌娘百科](https://zh.moegirl.org.cn/BanG_Dream)。每首曲目的官方目录链接随题库保存。
