// kyuyo-check — Google スプレッドシート用（Apps Script）
//
// 使い方:
//   1. 給与台帳のスプレッドシートで「拡張機能」→「Apps Script」を開き、このファイルの中身をすべて貼り付けて保存する。
//   2. スプレッドシートを開き直すと、メニューに「給与の検算」が出る。
//   3. 給与台帳のシートを開いて「給与の検算」→「このシートを検算する」。
//      初回は「検算設定」シートができるので、都道府県などを入れてもう一度実行する。
//   4. 「検算結果」シートに、合わなかった所と理由・出典が出る。
//
// このスクリプトは、給与台帳のシートを読むだけで、書き換えません。
// 書き込むのは「検算設定」と「検算結果」の 2 つのシートだけです。外部とは通信しません。

var KENSAN_SETTINGS = '検算設定';
var KENSAN_RESULT = '検算結果';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('給与の検算')
    .addItem('このシートを検算する', 'kensan')
    .addToUi();
}

function kensanReadSettings_(ss) {
  var sh = ss.getSheetByName(KENSAN_SETTINGS);
  var created = false;
  if (!sh) {
    var now = new Date();
    sh = ss.insertSheet(KENSAN_SETTINGS);
    sh.getRange(1, 1, 8, 3).setValues([
      ['項目', '値', '説明'],
      ['支給年', now.getFullYear(), '給与を支給する年（西暦）'],
      ['支給月', now.getMonth() + 1, '給与を支給する月（1〜12）'],
      ['都道府県', '', '協会けんぽの支部の都道府県。例: 大阪'],
      ['社会保険料', '前月分を引く', '「前月分を引く」（例: 3月分を4月の給与から。多くの会社はこちら）か「当月分を引く」'],
      ['事業の種類', '一般', '雇用保険の区分。一般 / 農林水産 / 建設'],
      ['健康保険料率', '', '健康保険組合のときだけ、料率を % で（例: 9.5）。協会けんぽなら空欄'],
      ['介護保険料率', '', '健康保険組合のときだけ、料率を % で（例: 1.7）。協会けんぽなら空欄']
    ]);
    created = true;
  }
  var v = sh.getRange(1, 1, 8, 2).getValues();
  var map = {};
  for (var i = 0; i < v.length; i++) map[String(v[i][0]).replace(/\s+/g, '')] = v[i][1];
  return {
    created: created,
    ctx: {
      year: Number(map['支給年']), month: Number(map['支給月']), pref: String(map['都道府県'] || ''),
      timing: /当月/.test(String(map['社会保険料'] || '')) ? 'same' : 'next',
      businessType: String(map['事業の種類'] || '一般'),
      healthRate: map['健康保険料率'] === '' ? null : map['健康保険料率'],
      careRate: map['介護保険料率'] === '' ? null : map['介護保険料率']
    }
  };
}

function kensan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  var name = sheet.getName();
  if (name === KENSAN_SETTINGS || name === KENSAN_RESULT) {
    ss.toast('給与台帳のシートを開いてから、もう一度実行してください。', '給与の検算');
    return null;
  }
  var values = sheet.getDataRange().getValues();
  var st = kensanReadSettings_(ss);
  if (st.created || (!st.ctx.pref && (st.ctx.healthRate === null || st.ctx.healthRate === undefined))) {
    ss.toast('「検算設定」シートに都道府県などを入れてから、給与台帳のシートに戻ってもう一度実行してください。', '給与の検算', 10);
    return null;
  }
  var result = KyuyoCheck.checkSheet(values, st.ctx);
  var rows = KyuyoCheck.toRows(result);
  var out = ss.getSheetByName(KENSAN_RESULT);
  if (!out) out = ss.insertSheet(KENSAN_RESULT);
  out.clearContents();
  out.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  if (result.ok) {
    ss.toast('ERROR ' + result.summary.ERROR + '件、WARN ' + result.summary.WARN + '件。「検算結果」シートを見てください。', '給与の検算', 10);
  } else {
    ss.toast('検算できませんでした。「検算結果」シートに理由を書きました。', '給与の検算', 10);
  }
  return result;
}

// kyuyo-check 0.1.0 — src/core から tools/build.mjs が作ったファイルです。手で直さないでください。
// https://github.com/yukijames25/kyuyo-check （MIT License）
var KyuyoCheck = (function () {
'use strict';

// ---- src/core/util.js
// 文字と数の小道具。Node の API もブラウザの API も使わない。
// 構文は ES5 の範囲（import / export の行だけが例外で、tools/build.mjs が取り除く）。

function toHalfWidth(s) {
  var out = '';
  var str = String(s);
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c >= 0xFF01 && c <= 0xFF5E) out += String.fromCharCode(c - 0xFEE0);
    else if (c === 0x3000) out += ' ';
    else if (c === 0xFFE5) out += '\\';
    else if (c === 0x2212 || c === 0x2015 || c === 0x2010) out += '-';
    else out += str.charAt(i);
  }
  return out;
}

// セルの値を金額として読む。
// 戻り値: { value: 数 | null, blank: 空欄か, fullWidth: 全角数字が入っていたか, raw: 元の値 }
function parseAmount(v) {
  var res = { value: null, blank: false, fullWidth: false, raw: v };
  if (v === null || v === undefined) { res.blank = true; res.value = 0; return res; }
  if (typeof v === 'number') { res.value = isFinite(v) ? v : null; return res; }
  if (typeof v === 'boolean') { return res; }
  var orig = String(v).replace(/^\s+|\s+$/g, '');
  if (orig === '' || orig === '-' || orig === '―' || orig === 'ー' || orig === '－') {
    res.blank = true; res.value = 0; return res;
  }
  res.fullWidth = /[０-９]/.test(orig);
  var s = toHalfWidth(orig).replace(/[\s,\\¥]/g, '').replace(/円$/, '');
  var neg = false;
  if (/^[▲△]/.test(s)) { neg = true; s = s.substring(1); }
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.substring(1, s.length - 1); }
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    res.value = Number(s);
    if (neg) res.value = -res.value;
  }
  return res;
}

var ERA_BASE = { '明治': 1867, '大正': 1911, '昭和': 1925, '平成': 1988, '令和': 2018,
  'M': 1867, 'T': 1911, 'S': 1925, 'H': 1988, 'R': 2018 };

