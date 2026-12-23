// 画面卡的时候自动降一点清晰度。只管“什么时候降到第几档”，真正改清晰度由 stage.js 做。
// 规矩：连着几秒都卡才降；降了没变快就退回去（说明卡的不是画面大小）；稳了很久才试着升一次，升完又卡就不再升。
const SLOW_MS = 25; // 平均一帧超过这么久算卡（每秒不到 40 帧）
const SMOOTH_MS = 18.2; // 每秒 55 帧以上算顺
const SLOW_WINDOWS = 3; // 连着几秒卡才降
const SMOOTH_WINDOWS = 30; // 连着几秒顺才试着升
const RETRY_MS = 120000;
const WORTH = 0.92; // 降一档后一帧的时间至少要省 8%，不然退回去

// 去掉最慢的十分之一再平均，偶尔卡一下不算
function typicalFrame(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const kept = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.9)));
  return kept.reduce((sum, t) => sum + t, 0) / kept.length;
}

export function createAutoQuality({ levels, apply }) {
  let level = 0;
  let last = 0;
  let quietUntil = 0;
  let times = [];
  let spent = 0;
  let slow = [];
  let smooth = 0;
  let trial = null; // 刚降了一档，正在看有没有用：{ before, seen }
  let ceiling = 0; // 最高能升回第几档（0 最清楚）
  let risen = false; // 刚试着升回来过
  let failed = 0; // 降了没变快的次数
  let retryAt = 0; // 降了没用，要过这么久才再试；两次都没用就不试了

  function clearWindow() {
    times = [];
    spent = 0;
  }

  function forget() {
    clearWindow();
    slow = [];
    smooth = 0;
    last = 0;
  }

  function go(next, now) {
    level = next;
    apply(levels[level], level);
    forget();
    quietUntil = now + 700; // 换尺寸那一下会顿，不算
  }

  function judge(ms, now) {
    if (trial) {
      trial.seen.push(ms);
      if (trial.seen.length < 2) return;
      const after = Math.min(...trial.seen);
      const helped = after < trial.before * WORTH;
      trial = null;
      if (!helped) {
        failed += 1;
        retryAt = failed > 1 ? Infinity : now + RETRY_MS;
        go(level - 1, now);
        return;
      }
    }
    if (ms > SLOW_MS) {
      smooth = 0;
      slow = [...slow, ms].slice(-SLOW_WINDOWS);
      if (slow.length < SLOW_WINDOWS || now < retryAt || level >= levels.length - 1) return;
      const before = Math.min(...slow);
      if (risen) ceiling = level + 1; // 升回来又卡，以后停在下面这一档
      risen = false;
      go(level + 1, now);
      trial = { before, seen: [] };
      return;
    }
    slow = [];
    smooth = ms < SMOOTH_MS ? smooth + 1 : 0;
    if (smooth >= SMOOTH_WINDOWS && level > ceiling) {
      risen = true;
      go(level - 1, now);
    }
  }

  return {
    get level() { return level; },
    get ratio() { return levels[level]; },
    // 刚进展厅、刚换角色、刚从别的页面回来：这段时间不算
    hold(ms, now = performance.now()) {
      quietUntil = Math.max(quietUntil, now + ms);
      forget();
      if (trial) trial.seen = [];
    },
    // 每画一帧调用一次
    frame(now) {
      const gap = last ? now - last : 0;
      last = now;
      if (!gap || now < quietUntil) return;
      if (gap > 1000) { // 切到后台或电脑睡了一下
        forget();
        last = now;
        return;
      }
      times.push(gap);
      spent += gap;
      if (spent < 1000 || times.length < 5) return;
      const ms = typicalFrame(times);
      clearWindow();
      judge(ms, now);
    },
  };
}
