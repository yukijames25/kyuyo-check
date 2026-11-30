// 写真の読み取りの評価用の画像を作り、tests/ocr/images/ に固定する（正解は truth.json）
// 前処理の調整を始める前に 1 回だけ作った。作り直すと、ブラウザやフォントの版で画素が変わるので、ふつうは実行しない
//   node tests/ocr/make_images.mjs
// どの明細も架空。人名・会社名も架空
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve, launch, sleep } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const imgDir = path.join(here, 'images'); mkdirSync(imgDir, { recursive: true });
const yen = (n) => n.toLocaleString('ja-JP');

// ---- 明細のデータと正解
const A = { // 時給・格子の表
  t: [['出勤日数', '20'], ['所定内時間', '120.00'], ['残業時間', '10.00'], ['深夜時間', '8.00'], ['時給', '1,250']],
  p: [['基本給', '150,000'], ['時間外手当', '15,625'], ['深夜手当', '2,000'], ['通勤手当', '10,000'], ['総支給額', '177,625']],
  d: [['健康保険', '9,117'], ['子育て支援金', '207'], ['厚生年金', '16,470'], ['雇用保険', '888'], ['所得税', '1,960'], ['控除合計', '28,642']],
  net: '148,983',
  truth: { fields: { workDays: 20, regularHours: 120, overtimeHours: 10, lateNightHours: 8, hourlyWage: 1250, base: 150000, overtimePay: 15625, lateNightPay: 2000,
    gross: 177625, health: 9117, childSupport: 207, pension: 16470, employment: 888, incomeTax: 1960, totalDeductions: 28642, net: 148983 },
  allowances: [{ kind: 'commute', amount: 10000 }] }
};
const B = { // 月給・一覧
  t: [['出勤日数', '21日'], ['時間外労働時間', '70:00'], ['法定休日時間', '8:00']],
  p: [['基本給', 210000], ['職務手当', 10000], ['住宅手当', 15000], ['通勤手当', 12000], ['時間外勤務手当', 120313], ['休日出勤手当', 14850]],
  pt: ['支給合計', 382163],
  d: [['健康保険料', 17856], ['介護保険料', 2916], ['子ども・子育て支援金', 414], ['厚生年金保険料', 32940], ['雇用保険料', 2102], ['源泉所得税', 5250], ['住民税', 12300]],
  dt: ['控除合計', 73778], net: ['差引支給額', 308385],
  truth: { fields: { workDays: 21, overtimeHours: 70, holidayHours: 8, base: 210000, overtimePay: 120313, holidayPay: 14850, gross: 382163,
    health: 17856, care: 2916, childSupport: 414, pension: 32940, employment: 2102, incomeTax: 5250, residentTax: 12300, totalDeductions: 73778, net: 308385 },
  allowances: [{ kind: 'other', amount: 10000 }, { kind: 'housing', amount: 15000 }, { kind: 'commute', amount: 12000 }] }
};
const C = { // 短時間のアルバイト・一覧
  rows: [['出勤日数', '16日'], ['労働時間', '64:00'], ['時給', '1,100円'], ['基本給', '70,400円'], ['通勤手当', '4,800円'], ['総支給額', '75,200円'],
    ['雇用保険', '376円'], ['所得税', '0円'], ['控除合計', '376円'], ['差引支給額', '74,824円']],
  truth: { fields: { workDays: 16, workHours: 64, hourlyWage: 1100, base: 70400, gross: 75200, employment: 376, incomeTax: 0, totalDeductions: 376, net: 74824 },
    allowances: [{ kind: 'commute', amount: 4800 }] }
};
const D = { // 左右 2 列（知らない手当・控除あり）
  rows: [['基本給', '185,000', '健康保険', '11,880'], ['残業手当', '23,125', '厚生年金', '21,960'], ['深夜手当', '3,700', '雇用保険', '1,169'],
    ['役職手当', '5,000', '所得税', '3,270'], ['特別手当', '8,000', '住民税', '7,800'], ['通勤手当', '9,000', '社宅費', '15,000'], ['総支給額', '233,825', '控除合計', '61,079']],
  net: '172,746',
  truth: { fields: { base: 185000, overtimePay: 23125, lateNightPay: 3700, gross: 233825, health: 11880, pension: 21960, employment: 1169, incomeTax: 3270,
    residentTax: 7800, totalDeductions: 61079, net: 172746 },
  allowances: [{ kind: 'other', amount: 5000 }, { kind: 'commute', amount: 9000 }], others: [{ section: 'pay', amount: 8000 }, { section: 'deduct', amount: 15000 }] }
};
const E = { // コーディネーターが公開版で試したものに近い明細（canvas に 1 行ずつ）
  rows: [['給与明細 2026年11月分', ''], ['基本給', '200,000'], ['残業手当', '15,000'], ['通勤手当', '10,000'], ['総支給額', '225,000'],
    ['健康保険', '10,901'], ['厚生年金', '20,130'], ['雇用保険', '1,125'], ['所得税', '4,770'], ['住民税', '9,000'], ['控除合計', '45,926'], ['差引支給額', '179,074']],
  truth: { fields: { base: 200000, overtimePay: 15000, gross: 225000, health: 10901, pension: 20130, employment: 1125, incomeTax: 4770, residentTax: 9000,
    totalDeductions: 45926, net: 179074 }, allowances: [{ kind: 'commute', amount: 10000 }] }
};

