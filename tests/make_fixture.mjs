// 架空の会社「株式会社みなと商会」（大阪・従業員15人）の給与台帳 3か月ぶんと、正解表を作る。
//
// 大事な点: ここの計算は src/core を一切 import していない。料率も算式も、調査メモ
// （research/kyuyo_check.md）を見て、別の書き方でもう一度書いてある。
// 検算器と同じ間違いを fixture が持たないようにするため。
//
//   node tests/make_fixture.mjs   → examples/payroll_2026-03.csv, -04.csv, -05.csv と tests/answer_key.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- 会社の決まり: 20日締め・当月25日払い。社会保険料は翌月控除（前の月の分を引く）。協会けんぽ大阪支部。一般の事業。
// 支給月ごとの料率（%）。3月支給 = 2月分の保険料、4月支給 = 3月分、5月支給 = 4月分。
const MONTHS = {
  3: { health: 10.24, care: 1.59, support: 0, employment: 5.5, premium: [2026, 2] },
  4: { health: 10.13, care: 1.62, support: 0, employment: 5.0, premium: [2026, 3] },
  5: { health: 10.13, care: 1.62, support: 0.23, employment: 5.0, premium: [2026, 4] },
};

// 50銭以下切り捨て・50銭超切り上げ（検算器とは別の書き方: 1000倍して整数で比べる）
function half(amountTimes1000) {
  const yenPart = Math.trunc(amountTimes1000 / 1000);
  const frac = amountTimes1000 - yenPart * 1000;
  return frac > 500 ? yenPart + 1 : yenPart;
}
// std × 率% ÷ 2 を 1000倍すると std × 率 × 5。gross × 率/1,000 を 1000倍すると gross × 率。
const premium = (std, ratePct) => half(Math.round(std * ratePct * 5));
const empIns = (gross, permil) => half(Math.round(gross * permil));

// 介護保険がかかるか: 40歳の誕生日の前日の月 〜 65歳の誕生日の前日の月の前月
function careOn(birth, [py, pm]) {
  const [y, m, d] = birth.split('/').map(Number);
  const eve = (age) => { const dt = new Date(Date.UTC(y + age, m - 1, d)); dt.setUTCDate(dt.getUTCDate() - 1); return dt.getUTCFullYear() * 100 + dt.getUTCMonth() + 1; };
  const p = py * 100 + pm;
  return p >= eve(40) && p < eve(65);
}
function age70(birth, [py, pm]) {
  const [y, m, d] = birth.split('/').map(Number);
  const dt = new Date(Date.UTC(y + 70, m - 1, d)); dt.setUTCDate(dt.getUTCDate() - 1);
  return py * 100 + pm >= dt.getUTCFullYear() * 100 + dt.getUTCMonth() + 1;
}

// 源泉所得税: 令和8年分・甲欄・電算機計算の特例（別の書き方）
function incomeTax(a, deps) {
  let sal;
  if (a <= 158333) sal = 54167;
  else if (a <= 299999) sal = Math.ceil(a * 0.3 - 1e-9) + 6667;
  else if (a <= 549999) sal = Math.ceil(a * 0.2 - 1e-9) + 36667;
  else if (a <= 708330) sal = Math.ceil(a * 0.1 - 1e-9) + 91667;
  else sal = 162500;
  const basic = a <= 2120833 ? 48334 : 0;
  const b = Math.max(0, a - sal - 31667 * deps - basic);
  let t;
  if (b <= 162500) t = b * 0.05105;
  else if (b <= 275000) t = b * 0.1021 - 8296;
  else if (b <= 579166) t = b * 0.2042 - 36374;
  else if (b <= 750000) t = b * 0.23483 - 54113;
  else throw new Error('fixture の範囲外');
  return Math.round(t / 10 + 1e-9) * 10;
}

