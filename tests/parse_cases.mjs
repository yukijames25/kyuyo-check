// 明細の文字の読み取り（core/parse.js）のテスト用の、架空の明細と正解
// どれも架空の数字。OCR でよく起きる誤り（0 と O、1 と l、全角半角の混在、行の分かれ、桁区切りの崩れ、漢字の読み違い）を入れている。
// expect.fields: 正解の値 / expect.allowances: 手当 { kind, amount } / expect.others: 名前を知らない項目 { section, amount }
// misread: わざと読み違えた欄。読み取った値は正解と違うが、整合チェックで suspect の印が付き、
//   直す値の案（suggestion、候補が複数なら possible）に正解が入るはず。unique: 候補が 1 つに決まるはず

// 明細 A（時給・大阪の例に近い）
const A = {
  fields: { hourlyWage: 1250, regularHours: 120, overtimeHours: 10, lateNightHours: 8, workDays: 20,
    base: 150000, overtimePay: 15625, lateNightPay: 2000, gross: 177625,
    health: 9117, childSupport: 207, pension: 16470, employment: 888, incomeTax: 1960, totalDeductions: 28642, net: 148983 },
  allowances: [{ kind: 'commute', amount: 10000 }]
};
// 明細 B（月給・神奈川の例に近い）
const B = {
  fields: { overtimeHours: 70, holidayHours: 8, workDays: 21, base: 210000, overtimePay: 120313, holidayPay: 14850, gross: 382163,
    health: 17856, care: 2916, childSupport: 414, pension: 32940, employment: 2102, incomeTax: 5250, residentTax: 12300, totalDeductions: 73778, net: 308385 },
  allowances: [{ kind: 'other', amount: 10000 }, { kind: 'housing', amount: 15000 }, { kind: 'commute', amount: 12000 }]
};
// 明細 C（短時間のアルバイト）
const C = {
  fields: { hourlyWage: 1100, workHours: 64, workDays: 16, base: 70400, gross: 75200, employment: 376, incomeTax: 0, totalDeductions: 376, net: 74824 },
  allowances: [{ kind: 'commute', amount: 4800 }]
};
// 明細 D（名前を知らない手当・控除あり）
const D = {
  fields: { base: 185000, overtimePay: 23125, lateNightPay: 3700, gross: 233825,
    health: 11880, pension: 21960, employment: 1169, incomeTax: 3270, residentTax: 7800, totalDeductions: 61079, net: 172746 },
  allowances: [{ kind: 'other', amount: 5000 }, { kind: 'commute', amount: 9000 }],
  others: [{ section: 'pay', amount: 8000 }, { section: 'deduct', amount: 15000 }]
};
function withFields(base, extra, drop) {
  const f = Object.assign({}, base.fields, extra || {});
  (drop || []).forEach(function (k) { delete f[k]; });
  return Object.assign({}, base, { fields: f });
}

// 表（bbox つきの words）を作る: cells = [[text, x0, x1], ...]
function row(y, cells) {
  return { text: cells.map(function (c) { return c[0]; }).join(' '), bbox: { x0: cells[0][1], y0: y, x1: cells[cells.length - 1][2], y1: y + 20 },
    words: cells.map(function (c) { return { text: c[0], bbox: { x0: c[1], y0: y, x1: c[2], y1: y + 20 } }; }) };
}