// ---- 描き方
const FONTS = { gothic: '"Yu Gothic","Meiryo",sans-serif', mincho: '"Yu Mincho","MS Mincho",serif', mono: '"MS Gothic","Consolas",monospace', sans: 'sans-serif' };
const baseCss = (font, size) => `*{box-sizing:border-box}body{margin:0;font-family:${font};color:#111;font-size:${size}px}
.sheet{background:#fff;padding:1.6em 1.8em}h1{font-size:1.5em;margin:0 0 .4em;text-align:center;letter-spacing:.3em}
.meta{display:flex;justify-content:space-between;font-size:.9em;margin:.3em 0 .8em}
table{border-collapse:collapse;width:100%;margin:0 0 .8em}td,th{border:1.5px solid #333;padding:.3em .4em;text-align:center}th{background:#eee;font-weight:600}
.list td{text-align:left;border:none;border-bottom:1px solid #999;padding:.35em .5em}.list td.n{text-align:right}.big{font-size:1.2em;font-weight:700}`;
function gridA(width) {
  const t = (title, rows) => `<table><tr><th rowspan="2" style="width:3.4em">${title}</th>${rows.map((r) => `<th>${r[0]}</th>`).join('')}</tr><tr>${rows.map((r) => `<td>${r[1]}</td>`).join('')}</tr></table>`;
  return `<div class="sheet" style="width:${width}px"><h1>給与明細書</h1><div class="meta"><span>2026年11月分</span><span>支給日 2026年12月10日</span></div>
<div class="meta"><span>所属 店舗スタッフ</span><span>氏名 架空 太郎 様</span></div>${t('勤怠', A.t)}${t('支給', A.p)}${t('控除', A.d)}
<table><tr><th>差引支給額</th><td class="big">${A.net}</td></tr></table></div>`;
}
function listB(width) {
  const rows = (a) => a.map((r) => `<tr><td>${r[0]}</td><td class="n">${typeof r[1] === 'number' ? yen(r[1]) + '円' : r[1]}</td></tr>`).join('');
  return `<div class="sheet" style="width:${width}px"><h1>給与明細</h1><div class="meta"><span>2026年11月分</span><span>支給日 2026年12月25日</span></div>
<p class="big">【勤怠】</p><table class="list">${rows(B.t)}</table>
<p class="big">【支給】</p><table class="list">${rows(B.p)}<tr><td><b>${B.pt[0]}</b></td><td class="n"><b>${yen(B.pt[1])}円</b></td></tr></table>
<p class="big">【控除】</p><table class="list">${rows(B.d)}<tr><td><b>${B.dt[0]}</b></td><td class="n"><b>${yen(B.dt[1])}円</b></td></tr></table>
<table class="list"><tr><td class="big">${B.net[0]}</td><td class="n big">${yen(B.net[1])}円</td></tr></table></div>`;
}
function listC(width) {
  return `<div class="sheet" style="width:${width}px"><h1>給与明細</h1><div class="meta"><span>2026年11月分</span><span>アルバイト</span></div>
<table class="list">${C.rows.map((r) => `<tr><td>${r[0]}</td><td class="n">${r[1]}</td></tr>`).join('')}</table></div>`;
}
function twoColD(width) {
  return `<div class="sheet" style="width:${width}px"><h1>給与支給明細書</h1><div class="meta"><span>令和8年11月分</span><span>架空サービス合同会社</span></div>
<table><tr><th colspan="2">支給</th><th colspan="2">控除</th></tr>${D.rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>
<table><tr><th>差引支給額</th><td class="big">${D.net}</td></tr></table></div>`;
}
function listE(width) {
  return `<div class="sheet" style="width:${width}px"><table class="list">${E.rows.map((r) => `<tr><td>${r[0]}</td><td class="n">${r[1]}</td></tr>`).join('')}</table></div>`;
}
// 写真らしさ: 傾き・ぼかし・背景・影・明るさのむら・紙の色
function photo(inner, o) {
  return `<style>body{background:${o.bg || '#fff'};padding:${o.pad || 0}px;overflow:hidden}
.ph{display:inline-block;position:relative;transform:rotate(${o.rot || 0}deg) scale(${o.scale || 1});transform-origin:${o.origin || 'center'};filter:blur(${o.blur || 0}px) contrast(${o.contrast || 1});
box-shadow:${o.bg ? '8px 12px 22px rgba(0,0,0,.55)' : 'none'}}
.ph .sheet{background:${o.paper || '#fff'}}
.ph:after{content:"";position:absolute;inset:0;pointer-events:none;background:${o.light || 'none'}}</style><div class="ph">${inner}</div>`;
}
// canvas に 1 行ずつ描く（名前は左、金額は右寄せ）
function canvasE(font, size, rot) {
  const rows = JSON.stringify(E.rows);
  return `<style>body{margin:0;background:#fff}</style><canvas id="c" width="900" height="${Math.round(size * 1.8 * E.rows.length + 120)}"></canvas><script>
var c=document.getElementById('c'),g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
g.translate(c.width/2,c.height/2);g.rotate(${rot || 0}*Math.PI/180);g.translate(-c.width/2,-c.height/2);
g.fillStyle='#000';g.font='${size}px ${font}';g.textBaseline='top';
${rows}.forEach(function(r,i){var y=60+i*${size * 1.8};g.textAlign='left';g.fillText(r[0],60,y);g.textAlign='right';g.fillText(r[1],840,y);});
</script>`;
}
const page = (css, body) => `<!doctype html><meta charset="utf-8"><style>${css}</style>${body}`;

