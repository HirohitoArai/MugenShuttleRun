import './style.css';
import { Engine, TONE_SETS, type DisplayState } from './engine';
import { setLevelUpSource } from './convert';
import { fmtDuration, fmtDurationFull, fmtSeconds, fmtDistance, fmtCalories, setFormatLang } from './format';
import { STR, type Lang } from './i18n';
import { initAds } from './ads';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const homePanel = $('homePanel');
const runPanel = $('runPanel');
const levelVal = $('levelVal');
const speedVal = $('speedVal');
const timeVal = $('timeVal');
const noteVal = $('noteVal');

const initialSpeed = $<HTMLInputElement>('initialSpeed');
const speedRate = $<HTMLInputElement>('speedRate');
const levelInterval = $<HTMLInputElement>('levelInterval');

function bindSlider(input: HTMLInputElement, out: HTMLElement, format: (v: number) => string): void {
  const update = () => {
    out.textContent = format(parseFloat(input.value));
  };
  input.addEventListener('input', update);
  update();
}
bindSlider(initialSpeed, $('initialSpeedVal'), (v) => v.toFixed(1));
bindSlider(speedRate, $('speedRateVal'), (v) => v.toFixed(2));
bindSlider(levelInterval, $('levelIntervalVal'), (v) => v.toFixed(0));

const toneSelect = $<HTMLSelectElement>('toneSelect');
for (const t of TONE_SETS) {
  const opt = document.createElement('option');
  opt.value = t.id;
  opt.textContent = t.name;
  toneSelect.appendChild(opt);
}

// モード選択: 詳細モードの時だけ、体重とスライダー（カスタム設定）を出す
const modeSelect = $<HTMLSelectElement>('modeSelect');
const detailInputs = $('detailInputs');
const weightKg = $<HTMLInputElement>('weightKg');
function isDetail(): boolean {
  return modeSelect.value === 'detail';
}
function applyMode(): void {
  detailInputs.hidden = !isDetail();
}
modeSelect.addEventListener('change', applyMode);
applyMode();

// 普通モードのパラメータ（Léger 標準表: 初期 8.0 / 変化 0.5 / 1分ごと。
// Lv1→2 だけ2倍になる規則と合わせると公式の速度推移になる）
const NORMAL_PARAMS = { initialSpeed: 8.0, speedRate: 0.5, levelIntervalSec: 60 };
let sessionWeightKg = 60;

// 表示言語（日本語 / English）。フッターの小さなボタンで切り替え、選択は保存する
let lang: Lang = localStorage.getItem('mugen-lang') === 'en' ? 'en' : 'ja';

// カウンターのラベル: カウントダウン中は「開始まで」、実行中は「シャトル回数」
let curPhase: DisplayState['phase'] = 'idle';
function renderCountLabel(): void {
  $('lblShuttleCount').textContent = curPhase === 'countdown' ? STR[lang].untilStart : STR[lang].shuttleCount;
}

// 起動時に変換元音源を用意しておく。
// 変換エンジン本体（ffmpeg.wasm）はページ表示時には読み込まず、
// 焼き込み済み音源で賄えない変換が必要になった時点で初めて読み込む。
const defaultTone = TONE_SETS[0];
setLevelUpSource(defaultTone.levelup).catch(() => undefined);

const engine = new Engine();

const shuttleTimeVal = $('shuttleTimeVal');
const paceVal = $('paceVal');
const distanceVal = $('distanceVal');
const calorieVal = $('calorieVal');
const nextLevelVal = $('nextLevelVal');
const nextLevelShuttlesVal = $('nextLevelShuttlesVal');
const avgSpeedVal = $('avgSpeedVal');
const bigCount = $('bigCount');
const trackMarker = $('trackMarker');
const remainVal = $('remainVal');
let lastDisplay: DisplayState | null = null;

const distanceLabel = $('distanceLabel');
const calorieLabel = $('calorieLabel');

