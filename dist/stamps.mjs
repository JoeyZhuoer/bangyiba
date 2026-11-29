// 联机表情：每个表情是一位角色的头像配一句短语。服务器只接受这里列出的 ID。
export const STAMPS = Object.freeze([
  { id: 'yay', character: 'kasumi', text: '好耶！' },
  { id: 'go', character: 'tomori', text: '加油…' },
  { id: 'win', character: 'anon', text: '我要赢！' },
  { id: 'hmm', character: 'rana', text: '嗯～' },
  { id: 'fine', character: 'soyo', text: '没关系的' },
  { id: 'focus', character: 'taki', text: '认真点！' },
  { id: 'again', character: 'yukina', text: '再来一局' },
  { id: 'notyet', character: 'ran', text: '还没结束' },
  { id: 'chill', character: 'moca', text: '摸鱼中～' },
  { id: 'smile', character: 'kokoro', text: '笑一个！' },
  { id: 'please', character: 'aya', text: '拜托啦！' },
  { id: 'doomed', character: 'mashiro', text: '完蛋了…' },
  { id: 'thanks', character: 'uika', text: '谢谢' },
  { id: 'notbad', character: 'sakiko', text: '不错嘛' },
  { id: 'fun', character: 'hina', text: '好好玩～' },
  { id: 'gg', character: 'chu2', text: 'GG' },
]);

export const STAMP_IDS = new Set(STAMPS.map(stamp => stamp.id));
export const STAMP_COOLDOWN_MS = 1200;
export const STAMP_TTL_MS = 15_000;
export const STAMP_LIMIT = 12;