// ---- 13 枚。set: 'tune'（前処理の調整に使う）/ 'holdout'（調整に使わない。最後にだけ測る）
const IMAGES = [
  { id: 't01-canvas-sans32', set: 'tune', note: 'canvas に sans-serif 32px（公開版で試した例と同じ描き方）', vw: 900, vh: 780, dsf: 1, fmt: 'png',
    html: page('', canvasE(FONTS.sans, 32, 0)), truth: E.truth },
  { id: 't02-grid-gothic', set: 'tune', note: 'ゴシック 16px・格子の表・きれい', vw: 840, vh: 520, dsf: 1, fmt: 'png',
    html: page(baseCss(FONTS.gothic, 16), gridA(820)), truth: A.truth },
  { id: 't03-list-rot2', set: 'tune', note: 'ゴシック 16px・一覧・傾き 2°・ぼかし 0.5px・紙の色', vw: 900, vh: 1220, dsf: 1, fmt: 'png',
    html: page(baseCss(FONTS.gothic, 16), photo(listB(780), { rot: 2, blur: 0.5, paper: '#f3efe4', bg: '#8a8276', pad: 40 })), truth: B.truth },
  { id: 't04-twocol-mincho', set: 'tune', note: '明朝 14px・左右 2 列', vw: 700, vh: 520, dsf: 1, fmt: 'png',
    html: page(baseCss(FONTS.mincho, 14), twoColD(680)), truth: D.truth },
  { id: 't05-mono-lowres', set: 'tune', note: '等幅 13px・低解像度（0.75 倍）', vw: 560, vh: 560, dsf: 0.75, fmt: 'png',
    html: page(baseCss(FONTS.mono, 13), listC(520)), truth: C.truth },
  { id: 't06-phone-list', set: 'tune', note: 'スマホの縦長写真風 1080×1920・暗い背景・傾き −4°・影・JPEG 55', vw: 540, vh: 960, dsf: 2, fmt: 'jpeg', q: 55,
    html: page(baseCss(FONTS.gothic, 9.5), photo(listB(470), { rot: -4, paper: '#efeadf', bg: '#2e2a26', pad: 40, light: 'linear-gradient(160deg,rgba(255,255,255,.15),rgba(0,0,0,.25))' })), truth: B.truth },
  { id: 't07-grid-shadow', set: 'tune', note: 'ゴシック 16px・格子の表・影（明るさのむら）・ぼかし 0.8px', vw: 860, vh: 540, dsf: 1, fmt: 'png',
    html: page(baseCss(FONTS.gothic, 16), photo(gridA(820), { blur: 0.8, pad: 10, light: 'radial-gradient(circle at 15% 85%,rgba(0,0,0,.45),rgba(0,0,0,0) 60%)' })), truth: A.truth },
  { id: 't08-list-jpeg30', set: 'tune', note: 'ゴシック 20px・1 行ずつ・傾き 1°・JPEG 30', vw: 820, vh: 700, dsf: 1, fmt: 'jpeg', q: 30,
    html: page(baseCss(FONTS.gothic, 20), photo(listE(760), { rot: 1, pad: 20 })), truth: E.truth },
  { id: 'h01-canvas-mono28-rot3', set: 'holdout', note: 'canvas に等幅 28px・傾き 3°', vw: 900, vh: 720, dsf: 1, fmt: 'png',
    html: page('', canvasE(FONTS.mono, 28, 3)), truth: E.truth },
  { id: 'h02-list-mincho-rot-5', set: 'holdout', note: '明朝 15px・一覧・傾き −5°・影・紙の色', vw: 960, vh: 1280, dsf: 1, fmt: 'png',
    html: page(baseCss(FONTS.mincho, 15), photo(listB(760), { rot: -5, paper: '#f5f1e6', bg: '#5b544c', pad: 70 })), truth: B.truth },
  { id: 'h03-phone-grid', set: 'holdout', note: 'スマホの縦長写真風 720×1280・格子の表・暗い背景・傾き 3°・JPEG 60', vw: 480, vh: 853, dsf: 1.5, fmt: 'jpeg', q: 60,
    html: page(baseCss(FONTS.gothic, 8), photo(gridA(430), { rot: 3, bg: '#34302b', pad: 25, paper: '#f2eee4' })), truth: A.truth },
  { id: 'h04-twocol-blur', set: 'holdout', note: 'ゴシック 13px・左右 2 列・ぼかし 1px・傾き 2.5°', vw: 720, vh: 560, dsf: 1, fmt: 'png',
    html: page(baseCss(FONTS.gothic, 13), photo(twoColD(640), { rot: 2.5, blur: 1, pad: 30 })), truth: D.truth },
  { id: 'h05-list-uneven-jpeg', set: 'holdout', note: 'sans-serif 18px・一覧・強い明るさのむら・JPEG 45', vw: 640, vh: 720, dsf: 1, fmt: 'jpeg', q: 45,
    html: page(baseCss(FONTS.sans, 18), photo(listC(600), { pad: 10, light: 'linear-gradient(110deg,rgba(0,0,0,.05),rgba(0,0,0,.55))' })), truth: C.truth }
];

