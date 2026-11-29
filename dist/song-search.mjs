import { BAND_NAMES } from './bands.mjs';
import { normalizeSearch } from './game.mjs';

const BAND_VARIANTS = {
  'poppin-party': ['ポッピンパーティ', 'ポッピンパーティー', 'ポピパ'],
  afterglow: ['アフターグロウ', 'アフグロ'],
  'pastel-palettes': ['パステルパレット', 'パスパレ'],
  roselia: ['ロゼリア'],
  'hello-happy-world': ['ハロー、ハッピーワールド！', 'ハロハピ'],
  morfonica: ['モルフォニカ', 'モニカ'],
  'raise-a-suilen': ['レイズ ア スイレン', 'RAS'],
  mygo: ['マイゴ'],
  'ave-mujica': ['アヴェムジカ', 'アベムジカ'],
  yumemita: ['夢限大みゅーたいぷ', 'むげんだいみゅーたいぷ', '夢限大MewType', 'MewType'],
  millsage: ['ミルサージュ'],
  'ikka-dumb-rock': ['いっかだんらん', 'Ikka Dumb Rock!'],
};

// Search only: allow simplified, traditional, and older Japanese forms without
// changing the catalog title or treating the equivalences as official aliases.
const CJK_GROUPS = [
  '万萬', '両兩两', '並竝并', '亜亞亚', '伝傳传', '仮假', '会會', '児兒儿', '党黨',
  '処處处', '刃刄', '剣劍剑', '劇剧', '動动', '参參', '双雙', '収收', '変變变',
  '号號', '団團团', '国國', '園园', '円圓圆', '場场', '壊壞坏', '声聲', '夢梦',
  '実實实', '宝寶', '尋寻', '対對对', '層层', '広廣广', '張张', '弾彈弹', '強强',
  '戦戰战', '撃擊击', '抜拔', '挙擧举', '揺搖摇', '敵敌', '断斷断', '旧舊',
  '時时', '暁曉晓', '条條', '来來', '楽樂乐', '桜櫻樱', '極极', '樹树', '橋桥',
  '欄栏', '気氣气', '歩步', '歳歲岁', '残殘', '沢澤泽', '涙淚泪', '潤润', '点點',
  '灯燈', '無无', '熱热', '独獨', '現现', '畳疊叠', '発發发', '盗盜', '真眞',
  '砕碎', '礼禮', '神神', '競竞', '箋笺', '節节', '粋粹', '約约', '終终', '絆绊',
  '経經经', '続續续', '線线', '緑綠绿', '縁緣缘', '繋繫系', '織织', '羅罗', '聴聽听',
  '蔵藏', '藍蓝', '蘭兰', '衝冲', '装裝', '覚覺觉', '観觀观', '触觸触', '訴诉',
  '証證证', '詩诗', '話话', '読讀读', '語语', '説說说', '調调', '讃讚赞', '転轉转',
  '軌轨', '輪轮', '辺邊邉边', '戻戾', '進进', '遊游', '過过', '達达', '遠远', '鉄鐵铁',
  '鉱鑛礦矿', '銀银', '銘铭', '鏡镜', '閃闪', '関關关', '閉闭', '開开', '間间',
  '陽阳', '隠隱隐', '霧雾', '青靑', '静靜', '響响', '顔顏颜', '類类', '騒騷骚',
  '髪髮', '髙高', '鳴鸣', '鳥鸟', '黒黑', '愛爱', '恋戀', '華华', '鹽塩盐', '跡迹蹟',
];
const cjkVariant = new Map(CJK_GROUPS.flatMap(group => [...group].map(character => [character, group[0]])));
const HUMAN_SLUG = /^[a-z]{2,}(?:-[a-z]+)*$/;

function variantKey(normalized) {
  return normalized.replace(/[ァ-ヶヽヾ]/gu, character => String.fromCharCode(character.charCodeAt(0) - 0x60))
    .replace(/ー/gu, '')
    .replace(/\p{Script=Han}/gu, character => cjkVariant.get(character) ?? character);
}

const bandByName = new Map(Object.entries(BAND_NAMES).flatMap(([id, name]) =>
  [id, name, ...(BAND_VARIANTS[id] ?? [])].map(alias => [variantKey(normalizeSearch(alias)), id]),
));

function matchKind(name, query) {
  if (!query) return Infinity;
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  return name.includes(query) ? 2 : Infinity;
}

function slugScore(id, query) {
  // Existing human-readable IDs sometimes carry a romanization absent from the
  // alias list. Keep them below title/alias matches and omit generated IDs.
  if (!HUMAN_SLUG.test(id)) return Infinity;
  const kind = matchKind(normalizeSearch(id), query);
  return kind < 2 ? 12 + kind : Infinity;
}

function searchTitles(entries, query) {
  const normalized = normalizeSearch(query);
  if (!normalized) return [];
  const variant = variantKey(normalized);
  return entries.map(entry => {
    const names = [entry.title ?? entry.zh ?? entry.jp, entry.zh, entry.jp, ...(entry.aliases ?? [])];
    const score = names.reduce((best, name, index) => {
      const key = normalizeSearch(name);
      const alias = index === 0 ? 0 : 1;
      const exactScript = 4 * matchKind(key, normalized) + alias;
      const alternateScript = 4 * matchKind(variantKey(key), variant) + alias + 2;
      return Math.min(best, exactScript, alternateScript);
    }, slugScore(entry.id, normalized));
    return { entry, score };
  }).filter(match => Number.isFinite(match.score))
    .sort((first, second) => first.score - second.score)
    .map(({ entry }) => entry);
}

function findBand(text) {
  return bandByName.get(variantKey(normalizeSearch(text)));
}

export function searchSongEntries(entries, query) {
  const text = String(query ?? '').normalize('NFKC').trim();
  const exactBand = findBand(text);
  if (exactBand) return { entries: entries.filter(song => song.band === exactBand), bandOnly: true };

  const separators = [...text.matchAll(/[\s\p{P}]+/gu)];
  for (const separator of separators.reverse()) {
    const band = findBand(text.slice(0, separator.index));
    if (band) {
      const eligible = entries.filter(song => song.band === band);
      const title = text.slice(separator.index + separator[0].length);
      return { entries: searchTitles(eligible, title), bandOnly: false };
    }
  }
  return { entries: searchTitles(entries, text), bandOnly: false };
}
