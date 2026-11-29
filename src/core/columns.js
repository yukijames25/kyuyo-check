// 見出しの行から、どの列が何かを決める。

import { toHalfWidth } from './util.js';

export var FIELD_LABELS = {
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

export function normalizeHeader(h) {
  if (h === null || h === undefined) return '';
  return toHalfWidth(String(h)).replace(/\s+/g, '').replace(/[\[\]【】〔〕]/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')').toLowerCase();
}

export function guessField(header) {
  var h = normalizeHeader(header);
  if (h === '') return 'ignore';
  for (var i = 0; i < PATTERNS.length; i++) if (PATTERNS[i][1].test(h)) return PATTERNS[i][0];
  return null;
}

// headers: 見出しの配列。overrides: { 項目名: '見出し' または ['見出し', ...] }（項目名は health などの英字か、FIELD_LABELS の日本語）
// 戻り値: { fields: { 項目: 列番号 | [列番号] }, unknown: [見出し], unknownIndex: [列番号], used: [{ header, field }], errors: [] }
export function detectColumns(headers, overrides) {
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
