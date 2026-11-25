# 邦一把

邦多利猜谜网页，提供单人猜角色、每日挑战、分轨猜曲和双人对战。角色题库收录 12 支乐队、60 名角色。联机可随机匹配，也可用六位房间码邀请朋友，支持 BO1、BO3、BO5 和 BO7。每支乐队都有可切换的深浅色主题。

[原作架构调研与完成计划](docs/PLAN.md)

## 本地预览

使用 Node.js 22.13 或更新版本启动。默认在内存中保存联机对局，可传 `--db .local-db/online.sqlite` 保留重启前的对局。

```sh
node scripts/dev-server.mjs --port 8787
```

打开 `http://127.0.0.1:8787`。本地双人联机请用两个独立的浏览器配置或会话，每个浏览器身份各自保存在本机。

## 维护音轨与部署

1. 在本地准备可随站点发布的独立吉他、贝斯或鼓分轨。试听并选出开头有音的片段。曲目 ID 见 [曲库](dist/data/songs.json)。
2. 在已安装 Python 3 和 FFmpeg 的 macOS 或 Linux 上运行下列命令。脚本从所选时间点裁切音频，写入 `dist/audio/catalog/`，更新 `dist/data/published-tracks.json`。

   ```sh
   python3 scripts/prepare-track.py funeuta guitar /path/to/guitar.wav --start 14.5
   ```

3. 运行 `node --test tests/*.test.mjs`、`node scripts/check-site.mjs` 和 `node scripts/build-worker.mjs`。构建产物为 `dist/server/` 和 `dist/client/`，`drizzle/` 随包发布并应用到 D1。
4. 发布后验证 `/api/online/health` 和双浏览器对局。播放器从服务器读取已入库分轨。`published-tracks.json` 为空时，分轨猜曲显示待准备。

## 资料

角色事实来自 [BanG Dream! Girl’s Band Party! 角色资料](https://bang-dream-gbp-en.bushiroad.com/character/)及 [BanG Dream! Our Notes 角色资料](https://bang-dream-on.bushimo.jp/character/)。简体姓名及别名参考[萌娘百科](https://zh.moegirl.org.cn/BanG_Dream)。每首曲目的官方目录链接随题库保存。
