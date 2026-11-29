// 厚生年金保険

var CHECKED_P = '2026-11-29';

export var PENSION_RATE = {
  name: '厚生年金保険料率 18.3%（1,000分の183）',
  value: 1830,
  source: 'https://laws.e-gov.go.jp/law/329AC0000000115',
  sourceNote: '厚生年金保険法 第81条第4項',
  effectiveFrom: '2017-09（平成29年9月以後の月分）',
  checked: CHECKED_P,
  status: 'primary'
};

export var PENSION_RANGE = {
  name: '厚生年金の標準報酬月額は 88,000円（第1級）から 650,000円（第32級）まで',
  value: [88000, 650000],
  source: 'https://www.nenkin.go.jp/service/kounen/hokenryo/ryogaku/ryogakuhyo/20200825.html',
  sourceNote: '厚生年金保険法 第20条、上限は令和2年9月分から 650,000円',
  effectiveFrom: '2020-09（令和2年9月分・10月納付分から）',
  checked: CHECKED_P,
  status: 'primary'
};

// 健康保険の標準報酬月額から、厚生年金の標準報酬月額を出す（下限と上限に収める）。
export function pensionStandard(standard) {
  if (standard < PENSION_RANGE.value[0]) return PENSION_RANGE.value[0];
  if (standard > PENSION_RANGE.value[1]) return PENSION_RANGE.value[1];
  return standard;
}
