# 角色头像来源

图片来自各乐队官网，文件名为 `<角色 id>.webp`，由 [BandArtwork.tsx](../../BandArtwork.tsx) 读取，用于首页成员、选池卡、候选列表、线索表和结算弹窗的头像。缺少头像文件时先使用已有的透明立绘取景，再回退为名字首字头像。

## 处理方式

- **Our Notes 官网半身像（24 位：MyGO!!!!!、Ave Mujica、梦限大MewType、millsage、一家 Dumb Rock!）**：官网角色导航用的 165×210 半身像，原样保存，未做加工。MyGO!!!!! 的资料页在 GBP 官网，头像取 Our Notes 官网的同角色导航图，与其他 Our Notes 乐队风格一致。
- **Girls Band Party 官网立绘（35 位：其余 7 支乐队）**：官网只有 1100×1400 的透明底全身立绘（第三季服装）。用 [scripts/crop-portraits.py](../../../../scripts/crop-portraits.py) 裁出头肩部分，缩为 160×200 WebP（质量 76）。脚本按透明通道自动定位头部，6 位姿势特殊的角色（弦卷心、宇田川巴、宇田川亚子、青叶摩卡、山吹沙绫、珠手知由）在脚本里有手动偏移。原图不入库，重新生成时按下表下载到临时目录。
- 奥泽美咲使用 `img_okusawa-misaki_1.webp`。官网另有 `img_michelle_1.webp`（米歇尔布偶装），可按需替换。

## 清单