export const PARSE_CASES = [
  {
    id: 'P01', title: '同じ行に名前と値（きれいな文字）',
    text: `給与明細書 2026年11月分
支給日 2026年12月10日
勤怠
出勤日数 20 所定内時間 120.00 残業時間 10.00 深夜時間 8.00
時給 1,250
支給
基本給 150,000 時間外手当 15,625 深夜手当 2,000 通勤手当 10,000
総支給額 177,625
控除
健康保険 9,117 子ども・子育て支援金 207 厚生年金 16,470 雇用保険 888 所得税 1,960
控除合計 28,642
差引支給額 148,983`,
    expect: withFields(A, { payDate: '2026-12-10' }), consistent: true
  },
  {
    id: 'P02', title: '全角数字・全角記号・￥・円・全角スペース・コロン区切り',
    text: `２０２６年１１月分　給与明細
【勤怠】
出勤日数：２１日　時間外労働時間：７０：００　法定休日時間：８：００
【支給】
基本給：￥２１０，０００
職務手当：１０，０００円
住宅手当：１５，０００円
通勤手当：１２，０００円
時間外勤務手当：１２０，３１３円
休日出勤手当：１４，８５０円
支給合計：３８２，１６３円
【控除】
健康保険料：１７，８５６円　介護保険料：２，９１６円　子ども・子育て支援金：４１４円
厚生年金保険料：３２，９４０円　雇用保険料：２，１０２円
源泉所得税：５，２５０円　住民税：１２，３００円
控除合計：７３，７７８円
差引支給額：３０８，３８５円`,
    expect: B, consistent: true
  },
  {
    id: 'P03', title: 'OCR の取り違え（0 と O、1 と l・I）',
    text: `給与明細 2O26年11月分
出勤日数 2O 所定内時間 l20.00 残業時間 lO.00 深夜時間 8.OO
時給 l,25O
基本給 l5O,OOO
時間外手当 l5,625
深夜手当 2,OOO
通勤手当 lO,OOO
総支給額 l77,625
健康保険 9,ll7
子ども・子育て支援金 2O7
厚生年金 I6,47O
雇用保険 888
所得税 l,96O
控除合計 28,642
差引支給額 l48,983`,
    expect: A, consistent: true
  },
  {
    id: 'P04', title: '名前と値が別の行（交互）',
    text: `給与明細
2026年11月分
勤怠
出勤日数
16日
労働時間
64:00
時給
1,100
支給
基本給
70,400
通勤手当
4,800
総支給額
75,200
控除
雇用保険
376
所得税
0
控除合計
376
差引支給額
74,824`,
    expect: C, consistent: true
  },
  {
    id: 'P05', title: '表: 見出しの行と値の行（位置情報なし）',
    text: `支給
基本給 職務手当 住宅手当 通勤手当 時間外手当 休日手当
210,000 10,000 15,000 12,000 120,313 14,850
総支給額
382,163
控除
健康保険 介護保険 子育て支援金 厚生年金 雇用保険
17,856 2,916 414 32,940 2,102
所得税 住民税 控除合計 差引支給額
5,250 12,300 73,778 308,385
勤怠
出勤日数 時間外 休日出勤
21 70.00 8.00`,
    expect: B, consistent: true
  },
  {
    id: 'P06', title: '表: 空欄のある列（位置情報 bbox で列を合わせる）',
    lines: [
      row(0, [['基本給', 0, 60], ['時間外手当', 100, 200], ['深夜手当', 220, 300], ['休日手当', 320, 400], ['通勤手当', 420, 500]]),
      row(30, [['150,000', 5, 60], ['15,625', 120, 180], ['2,000', 240, 290], ['10,000', 430, 490]]),
      row(60, [['健康保険', 0, 80], ['介護保険', 100, 180], ['子育て支援金', 200, 300], ['厚生年金', 320, 400], ['雇用保険', 420, 500], ['所得税', 520, 580]]),
      row(90, [['9,117', 10, 70], ['207', 230, 270], ['16,470', 330, 390], ['888', 440, 480], ['1,960', 525, 575]]),
      row(120, [['総支給額', 0, 80], ['控除合計', 100, 180], ['差引支給額', 200, 300]]),
      row(150, [['177,625', 5, 75], ['28,642', 105, 175], ['148,983', 210, 290]])
    ],
    expect: { fields: { base: 150000, overtimePay: 15625, lateNightPay: 2000, gross: 177625, health: 9117, childSupport: 207, pension: 16470,
      employment: 888, incomeTax: 1960, totalDeductions: 28642, net: 148983 }, allowances: [{ kind: 'commute', amount: 10000 }] },
    consistent: true
  },
  {
    id: 'P07', title: '縦並び: 名前を全部並べたあとに値を全部（知らない手当・控除あり）',
    text: `支給
基本給
時間外手当
深夜手当
役職手当
特別手当
通勤手当
総支給額
185,000
23,125
3,700
5,000
8,000
9,000
233,825
控除
健康保険
厚生年金
雇用保険
所得税
住民税
社宅費
控除合計
差引支給額
11,880
21,960
1,169
3,270
7,800
15,000
61,079
172,746`,
    expect: D, consistent: true
  },
  {
    id: 'P08', title: '桁区切りの崩れ（空白の入ったカンマ・カンマがピリオド）',
    text: `基本給 150, 000
時間外手当 15.625
深夜手当 2 ,000
通勤手当 10,000
総支給額 177.625
健康保険 9.117
子ども・子育て支援金 207
厚生年金 16 , 470
雇用保険 888
所得税 1,960
控除合計 28,642
差引支給額 148,983`,
    expect: withFields(A, null, ['hourlyWage', 'regularHours', 'overtimeHours', 'lateNightHours', 'workDays']), consistent: true
  },
  {
    id: 'P09', title: '別名（残業代・健保・厚年・源泉税・手取り など）と、漢字のあいだの空白',
    text: `基 本 給 210,000
職 務 手 当 10,000
住居手当 15,000
交通費 12,000
残業代 120,313
休日勤務手当 14,850
支給計 382,163
健保 17,856
介護 2,916
支援金 414
厚年 32,940
雇保 2,102
源泉税 5,250
市県民税 12,300
控除計 73,778
手取り 308,385`,
    expect: withFields(B, null, ['overtimeHours', 'holidayHours', 'workDays']), consistent: true
  },
  {
    id: 'P10', title: '時間の書き方（15:00・8時間30分・152時間00分）と、同じ名前に時間と金額',
    text: `2026年11月分
勤怠
出勤日数 19日 所定労働時間 152時間00分
支給
基本給 185,000
残業 15:00 23,125
深夜 8時間30分 3,700
役職手当 5,000
特別手当 8,000
通勤手当 9,000
総支給額 233,825
控除
健康保険 11,880 厚生年金 21,960 雇用保険 1,169
所得税 3,270 住民税 7,800 社宅費 15,000
控除合計 61,079
差引支給額 172,746`,
    expect: withFields(D, { workDays: 19, regularHours: 152, overtimeHours: 15, lateNightHours: 8.5 }), consistent: true
  },
  {
    id: 'P11', title: '漢字の読み違い（午→年、除→険 など）と、区分の中の「合計」',
    text: `支給
基本給 150,000
時間外手当 15,625
深夜于当 2,000
通勤手当 10,000
合計 177,625
控除
健康保険 9,117
子ども・子育て支援金 207
厚生午金 16,470
雇用保除 888
所得悦 1,960
合計 28,642
差引支給額 148,983`,
    expect: withFields(A, null, ['hourlyWage', 'regularHours', 'overtimeHours', 'lateNightHours', 'workDays']), consistent: true
  },
  {
    id: 'P12', title: '左右 2 列が 1 行にまざる（支給と控除が横並び）',
    text: `基本給 210,000 健康保険料 17,856
職務手当 10,000 介護保険料 2,916
住宅手当 15,000 子育て支援金 414
通勤手当 12,000 厚生年金 32,940
時間外手当 120,313 雇用保険 2,102
休日手当 14,850 所得税 5,250
住民税 12,300
総支給額 382,163 控除合計 73,778
差引支給額 308,385
残業時間 70.0 休日時間 8.0 出勤日数 21`,
    expect: B, consistent: true
  },
  {
    id: 'P13', title: '名前が 2 行に分かれる（「時間外」「手当 15,625」）・￥つき',
    text: `2026年11月分 給与明細
基本給
¥150,000
時間外
手当 15,625
深夜手当
2,000
通勤
手当 10,000
総支給額 177,625
健康保険 9,117
子ども・子育て
支援金 207
厚生年金 16,470
雇用保険 888
所得税 1,960
控除合計
28,642
差引支給額
148,983`,
    expect: withFields(A, null, ['hourlyWage', 'regularHours', 'overtimeHours', 'lateNightHours', 'workDays']), consistent: true
  },
  {
    id: 'P14', title: '誤読の検出: 控除の 1 項目を読み違えた（9,117 → 9,177）',
    text: `基本給 150,000 時間外手当 15,625 深夜手当 2,000 通勤手当 10,000
総支給額 177,625
健康保険 9,177 子ども・子育て支援金 207 厚生年金 16,470 雇用保険 888 所得税 1,960
控除合計 28,642
差引支給額 148,983`,
    expect: withFields(A, null, ['hourlyWage', 'regularHours', 'overtimeHours', 'lateNightHours', 'workDays']),
    misread: { key: 'health', read: 9177, unique: false }, consistent: false
  },
  {
    id: 'P15', title: '誤読の検出: 差引支給額を読み違えた（148,983 → 148,988）',
    text: `基本給 150,000 時間外手当 15,625 深夜手当 2,000 通勤手当 10,000
総支給額 177,625
健康保険 9,117 子ども・子育て支援金 207 厚生年金 16,470 雇用保険 888 所得税 1,960
控除合計 28,642
差引支給額 148,988`,
    expect: withFields(A, null, ['hourlyWage', 'regularHours', 'overtimeHours', 'lateNightHours', 'workDays']),
    misread: { key: 'net', read: 148988, unique: true }, consistent: false
  },
  {
    id: 'P16', title: '誤読の検出: 総支給額を読み違えた（177,625 → 177,525。2 つの式にまたがる）',
    text: `基本給 150,000 時間外手当 15,625 深夜手当 2,000 通勤手当 10,000
総支給額 177,525
健康保険 9,117 子ども・子育て支援金 207 厚生年金 16,470 雇用保険 888 所得税 1,960
控除合計 28,642
差引支給額 148,983`,
    expect: withFields(A, null, ['hourlyWage', 'regularHours', 'overtimeHours', 'lateNightHours', 'workDays']),
    misread: { key: 'gross', read: 177525, unique: true }, consistent: false
  }
];

