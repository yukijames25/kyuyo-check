// 源泉所得税（月額表・甲欄）— 電算機計算の特例（令和8年分）
//
// 確認の状態: 'partial'（部分確認）
//   算式の全文は国税庁の PDF にしかなく、このツールの作者はまだ全文を読んでいない。
//   ここの数字は、(1) 検索に出た同 PDF の抜粋（第1表・第3表・第4表の1行目、第2表、端数処理、税率の並び）、
//   (2) 所得税法 第28条・第86条・第89条の年額を 12 で割った値、
//   (3) 公式の計算例（社会保険料等控除後 775,200円・扶養親族等3人 → 59,470円）との一致、で突き合わせたもの。
//   そのため、所得税の指摘は WARN までにしている。

var CHECKED_W = '2026-11-29';

export var WITHHOLDING = {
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

export var COMMUTE_LIMIT = {
  name: '通勤手当の非課税限度額（電車・バス）1か月15万円',
  value: 150000,
  source: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2582.htm',
  effectiveFrom: '2016-01-01',
  checked: CHECKED_W,
  status: 'primary'
};

// 社会保険料等控除後の給与等の金額 a と、扶養親族等の数 n から、その月の源泉徴収税額を出す。
// 戻り値: { tax, salaryDeduction, dependentDeduction, basicDeduction, taxable, rate, supported }
export function withholdingTax(a, n) {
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
