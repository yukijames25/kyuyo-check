// kyuyo-check のテスト。依存なし。 node tests/run_tests.mjs
//
// 1. 正解表その1（tests/golden.json）: 公式の計算例と、手で計算した例
// 2. 正解表その2（tests/answer_key.json）: 架空の会社の台帳 3か月ぶん。仕込んだ誤りの検出と、正しい行への誤報
// 3. 列の見出しの自動判定、金額と日付の読み取り
// 4. 生成物（dist / gas）が src/core と同じ結果を出すこと、ES5 の構文だけで書かれていること
// 5. Apps Script 版が、元のシートに書き込まないこと（偽の SpreadsheetApp で確かめる）
// 6. コマンドライン版、型定義
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as core from '../src/core/index.js';
import { buildBundle, buildGas } from '../tools/build.mjs';
import { parseCsv, decodeCsv } from '../cli.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
let pass = 0, fail = 0;
const failures = [];
function ok(cond, name, detail) {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); }
}
function eq(actual, expected, name) { ok(actual === expected, name, `期待 ${JSON.stringify(expected)}、実際 ${JSON.stringify(actual)}`); }

// ---------- 1. 正解表その1
const golden = JSON.parse(fs.readFileSync(path.join(here, 'golden.json'), 'utf8'));
for (const g of golden.rounding) eq(core.round50(g.num, g.den), g.expect, `端数 ${g.id}`);
for (const g of golden.tax) eq(core.withholdingTax(g.a, g.dependents).tax, g.expect, `所得税 ${g.id}`);
for (const g of golden.deductions) {
  const r = core.expectedDeductions(g.input, g.ctx);
  ok(r.ok, `控除 ${g.id} が計算できる`, r.errors.join(' / '));
  for (const [k, v] of Object.entries(g.expect)) eq(r.items[k].value, v, `控除 ${g.id} ${k}`);
  for (const it of Object.values(r.items)) if (it.applies === true) ok(it.rule && (it.source || it.rule.includes('指定')), `控除 ${g.id} ${it.key} に規則と出典がある`);
}
for (const g of golden.care) eq(core.careApplies(g.birth, g.premium[0] * 12 + g.premium[1] - 1), g.expect, `介護 ${g.id}`);
for (const g of golden.rates) {
  const a = core.expectedDeductions({ standardMonthly: 1000000 * 0 + 200000, gross: 200000, birth: '2000/1/1' }, { year: 2026, month: 4, pref: g.pref });
  eq(a.items.health.rate, g.health, `料率 ${g.id} 健康保険`);
  const b = core.expectedDeductions({ standardMonthly: 200000, gross: 200000, birth: '1980/1/1' }, { year: 2026, month: 5, pref: g.pref });
  eq(b.items.health.rate + b.items.care.rate, g.withCare, `料率 ${g.id} 介護込み`);
  eq(b.items.health.rate + b.items.childSupport.rate, g.withSupport, `料率 ${g.id} 支援金込み`);
  eq(b.items.health.rate + b.items.care.rate + b.items.childSupport.rate, g.withBoth, `料率 ${g.id} 両方込み`);
}
const goldenCount = golden.rounding.length + golden.tax.length + golden.deductions.length + golden.care.length + golden.rates.length;

