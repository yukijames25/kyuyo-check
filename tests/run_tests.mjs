// node tests/run_tests.mjs — 依存なしの小さなテスト
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as K from '../core/index.js';
import { buildHtml } from '../tools/build.mjs';
import { PARSE_CASES, scoreParse } from './parse_cases.mjs';
import * as IM from '../core/image.js';

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); pass++; } catch (e) { fail++; console.log('NG  ' + name + '\n    ' + e.message); }
}
function eq(a, b, msg) { if (a !== b) throw new Error((msg || '') + ' 期待 ' + JSON.stringify(b) + ' / 実際 ' + JSON.stringify(a)); }

// --- 端数・算式
t('50銭以下切り捨て・50銭超切り上げ（日本年金機構の例 12,345.50→12,345、12,345.51→12,346）', () => {
  eq(K.roundHalfDown(1234550, 100), 12345);
  eq(K.roundHalfDown(1234551, 100), 12346);
});
t('源泉所得税: 国税庁の計算例（775,200円・扶養等3人 → 59,470円）', () => eq(K.withholdingTax(775200, 3).tax, 59470));
t('源泉所得税: 控除が上回るときは 0 円', () => eq(K.withholdingTax(99470, 0).tax, 0));

// --- 最低賃金データ
t('最低賃金: 47 都道府県すべてにある', () => eq(K.PREFECTURES.filter((p) => K.MINIMUM_WAGES[p] && K.MINIMUM_WAGES[p].length === 2).length, 47));
t('最低賃金: 引上げ額の分布が厚労省の答申まとめと一致（54〜65円、都道府県数）', () => {
  const dist = {};
  for (const p of K.PREFECTURES) { const d = K.MINIMUM_WAGES[p][1].amount - K.MINIMUM_WAGES[p][0].amount; dist[d] = (dist[d] || 0) + 1; }
  const want = { 65: 1, 64: 1, 63: 2, 62: 2, 61: 4, 60: 4, 59: 5, 58: 4, 57: 7, 56: 11, 55: 3, 54: 3 };
  eq(JSON.stringify(dist, Object.keys(dist).sort()), JSON.stringify(want, Object.keys(want).sort()));
});
t('最低賃金: 最高 1,280円（東京）・最低 1,085円（宮崎）', () => {
  const a = K.PREFECTURES.map((p) => K.MINIMUM_WAGES[p][1].amount);
  eq(Math.max.apply(null, a), 1280); eq(Math.min.apply(null, a), 1085);
});
t('最低賃金: 発効日の前日は前の額、当日から新しい額', () => {
  eq(K.minimumWageAt('福岡県', '2026-10-03').amount, 1057);
  eq(K.minimumWageAt('福岡', '2026-10-04').amount, 1114);
  eq(K.minimumWageAt('東京都', '2026-09-30').amount, 1226);
});
t('最低賃金: 発効予定（岩手 2026-12-01）は scheduled', () => {
  eq(K.minimumWageAt('岩手', '2026-11-30').amount, 1031);
  eq(K.minimumWageAt('岩手', '2026-12-01').scheduled, true);
});
t('最低賃金: 熊本 2026-01-01 より前はデータなし', () => eq(K.minimumWageAt('熊本', '2025-12-31'), null));

// --- 料率データ
t('協会けんぽ: 大阪 令和8年度 10.13%、令和7年度 10.24%', () => {
  eq(K.healthRate('大阪府', '2026-03').health, 1013); eq(K.healthRate('大阪', '2026-02').health, 1024);
});
t('雇用保険: 2026-03-31 は 5.5/1,000、2026-04-01 から 5/1,000', () => {
  eq(K.employmentRateAt('2026-03-31').worker.general, 55); eq(K.employmentRateAt('2026-04-01').worker.general, 50);
});
t('厚生年金: 上限 650,000円・下限 88,000円', () => {
  eq(K.pensionPremium(1000000).amount, 59475); eq(K.pensionPremium(58000).amount, 8052);
});
t('標準報酬月額の見当: 258,000円 → 260,000円（第20級）', () => eq(K.standardFromPay(258000).standard, 260000));