/** 言語を適用する: 静的なラベル類を全部差し替える（動的な値は次の描画で追随する） */
function applyLang(l: Lang): void {
  lang = l;
  localStorage.setItem('mugen-lang', l);
  setFormatLang(l);
  document.documentElement.lang = l;
  const s = STR[l];
  document.title = s.title;
  $('titleText').textContent = s.title;
  $('subtitleText').textContent = s.subtitle;
  $('lblSettings').textContent = s.settings;
  $('lblMode').textContent = s.mode;
  modeSelect.options[0].textContent = s.modeNormal;
  modeSelect.options[1].textContent = s.modeDetail;
  $('lblTone').textContent = s.tone;
  for (const t of TONE_SETS) {
    const toneOpt = toneSelect.querySelector<HTMLOptionElement>(`option[value="${t.id}"]`);
    if (toneOpt) toneOpt.textContent = l === 'en' ? t.nameEn : t.name;
  }
  $('lblWeight').textContent = s.weight;
  $('lblInitSpeed').textContent = s.initSpeed;
  $('lblSpeedRate').textContent = s.speedRate;
  $('lblLevelInterval').textContent = s.levelInterval;
  $('levelIntervalUnit').textContent = s.levelIntervalUnit;
  $('startBtn').textContent = s.start;
  renderCountLabel();
  $('captionPre').textContent = s.captionPre;
  $('captionPost').textContent = s.captionPost;
  $('lblLevel').textContent = s.level;
  $('lblSpeed').textContent = s.speed;
  $('lblNote').textContent = s.note;
  $('lblShuttleTime').textContent = s.shuttleTime;
  $('lblPace').textContent = s.pace;
  $('lblAvgSpeed').textContent = s.avgSpeed;
  $('lblNextLevel').textContent = s.nextLevel;
  $('lblNextShuttles').textContent = s.nextShuttles;
  $('lblElapsed').textContent = s.elapsed;
  $('stopBtn').textContent = s.stop;
  distanceLabel.textContent = `${s.distance} m`;
  calorieLabel.textContent = `${s.calories} kcal`;
  $('langJa').classList.toggle('active', l === 'ja');
  $('langEn').classList.toggle('active', l === 'en');
}
$('langJa').addEventListener('click', () => applyLang('ja'));
$('langEn').addEventListener('click', () => applyLang('en'));
applyLang(lang);
void initAds();

// ---- 無限に増える数値の表示（単位を段階的に上げ、桁が伸び続けないようにする） ----
// 整形ロジックは format.ts（単体テスト対象）

// 表示幅に合わせてフォントを自動で縮める。
// 実測はレイアウト計算を強いるので、「要素 × 文字数」ごとに結果を覚えて使い回す
// （同じ長さの値が毎フレーム来ても、測るのは最初の1回だけ）。
const fitCache = new WeakMap<HTMLElement, Map<number, number>>();
function setFit(el: HTMLElement, text: string, maxPx: number): void {
  if (el.dataset.t === text) return;
  el.dataset.t = text;
  el.textContent = text;

  let byLength = fitCache.get(el);
  const cached = byLength?.get(text.length);
  if (cached !== undefined) {
    el.style.fontSize = `${cached}px`;
    return;
  }

  el.style.fontSize = `${maxPx}px`;
  const avail = (el.parentElement?.clientWidth ?? 260) - 20;
  if (avail <= 40) return; // 非表示中は測れないので最大サイズのままにする
  const w = el.scrollWidth;
  const size = w > avail && w > 0 ? Math.max(13, Math.floor((maxPx * avail) / w)) : maxPx;
  el.style.fontSize = `${size}px`;
  if (!byLength) {
    byLength = new Map();
    fitCache.set(el, byLength);
  }
  byLength.set(text.length, size);
}

// カウンターは「無限」が前提。横長（配信）では中央にどでかく出すため基準サイズを上げる。
// ただし本当の要求は「枠とUI全体の寸法・配置が変わらないこと」なので、
// 枠の高さは基準サイズで固定し、フォントサイズに追従させない。
// サイズの決め方は2段構え:
// 1. カウントダウン開始時に、想定最大桁数（100時間で届く約750万回＝9文字）が
//    枠に収まる大きさで固定する。通常の範囲では途中でサイズは変わらない。
// 2. 想定を超えて桁が増え、固定サイズでは枠を超える場合に限り、収まる大きさまで
//    縮める（下げる方向のみ。大きく戻すことはしない）。
const COUNT_REFERENCE_TEXT = '7,526,020';
let countLockedSize: number | null = null;
const countCheckedLengths = new Set<number>();

