# 邦一把

邦多利猜谜游戏，提供猜角色、分轨猜曲和双人对战。

## 本地运行

需要 Node.js 22.13 或更新版本。

```sh
git clone https://github.com/JoeyZhuoer/bangyiba.git
cd bangyiba
npm --prefix frontend ci
node scripts/build-worker.mjs
node scripts/dev-server.mjs --port 8787
```

打开 [http://127.0.0.1:8787/](http://127.0.0.1:8787/)。分轨猜曲需要另行准备音轨。

## 反馈

在 [GitHub Issues](https://github.com/JoeyZhuoer/bangyiba/issues/new/choose) 选择 **Bug 报告**或**功能建议**，按模板填写。请隐去密码、令牌、内部地址和个人信息。涉及安全漏洞时，请私下联系维护者。

## 署名与许可

前端基于弗一把（csgofriberg）改编，采用 [AGPL-3.0](frontend/LICENSE)。上游来源与改动说明见 [frontend/NOTICE.md](frontend/NOTICE.md)。
