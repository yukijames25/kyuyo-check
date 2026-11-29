// 検算の本体。1行ぶん（checkRow）と、表まるごと（checkSheet）。
// 元のデータは読むだけで、書き換えない。

import { parseAmount, parseDate, round50, ymFromIndex, reachMonthIndex, pct, yen } from './util.js';
import { HEALTH_GRADES, HEALTH_RATES, CHILD_SUPPORT, CARE_AGE, HALF_AND_ROUNDING, STALE_GRADE, otherHealthRateSet, prefRate, prefsWithRate, healthGradeIndex, healthGradeIndexForPay } from './rules/health.js';
import { PENSION_RATE, PENSION_RANGE } from './rules/pension.js';
import { EMPLOYMENT_RATES, EMPLOYMENT_ROUNDING, BUSINESS_LABEL, otherEmploymentRateSet, employmentRateSet } from './rules/employment.js';
import { WITHHOLDING, COMMUTE_LIMIT, withholdingTax } from './rules/withholding.js';
import { resolveContext, expectedDeductions } from './expected.js';
import { detectColumns, FIELD_LABELS } from './columns.js';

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
export function checkRow(row, ctx) {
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
export function checkSheet(table, ctx) {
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
export function listSources() {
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

export function fieldLabels() { return FIELD_LABELS; }
