// 雇用保険料率。値は 1,000分の1 の 10 倍（5.5/1,000 → 55）。

var CHECKED_E = '2026-11-29';

export var EMPLOYMENT_RATES = [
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

export var EMPLOYMENT_ROUNDING = {
  name: '雇用保険の被保険者負担は賃金総額×負担率。端数は50銭以下切り捨て、50銭1厘以上切り上げ',
  value: '50銭以下切り捨て',
  source: 'https://jsite.mhlw.go.jp/osaka-roudoukyoku/hourei_seido_tetsuzuki/roudou_hoken/hourei_seido/keisan.html',
  effectiveFrom: '（現行）',
  checked: CHECKED_E,
  status: 'primary',
  note: '慣習的な取扱いなどの特約があれば、その端数処理でよい。賃金総額に通勤手当を含むことは一次資料で未確認'
};

export var BUSINESS_LABEL = { general: '一般の事業', agri: '農林水産・清酒製造の事業', construction: '建設の事業' };

export function normalizeBusiness(v) {
  if (v === null || v === undefined || v === '') return 'general';
  var s = String(v);
  if (s === 'general' || /一般/.test(s)) return 'general';
  if (s === 'agri' || /農林|水産|清酒/.test(s)) return 'agri';
  if (s === 'construction' || /建設/.test(s)) return 'construction';
  return null;
}

// 支給月から年度の料率表を選ぶ（4月支給分から新年度として扱う）。対象外なら null。
export function employmentRateSet(year, month) {
  var fiscal = month >= 4 ? year : year - 1;
  for (var i = 0; i < EMPLOYMENT_RATES.length; i++) if (EMPLOYMENT_RATES[i].fiscal === fiscal) return EMPLOYMENT_RATES[i];
  return null;
}

export function otherEmploymentRateSet(set) {
  for (var i = 0; i < EMPLOYMENT_RATES.length; i++) if (EMPLOYMENT_RATES[i] !== set) return EMPLOYMENT_RATES[i];
  return null;
}