// 氏名はすべて架空。std = 標準報酬月額（0 は社会保険に未加入）、ot = 残業手当 [3月, 4月, 5月]
const STAFF = [
  { no: 1, name: '高瀬 誠', birth: '1967/8/12', deps: 2, koyo: '×', std: 710000, base: [700000, 700000, 700000], post: 0, ot: [0, 0, 0], commute: 0, resident: 45000 },
  { no: 2, name: '森川 恵', birth: '1980/11/3', deps: 3, koyo: '○', std: 410000, base: [360000, 360000, 360000], post: 40000, ot: [5000, 8000, 0], commute: 12000, resident: 21000 },
  { no: 3, name: '西田 拓也', birth: '1986/4/1', deps: 1, koyo: '○', std: 300000, base: [280000, 280000, 280000], post: 0, ot: [10000, 6000, 12000], commute: 8000, resident: 14500 },
  { no: 4, name: '岡本 直子', birth: '1986/4/15', deps: 0, koyo: '○', std: 280000, base: [265000, 265000, 265000], post: 0, ot: [4000, 0, 9000], commute: 10000, resident: 13800 },
  { no: 5, name: '石原 豊', birth: '1961/4/1', deps: 1, koyo: '○', std: 340000, base: [320000, 320000, 320000], post: 10000, ot: [0, 0, 0], commute: 9000, resident: 16200 },
  { no: 6, name: '松井 和子', birth: '1961/5/10', deps: 0, koyo: '○', std: 260000, base: [250000, 250000, 250000], post: 0, ot: [0, 0, 0], commute: 6000, resident: 12400 },
  { no: 7, name: '藤原 翔', birth: '1997/9/20', deps: 0, koyo: '○', std: 240000, base: [225000, 225000, 225000], post: 0, ot: [8000, 3000, 6000], commute: 12000, resident: 11000 },
  { no: 8, name: '小野 美咲', birth: '1992/6/30', deps: 1, koyo: '○', std: 300000, base: [285000, 285000, 285000], post: 0, ot: [5000, 10000, 7000], commute: 5000, resident: 13900 },
  { no: 9, name: '川口 健一', birth: '1973/12/25', deps: 2, koyo: '○', std: 360000, base: [330000, 330000, 330000], post: 20000, ot: [0, 0, 0], commute: 14000, resident: 17600 },
  { no: 10, name: '平野 さくら', birth: '2001/7/7', deps: 0, koyo: '○', std: 200000, base: [235000, 235000, 235000], post: 0, ot: [0, 0, 0], commute: 7000, resident: 8200 },
  { no: 11, name: '吉村 京子', birth: '1975/2/14', deps: 0, koyo: '○', std: 0, base: [96000, 88000, 120000], post: 0, ot: [0, 0, 0], commute: 4000, resident: 0 },
  { no: 12, name: '中島 優太', birth: '2004/10/2', deps: 0, koyo: '×', std: 0, base: [62000, 58000, 66000], post: 0, ot: [0, 0, 0], commute: 0, resident: 0 },
  { no: 13, name: '上田 節子', birth: '1964/9/18', deps: 0, koyo: '○', std: 150000, base: [142000, 142000, 142000], post: 0, ot: [0, 0, 0], commute: 6000, resident: 5300 },
  { no: 14, name: '大西 正夫', birth: '1954/11/20', deps: 1, koyo: '○', std: 220000, base: [215000, 215000, 215000], post: 0, ot: [0, 0, 0], commute: 5000, resident: 7400 },
  { no: 15, name: '村上 大輔', birth: '1989/3/3', deps: 4, koyo: '○', std: 280000, base: [270000, 270000, 270000], post: 0, ot: [6000, 2000, 9000], commute: 4000, resident: 9800 },
];