if (process.argv[1] && /make_images\.mjs$/.test(process.argv[1])) {
  const pages = Object.fromEntries(IMAGES.map((im) => ['/img/' + im.id, im.html]));
  const server = serve(here, 8741, pages);
  const b = await launch(path.join(os.tmpdir(), 'kyuyo-check-ocr-make'), 9341);
  const truth = {};
  for (const im of IMAGES) {
    await b.send('Emulation.setDeviceMetricsOverride', { width: im.vw, height: im.vh, deviceScaleFactor: im.dsf, mobile: false });
    await b.nav('http://127.0.0.1:8741/img/' + im.id);
    await sleep(400);
    const shot = await b.send('Page.captureScreenshot', im.fmt === 'jpeg' ? { format: 'jpeg', quality: im.q } : { format: 'png' });
    const file = im.id + (im.fmt === 'jpeg' ? '.jpg' : '.png');
    writeFileSync(path.join(imgDir, file), Buffer.from(shot.data, 'base64'));
    truth[im.id] = { file, set: im.set, note: im.note, truth: im.truth };
    console.log(im.set.padEnd(8), file);
  }
  writeFileSync(path.join(here, 'truth.json'), JSON.stringify(truth, null, 1) + '\n');
  b.close(); server.close();
  process.exit(0);
}