function baseCountSize(): number {
  return window.innerWidth >= 900 ? (window.innerHeight <= 850 ? 170 : 250) : 92;
}

/** 枠の高さを基準サイズ基準で固定する。フォントを縮めても枠と下の要素は動かない */
function fixCountFrameHeight(base: number): void {
  const h = `${base * 1.05}px`;
  bigCount.style.height = h;
  bigCount.style.lineHeight = h;
}

/** text が枠の内幅に収まる最大のフォントサイズ（size 以下）を実測で求める */
function fittedCountSize(text: string, size: number): number {
  const avail = bigCount.clientWidth;
  if (avail <= 40) return size; // 非表示中は測れない
  const prevText = bigCount.textContent;
  const prevSize = bigCount.style.fontSize;
  bigCount.textContent = text;
  bigCount.style.fontSize = `${size}px`;
  const range = document.createRange();
  range.selectNodeContents(bigCount);
  const w = range.getBoundingClientRect().width;
  bigCount.textContent = prevText;
  bigCount.style.fontSize = prevSize;
  if (w <= avail || w <= 0) return size;
  const fitted = Math.floor((size * avail) / w);
  return fitted >= 1 ? fitted : (size * avail) / w;
}

function lockCountSize(): void {
  const base = baseCountSize();
  fixCountFrameHeight(base);
  countLockedSize = fittedCountSize(COUNT_REFERENCE_TEXT, base);
  countCheckedLengths.clear();
  bigCount.style.fontSize = `${countLockedSize}px`;
  // フォント未読込のまま測った場合、読込後に実測し直して必要なら縮める（枠は固定済み）
  if (!document.fonts.check(`${base}px keifont`)) {
    document.fonts.ready
      .then(() => {
        if (countLockedSize === null) return;
        const fitted = fittedCountSize(COUNT_REFERENCE_TEXT, countLockedSize);
        if (fitted < countLockedSize) {
          countLockedSize = fitted;
          bigCount.style.fontSize = `${fitted}px`;
        }
        countCheckedLengths.clear();
      })
      .catch(() => undefined);
  }
}

function renderCount(n: number): void {
  const text = n.toLocaleString('en-US');
  if (countLockedSize !== null) {
    if (bigCount.dataset.t !== text) {
      bigCount.dataset.t = text;
      bigCount.textContent = text;
    }
    // 文字数が初めて増えた時だけ実測し、あふれる場合に限り縮める
    if (!countCheckedLengths.has(text.length)) {
      countCheckedLengths.add(text.length);
      const fitted = fittedCountSize(text, countLockedSize);
      if (fitted < countLockedSize) {
        countLockedSize = fitted;
        bigCount.style.fontSize = `${fitted}px`;
      }
    }
    return;
  }
  const base = baseCountSize();
  fixCountFrameHeight(base);
  setFit(bigCount, text, base);
}

// フレーム単位のリアルタイム描画
let rafId = 0;
function renderRT(): void {
  rafId = requestAnimationFrame(renderRT);
  const d = lastDisplay;
  if (!d || d.phase !== 'running') return;
  const info = engine.live();
  if (!info) return;

  renderCount(info.completed);

  // 20m トラック上のマーカー（往復で向きが反転する）
  const pos = info.shuttleIndex % 2 === 1 ? info.shuttleProgress : 1 - info.shuttleProgress;
  trackMarker.style.left = `${(pos * 100).toFixed(2)}%`;
  remainVal.textContent = info.shuttleRemaining.toFixed(2);

  setFit(timeVal, fmtDurationFull(info.elapsed), 42);
  noteVal.textContent = STR[lang].notes[info.noteIndex] ?? STR[lang].notes[0];
  setFit(shuttleTimeVal, fmtDuration(info.shuttleDuration), 42);
  setFit(nextLevelVal, fmtSeconds(info.nextLevelInSec), 42);
  setFit(nextLevelShuttlesVal, lang === 'ja' ? `${info.nextLevelShuttles} 本` : String(info.nextLevelShuttles), 42);
  const dist = fmtDistance(info.distanceM);
  setFit(distanceVal, dist.text, 42);
  distanceLabel.textContent = `${STR[lang].distance} ${dist.unit}`;
  const cal = fmtCalories(1.05 * sessionWeightKg * (info.distanceM / 1000));
  setFit(calorieVal, cal.text, 42);
  calorieLabel.textContent = `${STR[lang].calories} ${cal.unit}`;
  setFit(avgSpeedVal, info.elapsed > 1 ? ((info.distanceM / info.elapsed) * 3.6).toFixed(1) : d.speed.toFixed(1), 42);
}