// 仕込む誤り。key = 支給月-社員番号。codes は、検算器がどれかを出せば「検出」と数えるコード。
const PLANTED = {
  '3-7': { id: 'E1', what: '等級ちがい（標準報酬月額 240,000円の人を 220,000円で計算）', item: ['健康保険', '厚生年金'], codes: ['WRONG_GRADE'], severity: 'ERROR' },
  '4-8': { id: 'E2', what: '古い料率（3月分から 10.13% なのに、令和7年度の 10.24% のまま）', item: ['健康保険'], codes: ['OLD_RATE'], severity: 'ERROR' },
  '4-4': { id: 'E3', what: '39歳から介護保険料を引いた（4/15 生まれ。40歳に達するのは4月分から）', item: ['介護保険'], codes: ['CARE_NOT_ELIGIBLE'], severity: 'ERROR' },
  '4-3': { id: 'E4', what: '40歳になったのに介護保険料を引いていない（4/1 生まれ。3月分から）', item: ['健康保険', '介護保険'], codes: ['CARE_MISSING'], severity: 'ERROR' },
  '3-2': { id: 'E5', what: '扶養人数 3人を無視して所得税を計算', item: ['所得税'], codes: ['TAX_DEPENDENTS'], severity: 'WARN' },
  '5-7': { id: 'E6', what: '非課税の通勤手当に所得税をかけた', item: ['所得税'], codes: ['TAX_COMMUTE'], severity: 'WARN' },
  '4-13': { id: 'E7', what: '端数の向き（7,597.5円を切り上げて 7,598円）', item: ['健康保険'], codes: ['ROUNDING'], severity: 'WARN' },
  '5-9': { id: 'E8', what: '雇用保険を事業主負担の率（8.5/1,000）で引いた', item: ['雇用保険'], codes: ['EMPLOYER_RATE'], severity: 'ERROR' },
  '4-15': { id: 'E9', what: '差引支給額の計算ちがい（1,000円少ない）', item: ['差引支給額'], codes: ['NET'], severity: 'ERROR' },
  '5-6': { id: 'E10', what: '所得税のセルが全角数字', item: ['入力'], codes: ['FULLWIDTH'], severity: 'WARN' },
  '5-8': { id: 'E11', what: '子ども・子育て支援金（4月分から）を引いていない', item: ['子ども・子育て支援金'], codes: ['SUPPORT_MISSING'], severity: 'WARN' },
  '5-2': { id: 'E12', what: '雇用保険が前年度の率（5.5/1,000）のまま', item: ['雇用保険'], codes: ['OLD_RATE'], severity: 'ERROR' },
  '3-1': { id: 'E13', what: '厚生年金を上限（650,000円）でなく 710,000円で計算', item: ['厚生年金'], codes: ['PENSION_RANGE'], severity: 'ERROR' },
  '5-5': { id: 'E14', what: '65歳になったのに介護保険料を引き続けている（4/1 生まれ。3月分から不要）', item: ['介護保険'], codes: ['CARE_NOT_ELIGIBLE'], severity: 'ERROR' },
};
// 誤りではないが、WARN が出るのが正しい行（昇給したのに標準報酬月額が古い: 随時改定の候補）
const EXPECTED_WARN = { '3-10': 'STALE_GRADE', '4-10': 'STALE_GRADE', '5-10': 'STALE_GRADE' };

const zenComma = (n) => n.toLocaleString('en-US').replace(/\d/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xFEE0));

const HEAD = ['社員番号', '氏名', '生年月日', '扶養人数', '雇用保険対象', '標準報酬月額', '基本給', '役職手当', '残業手当', '通勤手当(非課税)', '総支給額',
  '健康保険', '介護保険', '子ども・子育て支援金', '厚生年金', '雇用保険', '所得税', '住民税', '控除合計', '差引支給額'];

// 標準報酬月額の並び（1等級下を引くためだけに使う）
const STANDARDS = [58000, 68000, 78000, 88000, 98000, 104000, 110000, 118000, 126000, 134000, 142000, 150000, 160000, 170000, 180000, 190000, 200000,
  220000, 240000, 260000, 280000, 300000, 320000, 340000, 360000, 380000, 410000, 440000, 470000, 500000, 530000, 560000, 590000, 620000, 650000, 680000, 710000];

