# 邦一把

邦多利单人猜谜网页。猜角色支持中文、日文及别名，提交后显示乐队、担当和生日线索。分轨猜曲支持吉他、贝斯、鼓，随猜测解锁更长的片段。

[原作架构调研与完成计划](docs/PLAN.md)

## 本地预览

```sh
python3 -m http.server 8787 --bind 127.0.0.1 --directory dist
```

打开 `http://127.0.0.1:8787`。题库与音频通过 HTTP 加载，部署目录为 `dist/`。

## 维护音轨与部署

1. 在本地准备可随站点发布的独立吉他、贝斯或鼓分轨。试听并选出开头有音的片段。曲目 ID 见 [曲库](dist/data/songs.json)。
2. 在已安装 Python 3 和 FFmpeg 的 macOS 或 Linux 上运行下列命令。脚本从所选时间点裁切音频，写入 `dist/audio/catalog/`，更新 `dist/data/published-tracks.json`。

   ```sh
   python3 scripts/prepare-track.py mayoiuta guitar /path/to/guitar.wav --start 14.5
   ```

3. 运行 `node --test tests/game.test.mjs` 和 `node scripts/check-site.mjs`，然后将整个 `dist/` 发布为同一个 HTTPS 站点版本。播放器从服务器读取片段。只有清单中已有对应音轨的曲目会成为答案。
4. 在部署地址验证首页、分轨模式和试听。空的正式音轨清单只会显示 5 首原创练习曲。

## 资料

角色事实来自 [BanG Dream! Girl’s Band Party! 角色资料](https://bang-dream-gbp-en.bushiroad.com/character/)及 [BanG Dream! Our Notes 角色资料](https://bang-dream-on.bushimo.jp/character/)。简体姓名及别名参考[萌娘百科](https://zh.moegirl.org.cn/BanG_Dream)。每首曲目的官方目录链接随题库保存。