| 角色 | 乐队 | 本地文件 | 官方原图 | 原图大小 |
| --- | --- | --- | --- | --- |
| 户山香澄 | Poppin’Party | `kasumi.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/poppinparty/s3/img_toyama-kasumi_1.webp) | 158 KB |
| 花园多惠 | Poppin’Party | `tae.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/poppinparty/s3/img_hanazono-tae_1.webp) | 146 KB |
| 牛込里美 | Poppin’Party | `rimi.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/poppinparty/s3/img_ushigome-rimi_1.webp) | 132 KB |
| 山吹沙绫 | Poppin’Party | `saya.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/poppinparty/s3/img_yamabuki-saya_1.webp) | 125 KB |
| 市谷有咲 | Poppin’Party | `arisa.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/poppinparty/s3/img_ichigaya-arisa_1.webp) | 148 KB |
| 美竹兰 | Afterglow | `ran.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/afterglow/s3/img_mitake-ran_1.webp) | 135 KB |
| 青叶摩卡 | Afterglow | `moca.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/afterglow/s3/img_aoba-moca_1.webp) | 116 KB |
| 上原绯玛丽 | Afterglow | `himari.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/afterglow/s3/img_uehara-himari_1.webp) | 119 KB |
| 宇田川巴 | Afterglow | `tomoe.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/afterglow/s3/img_udagawa-tomoe_1.webp) | 140 KB |
| 羽泽鸫 | Afterglow | `tsugumi.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/afterglow/s3/img_hazawa-tsugumi_1.webp) | 121 KB |
| 丸山彩 | Pastel＊Palettes | `aya.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/pastel-palettes/s3/img_maruyama-aya_1.webp) | 155 KB |
| 冰川日菜 | Pastel＊Palettes | `hina.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/pastel-palettes/s3/img_hikawa-hina_1.webp) | 164 KB |
| 白鹭千圣 | Pastel＊Palettes | `chisato.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/pastel-palettes/s3/img_shirasagi-chisato_1.webp) | 164 KB |
| 大和麻弥 | Pastel＊Palettes | `maya.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/pastel-palettes/s3/img_yamato-maya_1.webp) | 160 KB |
| 若宫伊芙 | Pastel＊Palettes | `eve.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/pastel-palettes/s3/img_wakamiya-eve_1.webp) | 168 KB |
| 凑友希那 | Roselia | `yukina.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/roselia/s3/img_minato-yukina_1.webp) | 201 KB |
| 冰川纱夜 | Roselia | `sayo.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/roselia/s3/img_hikawa-sayo_1.webp) | 152 KB |
| 今井莉莎 | Roselia | `lisa.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/roselia/s3/img_imai-lisa_1.webp) | 154 KB |
| 宇田川亚子 | Roselia | `ako.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/roselia/s3/img_udagawa-ako_1.webp) | 140 KB |
| 白金燐子 | Roselia | `rinko.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/roselia/s3/img_shirokane-rinko_1.webp) | 139 KB |
| 弦卷心 | Hello, Happy World! | `kokoro.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/hello-happy-world/s3/img_tsurumaki-kokoro_1.webp) | 151 KB |
| 濑田薰 | Hello, Happy World! | `kaoru.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/hello-happy-world/s3/img_seta-kaoru_1.webp) | 179 KB |
| 北泽育美 | Hello, Happy World! | `hagumi.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/hello-happy-world/s3/img_kitazawa-hagumi_1.webp) | 113 KB |
| 松原花音 | Hello, Happy World! | `kanon.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/hello-happy-world/s3/img_matsubara-kanon_1.webp) | 136 KB |
| 奥泽美咲 | Hello, Happy World! | `misaki.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/hello-happy-world/s3/img_okusawa-misaki_1.webp) | 94 KB |
| 仓田真白 | Morfonica | `mashiro.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/morfonica/s3/img_kurata-mashiro_1.webp) | 129 KB |
| 桐谷透子 | Morfonica | `toko.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/morfonica/s3/img_kirigaya-toko_1.webp) | 171 KB |
| 广町七深 | Morfonica | `nanami.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/morfonica/s3/img_hiromachi-nanami_1.webp) | 152 KB |
| 二叶筑紫 | Morfonica | `tsukushi.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/morfonica/s3/img_futaba-tsukushi_1.webp) | 142 KB |
| 八潮瑠唯 | Morfonica | `rui.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/morfonica/s3/img_yashio-rui_1.webp) | 133 KB |
| 和奏瑞依 | RAISE A SUILEN | `layer.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/raise-a-suilen/s3/img_layer_1.webp) | 151 KB |
| 朝日六花 | RAISE A SUILEN | `lock.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/raise-a-suilen/s3/img_lock_1.webp) | 120 KB |
| 佐藤益木 | RAISE A SUILEN | `masking.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/raise-a-suilen/s3/img_masking_1.webp) | 125 KB |
| 鳰原令王那 | RAISE A SUILEN | `pareo.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/raise-a-suilen/s3/img_pareo_1.webp) | 154 KB |
| 珠手知由 | RAISE A SUILEN | `chu2.webp` | [原图](https://bang-dream.bushimo.jp/wordpress/wp-content/themes/bang-dream_gbp_v2/assets/webp/common/character/raise-a-suilen/s3/img_chu2_1.webp) | 134 KB |
| 高松灯 | MyGO!!!!! | `tomori.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_takamatsu-tomori.webp) | 5 KB |
| 千早爱音 | MyGO!!!!! | `anon.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_chihaya-anon.webp) | 7 KB |
| 要乐奈 | MyGO!!!!! | `rana.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_kaname-rana.webp) | 5 KB |
| 长崎爽世 | MyGO!!!!! | `soyo.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_nagasaki-soyo.webp) | 7 KB |
| 椎名立希 | MyGO!!!!! | `../standing/taki.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/img_shiina-taki.webp) | 108 KB |
| 三角初华 | Ave Mujica | `uika.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_misumi-uika.webp) | 6 KB |
| 若叶睦 | Ave Mujica | `mutsumi.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_wakaba-mutsumi.webp) | 7 KB |
| 八幡海铃 | Ave Mujica | `umiri.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_yahata-umiri.webp) | 5 KB |
| 祐天寺若麦 | Ave Mujica | `nyamu.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_yutenji-nyamu.webp) | 6 KB |
| 丰川祥子 | Ave Mujica | `sakiko.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_togawa-sakiko.webp) | 7 KB |
| 仲町阿拉蕾 | 梦限大MewType | `arale.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_nakamachi-arale.webp) | 6 KB |
| 宫永野乃花 | 梦限大MewType | `nonoka.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_miyanaga-nonoka.webp) | 8 KB |
| 峰月律 | 梦限大MewType | `ritsu.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_minetsuki-ritsu.webp) | 7 KB |
| 藤都子 | 梦限大MewType | `miyako.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_fuji-miyako.webp) | 6 KB |
| 千石由乃 | 梦限大MewType | `yuno.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_sengoku-yuno.webp) | 6 KB |
| 汐见萤 | millsage | `hotaru.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_shiomi-hotaru.webp) | 6 KB |
| 伊泽枣 | millsage | `natsume.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_izawa-natsume.webp) | 6 KB |
| 琴平凪 | millsage | `nagi.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_kotohira-nagi.webp) | 7 KB |
| 滨崎茉幌 | millsage | `mahoro.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_hamasaki-mahoro.webp) | 8 KB |
| 和泉朋花 | millsage | `houka.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_izumi-houka.webp) | 6 KB |
| 须贺蕾叶 | 一家 Dumb Rock! | `raika.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_suga-raika.webp) | 7 KB |
| 马桥心玖 | 一家 Dumb Rock! | `miku.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_mahashi-miku.webp) | 7 KB |
| 矢仓蓬咲 | 一家 Dumb Rock! | `yomogi.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_yakura-yomogi.webp) | 6 KB |
| 梅里千樱梨 | 一家 Dumb Rock! | `chieri.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_umezato-chieri.webp) | 6 KB |
| 四宫宁月 | 一家 Dumb Rock! | `shizuku.webp` | [原图](https://bang-dream-on.bushimo.jp/wordpress/wp-content/themes/bang-dream-on_prod/assets/images/common/character/nav_shinomiya-shizuku.webp) | 6 KB |