// 1 件を採点する: 正解の項目のうち、値が合った数（誤読の欄は「検出できたか」を別に数える）
export function scoreParse(c, parsed) {
  const exp = c.expect;
  const got = parsed.fields;
  const items = [];
  Object.keys(exp.fields).forEach(function (k) {
    const g = got[k];
    items.push({ name: k, want: exp.fields[k], got: g ? g.value : null, ok: !!g && g.value === exp.fields[k], misread: !!(c.misread && c.misread.key === k) });
  });
  const pool = (parsed.allowances || []).slice();
  (exp.allowances || []).forEach(function (a) {
    const i = pool.findIndex(function (p) { return p.kind === a.kind && p.amount === a.amount; });
    items.push({ name: '手当:' + a.kind, want: a.amount, got: i >= 0 ? pool[i].amount : null, ok: i >= 0 });
    if (i >= 0) pool.splice(i, 1);
  });
  const opool = (parsed.others || []).slice();
  (exp.others || []).forEach(function (o) {
    const i = opool.findIndex(function (p) { return p.section === o.section && p.amount === o.amount; });
    items.push({ name: 'その他:' + o.section, want: o.amount, got: i >= 0 ? opool[i].amount : null, ok: i >= 0 });
    if (i >= 0) opool.splice(i, 1);
  });
  const extras = Object.keys(got).filter(function (k) { return !(k in exp.fields); }).map(function (k) { return k + '=' + got[k].value; })
    .concat(pool.map(function (p) { return '手当:' + p.kind + '=' + p.amount; }))
    .concat(opool.map(function (p) { return 'その他:' + p.section + '=' + p.amount; }));
  const allOk = parsed.consistency.length > 0 && parsed.consistency.every(function (x) { return x.ok; });
  let detected = null;
  if (c.misread) {
    const rec = got[c.misread.key];
    const want = exp.fields[c.misread.key];
    const flagged = !!rec && rec.value === c.misread.read && rec.flags.indexOf('suspect') >= 0;
    detected = flagged && (c.misread.unique ? rec.suggestion === want : (rec.suggestion === want || (rec.possible || []).indexOf(want) >= 0));
    // 正しく読めた欄に suspect の印が付いた数（候補が複数のときは、ほかの欄にも付く）
    var falseSuspects = Object.keys(got).filter(function (k) { return k !== c.misread.key && got[k].flags.indexOf('suspect') >= 0; }).length;
  }
  const scored = items.filter(function (it) { return !it.misread; });
  return { correct: scored.filter(function (it) { return it.ok; }).length, total: scored.length, items: items, extras: extras,
    consistencyOk: allOk, consistencyExpected: c.consistent, detected: detected, falseSuspects: c.misread ? falseSuspects : 0 };
}