function validDate(y, m, d) {
  if (!(y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return { y: y, m: m, d: d };
}

// 生年月日を { y, m, d } にする。読めなければ null。
// 受け付ける形: Date、1986/4/1、1986-04-01、1986年4月1日、19860401、昭和61年4月1日、S61.4.1、Excel の日付の連番
function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return null;
    return validDate(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === 'object' && v.y && v.m && v.d) return validDate(Number(v.y), Number(v.m), Number(v.d));
  if (typeof v === 'number') {
    if (v > 3000 && v < 80000) {
      var ms = Math.round((v - 25569) * 86400000);
      var dt = new Date(ms);
      return validDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    v = String(v);
  }
  var s = toHalfWidth(String(v)).replace(/\s+/g, '');
  var m = /^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/.exec(s);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(明治|大正|昭和|平成|令和|[MTSHRmtshr])(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/.exec(s);
  if (m) {
    var base = ERA_BASE[m[1].toUpperCase()];
    var ey = m[2] === '元' ? 1 : Number(m[2]);
    return validDate(base + ey, Number(m[3]), Number(m[4]));
  }
  return null;
}

// num / den を、端数 50 銭以下は切り捨て・50 銭を超えたら切り上げで 1 円単位にする。
// 整数だけで計算するので、小数の誤差が入らない。
function round50(num, den) {
  var q = Math.floor(num / den);
  var rem = num - q * den;
  return (rem * 2 > den) ? q + 1 : q;
}

function ymIndex(y, m) { return y * 12 + (m - 1); }

function ymFromIndex(i) { return { year: Math.floor(i / 12), month: (i % 12) + 1 }; }

function yen(n) {
  if (n === null || n === undefined) return '―';
  var neg = n < 0;
  var s = String(Math.abs(Math.round(n)));
  var out = '';
  while (s.length > 3) { out = ',' + s.substring(s.length - 3) + out; s = s.substring(0, s.length - 3); }
  return (neg ? '-' : '') + s + out + '円';
}

function pct(bp) {
  // bp は料率の 100 倍（10.13% → 1013）
  var s = String(bp);
  while (s.length < 3) s = '0' + s;
  return s.substring(0, s.length - 2) + '.' + s.substring(s.length - 2) + '%';
}

// 誕生日の前日が属する月（年齢に達する月）を、ymIndex で返す。
// 例: 4月1日生まれが 40 歳に達するのは 3月31日なので、3月。
function reachMonthIndex(birth, age) {
  var y = birth.y + age;
  var m = birth.m;
  if (birth.d === 1) { m = m - 1; if (m === 0) { m = 12; y = y - 1; } }
  return ymIndex(y, m);
}

// ---- src/core/rules/health.js
// 健康保険・介護保険・子ども・子育て支援金（協会けんぽ）
// 料率は「100 倍した整数」で持つ（10.13% → 1013）。小数の誤差を避けるため。
// status: 'primary' = 一次資料の HTML か法令の条文で本文を確認 / 'partial' = 一部だけ確認


var CHECKED = '2026-11-29';

// 健康保険法 第40条第1項の表。[標準報酬月額, 報酬月額の下限]
var HEALTH_GRADES = {
  name: '健康保険の標準報酬月額（第1級〜第50級）',
  value: [
    [58000, 0], [68000, 63000], [78000, 73000], [88000, 83000], [98000, 93000],
    [104000, 101000], [110000, 107000], [118000, 114000], [126000, 122000], [134000, 130000],
    [142000, 138000], [150000, 146000], [160000, 155000], [170000, 165000], [180000, 175000],
    [190000, 185000], [200000, 195000], [220000, 210000], [240000, 230000], [260000, 250000],
    [280000, 270000], [300000, 290000], [320000, 310000], [340000, 330000], [360000, 350000],
    [380000, 370000], [410000, 395000], [440000, 425000], [470000, 455000], [500000, 485000],
    [530000, 515000], [560000, 545000], [590000, 575000], [620000, 605000], [650000, 635000],
    [680000, 665000], [710000, 695000], [750000, 730000], [790000, 770000], [830000, 810000],
    [880000, 855000], [930000, 905000], [980000, 955000], [1030000, 1005000], [1090000, 1055000],
    [1150000, 1115000], [1210000, 1175000], [1270000, 1235000], [1330000, 1295000], [1390000, 1355000]
  ],
  source: 'https://laws.e-gov.go.jp/law/211AC0000000070',
  sourceNote: '健康保険法 第40条第1項',
  effectiveFrom: '2016-04-01',
  checked: CHECKED,
  status: 'primary'
};

var PREFS = ['北海道', '青森', '岩手', '宮城', '秋田', '山形', '福島', '茨城', '栃木', '群馬', '埼玉', '千葉',
  '東京', '神奈川', '新潟', '富山', '石川', '福井', '山梨', '長野', '岐阜', '静岡', '愛知', '三重',
  '滋賀', '京都', '大阪', '兵庫', '奈良', '和歌山', '鳥取', '島根', '岡山', '広島', '山口', '徳島',
  '香川', '愛媛', '高知', '福岡', '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島', '沖縄'];

// 協会けんぽ 都道府県単位保険料率（PREFS と同じ並び）
var HEALTH_RATES = [
  {
    fiscal: 2025,
    name: '協会けんぽ 令和7年度 都道府県単位保険料率',
    value: [1031, 985, 962, 1011, 1001, 975, 962, 967, 982, 977, 976, 979,
      991, 992, 955, 965, 988, 994, 989, 969, 993, 980, 1003, 999,
      997, 1003, 1024, 1016, 1002, 1019, 993, 994, 1017, 997, 1036, 1047,
      1021, 1018, 1013, 1031, 1078, 1041, 1012, 1025, 1009, 1031, 944],
    care: 159,
    from: [2025, 3], to: [2026, 2],
    source: 'https://www.kyoukaikenpo.or.jp/about/business/insurance_rate/rate_prefectures/r07',
    effectiveFrom: '2025-03（令和7年3月分・4月納付分から）',
    checked: CHECKED,
    status: 'primary'
  },
  {
    fiscal: 2026,
    name: '協会けんぽ 令和8年度 都道府県単位保険料率',
    value: [1028, 985, 951, 1010, 1001, 975, 950, 952, 982, 968, 967, 973,
      985, 992, 921, 959, 970, 971, 955, 963, 980, 961, 993, 977,
      988, 989, 1013, 1012, 991, 1006, 986, 994, 1005, 978, 1015, 1024,
      1002, 998, 1005, 1011, 1055, 1006, 1008, 1008, 977, 1013, 944],
    care: 162,
    from: [2026, 3], to: [2027, 2],
    source: 'https://www.kyoukaikenpo.or.jp/g7/cat330/sb3130/r08/260216/',
    effectiveFrom: '2026-03（令和8年3月分・4月納付分から）',
    checked: CHECKED,
    status: 'primary'
  }
];

var CHILD_SUPPORT = {
  name: '子ども・子育て支援金率（協会けんぽ）',
  value: 23,
  from: [2026, 4],
  source: 'https://www.kyoukaikenpo.or.jp/g7/cat330/sb3130/r08/260216/',
  effectiveFrom: '2026-04（令和8年4月分・5月納付分から）',
  checked: CHECKED,
  status: 'partial',
  note: '料率0.23%と開始月は確認済み。被保険者負担が半分であること、明細での端数処理は一次資料で未確認'
};

var CARE_AGE = {
  name: '介護保険料がかかる期間（40歳に達した月から、65歳に達した月の前月まで）',
  value: [40, 65],
  source: 'https://www.kyoukaikenpo.or.jp/shibu/ibaraki/public_relations/009/index.html',
  effectiveFrom: '2000-04-01',
  checked: CHECKED,
  status: 'primary',
  note: '「達した日」は誕生日の前日。1日生まれは前の月になる'
};

var HALF_AND_ROUNDING = {
  name: '被保険者負担は標準報酬月額×料率÷2。端数は50銭以下切り捨て、50銭を超えたら切り上げ',
  value: '50銭以下切り捨て',
  source: 'https://www.nenkin.go.jp/service/kounen/hokenryo/nofu/20121026.html',
  effectiveFrom: '（現行）',
  checked: CHECKED,
  status: 'primary',
  note: '事業主と被保険者の間に特約があれば、その端数処理でよい'
};

var STALE_GRADE = {
  name: '随時改定（固定的賃金の変動後、3か月の平均で2等級以上の差があれば月額変更届）',
  value: 2,
  source: 'https://www.nenkin.go.jp/service/kounen/hokenryo/hoshu/20150515-02.html',
  effectiveFrom: '（現行）',
  checked: CHECKED,
  status: 'primary'
};

function normalizePref(name) {
  if (name === null || name === undefined) return null;
  var s = String(name).replace(/\s+/g, '');
  if (s !== '北海道' && s.length > 2 && /[都府県]$/.test(s)) s = s.substring(0, s.length - 1);
  for (var i = 0; i < PREFS.length; i++) if (PREFS[i] === s) return s;
  return null;
}

function prefList() { return PREFS.slice(); }

function prefIndex(pref) {
  for (var i = 0; i < PREFS.length; i++) if (PREFS[i] === pref) return i;
  return -1;
}

// 保険料の月（ymIndex）に対応する年度の料率表。対象外なら null。
function healthRateSet(premiumIdx) {
  for (var i = 0; i < HEALTH_RATES.length; i++) {
    var r = HEALTH_RATES[i];
    if (premiumIdx >= ymIndex(r.from[0], r.from[1]) && premiumIdx <= ymIndex(r.to[0], r.to[1])) return r;
  }
  return null;
}

function otherHealthRateSet(set) {
  for (var i = 0; i < HEALTH_RATES.length; i++) if (HEALTH_RATES[i] !== set) return HEALTH_RATES[i];
  return null;
}

function prefRate(set, pref) {
  var i = prefIndex(pref);
  return i < 0 ? null : set.value[i];
}

function prefsWithRate(set, bp) {
  var out = [];
  for (var i = 0; i < PREFS.length; i++) if (set.value[i] === bp) out.push(PREFS[i]);
  return out;
}

function childSupportApplies(premiumIdx) {
  return premiumIdx >= ymIndex(CHILD_SUPPORT.from[0], CHILD_SUPPORT.from[1]);
}

// 標準報酬月額が等級表にあれば、その位置（0 始まり）。なければ -1。
function healthGradeIndex(standard) {
  var g = HEALTH_GRADES.value;
  for (var i = 0; i < g.length; i++) if (g[i][0] === standard) return i;
  return -1;
}

// 報酬月額から等級の位置を引く。
function healthGradeIndexForPay(pay) {
  var g = HEALTH_GRADES.value;
  var idx = 0;
  for (var i = 0; i < g.length; i++) if (pay >= g[i][1]) idx = i;
  return idx;
}

// ---- src/core/rules/pension.js
// 厚生年金保険

var CHECKED_P = '2026-11-29';

var PENSION_RATE = {
  name: '厚生年金保険料率 18.3%（1,000分の183）',
  value: 1830,
  source: 'https://laws.e-gov.go.jp/law/329AC0000000115',
  sourceNote: '厚生年金保険法 第81条第4項',
  effectiveFrom: '2017-09（平成29年9月以後の月分）',
  checked: CHECKED_P,
  status: 'primary'
};

var PENSION_RANGE = {
  name: '厚生年金の標準報酬月額は 88,000円（第1級）から 650,000円（第32級）まで',
  value: [88000, 650000],
  source: 'https://www.nenkin.go.jp/service/kounen/hokenryo/ryogaku/ryogakuhyo/20200825.html',
  sourceNote: '厚生年金保険法 第20条、上限は令和2年9月分から 650,000円',
  effectiveFrom: '2020-09（令和2年9月分・10月納付分から）',
  checked: CHECKED_P,
  status: 'primary'
};

// 健康保険の標準報酬月額から、厚生年金の標準報酬月額を出す（下限と上限に収める）。
function pensionStandard(standard) {
  if (standard < PENSION_RANGE.value[0]) return PENSION_RANGE.value[0];
  if (standard > PENSION_RANGE.value[1]) return PENSION_RANGE.value[1];
  return standard;
}

// ---- src/core/rules/employment.js
// 雇用保険料率。値は 1,000分の1 の 10 倍（5.5/1,000 → 55）。

var CHECKED_E = '2026-11-29';

var EMPLOYMENT_RATES = [
  {
    fiscal: 2025,
    name: '令和7年度 雇用保険料率（労働者負担）',
    value: { general: 55, agri: 65, construction: 65 },
    employer: { general: 90, agri: 100, construction: 110 },
    source: 'https://jsite.mhlw.go.jp/yamagata-roudoukyoku/koyouhoken-20250213.html',
    effectiveFrom: '2025-04-01（令和8年3月31日まで）',
    checked: CHECKED_E,
    status: 'primary'
  },
  {
    fiscal: 2026,
    name: '令和8年度 雇用保険料率（労働者負担）',
    value: { general: 50, agri: 60, construction: 60 },
    employer: { general: 85, agri: 95, construction: 105 },
    source: 'https://jsite.mhlw.go.jp/yamagata-roudoukyoku/koyouhoken-20260316.html',
    effectiveFrom: '2026-04-01（令和9年3月31日まで）',
    checked: CHECKED_E,
    status: 'primary'
  }
];

var EMPLOYMENT_ROUNDING = {
  name: '雇用保険の被保険者負担は賃金総額×負担率。端数は50銭以下切り捨て、50銭1厘以上切り上げ',
  value: '50銭以下切り捨て',
  source: 'https://jsite.mhlw.go.jp/osaka-roudoukyoku/hourei_seido_tetsuzuki/roudou_hoken/hourei_seido/keisan.html',
  effectiveFrom: '（現行）',
  checked: CHECKED_E,
  status: 'primary',
  note: '慣習的な取扱いなどの特約があれば、その端数処理でよい。賃金総額に通勤手当を含むことは一次資料で未確認'
};

var BUSINESS_LABEL = { general: '一般の事業', agri: '農林水産・清酒製造の事業', construction: '建設の事業' };

function normalizeBusiness(v) {
  if (v === null || v === undefined || v === '') return 'general';
  var s = String(v);
  if (s === 'general' || /一般/.test(s)) return 'general';
  if (s === 'agri' || /農林|水産|清酒/.test(s)) return 'agri';
  if (s === 'construction' || /建設/.test(s)) return 'construction';
  return null;
}

// 支給月から年度の料率表を選ぶ（4月支給分から新年度として扱う）。対象外なら null。
function employmentRateSet(year, month) {
  var fiscal = month >= 4 ? year : year - 1;
  for (var i = 0; i < EMPLOYMENT_RATES.length; i++) if (EMPLOYMENT_RATES[i].fiscal === fiscal) return EMPLOYMENT_RATES[i];
  return null;
}

function otherEmploymentRateSet(set) {
  for (var i = 0; i < EMPLOYMENT_RATES.length; i++) if (EMPLOYMENT_RATES[i] !== set) return EMPLOYMENT_RATES[i];
  return null;
}

// ---- src/core/rules/withholding.js
// 源泉所得税（月額表・甲欄）— 電算機計算の特例（令和8年分）
//
// 確認の状態: 'partial'（部分確認）
//   算式の全文は国税庁の PDF にしかなく、このツールの作者はまだ全文を読んでいない。
//   ここの数字は、(1) 検索に出た同 PDF の抜粋（第1表・第3表・第4表の1行目、第2表、端数処理、税率の並び）、
//   (2) 所得税法 第28条・第86条・第89条の年額を 12 で割った値、
//   (3) 公式の計算例（社会保険料等控除後 775,200円・扶養親族等3人 → 59,470円）との一致、で突き合わせたもの。
//   そのため、所得税の指摘は WARN までにしている。

var CHECKED_W = '2026-11-29';

var WITHHOLDING = {
  name: '月額表の甲欄を適用する給与等に対する税額の電算機計算の特例（令和8年分）',
  year: 2026,
  value: {
    // 第1表: 給与所得控除。[この額以下, 率(%), 加算額]。率0は定額。1円未満切り上げ
    salary: [[158333, 0, 54167], [299999, 30, 6667], [549999, 20, 36667], [708330, 10, 91667], [null, 0, 162500]],
    // 第2表: 配偶者（特別）控除・扶養控除。1人あたり
    perDependent: 31667,
    // 第3表: 基礎控除。[この額以下, 控除額]
    basic: [[2120833, 48334], [2162499, 40000], [2204166, 26667], [2245833, 13334], [null, 0]],
    // 第4表: 税額。[課税給与所得金額がこの額以下, 率（1000分の1%）, 控除額]。10円未満四捨五入
    tax: [[162500, 5105, 0], [275000, 10210, 8296], [579166, 20420, 36374], [750000, 23483, 54113],
      [1500000, 33693, 130688], [3333333, 40840, 237893]]
  },
  source: 'https://www.nta.go.jp/publication/pamph/gensen/zeigakuhyo2026/data/denshi_01.pdf',
  sourceNote: '平成24年財務省告示第116号（令和7年財務省告示第123号改正）。所得税法 第28条・第86条・第89条',
  effectiveFrom: '2026-01-01（令和8年1月以後に支払う給与）',
  checked: CHECKED_W,
  status: 'partial',
  note: 'PDF の全文は未確認。月額表（税額表）を使っている場合は、この算式と少し違う額になる'
};

var COMMUTE_LIMIT = {
  name: '通勤手当の非課税限度額（電車・バス）1か月15万円',
  value: 150000,
  source: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2582.htm',
  effectiveFrom: '2016-01-01',
  checked: CHECKED_W,
  status: 'primary'
};

// 社会保険料等控除後の給与等の金額 a と、扶養親族等の数 n から、その月の源泉徴収税額を出す。
// 戻り値: { tax, salaryDeduction, dependentDeduction, basicDeduction, taxable, rate, supported }
function withholdingTax(a, n) {
  var t = WITHHOLDING.value;
  var i;
  var sal = 0;
  for (i = 0; i < t.salary.length; i++) {
    if (t.salary[i][0] === null || a <= t.salary[i][0]) {
      sal = Math.ceil(a * t.salary[i][1] / 100) + t.salary[i][2];
      break;
    }
  }
  var dep = t.perDependent * n;
  var basic = 0;
  for (i = 0; i < t.basic.length; i++) {
    if (t.basic[i][0] === null || a <= t.basic[i][0]) { basic = t.basic[i][1]; break; }
  }
  var b = a - sal - dep - basic;
  if (b < 0) b = 0;
  var res = { tax: 0, salaryDeduction: sal, dependentDeduction: dep, basicDeduction: basic, taxable: b, rate: 0, supported: true };
  if (b === 0) return res;
  for (i = 0; i < t.tax.length; i++) {
    if (b <= t.tax[i][0]) {
      // 率は 1000分の1% 単位の整数なので、10万倍した整数のまま計算して小数の誤差を避ける
      var num = b * t.tax[i][1] - t.tax[i][2] * 100000;
      if (num < 0) num = 0;
      res.tax = Math.floor((num + 500000) / 1000000) * 10;
      res.rate = t.tax[i][1];
      return res;
    }
  }
  res.supported = false;
  return res;
}

// ---- src/core/expected.js
// 公式の規則から「あるべき控除額」を出す。検算（check.js）と、明細1枚の確認（worthit など）の両方が使う。


// ctx を確かめて、計算に使う形にそろえる。問題があれば errors に日本語で入れる。
function resolveContext(ctx) {
  var c = ctx || {};
  var out = { errors: [], year: Number(c.year), month: Number(c.month) };
  if (!(out.year >= 2000 && out.year <= 2100)) out.errors.push('支給する年（year）を西暦で指定してください。例: 2026');
  if (!(out.month >= 1 && out.month <= 12)) out.errors.push('支給する月（month）を 1〜12 で指定してください。');
  out.timing = c.timing === 'same' ? 'same' : 'next';
  if (c.timing && c.timing !== 'same' && c.timing !== 'next') out.errors.push('timing は next（翌月控除）か same（当月控除）です。');
  out.businessType = normalizeBusiness(c.businessType);
  if (!out.businessType) out.errors.push('事業の種類（businessType）は 一般 / 農林水産 / 建設 のどれかです。');
  out.healthRate = null;
  if (c.healthRate !== undefined && c.healthRate !== null && c.healthRate !== '') {
    out.healthRate = Math.round(Number(c.healthRate) * 100);
    if (!(out.healthRate > 0 && out.healthRate < 2000)) out.errors.push('healthRate は健康保険料率を % で指定します。例: 9.5');
  }
  out.careRate = null;
  if (c.careRate !== undefined && c.careRate !== null && c.careRate !== '') {
    out.careRate = Math.round(Number(c.careRate) * 100);
    if (!(out.careRate >= 0 && out.careRate < 500)) out.errors.push('careRate は介護保険料率を % で指定します。例: 1.62');
  }
  out.pref = normalizePref(c.pref);
  if (!out.pref && out.healthRate === null) {
    out.errors.push('都道府県（pref）を指定してください。例: 大阪。協会けんぽの支部の都道府県です。健康保険組合の場合は healthRate で料率を指定します。');
  }
  out.columns = c.columns || null;
  if (out.errors.length === 0) {
    out.payIdx = ymIndex(out.year, out.month);
    out.premiumIdx = out.timing === 'same' ? out.payIdx : out.payIdx - 1;
  }
  return out;
}

// 保険料の月に、介護保険料がかかるか。生年月日がなければ null。
function careApplies(birth, premiumIdx) {
  var b = parseDate(birth);
  if (!b) return null;
  return premiumIdx >= reachMonthIndex(b, CARE_AGE.value[0]) && premiumIdx < reachMonthIndex(b, CARE_AGE.value[1]);
}

function reached(birth, age, premiumIdx) {
  var b = parseDate(birth);
  if (!b) return null;
  return premiumIdx >= reachMonthIndex(b, age);
}

function item(key, label) {
  return { key: key, label: label, applies: false, value: 0, formula: '', rule: '', source: '', effectiveFrom: '', status: 'primary', note: '' };
}

function useRule(it, rule) {
  it.rule = rule.name;
  it.source = rule.source;
  it.effectiveFrom = rule.effectiveFrom;
  it.status = rule.status;
}

function ymLabel(idx) { var p = ymFromIndex(idx); return p.year + '年' + p.month + '月'; }

// 入力（明細1枚ぶん）と ctx から、控除ごとの期待値・規則・出典を返す。
//
// input: { standardMonthly, pensionStandardMonthly?, gross, nonTaxableCommute?, birth?, dependents?,
//          employmentInsured?, taxCategory?, socialInsuranceActual?, residentTax? }
//   standardMonthly が 0 か空なら、社会保険には入っていないものとして扱う。
//   socialInsuranceActual を渡すと、所得税はその額（実際に引かれた社会保険料の合計）を使って計算する。
function expectedDeductions(input, ctx) {
  var c = (ctx && ctx.payIdx !== undefined && ctx.errors) ? ctx : resolveContext(ctx);
  var inp = input || {};
  var res = { ok: c.errors.length === 0, errors: c.errors.slice(), payMonth: null, premiumMonth: null, careApplies: null,
    items: {}, totals: null, notes: [] };
  if (!res.ok) return res;
  res.payMonth = ymFromIndex(c.payIdx);
  res.premiumMonth = ymFromIndex(c.premiumIdx);

  var std = Number(inp.standardMonthly) || 0;
  var gross = Number(inp.gross) || 0;
  var commute = Number(inp.nonTaxableCommute) || 0;
  var deps = Number(inp.dependents) || 0;
  var enrolled = std > 0;

  var health = item('health', '健康保険');
  var care = item('care', '介護保険');
  var support = item('childSupport', '子ども・子育て支援金');
  var pension = item('pension', '厚生年金');
  var employment = item('employment', '雇用保険');
  var tax = item('incomeTax', '所得税');
  res.items = { health: health, care: care, childSupport: support, pension: pension, employment: employment, incomeTax: tax };

  // --- 健康保険・介護保険・支援金
  var set = healthRateSet(c.premiumIdx);
  var hBp = c.healthRate !== null ? c.healthRate : (set ? prefRate(set, c.pref) : null);
  var cBp = c.careRate !== null ? c.careRate : (set ? set.care : null);
  res.rates = { health: hBp, care: cBp, childSupport: childSupportApplies(c.premiumIdx) ? CHILD_SUPPORT.value : 0, healthSet: set };
  var over75 = reached(inp.birth, 75, c.premiumIdx + 1);
  var over70 = reached(inp.birth, 70, c.premiumIdx);
  res.careApplies = careApplies(inp.birth, c.premiumIdx);
  res.over70 = over70; res.over75 = over75;
  if (!enrolled) {
    health.note = care.note = support.note = pension.note = '標準報酬月額がないので、社会保険には入っていないものとして扱いました。';
  } else if (healthGradeIndex(std) < 0) {
    health.applies = care.applies = support.applies = pension.applies = null;
    health.note = '標準報酬月額 ' + yen(std) + ' は等級表にありません。';
    useRule(health, HEALTH_GRADES);
  } else if (hBp === null || cBp === null) {
    health.applies = care.applies = support.applies = null;
    health.note = ymLabel(c.premiumIdx) + '分の保険料率は、このツールの表にありません（対象は 2025年3月分〜2027年2月分）。';
  } else if (over75) {
    health.applies = care.applies = support.applies = null;
    health.note = '75歳以上は後期高齢者医療制度に移るため、健康保険料は検算していません。';
  } else {
    health.applies = true;
    health.rate = hBp; health.base = std;
    health.value = round50(std * hBp, 20000);
    health.formula = yen(std) + ' × ' + pct(hBp) + ' ÷ 2（' + ymLabel(c.premiumIdx) + '分）';
    if (c.healthRate !== null) { health.rule = '指定された健康保険料率'; health.source = ''; health.effectiveFrom = ''; }
    else { health.rule = set.name + '（' + c.pref + ' ' + pct(hBp) + '）'; health.source = set.source; health.effectiveFrom = set.effectiveFrom; health.status = set.status; }

    useRule(care, CARE_AGE);
    care.rate = cBp; care.base = std;
    if (res.careApplies === null) {
      care.applies = null;
      care.note = '生年月日がないので、介護保険料がかかるかどうか分かりません。';
    } else if (res.careApplies) {
      care.applies = true;
      care.value = round50(std * cBp, 20000);
      care.formula = yen(std) + ' × ' + pct(cBp) + ' ÷ 2（40歳〜64歳）';
    } else {
      care.note = ymLabel(c.premiumIdx) + '分の時点で 40歳〜64歳ではないので、介護保険料はかかりません。';
    }

    useRule(support, CHILD_SUPPORT);
    if (res.rates.childSupport > 0) {
      support.applies = true;
      support.rate = res.rates.childSupport; support.base = std;
      support.value = round50(std * res.rates.childSupport, 20000);
      support.formula = yen(std) + ' × ' + pct(res.rates.childSupport) + ' ÷ 2';
    } else {
      support.note = '子ども・子育て支援金は 2026年4月分（5月納付分）から。' + ymLabel(c.premiumIdx) + '分にはまだかかりません。';
    }
  }

  // --- 厚生年金
  if (enrolled && healthGradeIndex(std) >= 0) {
    useRule(pension, PENSION_RATE);
    if (over70) {
      pension.applies = null;
      pension.note = '70歳以上は厚生年金の被保険者でなくなるため、厚生年金保険料は検算していません。';
    } else {
      var pStd = Number(inp.pensionStandardMonthly) || pensionStandard(std);
      pension.applies = true;
      pension.rate = PENSION_RATE.value; pension.base = pStd;
      pension.value = round50(pStd * PENSION_RATE.value, 20000);
      pension.formula = yen(pStd) + ' × ' + pct(PENSION_RATE.value) + ' ÷ 2';
      if (pStd !== std) pension.note = PENSION_RANGE.name + '。健康保険の標準報酬月額 ' + yen(std) + ' とは別の額で計算します。';
    }
  }

  // --- 雇用保険
  var eSet = employmentRateSet(c.year, c.month);
  if (inp.employmentInsured === false) {
    employment.note = '雇用保険の対象外として扱いました。';
  } else if (!eSet) {
    employment.applies = null;
    employment.note = c.year + '年' + c.month + '月支給分の雇用保険料率は、このツールの表にありません（対象は 2025年4月〜2027年3月）。';
  } else {
    var eRate = eSet.value[c.businessType];
    employment.applies = inp.employmentInsured === true ? true : (gross > 0 ? true : false);
    employment.rate = eRate; employment.base = gross;
    employment.value = round50(Math.round(gross) * eRate, 10000);
    employment.formula = yen(gross) + '（通勤手当を含む総支給額） × ' + (eRate / 10) + '/1,000';
    employment.rule = eSet.name + '（' + BUSINESS_LABEL[c.businessType] + ' ' + (eRate / 10) + '/1,000）';
    employment.source = eSet.source; employment.effectiveFrom = eSet.effectiveFrom; employment.status = eSet.status;
    employment.note = EMPLOYMENT_ROUNDING.name;
  }

  // --- 所得税
  useRule(tax, WITHHOLDING);
  var cat = inp.taxCategory === undefined || inp.taxCategory === null ? '' : String(inp.taxCategory);
  var siExpected = health.value + care.value + support.value + pension.value + employment.value;
  var si = (inp.socialInsuranceActual !== undefined && inp.socialInsuranceActual !== null) ? Number(inp.socialInsuranceActual) : siExpected;
  res.taxBase = null;
  if (/乙|丙/.test(cat)) {
    tax.applies = null;
    tax.note = '甲欄だけを検算します（乙欄・丙欄は対象外）。';
  } else if (c.year !== WITHHOLDING.year) {
    tax.applies = null;
    tax.note = c.year + '年分の源泉徴収税額は、このツールの表にありません（対象は 2026年分）。';
  } else {
    var a = Math.round(gross - commute - si);
    var w = withholdingTax(a, deps);
    res.taxBase = { afterSocialInsurance: a, dependents: deps, detail: w };
    if (!w.supported) {
      tax.applies = null;
      tax.note = '課税給与所得金額が月 3,333,333円を超えるため、対象外です。';
    } else {
      tax.applies = true;
      tax.value = w.tax;
      tax.base = a;
      tax.rate = w.rate;
      tax.formula = '社会保険料等控除後 ' + yen(a) + ' − 給与所得控除 ' + yen(w.salaryDeduction) +
        ' − 扶養 ' + yen(w.dependentDeduction) + '（' + deps + '人） − 基礎控除 ' + yen(w.basicDeduction) +
        ' = ' + yen(w.taxable) + ' → 税額 ' + yen(w.tax);
      tax.note = WITHHOLDING.note;
    }
  }

  var total = siExpected + tax.value + (Number(inp.residentTax) || 0);
  res.totals = { socialInsurance: siExpected, incomeTax: tax.value, residentTax: Number(inp.residentTax) || 0,
    deductions: total, takeHome: gross - total };
  res.rounding = HALF_AND_ROUNDING;
  return res;
}

// ---- src/core/columns.js
// 見出しの行から、どの列が何かを決める。


var FIELD_LABELS = {
  name: '氏名', birth: '生年月日', dependents: '扶養人数', standard: '標準報酬月額', pensionStandard: '厚生年金の標準報酬月額',
  taxCategory: '税区分（甲・乙）', employmentInsured: '雇用保険の対象', earnings: '支給（課税）', commute: '通勤手当（非課税）',
  gross: '総支給額', health: '健康保険', care: '介護保険', childSupport: '子ども・子育て支援金', pension: '厚生年金',
  employment: '雇用保険', incomeTax: '所得税', residentTax: '住民税', otherDeductions: 'その他の控除',
  totalDeductions: '控除合計', net: '差引支給額', ignore: '（使わない列）'
};

// 複数の列を持てる項目
var MULTI = { earnings: true, otherDeductions: true, ignore: true };

// 上から順に試し、最初に当たったものに決める。
var PATTERNS = [
  ['name', /^(氏名|名前|従業員名|社員名|従業員|社員|スタッフ名?)$/],
  ['birth', /生年月日|誕生日/],
  ['dependents', /扶養/],
  ['pensionStandard', /厚生年金.*標準報酬|標準報酬.*厚生年金|厚年.*標準|標準報酬.*厚年/],
  ['standard', /標準報酬/],
  ['taxCategory', /税区分|税額表|甲乙|源泉区分|税表/],
  ['employmentInsured', /(雇用保険|雇保).*(対象|加入|区分|有無)/],
  ['commute', /非課税.*通勤|通勤.*非課税/],
  ['earnings', /通勤.*課税|課税.*通勤/],
  ['commute', /通勤|交通費/],
  ['gross', /^(総支給額?|支給合計額?|支給額合計|支給総額|支給計|総額)$/],
  ['totalDeductions', /^(控除合計額?|控除額合計|控除計|総控除額?|控除総額)$/],
  ['net', /^(差引支給額?|差引額|差引支払額|手取り?額?|振込額|銀行振込額?)$/],
  ['care', /介護/],
  ['childSupport', /子ども|こども|子供|子育て|支援金/],
  ['health', /健康保険|健保/],
  ['pension', /厚生年金|厚年/],
  ['employment', /雇用保険|雇保/],
  ['incomeTax', /所得税|源泉税|源泉徴収/],
  ['residentTax', /住民税|市民税|県民税|市県民税|市町村民税/],
  ['ignore', /課税対象|課税支給|課税合計|非課税合計|非課税計|課税計|社会保険料?合計|社保合計|社会保険料?計/],
  ['otherDeductions', /控除|天引|積立|組合費|社宅|寮費|貸付|返済|財形|食事代|親睦|旅行/],
  ['earnings', /基本給|手当/],
  ['ignore',/備考|メモ|部署|所属|役職$|年齢|入社|支給日|年月|月分|出勤|欠勤|日数|時間数?$|時給|日給$|単価|勤務|番号|コード|^no\.?$|^id$|区分$|形態$/],
  ['earnings', /基本給|手当|給$|給与$|残業|時間外|歩合|報酬|深夜|休日|賃金|インセンティブ|支給/]
];

function normalizeHeader(h) {
  if (h === null || h === undefined) return '';
  return toHalfWidth(String(h)).replace(/\s+/g, '').replace(/[\[\]【】〔〕]/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')').toLowerCase();
}

function guessField(header) {
  var h = normalizeHeader(header);
  if (h === '') return 'ignore';
  for (var i = 0; i < PATTERNS.length; i++) if (PATTERNS[i][1].test(h)) return PATTERNS[i][0];
  return null;
}

// headers: 見出しの配列。overrides: { 項目名: '見出し' または ['見出し', ...] }（項目名は health などの英字か、FIELD_LABELS の日本語）
// 戻り値: { fields: { 項目: 列番号 | [列番号] }, unknown: [見出し], unknownIndex: [列番号], used: [{ header, field }], errors: [] }
function detectColumns(headers, overrides) {
  var res = { fields: {}, unknown: [], unknownIndex: [], used: [], errors: [] };
  var assigned = [];
  var i, key;
  var norm = [];
  for (i = 0; i < headers.length; i++) { norm.push(normalizeHeader(headers[i])); assigned.push(undefined); }

  function fieldKey(k) {
    if (FIELD_LABELS[k]) return k;
    for (var f in FIELD_LABELS) if (FIELD_LABELS.hasOwnProperty(f) && normalizeHeader(FIELD_LABELS[f]) === normalizeHeader(k)) return f;
    var g = guessField(k);
    return g && g !== 'ignore' ? g : null;
  }
  function put(field, col) {
    assigned[col] = field;
    if (MULTI[field]) { if (!res.fields[field]) res.fields[field] = []; res.fields[field].push(col); }
    else res.fields[field] = col;
  }

  if (overrides) {
    for (key in overrides) {
      if (!overrides.hasOwnProperty(key)) continue;
      var f = fieldKey(key);
      if (!f) { res.errors.push('列の指定「' + key + '」が、どの項目のことか分かりません。'); continue; }
      var list = Object.prototype.toString.call(overrides[key]) === '[object Array]' ? overrides[key] : [overrides[key]];
      for (var j = 0; j < list.length; j++) {
        var want = normalizeHeader(list[j]);
        var found = -1;
        for (i = 0; i < norm.length; i++) if (norm[i] === want) { found = i; break; }
        if (found < 0) res.errors.push('列の指定「' + key + '=' + list[j] + '」の見出しが、表にありません。');
        else if (assigned[found] === undefined) put(f, found);
      }
    }
  }

  for (i = 0; i < headers.length; i++) {
    if (assigned[i] !== undefined) continue;
    var g = guessField(headers[i]);
    if (g === null) { res.unknown.push(String(headers[i])); res.unknownIndex.push(i); assigned[i] = null; continue; }
    if (!MULTI[g] && res.fields[g] !== undefined) {
      // 同じ項目に 2 つめの列が当たった。あとの列は使わない。
      res.unknown.push(String(headers[i]));
      res.unknownIndex.push(i);
      assigned[i] = null;
      continue;
    }
    put(g, i);
  }
  for (i = 0; i < headers.length; i++) {
    if (assigned[i]) res.used.push({ header: String(headers[i]), field: assigned[i] });
  }
  return res;
}

// ---- src/core/check.js
// 検算の本体。1行ぶん（checkRow）と、表まるごと（checkSheet）。
// 元のデータは読むだけで、書き換えない。


var ARITHMETIC = { name: '足し算・引き算（支給の合計、控除の合計、差引支給額）', source: '', effectiveFrom: '', status: 'primary' };
var FORMAT = { name: '金額は半角の数字で入れる', source: '', effectiveFrom: '', status: 'primary' };

function finding(severity, code, item, expected, actual, rule, reason) {
  var sev = severity;
  // 一次資料で全文を確認できていない規則は、ERROR にしない
  if (rule && rule.status === 'partial' && sev === 'ERROR') sev = 'WARN';
  var diff = (typeof expected === 'number' && typeof actual === 'number') ? actual - expected : null;
  return { severity: sev, code: code, item: item, expected: expected, actual: actual, diff: diff,
    rule: rule ? rule.name : '', source: rule ? (rule.source || '') : '', effectiveFrom: rule ? (rule.effectiveFrom || '') : '',
    status: rule ? (rule.status || 'primary') : 'primary', reason: reason };
}

function truthy(v) {
  if (v === true || v === false) return v;
  if (v === null || v === undefined) return undefined;
  var s = String(v).replace(/\s+/g, '');
  if (s === '') return undefined;
  if (/^(×|✕|x|X|対象外|未加入|非加入|無|なし|0|false|no|役員|除外)$/.test(s)) return false;
  if (/^(○|〇|◯|✓|対象|加入|有|あり|1|true|yes)$/.test(s)) return true;
  return undefined;
}

// 等級を k だけずらした標準報酬月額。表の外なら null。
function shiftedStandard(std, k) {
  var i = healthGradeIndex(std);
  if (i < 0) return null;
  var j = i + k;
  if (j < 0 || j >= HEALTH_GRADES.value.length) return null;
  return HEALTH_GRADES.value[j][0];
}

// 料率の組（bps の配列）から、正しいと認める額の一覧を出す（まとめて端数処理 / 別々に端数処理）。
function acceptable(std, bps) {
  var total = 0, sum = 0, i;
  for (i = 0; i < bps.length; i++) { total += bps[i]; sum += round50(std * bps[i], 20000); }
  var a = round50(std * total, 20000);
  return a === sum ? [a] : [a, sum];
}

function has(list, v) {
  for (var i = 0; i < list.length; i++) if (list[i] === v) return true;
  return false;
}

function ageText(birth, premiumIdx) {
  var b = parseDate(birth);
  if (!b) return '';
  var p = ymFromIndex(premiumIdx);
  var s40 = ymFromIndex(reachMonthIndex(b, 40));
  var s65 = ymFromIndex(reachMonthIndex(b, 65) - 1);
  return '生年月日 ' + b.y + '/' + b.m + '/' + b.d + ' の人に介護保険料がかかるのは ' + s40.year + '年' + s40.month + '月分から ' +
    s65.year + '年' + s65.month + '月分まで（' + p.year + '年' + p.month + '月分を見ています' +
    (b.d === 1 ? '。1日生まれは、誕生日の前日が前の月になるので1か月早くなります' : '') + '）';
}

function timingHint(c) {
  return c.timing === 'next'
    ? '（このツールは「' + c.month + '月支給の給与から、前の月の分の保険料を引く」として見ています。その月の分を引いている会社は、設定を「当月分を引く」に変えてください。コマンドでは --timing same）'
    : '（このツールは「' + c.month + '月支給の給与から、その月の分の保険料を引く」として見ています）';
}

// ---- 健康保険・介護保険・支援金
function checkSocial(p, exp, c, out) {
  var std = p.standard;
  var H = p.health, C = p.care, S = p.childSupport, P = p.pension;
  var paid = (H || 0) + (C || 0) + (S || 0) + (P || 0);
  if (!(std > 0)) {
    if (paid > 0) {
      out.push(finding('WARN', 'NO_STANDARD', '標準報酬月額', null, null, HEALTH_GRADES,
        '社会保険料が ' + yen(paid) + ' 引かれていますが、標準報酬月額が空欄なので検算できません。標準報酬月額の列に、年金事務所から通知された額を入れてください。'));
    }
    return;
  }
  if (healthGradeIndex(std) < 0) {
    out.push(finding('ERROR', 'BAD_STANDARD', '標準報酬月額', null, std, HEALTH_GRADES,
      '標準報酬月額 ' + yen(std) + ' は等級表にない額です。表にある額は 58,000円、68,000円、…、' +
      yen(HEALTH_GRADES.value[healthGradeIndexForPay(std)][0]) + '、… です。給与の額をそのまま入れていないか確かめてください。このため社会保険料は検算していません。'));
    return;
  }
  var it = exp.items;

  // --- 厚生年金
  if (it.pension.applies === true && P !== null) {
    if (P !== it.pension.value) out.push(diagnosePension(p, exp, c));
  } else if (it.pension.applies === null && it.pension.note) {
    out.push(finding('INFO', 'PENSION_SKIPPED', '厚生年金', null, P, PENSION_RATE, it.pension.note));
  }

  // --- 健康保険まわり
  if (it.health.applies !== true) {
    if (it.health.note) out.push(finding('INFO', 'HEALTH_SKIPPED', '健康保険', null, H, HEALTH_GRADES, it.health.note));
    return;
  }
  if (H === null) return;
  var hBp = exp.rates.health, cBp = exp.rates.care, sBp = exp.rates.childSupport;
  var careKnown = exp.careApplies !== null;
  var hyps = careKnown ? [exp.careApplies] : [false, true];
  var best = null;
  for (var k = 0; k < hyps.length; k++) {
    var r = socialUnder(p, std, hBp, hyps[k] ? cBp : 0, sBp);
    r.care = hyps[k];
    if (r.ok) { best = r; break; }
    if (!best) best = r;
  }
  if (!careKnown) {
    out.push(finding('INFO', 'NO_BIRTH', '介護保険', null, C, CARE_AGE,
      '生年月日がないので、介護保険料がかかる年齢（40歳〜64歳）かどうかは見ていません。' +
      (best.ok ? '健康保険料は、介護保険料が' + (best.care ? 'かかる' : 'かからない') + '場合の額と一致しています。' : '')));
  }
  if (best.ok) return;
  diagnoseHealth(p, exp, c, best, out);
}

// 介護 cBp（かからないなら 0）、支援金 sBp（まだなら 0）のもとで、列ごとの期待値と合否を出す。
function socialUnder(p, std, hBp, cBp, sBp) {
  var H = p.health || 0, C = p.care || 0, S = p.childSupport || 0;
  var careSeparate = C > 0 || (p.hasCareCol && cBp === 0);
  var supportSeparate = S > 0 || (p.hasSupportCol && sBp === 0);
  var healthBps = [hBp];
  if (!careSeparate && cBp > 0) healthBps.push(cBp);
  if (!supportSeparate && sBp > 0) healthBps.push(sBp);
  var res = { ok: false, healthBps: healthBps, careSeparate: careSeparate, supportSeparate: supportSeparate,
    health: acceptable(std, healthBps), care: [round50(std * cBp, 20000)], support: [round50(std * sBp, 20000)], cBp: cBp, sBp: sBp };
  var okH = has(res.health, H);
  var okC = !careSeparate || has(res.care, C);
  var okS = !supportSeparate || has(res.support, S);
  if (okH && okC && okS) { res.ok = true; return res; }
  // 合計をまとめて端数処理してから列に分けた場合（各列の差が1円以内で、合計が合う）
  var all = [hBp];
  if (cBp > 0) all.push(cBp);
  if (sBp > 0) all.push(sBp);
  var total = H + C + S;
  if (has(acceptable(std, all), total) && Math.abs(H - res.health[0]) <= 1 &&
      (!careSeparate || Math.abs(C - res.care[0]) <= 1) && (!supportSeparate || Math.abs(S - res.support[0]) <= 1)) {
    res.ok = true; return res;
  }
  res.okH = okH; res.okC = okC; res.okS = okS;
  return res;
}

function gradeWord(k) { return Math.abs(k) + '等級' + (k < 0 ? '下' : '上'); }

function diagnoseHealth(p, exp, c, r, out) {
  var std = p.standard;
  var H = p.health || 0, C = p.care || 0, S = p.childSupport || 0;
  var hBp = exp.rates.health, cAll = exp.rates.care, sBp = exp.rates.childSupport;
  var set = exp.rates.healthSet;
  var hRule = { name: exp.items.health.rule, source: exp.items.health.source, effectiveFrom: exp.items.health.effectiveFrom, status: exp.items.health.status };
  var premium = exp.premiumMonth.year + '年' + exp.premiumMonth.month + '月分';
  var k, v, other;

  // --- 介護保険の列
  if (r.careSeparate && !r.okC) {
    if (r.cBp === 0) {
      out.push(finding('ERROR', 'CARE_NOT_ELIGIBLE', '介護保険', 0, C, CARE_AGE,
        '介護保険料が ' + yen(C) + ' 引かれていますが、' + premium + 'の時点で 40歳〜64歳ではありません。' + ageText(p.birth, c.premiumIdx) + '。' + timingHint(c)));
    } else {
      var why = '';
      other = set ? otherHealthRateSet(set) : null;
      if (other && C === round50(std * other.care, 20000)) why = other.fiscal + '年度の介護保険料率（' + pct(other.care) + '）で計算した額と一致します。' + premium + 'の料率は ' + pct(r.cBp) + ' です。' + timingHint(c);
      for (k = -3; k <= 3 && !why; k++) {
        v = shiftedStandard(std, k);
        if (k !== 0 && v && C === round50(v * r.cBp, 20000)) why = '標準報酬月額 ' + yen(v) + '（' + gradeWord(k) + '）で計算した額と一致します。';
      }
      if (!why && C === round50(std * r.cBp * 2, 20000)) why = '折半する前の全額と一致します。本人の負担は半分です。';
      if (!why) why = '標準報酬月額 ' + yen(std) + ' × ' + pct(r.cBp) + ' ÷ 2 の額と合いません。';
      out.push(finding(Math.abs(C - r.care[0]) === 1 ? 'WARN' : 'ERROR', 'CARE_MISMATCH', '介護保険', r.care[0], C, CARE_AGE, why));
    }
  }

  // --- 支援金の列
  if (r.supportSeparate && !r.okS) {
    if (r.sBp === 0) {
      out.push(finding('WARN', 'SUPPORT_EARLY', '子ども・子育て支援金', 0, S, CHILD_SUPPORT,
        '子ども・子育て支援金が ' + yen(S) + ' 引かれていますが、支援金は 2026年4月分（5月納付分）からです。' + premium + 'にはまだかかりません。' + timingHint(c)));
    } else {
      out.push(finding('WARN', 'SUPPORT_MISMATCH', '子ども・子育て支援金', r.support[0], S, CHILD_SUPPORT,
        '標準報酬月額 ' + yen(std) + ' × ' + pct(r.sBp) + ' ÷ 2 の額と合いません。'));
    }
  }

  // --- 健康保険の列
  if (r.okH) return;
  var e = r.health[0];
  var label = '健康保険';
  var parts = '健康保険 ' + pct(hBp);
  if (!r.careSeparate && r.cBp > 0) parts += ' ＋ 介護保険 ' + pct(r.cBp);
  if (!r.supportSeparate && r.sBp > 0) parts += ' ＋ 支援金 ' + pct(r.sBp);
  var base = '標準報酬月額 ' + yen(std) + ' ×（' + parts + '）÷ 2 = ' + yen(e) + ' のはずです。';

  function without(bp) { var a = []; for (var i = 0; i < r.healthBps.length; i++) if (r.healthBps[i] !== bp) a.push(r.healthBps[i]); return a; }

  // 介護保険が入っている（かからない人）
  if (r.cBp === 0 && !r.careSeparate && cAll > 0 && has(acceptable(std, r.healthBps.concat([cAll])), H)) {
    out.push(finding('ERROR', 'CARE_NOT_ELIGIBLE', label, e, H, CARE_AGE,
      '介護保険料（' + pct(cAll) + '）を足した額と一致します。' + premium + 'の時点で 40歳〜64歳ではないので、介護保険料はかかりません。' + ageText(p.birth, c.premiumIdx) + '。' + timingHint(c)));
    return;
  }
  // 介護保険が入っていない（かかる人）
  if (r.cBp > 0 && !r.careSeparate && has(acceptable(std, without(r.cBp)), H)) {
    if (p.hasCareCol) {
      out.push(finding('ERROR', 'CARE_MISSING', '介護保険', round50(std * r.cBp, 20000), C, CARE_AGE,
        '介護保険料が引かれていません。' + premium + 'の時点で 40歳〜64歳なので、介護保険料（標準報酬月額 ' + yen(std) + ' × ' + pct(r.cBp) + ' ÷ 2）がかかります。' + ageText(p.birth, c.premiumIdx) + '。' + timingHint(c)));
    } else {
      out.push(finding('ERROR', 'CARE_MISSING', label, e, H, CARE_AGE,
        '介護保険料（' + pct(r.cBp) + '）を足していない額と一致します。' + premium + 'の時点で 40歳〜64歳なので、介護保険料がかかります。' + ageText(p.birth, c.premiumIdx) + '。' + timingHint(c)));
    }
    return;
  }
  // 支援金が入っていない
  if (r.sBp > 0 && !r.supportSeparate && has(acceptable(std, without(r.sBp)), H)) {
    if (p.hasSupportCol) {
      out.push(finding('WARN', 'SUPPORT_MISSING', '子ども・子育て支援金', round50(std * r.sBp, 20000), S, CHILD_SUPPORT,
        '子ども・子育て支援金が引かれていません。支援金は 2026年4月分（5月納付分）から、健康保険料と一緒に徴収されます（標準報酬月額 ' + yen(std) + ' × ' + pct(r.sBp) + ' ÷ 2）。' + timingHint(c)));
    } else {
      out.push(finding('WARN', 'SUPPORT_MISSING', '子ども・子育て支援金', e, H, CHILD_SUPPORT,
        '子ども・子育て支援金（' + pct(r.sBp) + ' の半分）を足していない額と一致します。支援金は 2026年4月分（5月納付分）から健康保険料と一緒に徴収されます。別の列で引いている場合は、その列の見出しに「支援金」と入れてください。' + timingHint(c)));
    }
    return;
  }
  // 支援金がまだなのに入っている
  if (r.sBp === 0 && !r.supportSeparate && has(acceptable(std, r.healthBps.concat([CHILD_SUPPORT.value])), H)) {
    out.push(finding('WARN', 'SUPPORT_EARLY', '子ども・子育て支援金', e, H, CHILD_SUPPORT,
      '子ども・子育て支援金（0.23% の半分）を足した額と一致します。支援金は 2026年4月分（5月納付分）からで、' + premium + 'にはまだかかりません。' + timingHint(c)));
    return;
  }
  // 別の年度の料率
  other = (set && c.healthRate === null) ? otherHealthRateSet(set) : null;
  if (other) {
    var oBps = [prefRate(other, c.pref)];
    if (!r.careSeparate && r.cBp > 0) oBps.push(other.care);
    if (!r.supportSeparate && r.sBp > 0) oBps.push(r.sBp);
    var oBps2 = [oBps[0]];
    if (!r.careSeparate && r.cBp > 0) oBps2.push(other.care);
    if (has(acceptable(std, oBps), H) || has(acceptable(std, oBps2), H)) {
      out.push(finding('ERROR', 'OLD_RATE', label, e, H, hRule,
        other.fiscal + '年度の料率（' + c.pref + ' ' + pct(oBps[0]) + (oBps.length > 1 && !r.careSeparate && r.cBp > 0 ? '、介護 ' + pct(other.care) : '') +
        '）で計算した額と一致します。' + premium + 'の料率は ' + pct(hBp) + (!r.careSeparate && r.cBp > 0 ? '（介護 ' + pct(r.cBp) + '）' : '') + ' です。' + base + timingHint(c)));
      return;
    }
  }
  // 等級ちがい
  for (k = -3; k <= 3; k++) {
    v = shiftedStandard(std, k);
    if (k !== 0 && v && has(acceptable(v, r.healthBps), H)) {
      out.push(finding('ERROR', 'WRONG_GRADE', label, e, H, HEALTH_GRADES,
        '標準報酬月額 ' + yen(v) + '（' + gradeWord(k) + '）で計算した額と一致します。標準報酬月額の列は ' + yen(std) + ' です。どちらが年金事務所の決定通知と合っているか確かめてください。' + base));
      return;
    }
  }
  // 折半していない
  if (H === round50(std * sumBps(r.healthBps) * 2, 20000)) {
    out.push(finding('ERROR', 'NOT_HALVED', label, e, H, HALF_AND_ROUNDING, '折半する前の全額（事業主負担と本人負担の合計）と一致します。本人から引くのは半分です。' + base));
    return;
  }
  // ほかの都道府県の料率
  if (set && c.healthRate === null) {
    var hit = [];
    for (var b = 900; b <= 1100; b++) {
      if (b === hBp) continue;
      var tryBps = [b].concat(without(hBp));
      if (has(acceptable(std, tryBps), H)) { var names = prefsWithRate(set, b); for (var n = 0; n < names.length; n++) hit.push(names[n] + ' ' + pct(b)); }
    }
    if (hit.length > 0) {
      out.push(finding('ERROR', 'WRONG_PREF', label, e, H, hRule,
        '別の都道府県の料率（' + hit.slice(0, 3).join('、') + '）で計算した額と一致します。指定された都道府県は ' + c.pref + '（' + pct(hBp) + '）です。' + base));
      return;
    }
  }
  // 端数
  if (Math.abs(H - e) === 1) {
    out.push(finding('WARN', 'ROUNDING', label, e, H, HALF_AND_ROUNDING,
      '1円違います。端数は「50銭以下は切り捨て、50銭を超えたら切り上げ」です（' + yen(std) + ' ×（' + parts + '）÷ 2 = ' + exactText(std, sumBps(r.healthBps), 20000) +
      '円）。労使の特約（会社で前から決めている端数の扱い）があれば、そのままで構いません。ほかの人・ほかの月も同じ向きで処理しているかを見てください。'));
    return;
  }
  out.push(finding('ERROR', 'HEALTH_MISMATCH', label, e, H, hRule, base + '原因は特定できませんでした。' + timingHint(c)));
}

function sumBps(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }

function exactText(mult, bp, den) {
  var v = mult * bp / den;
  var s = String(Math.round(v * 1000) / 1000);
  return s;
}

function diagnosePension(p, exp, c) {
  var std = p.standard, P = p.pension;
  var e = exp.items.pension.value;
  var pStd = exp.items.pension.base;
  var base = '標準報酬月額 ' + yen(pStd) + ' × ' + pct(PENSION_RATE.value) + ' ÷ 2 = ' + yen(e) + ' のはずです。';
  if (pStd !== std && P === round50(std * PENSION_RATE.value, 20000)) {
    return finding('ERROR', 'PENSION_RANGE', '厚生年金', e, P, PENSION_RANGE,
      '健康保険の標準報酬月額 ' + yen(std) + ' のまま計算した額と一致します。厚生年金の標準報酬月額は 88,000円〜650,000円の範囲なので、' + yen(pStd) + ' で計算します。' + base);
  }
  for (var k = -3; k <= 3; k++) {
    var v = shiftedStandard(std, k);
    if (k !== 0 && v && v >= PENSION_RANGE.value[0] && v <= PENSION_RANGE.value[1] && P === round50(v * PENSION_RATE.value, 20000)) {
      return finding('ERROR', 'WRONG_GRADE', '厚生年金', e, P, PENSION_RANGE,
        '標準報酬月額 ' + yen(v) + '（' + gradeWord(k) + '）で計算した額と一致します。標準報酬月額の列は ' + yen(std) + ' です。どちらが年金事務所の決定通知と合っているか確かめてください。' + base);
    }
  }
  if (P === round50(pStd * PENSION_RATE.value * 2, 20000)) {
    return finding('ERROR', 'NOT_HALVED', '厚生年金', e, P, HALF_AND_ROUNDING, '折半する前の全額と一致します。本人から引くのは半分です。' + base);
  }
  if (P === 0) {
    return finding('ERROR', 'PENSION_MISSING', '厚生年金', e, P, PENSION_RATE, '標準報酬月額があるのに、厚生年金保険料が引かれていません。' + base);
  }
  if (Math.abs(P - e) === 1) {
    return finding('WARN', 'ROUNDING', '厚生年金', e, P, HALF_AND_ROUNDING,
      '1円違います。端数は「50銭以下は切り捨て、50銭を超えたら切り上げ」です。労使の特約で別の端数処理にしている場合は、そのままで構いません。' + base);
  }
  return finding('ERROR', 'PENSION_MISMATCH', '厚生年金', e, P, PENSION_RATE, base + '原因は特定できませんでした。');
}

// ---- 雇用保険
function checkEmployment(p, exp, c, out) {
  var E = p.employment;
  if (E === null) return;
  var it = exp.items.employment;
  var gross = p.gross;
  if (p.employmentInsured === false) {
    if (E > 0) out.push(finding('ERROR', 'EMP_NOT_INSURED', '雇用保険', 0, E, EMPLOYMENT_ROUNDING,
      '雇用保険の対象外とされているのに、雇用保険料が ' + yen(E) + ' 引かれています。'));
    return;
  }
  var set = employmentRateSet(c.year, c.month);
  if (!set) { out.push(finding('INFO', 'EMP_SKIPPED', '雇用保険', null, E, EMPLOYMENT_ROUNDING, it.note)); return; }
  if (gross === null) return;
  var rule = { name: it.rule, source: it.source, effectiveFrom: it.effectiveFrom, status: it.status };
  var e = it.value;
  if (E === e) return;
  var rate = set.value[c.businessType];
  var base = '総支給額 ' + yen(gross) + ' × ' + (rate / 10) + '/1,000 = ' + yen(e) + ' のはずです。';
  if (E === 0) {
    if (p.employmentInsured === true) {
      out.push(finding('ERROR', 'EMP_MISSING', '雇用保険', e, E, rule, '雇用保険の対象なのに、雇用保険料が引かれていません。' + base));
    } else {
      out.push(finding('INFO', 'EMP_ZERO', '雇用保険', e, E, rule,
        '雇用保険料が 0円です。週20時間未満のパートや役員など、雇用保険に入っていない人ならこのままで構いません。入っている人なら ' + yen(e) + ' です。' +
        '「雇用保険対象」の列に ○ か × を入れると、はっきり判定します。'));
    }
    return;
  }
  var g = Math.round(gross);
  var other = otherEmploymentRateSet(set);
  if (other && E === round50(g * other.value[c.businessType], 10000)) {
    var oRate = other.value[c.businessType] / 10;
    if (c.month === 4 && other.fiscal === set.fiscal - 1) {
      out.push(finding('INFO', 'EMP_TRANSITION', '雇用保険', e, E, rule,
        '前の年度の率（' + oRate + '/1,000）で計算した額と一致します。4月は料率が切り替わる月で、どの給与から新しい率（' + (rate / 10) +
        '/1,000）にするかは賃金の締切日によります。労働局かハローワークの案内で確かめてください。'));
    } else {
      out.push(finding('ERROR', 'OLD_RATE', '雇用保険', e, E, rule,
        other.fiscal + '年度の率（' + oRate + '/1,000）で計算した額と一致します。' + c.year + '年' + c.month + '月支給分の率は ' + (rate / 10) + '/1,000 です。' + base));
    }
    return;
  }
  var sets = [set, other];
  for (var i = 0; i < sets.length; i++) {
    if (sets[i] && E === round50(g * sets[i].employer[c.businessType], 10000)) {
      out.push(finding('ERROR', 'EMPLOYER_RATE', '雇用保険', e, E, rule,
        '事業主が負担する率（' + (sets[i].employer[c.businessType] / 10) + '/1,000）で計算した額と一致します。本人から引くのは労働者負担の率（' + (rate / 10) + '/1,000）です。' + base));
      return;
    }
  }
  if (p.commute > 0 && E === round50(Math.round(gross - p.commute) * rate, 10000)) {
    out.push(finding('WARN', 'EMP_COMMUTE', '雇用保険', e, E, rule,
      '通勤手当 ' + yen(p.commute) + ' を除いた額に率を掛けた額と一致します。雇用保険料は、通勤手当を含む賃金の総額に掛けます（この点は労働局の案内で確かめてください）。' + base));
    return;
  }
  for (var bt in set.value) {
    if (set.value.hasOwnProperty(bt) && bt !== c.businessType && E === round50(g * set.value[bt], 10000)) {
      out.push(finding('WARN', 'EMP_BUSINESS', '雇用保険', e, E, rule,
        BUSINESS_LABEL[bt] + 'の率（' + (set.value[bt] / 10) + '/1,000）で計算した額と一致します。このツールは「' + BUSINESS_LABEL[c.businessType] + '」として見ています。事業の種類の指定を確かめてください。'));
      return;
    }
  }
  if (Math.abs(E - e) === 1) {
    out.push(finding('WARN', 'ROUNDING', '雇用保険', e, E, EMPLOYMENT_ROUNDING,
      '1円違います。端数は「50銭以下は切り捨て、50銭1厘以上は切り上げ」です（' + yen(gross) + ' × ' + (rate / 10) + '/1,000 = ' + exactText(g, rate, 10000) +
      '円）。慣習的な特約で別の端数処理にしている場合は、そのままで構いません。'));
    return;
  }
  out.push(finding('ERROR', 'EMP_MISMATCH', '雇用保険', e, E, rule, base + '原因は特定できませんでした。'));
}

// ---- 所得税（部分確認の規則なので、指摘は WARN まで）
function checkTax(p, exp, c, out) {
  var T = p.incomeTax;
  if (T === null) return;
  var it = exp.items.incomeTax;
  if (it.applies !== true) {
    if (T > 0 || /乙|丙/.test(String(p.taxCategory || ''))) out.push(finding('INFO', 'TAX_SKIPPED', '所得税', null, T, WITHHOLDING, it.note));
    return;
  }
  var e = it.value;
  if (T === e) return;
  var a = exp.taxBase.afterSocialInsurance;
  var n = exp.taxBase.dependents;
  var rate = exp.taxBase.detail.rate || WITHHOLDING.value.tax[0][1];
  var tol = Math.ceil(3000 * rate / 100000) + 10;
  var base = '電算機計算の特例の算式では、' + it.formula + ' です。';
  function near(x) { return Math.abs(T - x) <= tol; }
  var k, t;
  // まず、よくある原因と「ぴったり」一致するか
  var cands = [];
  for (k = 0; k <= 10; k++) if (k !== n) cands.push(['DEP', k, withholdingTax(a, k).tax]);
  if (p.commute > 0) cands.push(['COMMUTE', 0, withholdingTax(a + Math.round(p.commute), n).tax]);
  cands.push(['NO_SI', 0, withholdingTax(a + Math.round(p.socialActual), n).tax]);
  if (p.commute > 0) cands.push(['COMMUTE_DEP0', 0, withholdingTax(a + Math.round(p.commute), 0).tax]);
  var hitC = null;
  for (k = 0; k < cands.length && !hitC; k++) if (cands[k][2] === T && cands[k][2] !== e) hitC = cands[k];
  if (!hitC && !near(e)) for (k = 0; k < cands.length && !hitC; k++) if (near(cands[k][2]) && Math.abs(cands[k][2] - e) > tol * 2) hitC = cands[k];
  if (hitC) {
    t = hitC[0];
    if (t === 'DEP') {
      out.push(finding('WARN', 'TAX_DEPENDENTS', '所得税', e, T, WITHHOLDING,
        '扶養親族等を ' + hitC[1] + '人として計算した額（' + yen(hitC[2]) + '）と' + (hitC[2] === T ? '一致' : 'ほぼ一致') + 'します。扶養人数の列は ' + n +
        '人です。扶養控除等申告書の人数と、税額の計算に使った人数を確かめてください。' + base));
    } else if (t === 'COMMUTE' || t === 'COMMUTE_DEP0') {
      out.push(finding('WARN', 'TAX_COMMUTE', '所得税', e, T, COMMUTE_LIMIT_PARTIAL,
        '非課税の通勤手当 ' + yen(p.commute) + ' を課税の対象に入れて計算した額（' + yen(hitC[2]) + '）と' + (hitC[2] === T ? '一致' : 'ほぼ一致') + 'します。' +
        (t === 'COMMUTE_DEP0' ? '扶養親族等も 0人で計算されているようです。' : '') + '通勤手当は月15万円まで非課税です。' + base));
    } else {
      out.push(finding('WARN', 'TAX_NO_SI', '所得税', e, T, WITHHOLDING,
        '社会保険料（' + yen(p.socialActual) + '）を引かずに計算した額（' + yen(hitC[2]) + '）と' + (hitC[2] === T ? '一致' : 'ほぼ一致') + 'します。税額は、社会保険料を引いた後の額から求めます。' + base));
    }
    return;
  }
  if (near(e)) {
    out.push(finding('INFO', 'TAX_TABLE_RANGE', '所得税', e, T, WITHHOLDING,
      '算式で出した額と ' + yen(Math.abs(T - e)) + ' 違いますが、税額表（月額表）を使った場合に出る差の範囲です。税額表を使っている場合は、国税庁の月額表の該当する行（社会保険料等控除後 ' +
      yen(a) + '、扶養親族等 ' + n + '人）で確かめてください。' + base));
    return;
  }
  out.push(finding('WARN', 'TAX_MISMATCH', '所得税', e, T, WITHHOLDING,
    base + '台帳の額とは ' + yen(Math.abs(T - e)) + ' 違い、税額表を使った場合の差の範囲も超えています。乙欄の人なら「税区分」の列に 乙 と入れてください（乙欄は検算しません）。'));
}

var COMMUTE_LIMIT_PARTIAL = { name: COMMUTE_LIMIT.name + '／' + WITHHOLDING.name, source: COMMUTE_LIMIT.source, effectiveFrom: COMMUTE_LIMIT.effectiveFrom, status: 'partial' };

// 1行ぶんを検算する。
//
// row: { name?, birth?, dependents?, standardMonthly?, pensionStandardMonthly?, taxCategory?, employmentInsured?,
//        earnings?: [{ label, value }], nonTaxableCommute?, gross?, health?, care?, childSupport?, pension?, employment?,
//        incomeTax?, residentTax?, otherDeductions?: [{ label, value }], totalDeductions?, net? }
//   金額は数でも文字列でもよい（「２５０,０００」「12,345円」も読む）。項目がない（undefined）ときは、その検算を飛ばす。
// 戻り値: { name, findings: [...], expected: expectedDeductions の結果, parsed }
function checkRow(row, ctx) {
  var c = (ctx && ctx.payIdx !== undefined && ctx.errors) ? ctx : resolveContext(ctx);
  var out = [];
  var res = { name: row && row.name !== undefined && row.name !== null ? String(row.name) : '', findings: out, expected: null, parsed: null };
  if (c.errors.length > 0) {
    for (var ei = 0; ei < c.errors.length; ei++) out.push(finding('ERROR', 'BAD_CONTEXT', '設定', null, null, null, c.errors[ei]));
    return res;
  }
  var r = row || {};
  var fullWidth = [], unreadable = [];

  function amount(key, label, v) {
    if (v === undefined) return null;
    var a = parseAmount(v);
    if (a.value === null) { unreadable.push(label + '「' + String(v) + '」'); return null; }
    if (a.fullWidth) fullWidth.push(label + '「' + String(v) + '」');
    return a.value;
  }
  function list(arr, kind) {
    var o = { sum: 0, ok: true, present: false };
    if (!arr) return o;
    for (var i = 0; i < arr.length; i++) {
      o.present = true;
      var v = amount(kind, arr[i].label || kind, arr[i].value);
      if (v === null) o.ok = false; else o.sum += v;
    }
    return o;
  }

  var p = {};
  p.birth = r.birth;
  p.taxCategory = r.taxCategory;
  p.employmentInsured = truthy(r.employmentInsured);
  p.standard = amount('standard', '標準報酬月額', r.standardMonthly);
  p.pensionStandard = amount('pensionStandard', '厚生年金の標準報酬月額', r.pensionStandardMonthly);
  var deps = amount('dependents', '扶養人数', r.dependents);
  p.dependents = deps === null ? 0 : deps;
  var earn = list(r.earnings, '支給');
  p.commute = amount('commute', '通勤手当（非課税）', r.nonTaxableCommute);
  var grossCell = amount('gross', '総支給額', r.gross);
  p.health = amount('health', '健康保険', r.health);
  p.care = amount('care', '介護保険', r.care);
  p.childSupport = amount('childSupport', '子ども・子育て支援金', r.childSupport);
  p.pension = amount('pension', '厚生年金', r.pension);
  p.employment = amount('employment', '雇用保険', r.employment);
  p.incomeTax = amount('incomeTax', '所得税', r.incomeTax);
  p.residentTax = amount('residentTax', '住民税', r.residentTax);
  var others = list(r.otherDeductions, 'その他の控除');
  p.totalDeductions = amount('totalDeductions', '控除合計', r.totalDeductions);
  p.net = amount('net', '差引支給額', r.net);
  p.hasCareCol = r.care !== undefined;
  p.hasSupportCol = r.childSupport !== undefined;
  res.parsed = p;

  if (unreadable.length > 0) {
    out.push(finding('ERROR', 'UNREADABLE', '入力', null, null, FORMAT,
      '数として読めないセルがあります: ' + unreadable.join('、') + '。この行は、関係する検算を飛ばしています。'));
  }
  if (fullWidth.length > 0) {
    out.push(finding('WARN', 'FULLWIDTH', '入力', null, null, FORMAT,
      '全角の数字が入っています: ' + fullWidth.join('、') + '。Excel やスプレッドシートでは文字として扱われ、SUM などの合計に入りません。検算は半角に直した値で続けています。'));
  }

  // --- 総支給額
  var commute = p.commute || 0;
  var earnSum = (earn.present && earn.ok && (r.nonTaxableCommute === undefined || p.commute !== null)) ? earn.sum + commute : null;
  if (grossCell !== null && earnSum !== null && grossCell !== earnSum) {
    out.push(finding('ERROR', 'GROSS_SUM', '総支給額', earnSum, grossCell, ARITHMETIC,
      '支給の列を足すと ' + yen(earnSum) + ' ですが、総支給額は ' + yen(grossCell) + ' です。支給の列で、このツールが読んでいない列がないかも確かめてください。'));
  }
  p.gross = grossCell !== null ? grossCell : earnSum;
  p.commute = commute;

  if (commute > COMMUTE_LIMIT.value) {
    out.push(finding('WARN', 'COMMUTE_LIMIT', '通勤手当（非課税）', COMMUTE_LIMIT.value, commute, COMMUTE_LIMIT,
      '非課税の通勤手当が月15万円を超えています。超えた分は課税です（6か月定期などをまとめて払った月なら、1か月あたりに直して確かめてください）。'));
  }

  p.socialActual = (p.health || 0) + (p.care || 0) + (p.childSupport || 0) + (p.pension || 0) + (p.employment || 0);
  var exp = expectedDeductions({
    standardMonthly: p.standard || 0, pensionStandardMonthly: p.pensionStandard || 0, gross: p.gross || 0, nonTaxableCommute: commute,
    birth: p.birth, dependents: p.dependents, employmentInsured: p.employmentInsured, taxCategory: p.taxCategory,
    socialInsuranceActual: p.socialActual, residentTax: p.residentTax || 0
  }, c);
  res.expected = exp;

  if (r.birth !== undefined && r.birth !== null && r.birth !== '' && !parseDate(r.birth)) {
    out.push(finding('WARN', 'BAD_BIRTH', '生年月日', null, null, FORMAT, '生年月日「' + String(r.birth) + '」を日付として読めません。1986/4/1 や 昭和61年4月1日 の形で入れてください。'));
  }

  checkSocial(p, exp, c, out);
  if (p.gross !== null) {
    checkEmployment(p, exp, c, out);
    checkTax(p, exp, c, out);
  }

  // --- 等級が古くないか（随時改定の候補）
  if (p.standard > 0 && healthGradeIndex(p.standard) >= 0 && p.gross !== null && p.gross > 0) {
    var gi = healthGradeIndexForPay(p.gross);
    var si = healthGradeIndex(p.standard);
    if (Math.abs(gi - si) >= STALE_GRADE.value) {
      out.push(finding('WARN', 'STALE_GRADE', '標準報酬月額', HEALTH_GRADES.value[gi][0], p.standard, STALE_GRADE,
        '今月の総支給額 ' + yen(p.gross) + ' は、等級表では標準報酬月額 ' + yen(HEALTH_GRADES.value[gi][0]) + ' にあたり、台帳の ' + yen(p.standard) + ' と ' +
        Math.abs(gi - si) + '等級の差があります。昇給・降給や手当の変更など固定的賃金が変わっていて、変わった月から3か月の平均でも2等級以上の差があれば、月額変更届（随時改定）が必要です。残業が多かっただけの月なら、そのままで構いません。'));
    }
  }

  // --- 控除合計と差引支給額
  var dedKnown = (r.health === undefined || p.health !== null) && (r.care === undefined || p.care !== null) &&
    (r.childSupport === undefined || p.childSupport !== null) && (r.pension === undefined || p.pension !== null) &&
    (r.employment === undefined || p.employment !== null) && (r.incomeTax === undefined || p.incomeTax !== null) &&
    (r.residentTax === undefined || p.residentTax !== null) && others.ok;
  var dedSum = p.socialActual + (p.incomeTax || 0) + (p.residentTax || 0) + others.sum;
  if (p.totalDeductions !== null && dedKnown && p.totalDeductions !== dedSum) {
    out.push(finding('ERROR', 'DEDUCTION_SUM', '控除合計', dedSum, p.totalDeductions, ARITHMETIC,
      '控除の列を足すと ' + yen(dedSum) + ' ですが、控除合計は ' + yen(p.totalDeductions) + ' です。控除の列で、このツールが読んでいない列がないかも確かめてください。'));
  }
  if (p.net !== null && p.gross !== null) {
    var ded = p.totalDeductions !== null ? p.totalDeductions : (dedKnown ? dedSum : null);
    if (ded !== null && p.net !== p.gross - ded) {
      out.push(finding('ERROR', 'NET', '差引支給額', p.gross - ded, p.net, ARITHMETIC,
        '総支給額 ' + yen(p.gross) + ' − 控除合計 ' + yen(ded) + ' = ' + yen(p.gross - ded) + ' ですが、差引支給額は ' + yen(p.net) + ' です。'));
    }
  }
  return res;
}

// 合計が合わない原因が「このツールが使わなかった列」にありそうなら、そう書いて WARN に下げる。
function hintUnknownColumn(fd, cells, headers, unknownIndex) {
  if ((fd.code !== 'GROSS_SUM' && fd.code !== 'DEDUCTION_SUM') || typeof fd.diff !== 'number') return;
  for (var i = 0; i < unknownIndex.length; i++) {
    var v = parseAmount(unknownIndex[i] < cells.length ? cells[unknownIndex[i]] : '').value;
    if (v && v === fd.diff) {
      var h = String(headers[unknownIndex[i]]);
      var kind = fd.code === 'GROSS_SUM' ? '支給' : 'その他の控除';
      fd.severity = 'WARN';
      fd.code = fd.code === 'GROSS_SUM' ? 'GROSS_UNKNOWN_COLUMN' : 'DEDUCTION_UNKNOWN_COLUMN';
      fd.reason = '合計との差 ' + yen(fd.diff) + ' が、このツールが使わなかった列「' + h + '」の額と一致します。台帳の誤りではなく、列の読み取りの問題のようです。' +
        '「' + h + '」が' + (kind === '支給' ? '課税される手当なら' : '控除なら') + '、列の対応を指定して動かし直してください（コマンドでは --map ' + kind + '=' + h +
        '。スプレッドシートでは見出しを「' + (kind === '支給' ? h + '手当' : h + '控除') + '」のようにすると読み取ります）。';
      return;
    }
  }
}

function isBlankRow(cells) {
  for (var i = 0; i < cells.length; i++) {
    var v = cells[i];
    if (v !== null && v !== undefined && String(v).replace(/\s+/g, '') !== '') return false;
  }
  return true;
}

// 表まるごとを検算する。
// table: 2次元の配列（1行目が見出し）。CSV を読んだものでも、スプレッドシートの getValues() でもよい。
// 戻り値: { ok, errors, context, columns, rows: [{ row, name, findings, expected }], findings: [...], summary, sources, notes }
function checkSheet(table, ctx) {
  var c = resolveContext(ctx);
  var res = { ok: false, errors: c.errors.slice(), context: null, columns: null, rows: [], findings: [], summary: null, sources: listSources(), notes: [] };
  if (!table || !table.length) { res.errors.push('表が空です。'); return res; }
  var headRow = 0;
  while (headRow < table.length && isBlankRow(table[headRow])) headRow++;
  if (headRow >= table.length) { res.errors.push('表が空です。'); return res; }
  var headers = table[headRow];
  var cols = detectColumns(headers, c.columns);
  res.columns = cols;
  for (var e = 0; e < cols.errors.length; e++) res.errors.push(cols.errors[e]);
  var f = cols.fields;
  if (f.name === undefined) res.notes.push('氏名の列が見つからないので、行番号で示します。');
  var need = ['health', 'pension', 'employment', 'incomeTax'];
  var any = false;
  for (var q = 0; q < need.length; q++) if (f[need[q]] !== undefined) any = true;
  if (!any) res.errors.push('健康保険・厚生年金・雇用保険・所得税のどの列も見つかりません。1行目が見出し（氏名、基本給、健康保険、…）になっているか確かめてください。見出しが違う名前のときは、列の対応を指定できます。');
  if (res.errors.length > 0) return res;

  res.context = { year: c.year, month: c.month, pref: c.pref, timing: c.timing, businessType: c.businessType,
    premiumMonth: ymFromIndex(c.premiumIdx), healthRate: c.healthRate, careRate: c.careRate };
  if (f.standard === undefined) res.notes.push('標準報酬月額の列がないので、健康保険・介護保険・厚生年金は検算していません。');
  if (f.dependents === undefined && f.incomeTax !== undefined) res.notes.push('扶養人数の列がないので、所得税は扶養親族等 0人として見ています。');
  if (f.birth === undefined && f.health !== undefined) res.notes.push('生年月日の列がないので、介護保険料がかかる年齢かどうかは見ていません。');
  if (f.gross === undefined && f.earnings === undefined) res.notes.push('支給額の列が見つからないので、雇用保険と所得税は検算していません。');
  var notEnrolled = [];
  if (cols.unknown.length > 0) res.notes.push('何の列か分からず、使わなかった列: ' + cols.unknown.join('、') + '。支給や控除の列なら、列の対応を指定してください（合計が合わないと出る原因になります）。');

  function cell(cells, idx) { return idx === undefined ? undefined : (idx < cells.length ? cells[idx] : ''); }
  function cellList(cells, idxs) {
    if (!idxs) return undefined;
    var a = [];
    for (var i = 0; i < idxs.length; i++) a.push({ label: String(headers[idxs[i]]), value: cell(cells, idxs[i]) });
    return a;
  }

  var counts = { rows: 0, ERROR: 0, WARN: 0, INFO: 0, rowsWithError: 0, rowsWithWarn: 0, cleanRows: 0 };
  for (var i = headRow + 1; i < table.length; i++) {
    var cells = table[i];
    if (!cells || isBlankRow(cells)) continue;
    var nm = f.name !== undefined ? String(cell(cells, f.name) === null || cell(cells, f.name) === undefined ? '' : cell(cells, f.name)).replace(/^\s+|\s+$/g, '') : '';
    var first = String(cells[0] === null || cells[0] === undefined ? '' : cells[0]).replace(/\s+/g, '');
    if (/^(合計|総合計|計|小計|平均)$/.test(nm) || /^(合計|総合計|計|小計|平均)$/.test(first)) continue;
    var row = {
      name: nm, birth: cell(cells, f.birth), dependents: cell(cells, f.dependents),
      standardMonthly: cell(cells, f.standard), pensionStandardMonthly: cell(cells, f.pensionStandard),
      taxCategory: cell(cells, f.taxCategory), employmentInsured: cell(cells, f.employmentInsured),
      earnings: cellList(cells, f.earnings), nonTaxableCommute: cell(cells, f.commute), gross: cell(cells, f.gross),
      health: cell(cells, f.health), care: cell(cells, f.care), childSupport: cell(cells, f.childSupport),
      pension: cell(cells, f.pension), employment: cell(cells, f.employment), incomeTax: cell(cells, f.incomeTax),
      residentTax: cell(cells, f.residentTax), otherDeductions: cellList(cells, f.otherDeductions),
      totalDeductions: cell(cells, f.totalDeductions), net: cell(cells, f.net)
    };
    var one = checkRow(row, c);
    var rowNo = i + 1;
    var hasE = false, hasW = false;
    for (var k = 0; k < one.findings.length; k++) {
      var fd = one.findings[k];
      hintUnknownColumn(fd, cells, headers, cols.unknownIndex);
      fd.row = rowNo; fd.name = nm || (rowNo + '行目');
      counts[fd.severity]++;
      if (fd.severity === 'ERROR') hasE = true;
      if (fd.severity === 'WARN') hasW = true;
      res.findings.push(fd);
    }
    counts.rows++;
    if (f.standard !== undefined && one.parsed && !(one.parsed.standard > 0)) notEnrolled.push(nm || (rowNo + '行目'));
    if (hasE) counts.rowsWithError++;
    if (hasW && !hasE) counts.rowsWithWarn++;
    if (!hasE && !hasW) counts.cleanRows++;
    res.rows.push({ row: rowNo, name: nm || (rowNo + '行目'), findings: one.findings, expected: one.expected });
  }
  if (counts.rows === 0) { res.errors.push('検算できる行がありませんでした。'); return res; }
  if (notEnrolled.length > 0) {
    res.notes.push('標準報酬月額が空欄の ' + notEnrolled.length + '人（' + notEnrolled.slice(0, 8).join('、') + (notEnrolled.length > 8 ? ' ほか' : '') +
      '）は、社会保険に入っていない人として扱い、健康保険・介護保険・厚生年金は見ていません。加入が必要かどうか（働く時間や賃金の条件）は、このツールでは判断しません。');
  }
  res.summary = counts;
  res.ok = true;
  return res;
}

// このツールが使っている規則と出典の一覧。
function listSources() {
  var list = [HEALTH_GRADES];
  var i;
  for (i = 0; i < HEALTH_RATES.length; i++) list.push(HEALTH_RATES[i]);
  list.push({ name: '介護保険料率（令和7年度 1.59%、令和8年度 1.62%）', source: HEALTH_RATES[1].source, effectiveFrom: HEALTH_RATES[1].effectiveFrom, checked: HEALTH_RATES[1].checked, status: 'primary' });
  list.push(CARE_AGE, CHILD_SUPPORT, HALF_AND_ROUNDING, PENSION_RATE, PENSION_RANGE);
  for (i = 0; i < EMPLOYMENT_RATES.length; i++) list.push(EMPLOYMENT_RATES[i]);
  list.push(EMPLOYMENT_ROUNDING, WITHHOLDING, COMMUTE_LIMIT, STALE_GRADE);
  var out = [];
  for (i = 0; i < list.length; i++) {
    out.push({ name: list[i].name, source: list[i].source, sourceNote: list[i].sourceNote || '', effectiveFrom: list[i].effectiveFrom,
      checked: list[i].checked, status: list[i].status, note: list[i].note || '' });
  }
  return out;
}

function fieldLabels() { return FIELD_LABELS; }

// ---- src/core/report.js
// 検算結果を、文章（テキスト）と HTML にする。文字列を作るだけで、ファイルには触らない。


var DISCLAIMER = 'この結果は、公開されている料率・算式と台帳の数字を突き合わせたものです。社会保険労務士・税理士の助言ではありません。' +
  '被保険者になるかどうか、扶養、随時改定などの判断はしていません。直す前に、年金事務所・協会けんぽ・労働局・税務署、または顧問の社労士・税理士に確かめてください。';

var SEV_LABEL = { ERROR: '誤りの疑い', WARN: '要確認', INFO: '参考' };

function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function num(v) { return typeof v === 'number' ? yen(v) : '―'; }

function diffText(d) {
  if (typeof d !== 'number') return '―';
  return (d > 0 ? '+' : '') + yen(d);
}

function contextLine(result) {
  var c = result.context;
  if (!c) return '';
  var s = c.year + '年' + c.month + '月支給分';
  s += ' ／ ' + (c.healthRate !== null ? '健康保険料率 ' + (c.healthRate / 100) + '%（指定）' : '協会けんぽ ' + c.pref);
  s += ' ／ 社会保険料は ' + c.premiumMonth.year + '年' + c.premiumMonth.month + '月分（' + (c.timing === 'next' ? '前の月の分を引く会社' : 'その月の分を引く会社') + 'として検算）';
  s += ' ／ 雇用保険は' + BUSINESS_LABEL[c.businessType];
  return s;
}

function timingLine(result) {
  var c = result.context;
  if (!c) return '';
  return c.month + '月に支給する給与から、' + c.premiumMonth.month + '月分の健康保険・介護保険・厚生年金の保険料を引いている、として見ています。' +
    '雇用保険と所得税は、' + c.month + '月に支給する額そのものから計算します。';
}

function sevOrder(s) { return s === 'ERROR' ? 0 : (s === 'WARN' ? 1 : 2); }

function sortedFindings(result) {
  var a = result.findings.slice();
  a.sort(function (x, y) {
    if (x.row !== y.row) return x.row - y.row;
    return sevOrder(x.severity) - sevOrder(y.severity);
  });
  return a;
}

function toText(result) {
  var L = [];
  var i;
  L.push('給与計算の検算結果（kyuyo-check）');
  if (!result.ok) {
    L.push('');
    L.push('検算できませんでした。');
    for (i = 0; i < result.errors.length; i++) L.push('  ・' + result.errors[i]);
    if (result.columns && result.columns.used.length > 0) {
      L.push('');
      L.push('読み取れた列:');
      for (i = 0; i < result.columns.used.length; i++) L.push('  ' + result.columns.used[i].header + ' → ' + FIELD_LABELS[result.columns.used[i].field]);
    }
    return L.join('\n') + '\n';
  }
  var s = result.summary;
  L.push(contextLine(result));
  L.push(timingLine(result));
  L.push('');
  L.push(s.rows + '人ぶんを見ました。 誤りの疑い（ERROR）' + s.ERROR + '件 ／ 要確認（WARN）' + s.WARN + '件 ／ 参考（INFO）' + s.INFO + '件 ／ 指摘なし ' + s.cleanRows + '人');
  for (i = 0; i < result.notes.length; i++) L.push('※ ' + result.notes[i]);
  L.push('');
  var f = sortedFindings(result);
  if (f.length === 0) L.push('公式の料率・算式と合わない行は見つかりませんでした。');
  var lastRow = -1;
  for (i = 0; i < f.length; i++) {
    var x = f[i];
    if (x.row !== lastRow) { L.push('■ ' + x.row + '行目 ' + x.name); lastRow = x.row; }
    L.push('  [' + x.severity + ' ' + SEV_LABEL[x.severity] + '] ' + x.item +
      (typeof x.expected === 'number' || typeof x.actual === 'number' ? '  台帳 ' + num(x.actual) + ' ／ 規則どおりなら ' + num(x.expected) + ' ／ 差 ' + diffText(x.diff) : ''));
    L.push('    ' + x.reason);
    if (x.rule) L.push('    規則: ' + x.rule + (x.status === 'partial' ? '【一次資料の全文は未確認】' : ''));
    if (x.source) L.push('    出典: ' + x.source + (x.effectiveFrom ? '（適用: ' + x.effectiveFrom + '）' : ''));
  }
  L.push('');
  L.push('読み取った列: ' + usedColumns(result));
  L.push('');
  L.push(DISCLAIMER);
  return L.join('\n') + '\n';
}

function usedColumns(result) {
  var a = [];
  for (var i = 0; i < result.columns.used.length; i++) {
    var u = result.columns.used[i];
    if (u.field !== 'ignore') a.push(u.header + '→' + FIELD_LABELS[u.field]);
  }
  return a.join('、');
}

function toHtml(result, title) {
  var h = [];
  var i;
  var t = title || '給与計算の検算結果';
  h.push('<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">');
  h.push('<title>' + esc(t) + '</title><style>');
  h.push('body{margin:0;background:#f4f5f7;color:#1c2330;font-family:"Yu Gothic UI","Hiragino Sans","Noto Sans JP",Meiryo,sans-serif;font-size:14px;line-height:1.7}');
  h.push('.wrap{max-width:1080px;margin:0 auto;padding:28px 24px 48px}');
  h.push('h1{font-size:24px;margin:0 0 4px;letter-spacing:.02em}h2{font-size:16px;margin:32px 0 10px;padding-left:10px;border-left:4px solid #1f4e79}');
  h.push('.ctx{color:#4a5568;font-size:13px}.tiles{display:flex;gap:12px;margin:18px 0 6px;flex-wrap:wrap}');
  h.push('.tile{flex:1;min-width:150px;background:#fff;border:1px solid #dfe3ea;border-radius:8px;padding:12px 16px}.tile b{display:block;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}');
  h.push('.tile span{font-size:12px;color:#4a5568}.tile.e b{color:#b3261e}.tile.w b{color:#9a6700}.tile.i b{color:#1f4e79}.tile.ok b{color:#1b6e3c}');
  h.push('table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #dfe3ea}th,td{padding:8px 10px;border-bottom:1px solid #e8ebf0;text-align:left;vertical-align:top}');
  h.push('th{background:#eef1f5;font-size:12px;color:#39424e;white-space:nowrap}td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}');
  h.push('.chip{display:inline-block;padding:1px 9px;border-radius:10px;font-size:12px;font-weight:700;white-space:nowrap;color:#fff}');
  h.push('.chip.ERROR{background:#b3261e}.chip.WARN{background:#b7791f}.chip.INFO{background:#4a6fa5}');
  h.push('.who{white-space:nowrap;font-weight:700}.who small{display:block;font-weight:400;color:#6b7280}');
  h.push('.src{font-size:12px;color:#4a5568;margin-top:4px;word-break:break-all}.src a{color:#1f4e79}.partial{color:#9a6700;font-weight:700}');
  h.push('.note{background:#fff;border:1px solid #dfe3ea;border-radius:8px;padding:10px 16px;margin:10px 0;font-size:13px}');
  h.push('.disc{background:#fff8e1;border:1px solid #e6c97a;border-radius:8px;padding:12px 16px;margin-top:28px;font-size:13px}');
  h.push('.err{background:#fdecea;border:1px solid #e3a59f;border-radius:8px;padding:12px 16px;margin-top:16px}');
  h.push('@media print{body{background:#fff}.wrap{padding:0}}');
  h.push('</style></head><body><div class="wrap">');
  h.push('<h1>' + esc(t) + '</h1>');
  if (!result.ok) {
    h.push('<div class="err"><b>検算できませんでした。</b><ul>');
    for (i = 0; i < result.errors.length; i++) h.push('<li>' + esc(result.errors[i]) + '</li>');
    h.push('</ul></div></div></body></html>');
    return h.join('\n');
  }
  var s = result.summary;
  h.push('<div class="ctx">' + esc(contextLine(result)) + '<br>' + esc(timingLine(result)) + '</div>');
  h.push('<div class="tiles">');
  h.push('<div class="tile e"><b>' + s.ERROR + '</b><span>誤りの疑い（ERROR）<br>公式の料率と合わない</span></div>');
  h.push('<div class="tile w"><b>' + s.WARN + '</b><span>要確認（WARN）<br>事情しだいで正しいこともある</span></div>');
  h.push('<div class="tile i"><b>' + s.INFO + '</b><span>参考（INFO）<br>検算の対象外・前提の説明</span></div>');
  h.push('<div class="tile ok"><b>' + s.cleanRows + '<small style="font-size:14px"> / ' + s.rows + '人</small></b><span>指摘なし<br>ERROR も WARN もない人</span></div>');
  h.push('</div>');
  for (i = 0; i < result.notes.length; i++) h.push('<div class="note">※ ' + esc(result.notes[i]) + '</div>');

  h.push('<h2>合わなかった所</h2>');
  var f = sortedFindings(result);
  if (f.length === 0) {
    h.push('<div class="note">公式の料率・算式と合わない行は見つかりませんでした。</div>');
  } else {
    h.push('<table><thead><tr><th>行・氏名</th><th>判定</th><th>項目</th><th>台帳の額</th><th>規則どおりなら</th><th>差</th><th>理由と出典</th></tr></thead><tbody>');
    for (i = 0; i < f.length; i++) {
      var x = f[i];
      h.push('<tr><td class="who">' + esc(x.name) + '<small>' + x.row + '行目</small></td>' +
        '<td><span class="chip ' + x.severity + '">' + x.severity + '</span><div style="font-size:12px;color:#4a5568">' + SEV_LABEL[x.severity] + '</div></td>' +
        '<td style="white-space:nowrap">' + esc(x.item) + '</td><td class="n">' + num(x.actual) + '</td><td class="n">' + num(x.expected) + '</td><td class="n">' + diffText(x.diff) + '</td>' +
        '<td>' + esc(x.reason) +
        (x.rule ? '<div class="src">規則: ' + esc(x.rule) + (x.status === 'partial' ? ' <span class="partial">【一次資料の全文は未確認】</span>' : '') + '</div>' : '') +
        (x.source ? '<div class="src">出典: <a href="' + esc(x.source) + '">' + esc(x.source) + '</a>' + (x.effectiveFrom ? '（適用: ' + esc(x.effectiveFrom) + '）' : '') + '</div>' : '') +
        '</td></tr>');
    }
    h.push('</tbody></table>');
  }

  h.push('<h2>使った規則と出典</h2>');
  h.push('<table><thead><tr><th>規則</th><th>適用</th><th>確認</th><th>出典</th></tr></thead><tbody>');
  for (i = 0; i < result.sources.length; i++) {
    var r = result.sources[i];
    h.push('<tr><td>' + esc(r.name) + (r.note ? '<div class="src">' + esc(r.note) + '</div>' : '') + '</td><td>' + esc(r.effectiveFrom) + '</td>' +
      '<td>' + (r.status === 'partial' ? '<span class="partial">部分確認</span>' : '一次資料') + '<div class="src">' + esc(r.checked) + '</div></td>' +
      '<td class="src"><a href="' + esc(r.source) + '">' + esc(r.source) + '</a>' + (r.sourceNote ? '<br>' + esc(r.sourceNote) : '') + '</td></tr>');
  }
  h.push('</tbody></table>');

  h.push('<h2>読み取った列</h2><div class="note">' + esc(usedColumns(result)) + '</div>');
  h.push('<div class="disc">' + esc(DISCLAIMER) + '</div>');
  h.push('</div></body></html>');
  return h.join('\n');
}

// スプレッドシートの「検算結果」シートに書く 2次元の配列にする。
function toRows(result) {
  var rows = [];
  var i;
  rows.push(['給与計算の検算結果（kyuyo-check）', '', '', '', '', '', '', '', '']);
  if (!result.ok) {
    rows.push(['検算できませんでした', '', '', '', '', '', '', '', '']);
    for (i = 0; i < result.errors.length; i++) rows.push([result.errors[i], '', '', '', '', '', '', '', '']);
    return rows;
  }
  var s = result.summary;
  rows.push([contextLine(result), '', '', '', '', '', '', '', '']);
  rows.push([timingLine(result), '', '', '', '', '', '', '', '']);
  rows.push([s.rows + '人 ／ ERROR ' + s.ERROR + '件 ／ WARN ' + s.WARN + '件 ／ INFO ' + s.INFO + '件 ／ 指摘なし ' + s.cleanRows + '人', '', '', '', '', '', '', '', '']);
  for (i = 0; i < result.notes.length; i++) rows.push(['※ ' + result.notes[i], '', '', '', '', '', '', '', '']);
  rows.push(['', '', '', '', '', '', '', '', '']);
  rows.push(['行', '氏名', '判定', '項目', '台帳の額', '規則どおりなら', '差', '理由', '規則と出典']);
  var f = sortedFindings(result);
  for (i = 0; i < f.length; i++) {
    var x = f[i];
    rows.push([x.row, x.name, x.severity + '（' + SEV_LABEL[x.severity] + '）', x.item,
      typeof x.actual === 'number' ? x.actual : '', typeof x.expected === 'number' ? x.expected : '', typeof x.diff === 'number' ? x.diff : '',
      x.reason, (x.rule || '') + (x.status === 'partial' ? '【一次資料の全文は未確認】' : '') + (x.source ? ' ' + x.source : '') + (x.effectiveFrom ? '（適用: ' + x.effectiveFrom + '）' : '')]);
  }
  if (f.length === 0) rows.push(['', '', '', '公式の料率・算式と合わない行は見つかりませんでした。', '', '', '', '', '']);
  rows.push(['', '', '', '', '', '', '', '', '']);
  rows.push([DISCLAIMER, '', '', '', '', '', '', '', '']);
  return rows;
}

return { VERSION: '0.1.0', checkRow: checkRow, checkSheet: checkSheet, listSources: listSources, fieldLabels: fieldLabels, expectedDeductions: expectedDeductions, resolveContext: resolveContext, careApplies: careApplies, detectColumns: detectColumns, guessField: guessField, toText: toText, toHtml: toHtml, toRows: toRows, contextLine: contextLine, timingLine: timingLine, DISCLAIMER: DISCLAIMER, withholdingTax: withholdingTax, parseAmount: parseAmount, parseDate: parseDate, round50: round50, toHalfWidth: toHalfWidth, prefList: prefList, normalizePref: normalizePref };
})();
