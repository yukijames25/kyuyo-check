// 健康保険・介護保険・子ども・子育て支援金（協会けんぽ）
// 料率は「100 倍した整数」で持つ（10.13% → 1013）。小数の誤差を避けるため。
// status: 'primary' = 一次資料の HTML か法令の条文で本文を確認 / 'partial' = 一部だけ確認

import { ymIndex } from '../util.js';

var CHECKED = '2026-11-29';

// 健康保険法 第40条第1項の表。[標準報酬月額, 報酬月額の下限]
export var HEALTH_GRADES = {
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
export var HEALTH_RATES = [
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

export var CHILD_SUPPORT = {
  name: '子ども・子育て支援金率（協会けんぽ）',
  value: 23,
  from: [2026, 4],
  source: 'https://www.kyoukaikenpo.or.jp/g7/cat330/sb3130/r08/260216/',
  effectiveFrom: '2026-04（令和8年4月分・5月納付分から）',
  checked: CHECKED,
  status: 'partial',
  note: '料率0.23%と開始月は確認済み。被保険者負担が半分であること、明細での端数処理は一次資料で未確認'
};

export var CARE_AGE = {
  name: '介護保険料がかかる期間（40歳に達した月から、65歳に達した月の前月まで）',
  value: [40, 65],
  source: 'https://www.kyoukaikenpo.or.jp/shibu/ibaraki/public_relations/009/index.html',
  effectiveFrom: '2000-04-01',
  checked: CHECKED,
  status: 'primary',
  note: '「達した日」は誕生日の前日。1日生まれは前の月になる'
};

export var HALF_AND_ROUNDING = {
  name: '被保険者負担は標準報酬月額×料率÷2。端数は50銭以下切り捨て、50銭を超えたら切り上げ',
  value: '50銭以下切り捨て',
  source: 'https://www.nenkin.go.jp/service/kounen/hokenryo/nofu/20121026.html',
  effectiveFrom: '（現行）',
  checked: CHECKED,
  status: 'primary',
  note: '事業主と被保険者の間に特約があれば、その端数処理でよい'
};

export var STALE_GRADE = {
  name: '随時改定（固定的賃金の変動後、3か月の平均で2等級以上の差があれば月額変更届）',
  value: 2,
  source: 'https://www.nenkin.go.jp/service/kounen/hokenryo/hoshu/20150515-02.html',
  effectiveFrom: '（現行）',
  checked: CHECKED,
  status: 'primary'
};

export function normalizePref(name) {
  if (name === null || name === undefined) return null;
  var s = String(name).replace(/\s+/g, '');
  if (s !== '北海道' && s.length > 2 && /[都府県]$/.test(s)) s = s.substring(0, s.length - 1);
  for (var i = 0; i < PREFS.length; i++) if (PREFS[i] === s) return s;
  return null;
}

export function prefList() { return PREFS.slice(); }

function prefIndex(pref) {
  for (var i = 0; i < PREFS.length; i++) if (PREFS[i] === pref) return i;
  return -1;
}

// 保険料の月（ymIndex）に対応する年度の料率表。対象外なら null。
export function healthRateSet(premiumIdx) {
  for (var i = 0; i < HEALTH_RATES.length; i++) {
    var r = HEALTH_RATES[i];
    if (premiumIdx >= ymIndex(r.from[0], r.from[1]) && premiumIdx <= ymIndex(r.to[0], r.to[1])) return r;
  }
  return null;
}

export function otherHealthRateSet(set) {
  for (var i = 0; i < HEALTH_RATES.length; i++) if (HEALTH_RATES[i] !== set) return HEALTH_RATES[i];
  return null;
}

export function prefRate(set, pref) {
  var i = prefIndex(pref);
  return i < 0 ? null : set.value[i];
}

export function prefsWithRate(set, bp) {
  var out = [];
  for (var i = 0; i < PREFS.length; i++) if (set.value[i] === bp) out.push(PREFS[i]);
  return out;
}

export function childSupportApplies(premiumIdx) {
  return premiumIdx >= ymIndex(CHILD_SUPPORT.from[0], CHILD_SUPPORT.from[1]);
}

// 標準報酬月額が等級表にあれば、その位置（0 始まり）。なければ -1。
export function healthGradeIndex(standard) {
  var g = HEALTH_GRADES.value;
  for (var i = 0; i < g.length; i++) if (g[i][0] === standard) return i;
  return -1;
}

// 報酬月額から等級の位置を引く。
export function healthGradeIndexForPay(pay) {
  var g = HEALTH_GRADES.value;
  var idx = 0;
  for (var i = 0; i < g.length; i++) if (pay >= g[i][1]) idx = i;
  return idx;
}
