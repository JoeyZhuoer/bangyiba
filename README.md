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

使用 `node scripts/dev-server.mjs --port 8788 --song-pack local-media/mygo` 可以在本机试玩分轨。曲包根目录的 `catalog.json` 保存曲目，`preview/audio/catalog/` 存放同一起点的 15 秒 Opus 片段。分轨通常从鼓开始，依次加入已有的贝斯、键盘、吉他和人声。无鼓曲目可在 `catalog.json` 中用 `openingTrack` 指定开局乐器。单人模式在猜错或跳过后加入下一轨。联机分轨在双方开启音频后同步播放，每段结束后双方各有 30 秒提交一次猜测。无人答对时自动加入下一轨，最后一段也无人答对则本局平局。

用 `node scripts/dev-server.mjs --port 8800 --song-pack-root local-media --db .local-db/online.sqlite` 加载所有已准备的乐队曲包，并让账号和成绩在重启后保留。也可以重复传入 `--song-pack`，选定要加载的曲包。

登录后，完成的单人题目和联机系列赛会计入成绩。排行榜默认按胜场排序，同胜场按猜测准确率排序。准确率为正确猜测数除以实际提交的猜测数，跳过不计。胜率为获胜对局数除以已结算对局数，平局计入总数。个人页按单人、联机、猜角色和分轨猜曲展示成绩。

随机配对成功后会显示 8 秒赛前对比再开始。好友房在双方到齐后显示对比，由房主开始。对比展示双方在所选玩法中的单人准确率、单人胜率和联机胜率。

## 邮箱注册与密码重置

新玩家用用户名、邮箱和密码注册，输入收到的 6 位验证码后创建账号。注册后可用邮箱或用户名登录。忘记密码时，可用已验证的邮箱重置密码，成功后所有旧登录会话都会失效。旧账号仍可用用户名登录，并在个人页验证邮箱，保留原战绩。

在 Cloudflare Email Sending 中接入发件域名或子域名，关闭邮件正文预览，再生成限于该账户且允许 `Email Sending Write` 的 API Token。Workers Free 只能给 Cloudflare 中事先验证的收件人发信，允许任何玩家注册需要 Workers Paid。[子域名接入](https://developers.cloudflare.com/email-service/configuration/subdomains/) · [邮件正文预览](https://developers.cloudflare.com/email-service/configuration/domains/#email-preview) · [套餐与发信限制](https://developers.cloudflare.com/email-service/platform/pricing/) · [发信 API](https://developers.cloudflare.com/email-service/api/send-emails/rest-api/)

| 服务端配置 | 值 |
| --- | --- |
| `CLOUDFLARE_EMAIL_ACCOUNT_ID` | 接入发件域名的 Cloudflare 账户 ID |
| `CLOUDFLARE_EMAIL_API_TOKEN` | Cloudflare 发信 API Token |
| `ACCOUNT_EMAIL_FROM` | 已接入发件域名下的邮箱地址 |
| `ACCOUNT_EMAIL_CODE_SECRET` | 用于保护验证码的独立随机密钥，至少 32 字符，可用 `openssl rand -hex 32` 生成 |

在托管平台配置服务端变量，将 API Token 和验证码密钥保存为秘密变量。发布时应用 `0004_email_accounts` 数据库迁移。本地预览从进程环境读取同名变量。未配置发信时，既有账号仍可登录，邮箱注册、绑定和密码重置暂不可用。

## 本地分轨

曲包分轨在本机离线完成。把音源放在 `local-media/mygo/sources/<曲目 ID>.<扩展名>`，安装支持 libopus 的 FFmpeg，并在 Python 3.11 虚拟环境中安装 Demucs 4.0.1 和 SoundFile。将 [Demucs 六轨模型](https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th) 保存到 `local-media/mygo/models/` 后运行 `python scripts/separate-mygo.py <曲目 ID>`。脚本输出鼓、贝斯和吉他的完整分轨及 15 秒片段，压缩格式为 WebM Opus 128 kb/s 可变码率。确认片段中有实际的键盘或人声后，可添加 `--include keys` 或 `--include vocals` 生成对应分轨。已有 WAV 可用 `--reuse-wav <曲目 ID>=<目录>` 直接转码。

有完整分轨时，运行 `python3 scripts/separate-mygo.py --previews-only` 可以更新整包试听。脚本核对完整分轨的哈希，沿用符合 15 秒长度的原起点，更新后刷新浏览器即可。

## 维护音轨与部署

1. 在本地准备可随站点发布的分轨，默认提供鼓轨。无鼓曲目使用 [曲库](dist/data/songs.json) 里指定的开局音轨。选择各轨共用的起点，确认其后均有至少 15 秒音频。
2. 将完整分轨按乐器命名为 `drums.webm`、`bass.webm`、`keys.webm`、`guitar.webm`、`vocals.webm`，也可使用对应的 WAV 或 FLAC。脚本校验每段有 15 秒可解码音频，随后写入 `dist/audio/catalog/` 并更新 `dist/data/published-tracks.json`。

   ```sh
   python3 scripts/prepare-track.py funeuta all /path/to/full-stems --start 14.5
   ```

   单独更换一轨时，传入轨道名和完整文件，并沿用其他轨道的起点。`all` 会用目录实际包含的分轨替换整首歌的清单。旧清单中的 MP3 路径仍可读取。

3. 运行 `node --test tests/*.test.mjs` 和 `node scripts/check-site.mjs`。用于公开发布的构建从已提交的源码运行 `node scripts/build-worker.mjs --source-offer`，产物为 `dist/server/` 和 `dist/client/`，`drizzle/` 随包发布并应用到 D1。
4. 发布后验证 `/api/online/health` 和双浏览器对局。播放器从服务器读取已入库分轨。`published-tracks.json` 为空时，分轨猜曲显示待准备。

## 资料

角色事实来自 [BanG Dream! Girl’s Band Party! 角色资料](https://bang-dream-gbp-en.bushiroad.com/character/)及 [BanG Dream! Our Notes 角色资料](https://bang-dream-on.bushimo.jp/character/)。简体姓名及别名参考[萌娘百科](https://zh.moegirl.org.cn/BanG_Dream)。每首曲目的官方目录链接随题库保存。