// 1か月ぶんの台帳を作る。planted は { '支給月-社員番号': { id: 'E1', ... } }。
// 戻り値: { lines: CSV の行, rows: [{ row, no, name, cells }] }
export function buildMonth(month, planted) {
  const R = MONTHS[month];
  const lines = [HEAD.join(',')];
  const rows = [];
  STAFF.forEach((s) => {
    const mi = month - 3;
    const k = month + '-' + s.no;
    const plant = planted[k];
    const gross = s.base[mi] + s.post + s.ot[mi] + s.commute;
    const std = s.std;
    let calcStd = std;
    if (plant?.id === 'E1' && std) calcStd = STANDARDS[STANDARDS.indexOf(std) - 1];
    let healthRate = R.health;
    if (plant?.id === 'E2') healthRate = 10.24;
    let health = std ? premium(calcStd, healthRate) : 0;
    let care = std && careOn(s.birth, R.premium) ? premium(calcStd, R.care) : 0;
    if ((plant?.id === 'E3' || plant?.id === 'E14') && std) care = premium(std, R.care);
    if (plant?.id === 'E4') care = 0;
    let support = std && R.support ? premium(calcStd, R.support) : 0;
    if (plant?.id === 'E11') support = 0;
    const pStd = Math.min(Math.max(calcStd, 88000), 650000);
    let pension = std && !age70(s.birth, R.premium) ? premium(pStd, 18.3) : 0;
    if (plant?.id === 'E13' && pension) pension = premium(std, 18.3);
    if (plant?.id === 'E7' && std) health += 1;
    let emp = s.koyo === '○' ? empIns(gross, R.employment) : 0;
    if (plant?.id === 'E8' && emp) emp = empIns(gross, 8.5);
    if (plant?.id === 'E12' && emp) emp = empIns(gross, 5.5);
    const si = health + care + support + pension + emp;
    let tax = incomeTax(gross - s.commute - si, s.deps);
    if (plant?.id === 'E5') tax = incomeTax(gross - s.commute - si, 0);
    if (plant?.id === 'E6') tax = incomeTax(gross - si, s.deps);
    const total = si + tax + s.resident;
    let net = gross - total;
    if (plant?.id === 'E9') net -= 1000;
    const taxCell = plant?.id === 'E10' ? '"' + zenComma(tax) + '"' : tax;
    const cells = [s.no, s.name, s.birth, s.deps, s.koyo, std || '', s.base[mi], s.post, s.ot[mi], s.commute, gross,
      health, care, support, pension, emp, taxCell, s.resident, total, net];
    lines.push(cells.join(','));
    rows.push({ row: lines.length, no: s.no, name: s.name, cells });
  });
  return { lines, rows };
}

export { PLANTED, EXPECTED_WARN, STAFF };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const key = { company: '株式会社みなと商会（架空）', pref: '大阪', year: 2026, timing: 'next', files: {} };
  for (const month of [3, 4, 5]) {
    const { lines, rows } = buildMonth(month, PLANTED);
    const file = `payroll_2026-${String(month).padStart(2, '0')}.csv`;
    fs.mkdirSync(path.join(root, 'examples'), { recursive: true });
    fs.writeFileSync(path.join(root, 'examples', file), '﻿' + lines.join('\r\n') + '\r\n');
    key.files[file] = { month, rows: rows.map((r) => {
      const plant = PLANTED[month + '-' + r.no];
      return { row: r.row, no: r.no, name: r.name,
        planted: plant ? { id: plant.id, what: plant.what, item: plant.item, codes: plant.codes, severity: plant.severity } : null,
        expectedWarn: EXPECTED_WARN[month + '-' + r.no] || null };
    }) };
  }
  fs.writeFileSync(path.join(root, 'tests', 'answer_key.json'), JSON.stringify(key, null, 2) + '\n');
  console.log('作りました: examples/payroll_2026-03.csv, -04.csv, -05.csv と tests/answer_key.json');
}