// 規則の表そのものの健全さ
{
  const prefs = core.prefList();
  eq(prefs.length, 47, '都道府県は 47');
  for (const p of prefs) {
    for (const m of [3, 4]) {
      const r = core.expectedDeductions({ standardMonthly: 300000, gross: 300000, birth: '1996/1/1' }, { year: 2026, month: m, pref: p });
      ok(r.items.health.rate >= 900 && r.items.health.rate <= 1100, `${p} ${m}月の料率が 9〜11%`, String(r.items.health.rate));
    }
  }
  for (const s of core.listSources()) {
    ok(/^https:\/\//.test(s.source), `出典が URL: ${s.name}`);
    ok(s.effectiveFrom && s.checked && (s.status === 'primary' || s.status === 'partial'), `適用日・確認日・区分がある: ${s.name}`);
  }
  // 対象外の年月は、黙って古い料率を使わない
  const out = core.expectedDeductions({ standardMonthly: 300000, gross: 300000 }, { year: 2028, month: 4, pref: '大阪' });
  eq(out.items.health.applies, null, '対象外の年は健康保険を検算しない');
  eq(out.items.incomeTax.applies, null, '対象外の年は所得税を検算しない');
  ok(!core.expectedDeductions({ gross: 1 }, { year: 2026, month: 4, pref: '大坂' }).ok, '知らない都道府県はエラー');
}

// ---------- 2. 正解表その2（架空の会社）
const key = JSON.parse(fs.readFileSync(path.join(here, 'answer_key.json'), 'utf8'));
const measure = { planted: 0, detected: 0, exactCause: 0, cleanRows: 0, falseAlarmRows: 0, extraOnPlanted: 0, expectedWarn: 0, expectedWarnHit: 0, rows: 0, missed: [], falseAlarms: [] };
const sheetResults = {};
for (const [file, info] of Object.entries(key.files)) {
  const table = parseCsv(decodeCsv(fs.readFileSync(path.join(root, 'examples', file))));
  const res = core.checkSheet(table, { year: key.year, month: info.month, pref: key.pref, timing: key.timing });
  sheetResults[file] = { table, res, month: info.month };
  ok(res.ok, `${file} を検算できる`, res.errors.join(' / '));
  eq(res.summary.rows, 15, `${file} は 15人`);
  eq(res.columns.unknown.length, 0, `${file} に分からない列がない`);
  for (const row of info.rows) {
    measure.rows++;
    const fs_ = res.findings.filter(f => f.row === row.row);
    const loud = fs_.filter(f => f.severity !== 'INFO');
    if (row.planted) {
      measure.planted++;
      const hit = loud.filter(f => row.planted.item.includes(f.item));
      const cause = hit.filter(f => row.planted.codes.includes(f.code));
      if (hit.length) measure.detected++; else measure.missed.push(`${file} ${row.name} ${row.planted.id}`);
      if (cause.length) measure.exactCause++;
      ok(hit.length > 0, `検出 ${row.planted.id}（${file} ${row.name}）`, row.planted.what);
      ok(cause.length > 0, `原因まで当てる ${row.planted.id}`, '出たコード: ' + loud.map(f => f.code).join(','));
      ok(cause.every(f => f.severity === row.planted.severity), `判定の強さ ${row.planted.id} は ${row.planted.severity}`);
      const extra = loud.filter(f => !row.planted.item.includes(f.item));
      if (extra.length) { measure.extraOnPlanted += extra.length; measure.falseAlarms.push(`${file} ${row.name}: ${extra.map(f => f.code).join(',')}`); }
      ok(extra.length === 0, `誤りを仕込んだ行に余計な指摘がない ${row.planted.id}`, extra.map(f => f.item + ':' + f.code).join(','));
      for (const f of hit) ok(f.reason.length > 20 && f.rule, `理由と規則が付く ${row.planted.id}`);
    } else if (row.expectedWarn) {
      measure.expectedWarn++;
      const hit = loud.filter(f => f.code === row.expectedWarn && f.severity === 'WARN');
      if (hit.length === 1 && loud.length === 1) measure.expectedWarnHit++;
      ok(hit.length === 1 && loud.length === 1, `出るべき WARN（${row.expectedWarn}）だけが出る: ${file} ${row.name}`, loud.map(f => f.code).join(','));
    } else {
      measure.cleanRows++;
      if (loud.length) { measure.falseAlarmRows++; measure.falseAlarms.push(`${file} ${row.name}: ${loud.map(f => f.code).join(',')}`); }
      ok(loud.length === 0, `正しい行に誤報がない: ${file} ${row.name}`, loud.map(f => f.item + ':' + f.code).join(','));
    }
  }
}
eq(measure.planted, 14, '仕込んだ誤りは 14件');

// 元の表を書き換えていないこと
{
  const file = 'payroll_2026-04.csv';
  const table = parseCsv(decodeCsv(fs.readFileSync(path.join(root, 'examples', file))));
  const before = JSON.stringify(table);
  core.checkSheet(table, { year: 2026, month: 4, pref: '大阪' });
  eq(JSON.stringify(table), before, 'checkSheet は渡された表を書き換えない');
}

// 設定をまちがえたとき（都道府県・控除する月）にも、原因の見当が出る
{
  const { table } = sheetResults['payroll_2026-04.csv'];
  const tokyo = core.checkSheet(table, { year: 2026, month: 4, pref: '東京' });
  ok(tokyo.findings.some(f => f.code === 'WRONG_PREF' && /大阪/.test(f.reason)), '都道府県をまちがえると「大阪の料率と一致」と出る');
  const same = core.checkSheet(table, { year: 2026, month: 4, pref: '大阪', timing: 'same' });
  ok(same.findings.some(f => f.code === 'SUPPORT_MISSING'), '当月控除として見ると、支援金がないと出る');
}

// ---------- 3. 列の判定と読み取り
{
  // 見出しが自己流の台帳: 分からない列（食事補助）が原因で合計が合わないときは、ERROR でなく WARN で列の指定を案内する
  const t = [['社員名', '標準報酬', '基本給', '食事補助', '交通費', '支給合計', '健保', '厚年', '雇保', '源泉税', '控除計', '振込額'],
    ['A', 300000, 289000, 3000, 8000, 300000, 15360, 27450, 1650, 6040, 50500, 249500]];
  const r1 = core.checkSheet(t, { year: 2026, month: 3, pref: '大阪' });
  ok(r1.findings.some(f => f.code === 'GROSS_UNKNOWN_COLUMN' && f.severity === 'WARN' && /--map 支給=食事補助/.test(f.reason)), '分からない列が原因の合計ちがいは WARN で --map を案内', JSON.stringify(r1.findings.map(f => f.code)));
  ok(!r1.findings.some(f => f.severity === 'ERROR'), 'そのとき ERROR は出さない', JSON.stringify(r1.findings.map(f => f.code + f.severity)));
  const r2 = core.checkSheet(t, { year: 2026, month: 3, pref: '大阪', columns: { 支給: '食事補助' } });
  eq(r2.findings.filter(f => f.code !== 'NO_BIRTH').length, 0, '--map 支給=食事補助 で指摘が消える（残るのは生年月日がないという INFO だけ）');
}
{
  const d = core.detectColumns(['No', '社員名', '誕生日', '扶養親族等の数', '健保標準報酬', '基本給', '時間外手当', '休日出勤手当', '非課税通勤費', '支給合計',
    '健保', '介護保険料', '厚年', '雇保', '源泉所得税', '市県民税', '財形貯蓄', '控除計', '差引支給', '出勤日数', '備考', 'なぞの列']);
  eq(d.fields.name, 1, '社員名 → 氏名');
  eq(d.fields.birth, 2, '誕生日 → 生年月日');
  eq(d.fields.dependents, 3, '扶養親族等の数 → 扶養人数');
  eq(d.fields.standard, 4, '健保標準報酬 → 標準報酬月額');
  eq(JSON.stringify(d.fields.earnings), '[5,6,7]', '基本給・時間外手当・休日出勤手当 → 支給');
  eq(d.fields.commute, 8, '非課税通勤費 → 通勤手当（非課税）');
  eq(d.fields.gross, 9, '支給合計 → 総支給額');
  eq(d.fields.health, 10, '健保 → 健康保険');
  eq(d.fields.care, 11, '介護保険料 → 介護保険');
  eq(d.fields.pension, 12, '厚年 → 厚生年金');
  eq(d.fields.employment, 13, '雇保 → 雇用保険');
  eq(d.fields.incomeTax, 14, '源泉所得税 → 所得税');
  eq(d.fields.residentTax, 15, '市県民税 → 住民税');
  eq(JSON.stringify(d.fields.otherDeductions), '[16]', '財形貯蓄 → その他の控除');
  eq(d.fields.totalDeductions, 17, '控除計 → 控除合計');
  eq(d.fields.net, 18, '差引支給 → 差引支給額');
  eq(JSON.stringify(d.unknown), '["なぞの列"]', '分からない列は unknown に出す');
  const o = core.detectColumns(['氏名', '皆勤賞', '健保料A'], { 支給: '皆勤賞', health: '健保料A' });
  eq(JSON.stringify(o.fields.earnings), '[1]', '--map 支給=皆勤賞');
  eq(o.fields.health, 2, '--map health=健保料A');
  ok(core.detectColumns(['氏名'], { 健康保険: 'ない列' }).errors.length === 1, '--map の見出しが表になければエラー');

  eq(core.parseAmount('２５０,０００').value, 250000, '全角の金額を読む');
  eq(core.parseAmount('２５０,０００').fullWidth, true, '全角と分かる');
  eq(core.parseAmount('12,345円').value, 12345, '「円」付きを読む');
  eq(core.parseAmount('¥1,200').value, 1200, '¥ 付きを読む');
  eq(core.parseAmount('').value, 0, '空欄は 0');
  eq(core.parseAmount('十万').value, null, '読めないものは null');
  eq(core.parseAmount('▲500').value, -500, '▲ はマイナス');
  eq(JSON.stringify(core.parseDate('S61.4.1')), '{"y":1986,"m":4,"d":1}', 'S61.4.1');
  eq(JSON.stringify(core.parseDate('令和元年5月1日')), '{"y":2019,"m":5,"d":1}', '令和元年');
  eq(JSON.stringify(core.parseDate(new Date(1986, 3, 1))), '{"y":1986,"m":4,"d":1}', 'Date');
  eq(JSON.stringify(core.parseDate(31503)), '{"y":1986,"m":4,"d":1}', 'Excel の連番 31503 = 1986/4/1');
  eq(core.parseDate('きのう'), null, '読めない日付は null');

  // 1行だけの検算（worthit のように、明細1枚を渡す使い方）
  const one = core.checkRow({ name: '例', birth: '1996/1/20', dependents: 0, standardMonthly: 300000, gross: 300000,
    health: 15195, pension: 27450, employment: 1500, incomeTax: 6340, totalDeductions: 50485, net: 249515 }, { year: 2026, month: 4, pref: '大阪' });
  eq(one.findings.length, 0, '正しい明細1枚に指摘なし');
  const bad = core.checkRow({ standardMonthly: '３０００００', gross: 300000, health: 15360, pension: 27450, employment: 'せん', incomeTax: 6340 }, { year: 2026, month: 4, pref: '大阪' });
  ok(bad.findings.some(f => f.code === 'FULLWIDTH'), '全角を WARN');
  ok(bad.findings.some(f => f.code === 'UNREADABLE' && f.severity === 'ERROR'), '読めないセルを ERROR');
  ok(bad.findings.some(f => f.code === 'OLD_RATE'), '古い料率を当てる');
  ok(bad.findings.some(f => f.code === 'NO_BIRTH' && f.severity === 'INFO'), '生年月日がなければ INFO');
  const noStd = core.checkRow({ gross: 300000, health: 15195, pension: 27450, standardMonthly: '' }, { year: 2026, month: 4, pref: '大阪' });
  ok(noStd.findings.some(f => f.code === 'NO_STANDARD' && f.severity === 'WARN'), '標準報酬月額が空で保険料があれば WARN');
  const badStd = core.checkRow({ gross: 300000, health: 15195, pension: 27450, standardMonthly: 295000 }, { year: 2026, month: 4, pref: '大阪' });
  ok(badStd.findings.some(f => f.code === 'BAD_STANDARD'), '等級表にない標準報酬月額');
  const otsu = core.checkRow({ gross: 100000, incomeTax: 3600, taxCategory: '乙' }, { year: 2026, month: 4, pref: '大阪' });
  ok(otsu.findings.every(f => f.severity === 'INFO'), '乙欄は検算せず INFO だけ');
  // 所得税の指摘は、規則が部分確認なので ERROR にならない
  const taxBad = core.checkRow({ gross: 300000, standardMonthly: 300000, birth: '1996/1/20', health: 15195, pension: 27450, employment: 1500, incomeTax: 20000 }, { year: 2026, month: 4, pref: '大阪' });
  ok(taxBad.findings.some(f => f.item === '所得税' && f.severity === 'WARN') && !taxBad.findings.some(f => f.item === '所得税' && f.severity === 'ERROR'), '所得税は WARN まで');
  // 税額表を使った場合の小さな差は INFO
  const taxNear = core.checkRow({ gross: 300000, standardMonthly: 300000, birth: '1996/1/20', health: 15195, pension: 27450, employment: 1500, incomeTax: 6420 }, { year: 2026, month: 4, pref: '大阪' });
  ok(taxNear.findings.length === 1 && taxNear.findings[0].code === 'TAX_TABLE_RANGE' && taxNear.findings[0].severity === 'INFO', '税額表との差の範囲は INFO');
  // 4月の雇用保険は、前年度の率でも INFO
  const apr = core.checkRow({ gross: 300000, employment: 1650 }, { year: 2026, month: 4, pref: '大阪' });
  ok(apr.findings.length === 1 && apr.findings[0].code === 'EMP_TRANSITION' && apr.findings[0].severity === 'INFO', '4月の雇用保険の旧率は INFO');
  // 健康保険組合の料率の指定
  const kumiai = core.checkRow({ gross: 300000, standardMonthly: 300000, birth: '1996/1/20', health: 14250 }, { year: 2026, month: 4, healthRate: 9.5 });
  eq(kumiai.findings.length, 0, '健康保険組合の料率 9.5% を指定できる');
  // 介護保険の列がなく、健康保険にまとめている台帳
  const merged = core.checkRow({ gross: 420000, standardMonthly: 410000, birth: '1980/11/3', health: 24087, pension: 37515 }, { year: 2026, month: 4, pref: '大阪' });
  eq(merged.findings.filter(f => f.severity !== 'INFO').length, 0, '介護保険を健康保険にまとめた額（24,087円）を正しいと認める');
}

// ---------- 4. 生成物
{
  const bundle = buildBundle();
  const gas = buildGas();
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  eq(read('dist/kyuyo-check.es5.js'), bundle, 'dist/kyuyo-check.es5.js は src/core から作った最新のもの');
  eq(read('gas/Code.gs'), gas, 'gas/Code.gs は src から作った最新のもの');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(bundle + '\nthis.KyuyoCheck = KyuyoCheck;', sandbox);
  for (const [file, { table, res, month }] of Object.entries(sheetResults)) {
    const r2 = sandbox.KyuyoCheck.checkSheet(table, { year: 2026, month, pref: '大阪', timing: 'next' });
    eq(JSON.stringify(r2), JSON.stringify(res), `ES5 版と ES モジュール版が同じ結果: ${file}`);
    eq(sandbox.KyuyoCheck.toHtml(r2), core.toHtml(res), `HTML も同じ: ${file}`);
  }
  for (const f of fs.readdirSync(path.join(root, 'src/core'), { recursive: true })) {
    if (!String(f).endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(root, 'src/core', String(f)), 'utf8');
    ok(!/\b(require|process|Buffer|__dirname|window|document|localStorage|fetch|XMLHttpRequest|UrlFetchApp)\b/.test(src.replace(/\/\/.*$/gm, '')),
      `src/core/${f} は Node やブラウザの API を使わない`);
    ok(!/from 'node:/.test(src), `src/core/${f} は node: を import しない`);
  }
}

// ---------- 5. Apps Script 版（偽の SpreadsheetApp）
{
  class Sheet {
    constructor(name, values) { this.name = name; this.values = (values || []).map(r => r.slice()); this.writes = 0; }
    getName() { return this.name; }
    getDataRange() { const s = this; return { getValues: () => s.values.map(r => r.slice()) }; }
    clearContents() { this.writes++; this.values = []; return this; }
    getRange(r, c, nr, nc) {
      const s = this;
      return {
        setValues(v) {
          if (v.length !== nr || v.some(row => row.length !== nc)) throw new Error('setValues の大きさが合わない');
          s.writes++;
          v.forEach((row, i) => { s.values[r - 1 + i] = s.values[r - 1 + i] || []; row.forEach((x, j) => { s.values[r - 1 + i][c - 1 + j] = x; }); });
        },
        getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push((s.values[r - 1 + i] || [])[c - 1 + j] ?? ''); out.push(row); } return out; },
      };
    }
  }
  function env(table) {
    const src = new Sheet('2026年4月', table);
    const ss = { sheets: [src], active: src, toasts: [],
      getActiveSheet() { return this.active; },
      getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; },
      insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; },
      toast(m) { this.toasts.push(m); } };
    const sandbox = { SpreadsheetApp: { getActiveSpreadsheet: () => ss, getUi: () => ({ createMenu: () => ({ addItem() { return this; }, addToUi() { sandbox.menu = true; } }) }) } };
    vm.createContext(sandbox);
    vm.runInContext(buildGas(), sandbox);
    return { src, ss, sandbox };
  }
  const { table } = sheetResults['payroll_2026-04.csv'];
  // GAS では、数のセルは数、日付のセルは Date で来る
  const typed = table.map((row, i) => i === 0 ? row : row.map((v, j) => (j === 2 ? new Date(v) : (v !== '' && /^-?\d+$/.test(v) ? Number(v) : v))));
  const e = env(typed);
  const before = JSON.stringify(e.src.values);
  vm.runInContext('onOpen()', e.sandbox);
  ok(e.sandbox.menu, 'onOpen でメニューができる');
  vm.runInContext('kensan()', e.sandbox);
  ok(e.ss.getSheetByName('検算設定') && !e.ss.getSheetByName('検算結果'), '初回は「検算設定」を作って止まる');
  const st = e.ss.getSheetByName('検算設定');
  st.values[1][1] = 2026; st.values[2][1] = 4; st.values[3][1] = '大阪';
  e.ss.active = e.src;
  vm.runInContext('kensan()', e.sandbox);
  const out = e.ss.getSheetByName('検算結果');
  ok(out && out.values.length > 8, '「検算結果」シートに書く');
  eq(JSON.stringify(e.src.values), before, '元のシートの中身は変わらない');
  eq(e.src.writes, 0, '元のシートには一度も書き込まない');
  const flat = out.values.map(r => r.join('|')).join('\n');
  ok(/小野 美咲/.test(flat) && /2025年度の料率/.test(flat), '結果に、古い料率の指摘が入る');
  ok(/kyoukaikenpo\.or\.jp/.test(flat), '結果に出典の URL が入る');
  ok(/社会保険労務士・税理士の助言ではありません/.test(flat), '結果に免責が入る');
  const direct = core.checkSheet(typed, { year: 2026, month: 4, pref: '大阪' });
  eq(direct.summary.ERROR, sheetResults['payroll_2026-04.csv'].res.summary.ERROR, '数と Date のセルでも、CSV と同じ件数');
  eq(direct.summary.WARN, sheetResults['payroll_2026-04.csv'].res.summary.WARN, '数と Date のセルでも、WARN が同じ件数');
  e.ss.active = out;
  vm.runInContext('kensan()', e.sandbox);
  ok(/給与台帳のシートを開いてから/.test(e.ss.toasts[e.ss.toasts.length - 1]), '結果シートを開いたまま実行したら案内する');
  const gasSrc = fs.readFileSync(path.join(root, 'src/gas/wrapper.js'), 'utf8').replace(/\/\/.*$/gm, '');
  ok(!/UrlFetchApp|MailApp|GmailApp|DriveApp|setValue\(|deleteSheet|deleteRow|sheet\.getRange/.test(gasSrc), 'Apps Script 版は外部と通信せず、元のシートの範囲に触らない');
}

