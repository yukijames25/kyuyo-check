// 公式の規則から「あるべき控除額」を出す。検算（check.js）と、明細1枚の確認（worthit など）の両方が使う。

import { parseDate, round50, ymIndex, ymFromIndex, reachMonthIndex, pct, yen } from './util.js';
import { HEALTH_GRADES, CHILD_SUPPORT, CARE_AGE, HALF_AND_ROUNDING, normalizePref, healthRateSet, prefRate, childSupportApplies, healthGradeIndex } from './rules/health.js';
import { PENSION_RATE, PENSION_RANGE, pensionStandard } from './rules/pension.js';
import { EMPLOYMENT_ROUNDING, BUSINESS_LABEL, normalizeBusiness, employmentRateSet } from './rules/employment.js';
import { WITHHOLDING, withholdingTax } from './rules/withholding.js';

// ctx を確かめて、計算に使う形にそろえる。問題があれば errors に日本語で入れる。
export function resolveContext(ctx) {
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
export function careApplies(birth, premiumIdx) {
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
export function expectedDeductions(input, ctx) {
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