// --- どの出典にも URL・確認日・状態がある
t('データの出典に url・checked・status がある', () => {
  const items = [K.MINIMUM_WAGE_SOURCE, K.MINIMUM_WAGE_METHOD, K.MINIMUM_WAGE_EXCLUDED, K.PREMIUM_RATES, K.PREMIUM_BASE_EXCLUDED,
    K.EMPLOYMENT_METHOD, K.CHILD_SUPPORT, K.CARE_AGE, K.HALF_AND_ROUNDING, K.HEALTH_GRADES, K.STANDARD_DECIDED, K.PENSION, K.WITHHOLDING, K.COMMUTE_LIMIT]
    .concat(K.EMPLOYMENT_RATES, K.HEALTH_RATES);
  for (const it of items) {
    if (!/^https:\/\//.test(it.url) || !/^\d{4}-\d{2}-\d{2}$/.test(it.checked) || ['primary', 'partial', 'unconfirmed'].indexOf(it.status) < 0) throw new Error(it.name);
  }
});

// --- 割増
t('残業: ちょうど 60 時間は全部 1.25 倍', () => {
  const r = K.checkOvertime({ wageType: 'hourly', hourlyWage: 1000, hours: { overtime: 60 }, pay: { overtime: 75000 } });
  eq(r.status, 'ok'); eq(r.expected, 75000);
});
t('残業: 61 時間目から 1.5 倍', () => eq(K.checkOvertime({ wageType: 'hourly', hourlyWage: 1000, hours: { overtime: 61 }, pay: { overtime: 76250 } }).status, 'diff'));
t('残業: 固定残業代があると「差あり」と断定しない', () => {
  const r = K.checkOvertime({ wageType: 'monthly', monthlyWage: 200000, monthlyAvgHours: 160, hours: { overtime: 10 },
    allowances: [{ amount: 30000, kind: 'fixedOvertime' }] });
  eq(r.status, 'confirm');
});
t('休日: 1.25 倍で計算した額なら、所定休日の可能性を書く', () => {
  const r = K.checkHoliday({ wageType: 'hourly', hourlyWage: 1200, hours: { holiday: 8 }, pay: { holiday: 12000 } });
  eq(r.status, 'diff'); if (r.message.indexOf('所定休日') < 0) throw new Error(r.message);
});
t('手当の時間があるのに手当の額がないときは 要確認', () => eq(K.checkLateNight({ wageType: 'hourly', hourlyWage: 1200, hours: { lateNight: 4 } }).status, 'confirm'));

// --- 社会保険・税の慎重さ
t('所得税は近似なので、合わなくても 差あり にしない', () => {
  const r = K.checkIncomeTax({ payDate: '2026-06-25', pay: { base: 300000 }, deductions: { incomeTax: 50000 }, dependents: 0 });
  eq(r.status, 'confirm'); eq(r.approximate, true);
});
t('乙欄は見ない', () => eq(K.checkIncomeTax({ payDate: '2026-06-25', pay: { base: 300000 }, deductions: { incomeTax: 9000 }, taxColumn: 'otsu' }).status, 'skip'));
t('健康保険組合は見ない（要確認を出さず skip）', () => eq(K.checkHealthInsurance({ insurer: 'kumiai', deductions: { health: 10000 } }).status, 'skip'));
t('標準報酬月額が明細にあるのに合わない → 差あり、古い年度の料率なら書く', () => {
  const r = K.checkHealthInsurance({ prefecture: '大阪', payDate: '2026-06-25', age: 30, standardMonthly: 300000, pay: { base: 300000 },
    deductions: { health: 15360, childSupport: 345 } });
  eq(r.status, 'diff'); if (r.message.indexOf('令和7年度') < 0) throw new Error(r.message);
});
t('等級表にない標準報酬月額は、そう伝える', () => {
  const r = K.checkHealthInsurance({ prefecture: '東京', payDate: '2026-06-25', standardMonthly: 255000, deductions: { health: 12000 } });
  if (r.message.indexOf('等級表にない') < 0) throw new Error(r.message);
});
t('雇用保険: 4月支給で前年度の率なら 要確認（切り替えの時期が未確認のため）', () => {
  const r = K.checkEmploymentInsurance({ payDate: '2026-04-25', pay: { base: 200000 }, deductions: { employment: 1100 } });
  eq(r.status, 'confirm');
});
t('全角の数字も読む', () => eq(K.num('１２，３４５円'), 12345));

// --- 結果の文に断定の言葉を使わない
t('結果の文に「違法」「未払い」を使わない', () => {
  const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
  for (const c of cases) {
    const r = K.checkPayslip(c.input);
    for (const ch of r.checks) if (/違法|未払い|違反/.test(ch.message)) throw new Error(ch.id + ': ' + ch.message);
  }
});

// --- HTML
t('index.html が core から作った最新のもの', () => eq(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), buildHtml()));
t('index.html は通信しない（CSP default-src none、fetch・XHR・外部読み込み・保存なし）', () => {
  const h = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  if (h.indexOf("default-src 'none'") < 0) throw new Error('CSP がない');
  if (/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|document\.cookie|<script[^>]+src=|<link[^>]+href=/.test(h)) throw new Error('通信か保存のコードがある');
});
t('bundle をそのまま Node で動かしても同じ結果', () => {
  const h = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const code = h.match(/<script>\n([\s\S]*?)<\/script>/)[1];
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(code + ';this.R = KyuyoCheck.withholdingTax(775200, 3).tax', ctx);
  eq(ctx.R, 59470);
});