// ---------- 6. コマンドライン版と型定義
{
  const tmp = fs.mkdtempSync(path.join(root, 'tests', '.tmp-'));
  try {
    const run = (...args) => spawnSync(process.execPath, [path.join(root, 'cli.mjs'), ...args], { encoding: 'utf8' });
    const a = run(path.join(root, 'examples/payroll_2026-04.csv'), '--pref', '大阪', '--year', '2026', '--month', '4', '--out', tmp);
    eq(a.status, 0, 'CLI が終了コード 0');
    ok(/ERROR）4件/.test(a.stdout) && /小野 美咲/.test(a.stdout), 'CLI の文章に結果が出る');
    ok(fs.existsSync(path.join(tmp, 'payroll_2026-04.html')) && fs.existsSync(path.join(tmp, 'payroll_2026-04.json')), 'HTML と JSON の報告書ができる');
    const j = JSON.parse(fs.readFileSync(path.join(tmp, 'payroll_2026-04.json'), 'utf8'));
    eq(j.summary.ERROR, 4, 'JSON の報告書が読める');
    const html = fs.readFileSync(path.join(tmp, 'payroll_2026-04.html'), 'utf8');
    ok(!/<script/i.test(html) && !/src="http/.test(html), 'HTML の報告書は外部を読み込まない');
    const b = run(path.join(root, 'examples/payroll_2026-04.csv'), '--year', '2026', '--month', '4');
    ok(b.status === 2 && /--pref/.test(b.stderr), '--pref がなければ、日本語で足りないものを言う');
    const c = run(path.join(root, 'examples/payroll_2026-04.csv'), '--pref', '大阪', '--year', '2026', '--month', '4', '--strict', '--no-files');
    eq(c.status, 1, '--strict なら ERROR があると終了コード 1');
    const d = run(path.join(root, 'examples/nai.csv'), '--pref', '大阪', '--year', '2026', '--month', '4');
    ok(d.status === 2 && /見つかりません/.test(d.stderr), 'ファイルがなければ日本語で言う');
    const sj = path.join(tmp, 'sjis.csv');
    // 「氏名,健康保険,標準報酬月額」を Shift_JIS で
    fs.writeFileSync(sj, Buffer.concat([Buffer.from([0x8E, 0x81, 0x96, 0xBC, 0x2C, 0x8C, 0x92, 0x8D, 0x4E, 0x95, 0xDB, 0x8C, 0xAF, 0x2C, 0x95, 0x57, 0x8F, 0x80, 0x95, 0xF1, 0x8F, 0x56, 0x8C, 0x8E, 0x8A, 0x7A]),
      Buffer.from('\r\nA,15195,300000\r\n')]));
    const e = run(sj, '--pref', '大阪', '--year', '2026', '--month', '4', '--no-files');
    ok(e.status === 0 && /氏名→氏名/.test(e.stdout) && /指摘なし 1人/.test(e.stdout), 'Shift_JIS の CSV を読める', e.stdout + e.stderr);
    eq(JSON.stringify(parseCsv('a,"b,1","c""d"\r\n"x\ny",2,3\r\n')), '[["a","b,1","c\\"d"],["x\\ny","2","3"]]', 'CSV の "" とカンマと改行');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  const dts = fs.readFileSync(path.join(root, 'src/core/index.d.ts'), 'utf8');
  for (const name of Object.keys(core)) ok(new RegExp(`export (function|const) ${name}\\b`).test(dts), `index.d.ts に ${name} がある`);
  for (const m of dts.matchAll(/^export (?:function|const) (\w+)/gm)) ok(m[1] in core, `index.d.ts の ${m[1]} が実際にある`);
}

// ---------- 結果
const report = {
  golden: goldenCount,
  planted: measure.planted, detected: measure.detected, exactCause: measure.exactCause,
  cleanRows: measure.cleanRows, falseAlarmRows: measure.falseAlarmRows, extraOnPlanted: measure.extraOnPlanted,
  expectedWarn: measure.expectedWarn, expectedWarnHit: measure.expectedWarnHit, rows: measure.rows,
};
console.log(`正解表その1（公式の例・手計算）: ${goldenCount}件`);
console.log(`正解表その2（架空の会社 15人×3か月 = ${measure.rows}行）:`);
console.log(`  仕込んだ誤りの検出 ${measure.detected}/${measure.planted}（原因まで当てた ${measure.exactCause}/${measure.planted}）`);
console.log(`  正しい ${measure.cleanRows}行への誤報（ERROR / WARN） ${measure.falseAlarmRows}行、誤りを仕込んだ行の余計な指摘 ${measure.extraOnPlanted}件`);
console.log(`  出るべき WARN（随時改定の候補） ${measure.expectedWarnHit}/${measure.expectedWarn}`);
if (measure.missed.length) console.log('  見逃し: ' + measure.missed.join(' / '));
if (measure.falseAlarms.length) console.log('  誤報: ' + measure.falseAlarms.join(' / '));
if (process.argv.includes('--json')) console.log(JSON.stringify(report));
console.log(`\n${pass} 件成功、${fail} 件失敗`);
if (fail) { console.log(failures.map(f => '  ✗ ' + f).join('\n')); process.exit(1); }