engine.onDisplay = (d: DisplayState) => {
  lastDisplay = d;
  if (d.phase === 'idle') {
    countLockedSize = null;
    countCheckedLengths.clear();
    homePanel.hidden = false;
    runPanel.hidden = true;
    cancelAnimationFrame(rafId);
    return;
  }
  homePanel.hidden = true;
  runPanel.hidden = false;
  curPhase = d.phase;
  renderCountLabel();
  // カウントダウンは別ブロックを出さず、シャトル回数のカウンターでそのまま数える（画面レイアウトを変えない）
  if (d.phase === 'countdown') {
    // カウントダウンの最初の表示で、9文字が収まる大きさに固定する
    if (countLockedSize === null) lockCountSize();
    renderCount(d.count);
  }
  // カウントダウン中はシャトル回数特有の表示（トラック・次の合図）を消す（場所は確保したままにして大きさを変えない）
  runPanel.classList.toggle('counting', d.phase === 'countdown');
  if (d.phase === 'countdown') {
    // 数字をボックスの真ん中へ（transform なのでレイアウトは動かない）
    const head = runPanel.querySelector<HTMLElement>('.rt-head');
    if (head) {
      const dy = Math.round(head.clientHeight / 2 - (bigCount.offsetTop + bigCount.offsetHeight / 2));
      bigCount.style.transform = `translateY(${dy}px)`;
    }
  } else {
    bigCount.style.transform = '';
  }
  setFit(levelVal, String(d.level), 42);
  setFit(speedVal, d.speed.toFixed(1), 42);
  const speed = Math.max(d.speed, 0.1);
  const paceSec = 3600 / speed;
  setFit(paceVal, `${Math.floor(paceSec / 60)}:${String(Math.floor(paceSec % 60)).padStart(2, '0')}`, 30);
};

$('startBtn').addEventListener('click', async () => {
  const tone = TONE_SETS.find((t) => t.id === toneSelect.value) ?? defaultTone;
  await setLevelUpSource(tone.levelup).catch(() => undefined);
  sessionWeightKg = Math.min(200, Math.max(20, parseFloat(weightKg.value) || 60));
  const params = !isDetail()
    ? { ...NORMAL_PARAMS }
    : {
        initialSpeed: parseFloat(initialSpeed.value),
        speedRate: parseFloat(speedRate.value),
        levelIntervalSec: parseFloat(levelInterval.value),
      };
  // 実行画面の値を初期状態に戻す（前回の値がカウントダウン中に残らないように）
  bigCount.dataset.t = '';
  renderCount(0);
  trackMarker.style.left = '0%';
  timeVal.dataset.t = '';
  setFit(timeVal, fmtDurationFull(0), 42);
  noteVal.textContent = STR[lang].notes[0];
  const shuttleSec = 72 / Math.max(params.initialSpeed, 0.1);
  setFit(shuttleTimeVal, fmtDuration(shuttleSec), 42);
  remainVal.textContent = shuttleSec.toFixed(2);
  setFit(nextLevelVal, '--', 42);
  setFit(nextLevelShuttlesVal, '--', 42);
  setFit(distanceVal, '0', 42);
  distanceLabel.textContent = `${STR[lang].distance} m`;
  setFit(calorieVal, '0', 42);
  calorieLabel.textContent = `${STR[lang].calories} kcal`;
  setFit(avgSpeedVal, params.initialSpeed.toFixed(1), 42);
  runPanel.classList.toggle('detail', isDetail());
  await engine.start(params, tone);
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(renderRT);
});

$('stopBtn').addEventListener('click', () => engine.stop());

if ('serviceWorker' in navigator) {
  // 新しい SW に切り替わったら自動で1回だけ再読み込みし、古い画面が残らないようにする
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) {
      reloading = true;
      location.reload();
    }
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => reg.update())
      .catch(() => undefined);
  });
}