// --- 互換: 前からある export は、名前も形もそのまま（worthit などが core を取り込んでいるため）
t('前からある export がすべて残っている', () => {
  const names = 'DATA_CHECKED PREFECTURES MINIMUM_WAGE_SOURCE MINIMUM_WAGES MINIMUM_WAGE_METHOD MINIMUM_WAGE_EXCLUDED PREMIUM_RATES PREMIUM_BASE_EXCLUDED EMPLOYMENT_RATES EMPLOYMENT_METHOD HEALTH_RATES CHILD_SUPPORT CARE_AGE HALF_AND_ROUNDING HEALTH_GRADES STANDARD_DECIDED PENSION WITHHOLDING COMMUTE_LIMIT roundHalfDown yen num isDate monthOf addMonths prevDay normalizePrefecture src normalizePayslip minimumWageAt minimumWagePeriods checkMinimumWage premiumBaseHourly checkOvertime checkLateNight checkHoliday standardFromPay healthRateSet healthRate healthPremium checkHealthInsurance pensionPremium checkPension employmentRateAt employmentPremium checkEmploymentInsurance withholdingTax checkIncomeTax checkTotals DISCLAIMER checkPayslip'.split(' ');
  const missing = names.filter((n) => !(n in K));
  if (missing.length) throw new Error(missing.join(', '));
});
t('core のファイルどうしで、トップレベルの名前がぶつからない（index.html では 1 つのスコープにまとめるため）', () => {
  const seen = {};
  for (const f of ['data', 'util', 'checks', 'parse', 'image']) {
    const src = readFileSync(new URL('../core/' + f + '.js', import.meta.url), 'utf8');
    for (const m of src.matchAll(/^(?:export\s+)?(?:const|let|var|function)\s+([A-Za-z0-9_$]+)/gm)) {
      if (seen[m[1]]) throw new Error(m[1] + ' が ' + seen[m[1]] + ' と ' + f + ' の両方にある');
      seen[m[1]] = f;
    }
  }
});

