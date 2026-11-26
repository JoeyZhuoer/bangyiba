# 构建邦一把前端

本目录包含改编的 React 前端、依赖锁文件、原作许可证及改动说明。运行依赖为 Node.js 22.13 或更新版本。

```sh
npm --prefix frontend ci
npm --prefix frontend run build
cp -R dist/data dist/react-ui/data
```

构建结果位于 `dist/react-ui/`。提供 HTTP 静态文件访问即可使用单人及每日模式。具有发布许可的分轨可按 `dist/data/published-tracks.json` 的路径加入音频目录。

联机以同源 JSON HTTP 接口 `/api/online/*` 为入口。客户端的会话、房间、对局和音频请求见 `src/Online.tsx`。将该前缀路由到兼容的邦一把服务即可连接双人玩法。

[上游来源、修改日期与授权](NOTICE.md)