// --- 明細の文字の読み取り（core/parse.js）
t('読み取り: 架空の明細 16 パターンの正解とすべて一致（tests/parse_eval.mjs と同じ採点）', () => {
  for (const c of PARSE_CASES) {
    const s = scoreParse(c, K.parsePayslipText(c.lines ? { lines: c.lines } : c.text));
    if (s.correct !== s.total || s.extras.length || s.consistencyOk !== c.consistent || s.detected === false) throw new Error(c.id + ' ' + s.correct + '/' + s.total + ' ' + s.extras.join(','));
  }
});
t('読み取り: 合わない欄が 1 つに絞れるとき、その欄に印と直す値の案を付ける', () => {
  const p = K.parsePayslipText('総支給額 177,625\n健康保険 9,117\n控除合計 9,117\n差引支給額 148,988\n基本給 177,625');
  eq(p.fields.net.flags.includes('suspect'), true); eq(p.fields.net.suggestion, 168508);
});
t('読み取り: 全角・O と l の取り違え・¥・円を読む', () => {
  const p = K.parsePayslipText('基本給 ￥l5O,OOO円\n所得税 １，９６０円');
  eq(p.fields.base.value, 150000); eq(p.fields.incomeTax.value, 1960);
  if (!p.fields.base.flags.includes('ocr-fix') || p.fields.base.confidence >= 1) throw new Error('直した印と確信度の低下がない');
});
t('読み取り: どの行から取ったかを返す', () => {
  const p = K.parsePayslipText('給与明細\n雇用保険\n888');
  eq(p.fields.employment.value, 888); eq(p.fields.employment.line, 2); eq(p.fields.employment.raw, '888');
});
t('読み取り → checkPayslip の入力（所定内の時間は 労働時間 − 残業 − 休日）', () => {
  const p = K.payslipFromParsed(K.parsePayslipText('労働時間 130:00\n残業時間 10:00\n時給 1,250\n通勤手当 6,000'));
  eq(p.hours.regular, 120); eq(p.hourlyWage, 1250); eq(p.wageType, 'hourly'); eq(p.allowances[0].kind, 'commute');
  eq(K.checkPayslip(p).checks.length > 0, true);
});
t('index.html: OCR は vendor/tesseract/ の中だけを読み、外に出ない設定', () => {
  const h = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const csp = h.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  if (/https?:|\*/.test(csp)) throw new Error('CSP に外のホストがある: ' + csp);
  for (const d of ["default-src 'none'", "connect-src 'self'", 'worker-src blob:', "form-action 'none'"]) if (csp.indexOf(d) < 0) throw new Error('CSP に ' + d + ' がない');
  for (const s of ["OCR_BASE = 'vendor/tesseract/'", "workerPath: abs('worker.min.js')", "corePath: abs('core')", "langPath: abs('lang')", "cacheMethod: 'none'", 'workerBlobURL: true', 'worker.terminate()']) {
    if (h.indexOf(s) < 0) throw new Error(s + ' がない');
  }
  // 外の URL は、出典（core/data.js にあるもの）と、このリポジトリ・公開ページだけ（どれもリンクとして表示するだけで、読み込まない）
  const data = readFileSync(new URL('../core/data.js', import.meta.url), 'utf8');
  const urls = (h.match(/https?:\/\/[^\s"'<>）)]+/g) || []).filter((u) => data.indexOf(u) < 0 && !/^https:\/\/(yukijames25\.github\.io\/kyuyo-check\/|github\.com\/yukijames25)/.test(u));
  if (urls.length) throw new Error('外の URL: ' + urls.slice(0, 3).join(' '));
});
t('vendor/tesseract/ に必要なファイルとライセンス・出典がある', () => {
  for (const f of ['tesseract.min.js', 'worker.min.js', 'core/tesseract-core-simd-lstm.wasm.js', 'core/tesseract-core-lstm.wasm.js', 'lang/jpn.traineddata',
    'LICENSE-tesseract.js.md', 'core/LICENSE-tesseract.js-core', 'NOTICE.md']) readFileSync(new URL('../vendor/tesseract/' + f, import.meta.url));
});

// --- 写真の前処理（core/image.js。DOM なしで動く）
// 架空の「文字」（24px の黒い四角）を行に並べ、deg 度傾けた RGBA 画像を作る。shadow なら左半分を暗くする（影）
function synth(deg, shadow) {
  const w = 900; const h = 700; const a = deg * Math.PI / 180;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const rx = x - w / 2; const ry = y - h / 2;
    const ox = Math.cos(a) * rx + Math.sin(a) * ry + w / 2; const oy = -Math.sin(a) * rx + Math.cos(a) * ry + h / 2;
    const dark = shadow && x < w / 2;
    let v = dark ? 120 : 235;
    const row = Math.floor((oy - 150) / 50); const col = Math.floor((ox - 150) / 30);
    const cy = (oy - 150) % 50; const cx = (ox - 150) % 30;
    // 「口」に横棒 1 本の形（塗りつぶしの四角だと、文字ではなく塊とみなされるため）
    if (row >= 0 && row < 8 && col >= 0 && col < 20 && cy < 24 && cx < 20 && (cy < 3 || cy >= 21 || cx < 3 || cx >= 17 || (cy >= 11 && cy < 14))) v = dark ? 40 : 60;
    const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
  }
  return { px, w, h };
}
t('前処理: 傾き 3° を見つけ、文字の高さを測り、文字が 36px くらいになるよう拡大する', () => {
  const s = synth(3, false);
  const r = IM.preprocessForOcr(s.px, s.w, s.h);
  if (Math.abs(r.info.skew - 3) > 0.3) throw new Error('傾き ' + r.info.skew);
  if (Math.abs(r.info.textHeight - 24) > 4) throw new Error('文字の高さ ' + r.info.textHeight);
  if (Math.abs(r.info.scale - 36 / r.info.textHeight) > 0.05) throw new Error('倍率 ' + r.info.scale);
  eq(r.data.length, r.width * r.height);
  if (!r.data.every((v) => v === 0 || v === 255)) throw new Error('二値になっていない');
});
t('前処理: 傾き −5° と影（照明のむら）があっても、影の中の文字を残す', () => {
  const s = synth(-5, true);
  const r = IM.preprocessForOcr(s.px, s.w, s.h);
  if (Math.abs(r.info.skew + 5) > 0.3) throw new Error('傾き ' + r.info.skew);
  let leftInk = 0; let ink = 0;
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) if (r.data[y * r.width + x] === 0) { ink++; if (x < r.width / 2) leftInk++; }
  if (leftInk < ink * 0.3) throw new Error('影の側の文字が消えた ' + leftInk + '/' + ink);
  if (ink > r.data.length * 0.5) throw new Error('黒が多すぎる（影がつぶれた）');
});
t('前処理: 大津法のしきい値と、罫線の検出', () => {
  const g = new Uint8ClampedArray(200).map((_, i) => (i < 100 ? 30 : 220));
  const th = IM.otsuThreshold(g); if (th < 30 || th >= 220) throw new Error('しきい値 ' + th);
  const w = 400; const h = 100; const b = new Uint8ClampedArray(w * h).fill(255);
  for (let x = 0; x < w; x++) b[50 * w + x] = 0;
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) b[y * w + x] = 0;
  const mask = IM.removeRuleLines(b, w, h, 20);
  eq(mask[50 * w + 200], 1); eq(mask[20 * w + 20], 0);
});
t('読み取り: 取り違えやすい字（年→午、険→除、税→悦）と C→0 を直す', () => {
  const p = K.parsePayslipText('厚生午金 2C.130\n雇用保除 1,125\n所得悦 4,770');
  eq(p.fields.pension.value, 20130); eq(p.fields.employment.value, 1125); eq(p.fields.incomeTax.value, 4770);
});
t('読み取り: 桁区切りのあとの余分な桁（225,0000）は 225,000 と読み、足し算で確かめる', () => {
  const p = K.parsePayslipText('基本給 200,000\n通勤手当 25,000\n総支給額 225,0000');
  eq(p.fields.gross.value, 225000); if (!p.fields.gross.flags.includes('verified')) throw new Error(p.fields.gross.flags.join(','));
});
t('読み取り: 足し算が合う別の読みが 1 つに決まるときだけ使う（1,5625 → 15,625）', () => {
  const p = K.parsePayslipText('基本給 150,000\n通勤手当 1,5625\n総支給額 165,625');
  eq(p.allowances[0].amount, 15625); if (!p.allowances[0].flags.includes('corrected')) throw new Error('印がない');
});
t('読み取り: 項目名と値のあいだの「ー」を負の記号と読まない', () => {
  eq(K.parsePayslipText('住民税 ーー 12300円').fields.residentTax.value, 12300);
});

console.log('\n' + pass + ' 件 OK / ' + fail + ' 件 NG');
process.exit(fail ? 1 : 0);
