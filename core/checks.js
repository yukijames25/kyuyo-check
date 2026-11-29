// 給与明細の検算。どの関数も、入力（明細の数字）を受け取り、結果（CheckResult）を 1 つ返す。
// 結果の status:
//   'ok'      … 規則どおり（または規則より多い）
//   'diff'    … 一次資料で確認した規則より少ない・合わない。会社に確認してほしい
//   'confirm' … 近似のため、または事情しだいで正しいこともあるため、断定しない。会社に確認してほしい
//   'skip'    … 入力が足りない、対象外
// どの結果にも、計算式（formula）・出典（sources）・近似かどうか（approximate）を付ける。
// このツールは法的な判断をしない。「違法」「未払い」とは書かない。

import {
  PREFECTURES, MINIMUM_WAGES, MINIMUM_WAGE_SOURCE, MINIMUM_WAGE_METHOD, MINIMUM_WAGE_EXCLUDED,
  PREMIUM_RATES, PREMIUM_BASE_EXCLUDED, EMPLOYMENT_RATES, EMPLOYMENT_METHOD, HEALTH_RATES, CHILD_SUPPORT,
  CARE_AGE, HALF_AND_ROUNDING, HEALTH_GRADES, STANDARD_DECIDED, PENSION, WITHHOLDING, COMMUTE_LIMIT
} from './data.js';
import { roundHalfDown, yen, num, isDate, monthOf, addMonths, prevDay, normalizePrefecture, src } from './util.js';

const SUPPORTED_KINDS = ['commute', 'family', 'attendance', 'housing', 'separation', 'education', 'fixedOvertime', 'other'];

function result(id, title, fields) {
  return Object.assign({
    id, title, status: 'skip', approximate: false,
    actual: null, expected: null, difference: null,
    formula: '', message: '', ask: null, sources: []
  }, fields);
}

// ---------------------------------------------------------------------------
// 入力の整理

export function normalizePayslip(input) {
  const i = input || {};
  const hours = i.hours || {};
  const pay = i.pay || {};
  const ded = i.deductions || {};
  const allowances = (i.allowances || []).map((a) => ({
    name: a.name || '', amount: num(a.amount) || 0,
    kind: SUPPORTED_KINDS.indexOf(a.kind) >= 0 ? a.kind : 'other'
  }));
  const p = {
    prefecture: normalizePrefecture(i.prefecture),
    periodStart: i.periodStart || null,
    periodEnd: i.periodEnd || null,
    payDate: i.payDate || null,
    wageType: i.wageType || 'hourly',
    hourlyWage: num(i.hourlyWage),
    dailyWage: num(i.dailyWage),
    dailyHours: num(i.dailyHours),
    monthlyWage: num(i.monthlyWage),
    monthlyAvgHours: num(i.monthlyAvgHours),
    allowances,
    hours: {
      regular: num(hours.regular), overtime: num(hours.overtime) || 0,
      lateNight: num(hours.lateNight) || 0, holiday: num(hours.holiday) || 0
    },
    pay: {
      base: num(pay.base), overtime: num(pay.overtime), lateNight: num(pay.lateNight),
      holiday: num(pay.holiday), other: num(pay.other) || 0
    },
    grossReported: num(i.grossReported),
    netReported: num(i.netReported),
    deductions: {
      health: num(ded.health), care: num(ded.care), childSupport: num(ded.childSupport),
      pension: num(ded.pension), employment: num(ded.employment), incomeTax: num(ded.incomeTax),
      residentTax: num(ded.residentTax), other: num(ded.other)
    },
    age: num(i.age),
    insurer: i.insurer || 'kyoukai',
    standardMonthly: num(i.standardMonthly),
    dependents: num(i.dependents),
    taxColumn: i.taxColumn || 'kou',
    business: i.business || 'general'
  };
  if (p.periodEnd && !p.periodStart) p.periodStart = p.periodEnd;
  if (p.periodStart && !p.periodEnd) p.periodEnd = p.periodStart;
  if (!p.payDate && p.periodEnd) p.payDate = p.periodEnd;
  if (p.pay.base === null && p.wageType === 'hourly' && p.hourlyWage !== null && p.hours.regular !== null) {
    p.pay.base = Math.round(p.hourlyWage * p.hours.regular);
  }
  if (p.pay.base === null && p.wageType === 'monthly' && p.monthlyWage !== null) p.pay.base = p.monthlyWage;
  p.allowanceTotal = allowances.reduce((s, a) => s + a.amount, 0);
  p.commute = allowances.filter((a) => a.kind === 'commute').reduce((s, a) => s + a.amount, 0);
  p.grossComputed = (p.pay.base || 0) + (p.pay.overtime || 0) + (p.pay.lateNight || 0) + (p.pay.holiday || 0) +
    p.pay.other + p.allowanceTotal;
  p.gross = p.grossReported !== null ? p.grossReported : p.grossComputed;
  return p;
}

function allowancesExcept(p, kinds) {
  return p.allowances.filter((a) => kinds.indexOf(a.kind) < 0).reduce((s, a) => s + a.amount, 0);
}

// 時間あたりの額。kinds に入っている種類の手当は入れない。
// 戻り値 { value, formula } または null（入力が足りない）
function hourlyEquivalent(p, excludedKinds) {
  const extra = allowancesExcept(p, excludedKinds.concat(['fixedOvertime']));
  if (p.wageType === 'monthly') {
    if (p.monthlyWage === null || !p.monthlyAvgHours) return null;
    return {
      value: (p.monthlyWage + extra) / p.monthlyAvgHours,
      formula: '(月給 ' + yen(p.monthlyWage) + (extra ? ' + 手当 ' + yen(extra) : '') + ') ÷ 1か月平均所定労働時間 ' + p.monthlyAvgHours + '時間'
    };
  }
  let base;
  let f;
  if (p.wageType === 'daily') {
    if (p.dailyWage === null || !p.dailyHours) return null;
    base = p.dailyWage / p.dailyHours;
    f = '日給 ' + yen(p.dailyWage) + ' ÷ 1日の所定労働時間 ' + p.dailyHours + '時間';
  } else {
    if (p.hourlyWage === null) return null;
    base = p.hourlyWage;
    f = '時給 ' + yen(p.hourlyWage);
  }
  if (extra && p.hours.regular) {
    return { value: base + extra / p.hours.regular, formula: f + ' + 手当 ' + yen(extra) + ' ÷ 所定内 ' + p.hours.regular + '時間' };
  }
  return { value: base, formula: f };
}

// ---------------------------------------------------------------------------
// 最低賃金

// その日に使われる地域別最低賃金。{ amount, start, fiscal, startKnown, scheduled } または null
export function minimumWageAt(prefecture, date) {
  const pref = normalizePrefecture(prefecture);
  const periods = MINIMUM_WAGES[pref];
  if (!periods || !isDate(date)) return null;
  let found = null;
  for (const per of periods) {
    if (per.start === null || date >= per.start) found = per;
  }
  if (!found) return null;
  return Object.assign({}, found, { scheduled: found.start !== null && found.start > MINIMUM_WAGE_SOURCE.checked });
}

// 期間 [start, end] にかかる最低賃金の区切り。[{ amount, from, to, startKnown, fiscal }]
export function minimumWagePeriods(prefecture, start, end) {
  const pref = normalizePrefecture(prefecture);
  const periods = MINIMUM_WAGES[pref];
  if (!periods || !isDate(start) || !isDate(end)) return [];
  const out = [];
  for (let k = 0; k < periods.length; k++) {
    const per = periods[k];
    const from = per.start;
    const to = k + 1 < periods.length ? prevDay(periods[k + 1].start) : null;
    if ((from === null || end >= from) && (to === null || start <= to)) {
      out.push({ amount: per.amount, from, to, startKnown: per.startKnown, fiscal: per.fiscal,
        scheduled: from !== null && from > MINIMUM_WAGE_SOURCE.checked });
    }
  }
  return out;
}

export function checkMinimumWage(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const sources = [src(MINIMUM_WAGE_SOURCE), src(MINIMUM_WAGE_METHOD), src(MINIMUM_WAGE_EXCLUDED)];
  const r = (f) => result('minimumWage', '最低賃金', Object.assign({ sources }, f));
  if (PREFECTURES.indexOf(p.prefecture) < 0) return r({ message: '都道府県が分からないので、最低賃金と比べられません。' });
  if (!p.periodStart) return r({ message: '働いた期間（または支給日）が分からないので、どの年度の最低賃金かを決められません。' });
  const eq = hourlyEquivalent(p, MINIMUM_WAGE_EXCLUDED.kinds);
  if (!eq) return r({ message: '時給（月給なら月給と 1 か月平均所定労働時間、日給なら日給と 1 日の所定労働時間）を入れてください。' });
  const periods = minimumWagePeriods(p.prefecture, p.periodStart, p.periodEnd);
  if (!periods.length) {
    return r({ message: 'この期間の最低賃金はデータにありません（収録は令和7年度の額と令和8年度の額だけです）。', formula: eq.formula });
  }
  const v = Math.floor(eq.value * 100) / 100;
  const lines = periods.map((per) => {
    const range = per.from && per.to ? per.from + '〜' + per.to : per.from ? per.from + ' から' : per.to + ' まで';
    return p.prefecture + ' ' + range + ' ' + yen(per.amount) + (per.scheduled ? '（発効予定）' : '');
  });
  const below = periods.filter((per) => eq.value < per.amount);
  const unknownStart = periods.some((per) => !per.startKnown && p.periodStart < '2026-04-01');
  const formula = eq.formula + ' = 時間あたり ' + yen(v) + '。比べる最低賃金: ' + lines.join(' / ') +
    '。通勤手当・家族手当・精皆勤手当・残業などの割増分は入れない';
  const ask = '特定（産業別）最低賃金が適用される仕事か、最低賃金の減額の特例を受けているか';
  const noteSpecific = '特定（産業別）最低賃金がある業種では、それより高い額になることがあります。';
  if (!below.length) {
    return r({
      status: unknownStart ? 'confirm' : 'ok', approximate: unknownStart, actual: v, expected: Math.max.apply(null, periods.map((x) => x.amount)),
      difference: Math.round((v - Math.max.apply(null, periods.map((x) => x.amount))) * 100) / 100, formula,
      message: '時間あたり ' + yen(v) + ' は、地域別最低賃金以上です。' + noteSpecific +
        (unknownStart ? ' ただし、2026年4月より前の期間は、前の額がいつから使われていたかをデータで確認できていません。' : ''),
      ask: unknownStart ? '2026年3月以前の期間の最低賃金の額' : null
    });
  }
  const worst = below.reduce((a, b) => (b.amount > a.amount ? b : a));
  const short = Math.round((worst.amount - eq.value) * 100) / 100;
  const hrs = p.hours.regular;
  const partial = periods.length > 1;
  let msg = '時間あたり ' + yen(v) + ' は、' + p.prefecture + 'の最低賃金 ' + yen(worst.amount) +
    (worst.from ? '（' + worst.from + ' から）' : '') + 'より 1 時間あたり ' + yen(short) + ' 少なく見えます。';
  if (partial) msg += ' この期間の途中で最低賃金が変わっています（' + lines.join(' / ') + '）。新しい額の日からの分は、新しい額以上である必要があります。';
  if (hrs && !partial) msg += ' 所定内 ' + hrs + '時間なら、差は合計で約 ' + yen(Math.round(short * hrs)) + 'の目安です。';
  msg += ' 勤務時間の数え方や手当の扱いで変わることがあるので、会社に確認してください。' + noteSpecific;
  return r({
    status: unknownStart || worst.scheduled ? 'confirm' : 'diff', approximate: false,
    actual: v, expected: worst.amount, difference: -short, formula, message: msg,
    ask: '時給（時間あたりの賃金）が' + p.prefecture + 'の最低賃金 ' + yen(worst.amount) + ' 以上になっているか。' + ask
  });
}

// ---------------------------------------------------------------------------
// 割増賃金

export function premiumBaseHourly(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  return hourlyEquivalent(p, PREMIUM_BASE_EXCLUDED.kinds);
}

function premiumSources() { return [src(PREMIUM_RATES), src(PREMIUM_BASE_EXCLUDED)]; }

function premiumPrecheck(p, id, title, hours, paid, label) {
  const sources = premiumSources();
  if (!hours) return result(id, title, { sources, message: label + 'の時間がないので、見ていません。' });
  const base = premiumBaseHourly(p);
  if (!base) return result(id, title, { sources, message: '時給（または月給と 1 か月平均所定労働時間）がないので、割増の基礎になる額を出せません。' });
  if (paid === null) {
    return result(id, title, {
      sources, status: 'confirm', formula: '割増の基礎 ' + base.formula + ' = ' + yen(Math.floor(base.value * 100) / 100),
      message: label + 'の時間 ' + hours + '時間がありますが、明細に' + label + 'の手当の額がありません（入力がありません）。',
      ask: label + 'の手当が、どの欄に、いくら含まれているか'
    });
  }
  return { base };
}

function fixedOvertimeAmount(p) {
  return p.allowances.filter((a) => a.kind === 'fixedOvertime').reduce((s, a) => s + a.amount, 0);
}

export function checkOvertime(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const h = p.hours.overtime;
  const fixed = fixedOvertimeAmount(p);
  const paid0 = p.pay.overtime;
  const paid = paid0 === null && fixed ? 0 : paid0;
  const pre = premiumPrecheck(p, 'overtime', '残業（法定時間外）の割増', h, paid, '残業');
  if (pre.id) return pre;
  const b = pre.base.value;
  const within = Math.min(h, 60);
  const over = Math.max(h - 60, 0);
  const expected = Math.round(b * (within * (100 + PREMIUM_RATES.overtime) + over * (100 + PREMIUM_RATES.overtimeOver60)) / 100);
  const all25 = Math.round(b * h * 1.25);
  const tol = Math.ceil(h * 1.5 * 0.5) + 1;
  const got = paid + fixed;
  const formula = '割増の基礎 ' + pre.base.formula + ' = ' + yen(Math.floor(b * 100) / 100) + '。' +
    yen(Math.floor(b * 100) / 100) + ' × (1.25 × ' + within + '時間' + (over ? ' + 1.5 × ' + over + '時間（60時間を超えた分）' : '') + ') = ' + yen(expected) +
    '（残業手当に、通常の賃金の 100% 分も含まれている前提）';
  const base = {
    sources: premiumSources(), actual: got, expected, difference: got - expected, formula,
    approximate: false
  };
  const askCommon = '明細の残業時間が「法定時間外」（1日8時間・週40時間を超えた分）か、会社の所定時間を超えただけの分か';
  if (fixed) {
    return result('overtime', '残業（法定時間外）の割増', Object.assign(base, {
      status: got + tol >= expected ? 'confirm' : 'diff',
      message: '固定残業代（' + yen(fixed) + '）があります。固定残業代と残業手当の合計 ' + yen(got) + ' を、規則どおりの額 ' + yen(expected) +
        ' と比べました。' + (got + tol >= expected ? '合計は足りていますが、' : '合計が ' + yen(expected - got) + ' 少なく見えます。') +
        '固定残業代が何時間分か、超えた分が払われているかは契約しだいです。',
      ask: '固定残業代が何時間分の残業代か、それを超えた分はどう払われるか。' + askCommon
    }));
  }
  if (got + tol >= expected) {
    return result('overtime', '残業（法定時間外）の割増', Object.assign(base, {
      status: 'ok',
      message: '残業手当 ' + yen(got) + ' は、規則どおりの額 ' + yen(expected) + ' 以上です（' + tol + '円までの端数の差は同じとみなします）。'
    }));
  }
  let why = '';
  if (over > 0 && Math.abs(got - all25) <= tol) why = ' 60時間を超えた ' + over + '時間も 1.25 倍で計算した額（' + yen(all25) + '）と一致します。60時間を超えた分は 1.5 倍です。';
  else if (Math.abs(got - Math.round(b * h)) <= tol) why = ' 割増なし（1.0 倍）で計算した額と一致します。';
  return result('overtime', '残業（法定時間外）の割増', Object.assign(base, {
    status: 'diff',
    message: '残業手当 ' + yen(got) + ' は、規則どおりの額 ' + yen(expected) + ' より ' + yen(expected - got) + ' 少なく見えます。' + why +
      ' 会社が所定時間を超えた分だけを残業にしている場合などで変わるので、会社に確認してください。',
    ask: askCommon + '。60時間を超えた分の割増率'
  }));
}

export function checkLateNight(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const h = p.hours.lateNight;
  const pre = premiumPrecheck(p, 'lateNight', '深夜（午後10時〜午前5時）の割増', h, p.pay.lateNight, '深夜');
  if (pre.id) return pre;
  const b = pre.base.value;
  const expected = Math.round(b * h * PREMIUM_RATES.lateNight / 100);
  const tol = Math.ceil(h * 0.25 * 0.5) + 1;
  const got = p.pay.lateNight;
  const bv = Math.floor(b * 100) / 100;
  const base = {
    sources: premiumSources(), actual: got, expected, difference: got - expected, approximate: false,
    formula: '割増の基礎 ' + pre.base.formula + ' = ' + yen(bv) + '。' + yen(bv) + ' × 0.25 × ' + h + '時間 = ' + yen(expected) +
      '（深夜手当が割増分 25% だけの前提。深夜の時間の 100% 分は基本給や残業手当で払われているとみなす）'
  };
  if (got + tol >= expected) {
    return result('lateNight', '深夜（午後10時〜午前5時）の割増', Object.assign(base, {
      status: 'ok', message: '深夜手当 ' + yen(got) + ' は、割増分 25% の額 ' + yen(expected) + ' 以上です。'
    }));
  }
  const rate = b * h > 0 ? Math.round(got / (b * h) * 1000) / 10 : 0;
  return result('lateNight', '深夜（午後10時〜午前5時）の割増', Object.assign(base, {
    status: 'diff',
    message: '深夜手当 ' + yen(got) + ' は、割増分 25% の額 ' + yen(expected) + ' より ' + yen(expected - got) + ' 少なく見えます（およそ ' + rate + '% 分）。' +
      ' 深夜の割増が別の欄（残業手当など）に含まれている場合もあるので、会社に確認してください。',
    ask: '深夜（午後10時〜午前5時）の割増がどの欄に、何 % で払われているか'
  }));
}

export function checkHoliday(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const h = p.hours.holiday;
  const pre = premiumPrecheck(p, 'holiday', '法定休日の割増', h, p.pay.holiday, '休日');
  if (pre.id) return pre;
  const b = pre.base.value;
  const bv = Math.floor(b * 100) / 100;
  const expected = Math.round(b * h * (100 + PREMIUM_RATES.holiday) / 100);
  const tol = Math.ceil(h * 1.35 * 0.5) + 1;
  const got = p.pay.holiday;
  const base = {
    sources: premiumSources(), actual: got, expected, difference: got - expected, approximate: false,
    formula: '割増の基礎 ' + pre.base.formula + ' = ' + yen(bv) + '。' + yen(bv) + ' × 1.35 × ' + h + '時間 = ' + yen(expected) +
      '（法定休日（週1日の休日）に働いた時間の前提）'
  };
  if (got + tol >= expected) {
    return result('holiday', '法定休日の割増', Object.assign(base, {
      status: 'ok', message: '休日手当 ' + yen(got) + ' は、規則どおりの額 ' + yen(expected) + ' 以上です。'
    }));
  }
  const as125 = Math.round(b * h * 1.25);
  return result('holiday', '法定休日の割増', Object.assign(base, {
    status: 'diff',
    message: '休日手当 ' + yen(got) + ' は、法定休日の額 ' + yen(expected) + ' より ' + yen(expected - got) + ' 少なく見えます。' +
      (Math.abs(got - as125) <= tol ? ' 1.25 倍で計算した額と一致します。会社の休日（所定休日）の扱いなら 1.25 倍のこともあります。' : '') +
      ' 働いた日が「法定休日」か「会社の所定休日」かで率が変わるので、会社に確認してください。',
    ask: '休日に働いた日が法定休日か、会社の所定休日か'
  }));
}

// ---------------------------------------------------------------------------
// 社会保険

export function standardFromPay(pay) {
  const g = HEALTH_GRADES.value;
  let idx = 0;
  for (let k = 0; k < g.length; k++) if (pay >= g[k][1]) idx = k;
  return { standard: g[idx][0], grade: idx + 1 };
}

function gradeIndex(standard) {
  const g = HEALTH_GRADES.value;
  for (let k = 0; k < g.length; k++) if (g[k][0] === standard) return k;
  return -1;
}

export function healthRateSet(premiumMonth) {
  for (const r of HEALTH_RATES) if (premiumMonth >= r.startMonth && premiumMonth <= r.endMonth) return r;
  return null;
}

export function healthRate(prefecture, premiumMonth) {
  const set = healthRateSet(premiumMonth);
  const k = PREFECTURES.indexOf(normalizePrefecture(prefecture));
  if (!set || k < 0) return null;
  return { health: set.value[k], care: set.care, set };
}

// 標準報酬月額と保険料の月から、本人負担の内訳を出す（協会けんぽ）。
export function healthPremium(prefecture, premiumMonth, standard, opts) {
  const o = opts || {};
  const r = healthRate(prefecture, premiumMonth);
  if (!r) return null;
  const health = roundHalfDown(standard * r.health, 20000);
  const care = o.care ? roundHalfDown(standard * r.care, 20000) : 0;
  const child = premiumMonth >= CHILD_SUPPORT.startMonth ? roundHalfDown(standard * CHILD_SUPPORT.rate, 20000) : 0;
  return { health, care, child, rates: r };
}

function socialSkip(p, id, title, sources) {
  if (p.insurer === 'none') return result(id, title, { sources, message: '社会保険に入っていない、として見ていません。' });
  if (p.insurer === 'kumiai') {
    return result(id, title, { sources, message: '健康保険組合の料率は組合ごとに違うので、このツールでは見ていません（厚生年金は見ます）。',
      ask: '加入している健康保険組合の料率' });
  }
  return null;
}

function careMode(p) {
  if (p.age === null) return 'unknown';
  if (p.age === 40 || p.age === 64 || p.age === 65) return 'boundary';
  return p.age >= 40 && p.age < 65 ? 'yes' : 'no';
}

export function checkHealthInsurance(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const title = '健康保険・介護保険・子ども・子育て支援金（協会けんぽ）';
  const sources = [src(HEALTH_RATES[1]), src(HEALTH_RATES[0]), src(CHILD_SUPPORT), src(CARE_AGE), src(HALF_AND_ROUNDING), src(HEALTH_GRADES), src(STANDARD_DECIDED)];
  const skip = socialSkip(p, 'health', title, sources);
  if (skip) return skip;
  const d = p.deductions;
  if (d.health === null || (d.health === 0 && !d.care && !d.childSupport)) {
    return result('health', title, { sources, message: '健康保険の控除がないので、見ていません（社会保険に入っていない場合もあります）。' });
  }
  if (PREFECTURES.indexOf(p.prefecture) < 0 || !p.payDate) {
    return result('health', title, { sources, message: '都道府県と支給日がないので、料率を決められません。' });
  }
  const actual = d.health + (d.care || 0) + (d.childSupport || 0);
  const payMonth = monthOf(p.payDate);
  const months = [addMonths(payMonth, -1), payMonth].filter((m) => healthRateSet(m));
  if (!months.length) return result('health', title, { sources, message: 'この支給月の料率はデータにありません（収録は 2025年3月分〜2027年2月分）。' });
  const cm = careMode(p);
  const careOptions = cm === 'yes' ? [true] : cm === 'no' ? [false] : [true, false];
  const estimated = p.standardMonthly === null;
  let center;
  if (estimated) center = standardFromPay(p.gross);
  else {
    const gi = gradeIndex(p.standardMonthly);
    if (gi < 0) return result('health', title, { sources, message: '標準報酬月額 ' + yen(p.standardMonthly) + ' は、健康保険の等級表にない額です。明細の記載をもう一度見てください。' });
    center = { standard: p.standardMonthly, grade: gi + 1 };
  }
  const offsets = estimated ? [0, -1, 1, -2, 2] : [0];
  const g = HEALTH_GRADES.value;
  const childSeparate = d.childSupport !== null;
  const candidates = [];
  for (const off of offsets) {
    const gi = center.grade - 1 + off;
    if (gi < 0 || gi >= g.length) continue;
    const std = g[gi][0];
    for (const m of months) {
      for (const care of careOptions) {
        const hp = healthPremium(p.prefecture, m, std, { care });
        const withChild = hp.health + hp.care + hp.child;
        const noChild = hp.health + hp.care;
        const opts = hp.child && !childSeparate ? [[withChild, true], [noChild, false]] : [[withChild, hp.child > 0]];
        for (const [total, childIn] of opts) {
          candidates.push({ off, std, m, care, total, childIn, hp, tol: 1 + (care ? 1 : 0) + (childIn ? 1 : 0) });
        }
      }
    }
  }
  const main = candidates[0];
  const formulaOf = (c) => {
    const rt = c.hp.rates;
    let s = '標準報酬月額 ' + yen(c.std) + (estimated ? '（今月の総支給 ' + yen(p.gross) + ' から見た見当）' : '') + '、' + c.m + '分の料率: ' +
      '健康保険 ' + yen(c.std) + ' × ' + (rt.health / 100).toFixed(2) + '% ÷ 2 = ' + yen(c.hp.health);
    if (c.care) s += '、介護保険 ' + yen(c.std) + ' × ' + (rt.care / 100).toFixed(2) + '% ÷ 2 = ' + yen(c.hp.care);
    if (c.childIn) s += '、支援金 ' + yen(c.std) + ' × 0.23% ÷ 2 = ' + yen(c.hp.child);
    return s + '。合計 ' + yen(c.total) + '（50銭以下切り捨て）';
  };
  const match = candidates.filter((c) => Math.abs(c.total - actual) <= c.tol);
  const exact = match.filter((c) => c.off === 0);
  const childPartial = (c) => c.childIn || c.hp.child > 0;
  const notes = [];
  if (months.length > 1) notes.push('保険料は前の月の分を今月の給与から引く会社が多いので、' + months.join('分・') + '分の両方の料率で見ています。');
  if (cm === 'unknown') notes.push('年齢がないので、介護保険があってもなくても合うかを見ています。');
  if (cm === 'boundary') notes.push('40歳・65歳になる前後の月は、誕生日しだいで介護保険の有無が変わるので、両方で見ています。');
  if (exact.length) {
    const c = exact[0];
    return result('health', title, {
      sources, status: 'ok', approximate: estimated || childPartial(c), actual, expected: c.total, difference: actual - c.total,
      formula: formulaOf(c),
      message: '控除額 ' + yen(actual) + ' は、規則どおりの額と合います。' + notes.join(' ') +
        (childPartial(c) ? ' 子ども・子育て支援金の本人負担・端数は、一次資料で未確認のため近似です。' : '') +
        (!c.childIn && c.hp.child ? ' 支援金（2026年4月分から）が含まれていない額と合いました。支援金が別の欄にないか見てください。' : '') +
        (estimated ? ' 標準報酬月額は見当です。明細か「標準報酬決定通知」で確かめてください。' : '')
    });
  }
  if (match.length) {
    const c = match[0];
    return result('health', title, {
      sources, status: 'confirm', approximate: true, actual, expected: main.total, difference: actual - main.total,
      formula: formulaOf(main) + '。明細の額は ' + formulaOf(c),
      message: '控除額 ' + yen(actual) + ' は、今月の給与から見た等級（' + yen(main.std) + '）ではなく、' + Math.abs(c.off) + ' 等級' + (c.off < 0 ? '下' : '上') +
        'の ' + yen(c.std) + ' で計算した額と合います。標準報酬月額は 4〜6 月の平均などで決まるので、今月の給与と違う等級でも正しいことがよくあります。' + notes.join(' '),
      ask: '自分の標準報酬月額（いくらの等級か）'
    });
  }
  // 合わないときの手がかり
  let hint = '';
  const std = main.std;
  const other = HEALTH_RATES.filter((s) => s !== main.hp.rates.set)[0];
  const kPref = PREFECTURES.indexOf(p.prefecture);
  if (other) {
    const old = roundHalfDown(std * other.value[kPref], 20000) + (main.care ? roundHalfDown(std * other.care, 20000) : 0) + (main.childIn ? main.hp.child : 0);
    if (Math.abs(old - actual) <= 2) hint = ' 別の年度の料率（' + other.name + '）で計算した額と合います。';
  }
  if (!hint && Math.abs(main.total * 2 - actual) <= 3) hint = ' 折半しない（会社負担分も含めた）額と合います。';
  if (!hint) {
    for (let k = 0; k < PREFECTURES.length; k++) {
      const set = main.hp.rates.set;
      const t = roundHalfDown(std * set.value[k], 20000) + (main.care ? roundHalfDown(std * set.care, 20000) : 0) + (main.childIn ? main.hp.child : 0);
      if (k !== kPref && Math.abs(t - actual) <= 1) { hint = ' ' + PREFECTURES[k] + 'の料率で計算した額と合います（会社の所在地の料率が使われます）。'; break; }
    }
  }
  return result('health', title, {
    sources, status: estimated ? 'confirm' : 'diff', approximate: estimated, actual, expected: main.total, difference: actual - main.total,
    formula: formulaOf(main),
    message: '控除額 ' + yen(actual) + ' は、規則どおりの額 ' + yen(main.total) + ' と ' + yen(Math.abs(actual - main.total)) + (actual > main.total ? ' 多く' : ' 少なく') + '見えます。' + hint +
      (estimated ? ' 標準報酬月額が分からないので見当で比べています。' : '') + ' 健康保険組合に入っている場合や、会社の所在地が別の都道府県の場合は料率が違います。' + notes.join(' '),
    ask: '標準報酬月額、加入している健康保険（協会けんぽの何支部か、健康保険組合か）'
  });
}

export function pensionPremium(standard) {
  const s = Math.min(Math.max(standard, PENSION.min), PENSION.max);
  return { standard: s, amount: roundHalfDown(s * PENSION.rate, 20000) };
}

export function checkPension(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const title = '厚生年金';
  const sources = [src(PENSION), src(HALF_AND_ROUNDING), src(STANDARD_DECIDED)];
  if (p.insurer === 'none') return result('pension', title, { sources, message: '社会保険に入っていない、として見ていません。' });
  const actual = p.deductions.pension;
  if (actual === null || actual === 0) return result('pension', title, { sources, message: '厚生年金の控除がないので、見ていません。' });
  if (p.age !== null && p.age >= 70) return result('pension', title, { sources, message: '70歳以上は厚生年金の保険料がかからないので、見ていません。', status: 'confirm', ask: '70歳以上なのに厚生年金が引かれている理由' });
  const estimated = p.standardMonthly === null;
  const center = estimated ? standardFromPay(p.gross) : { standard: p.standardMonthly };
  const main = pensionPremium(center.standard);
  const f = (pp, base) => '標準報酬月額 ' + yen(pp.standard) + (estimated && base ? '（今月の総支給 ' + yen(p.gross) + ' から見た見当）' : '') + ' × 18.3% ÷ 2 = ' + yen(pp.amount) + '（50銭以下切り捨て）';
  if (Math.abs(actual - main.amount) <= 1) {
    return result('pension', title, { sources, status: 'ok', approximate: estimated, actual, expected: main.amount, difference: actual - main.amount,
      formula: f(main, true), message: '控除額 ' + yen(actual) + ' は、規則どおりの額と合います。' + (estimated ? ' 標準報酬月額は見当です。' : '') });
  }
  if (estimated) {
    const g = HEALTH_GRADES.value;
    const gi = standardFromPay(p.gross).grade - 1;
    for (const off of [-1, 1, -2, 2]) {
      if (gi + off < 0 || gi + off >= g.length) continue;
      const pp = pensionPremium(g[gi + off][0]);
      if (Math.abs(actual - pp.amount) <= 1 && pp.standard !== main.standard) {
        return result('pension', title, { sources, status: 'confirm', approximate: true, actual, expected: main.amount, difference: actual - main.amount,
          formula: f(main, true) + '。明細の額は ' + f(pp, false),
          message: '控除額 ' + yen(actual) + ' は、今月の給与から見た等級ではなく、標準報酬月額 ' + yen(pp.standard) + ' で計算した額と合います。標準報酬月額は 4〜6 月の平均などで決まるので、違っていても正しいことがよくあります。',
          ask: '自分の標準報酬月額（いくらの等級か）' });
      }
    }
  }
  return result('pension', title, { sources, status: estimated ? 'confirm' : 'diff', approximate: estimated, actual, expected: main.amount, difference: actual - main.amount,
    formula: f(main, true),
    message: '控除額 ' + yen(actual) + ' は、規則どおりの額 ' + yen(main.amount) + ' と ' + yen(Math.abs(actual - main.amount)) + (actual > main.amount ? ' 多く' : ' 少なく') + '見えます。' +
      (Math.abs(main.amount * 2 - actual) <= 2 ? ' 折半しない額と合います。' : '') + (estimated ? ' 標準報酬月額が分からないので見当で比べています。' : ''),
    ask: '標準報酬月額' });
}

// ---------------------------------------------------------------------------
// 雇用保険

export function employmentRateAt(date) {
  for (const r of EMPLOYMENT_RATES) if (date >= r.start && date <= r.end) return r;
  return null;
}

export function employmentPremium(wageTotal, date, business) {
  const r = employmentRateAt(date);
  if (!r) return null;
  const rate = r.worker[business || 'general'];
  return { amount: roundHalfDown(wageTotal * rate, 10000), rate, set: r };
}

export function checkEmploymentInsurance(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const title = '雇用保険';
  const sources = [src(EMPLOYMENT_RATES[1]), src(EMPLOYMENT_RATES[0]), src(EMPLOYMENT_METHOD)];
  const actual = p.deductions.employment;
  if (actual === null || actual === 0) {
    return result('employment', title, { sources, message: '雇用保険の控除がないので、見ていません（週20時間未満などで入っていない場合もあります）。',
      ask: actual === 0 && p.hours.regular && p.hours.regular >= 87 ? '雇用保険に入る条件（週20時間以上・31日以上の見込み）にあたるか' : null });
  }
  if (!p.payDate) return result('employment', title, { sources, message: '支給日がないので、年度の料率を決められません。' });
  const main = employmentPremium(p.gross, p.payDate, p.business);
  if (!main) return result('employment', title, { sources, message: 'この支給日の料率はデータにありません（収録は 2025年4月〜2027年3月）。' });
  const f = (e) => '賃金の総額 ' + yen(p.gross) + '（通勤手当を含む）× ' + (e.rate / 10) + '/1,000 = ' + yen(p.gross * e.rate / 10000) + ' → ' + yen(e.amount) + '（50銭以下切り捨て）。' + e.set.name;
  const sw = monthOf(p.payDate) === p.payDate.slice(0, 4) + '-04' || monthOf(p.payDate) === p.payDate.slice(0, 4) + '-05';
  const otherSet = EMPLOYMENT_RATES.filter((r) => r !== main.set)[0];
  const otherAmt = otherSet ? roundHalfDown(p.gross * otherSet.worker[p.business], 10000) : null;
  if (Math.abs(actual - main.amount) <= 1) {
    return result('employment', title, { sources, status: 'ok', actual, expected: main.amount, difference: actual - main.amount, formula: f(main),
      message: '控除額 ' + yen(actual) + ' は、規則どおりの額と合います。' + (actual !== main.amount ? ' 1円の差は端数の扱いの違いとみなしました。' : '') });
  }
  if (otherAmt !== null && Math.abs(actual - otherAmt) <= 1) {
    return result('employment', title, { sources, status: sw ? 'confirm' : 'diff', actual, expected: main.amount, difference: actual - main.amount, formula: f(main),
      message: '控除額 ' + yen(actual) + ' は、' + otherSet.name + 'で計算した額 ' + yen(otherAmt) + ' と合います。支給日 ' + p.payDate + ' の年度の率では ' + yen(main.amount) + ' です。' +
        (sw ? ' 4〜5月の給与は、締め日しだいで前年度の率になることがあります（一次資料で未確認）。' : ' 料率の切り替え忘れかもしれません。'),
      ask: '雇用保険料率を今年度（' + main.set.name + '）に切り替えているか' });
  }
  const emp = roundHalfDown(p.gross * ({ general: 85, agri: 95, construction: 105 }[p.business] || 85), 10000);
  return result('employment', title, { sources, status: 'diff', actual, expected: main.amount, difference: actual - main.amount, formula: f(main),
    message: '控除額 ' + yen(actual) + ' は、規則どおりの額 ' + yen(main.amount) + ' と ' + yen(Math.abs(actual - main.amount)) + (actual > main.amount ? ' 多く' : ' 少なく') + '見えます。' +
      (Math.abs(actual - emp) <= 1 ? ' 事業主負担の率で計算した額と合います。' : '') + ' 事業の種類（一般・農林水産・建設）でも率が変わります。',
    ask: '雇用保険料の計算に使っている率と、賃金の総額に何を含めているか' });
}

// ---------------------------------------------------------------------------
// 源泉所得税（甲欄）の近似

// 社会保険料等控除後の給与等の金額 a、扶養親族等の数 n から、電算機計算の特例の税額を出す。
export function withholdingTax(a, n) {
  const t = WITHHOLDING;
  let sal = 0;
  for (const row of t.salary) {
    if (row[0] === null || a <= row[0]) { sal = Math.ceil(a * row[1] / 100) + row[2]; break; }
  }
  const dep = t.perDependent * (n || 0);
  let basic = 0;
  for (const row of t.basic) if (row[0] === null || a <= row[0]) { basic = row[1]; break; }
  let b = a - sal - dep - basic;
  if (b < 0) b = 0;
  const res = { tax: 0, salaryDeduction: sal, dependentDeduction: dep, basicDeduction: basic, taxable: b, rate: 0, supported: true };
  if (b === 0) { res.rate = t.tax[0][1]; return res; }
  for (const row of t.tax) {
    if (b <= row[0]) {
      let x = b * row[1] - row[2] * 100000;
      if (x < 0) x = 0;
      res.tax = Math.floor((x + 500000) / 1000000) * 10;
      res.rate = row[1];
      return res;
    }
  }
  res.supported = false;
  return res;
}

export function checkIncomeTax(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const title = '所得税（源泉徴収・甲欄）';
  const sources = [src(WITHHOLDING), src(COMMUTE_LIMIT)];
  const actual = p.deductions.incomeTax;
  if (actual === null) return result('incomeTax', title, { sources, message: '所得税の額がないので、見ていません。' });
  if (p.taxColumn !== 'kou') {
    return result('incomeTax', title, { sources, approximate: true, message: '乙欄・丙欄（扶養控除等申告書を出していない、日雇いなど）は、このツールでは見ていません。',
      ask: '扶養控除等申告書を出しているか（出していれば甲欄になる）' });
  }
  if (p.payDate && p.payDate.slice(0, 4) !== String(WITHHOLDING.year)) {
    return result('incomeTax', title, { sources, approximate: true, message: '算式は令和8年分（2026年1〜12月に支払う給与）だけです。支給日 ' + p.payDate + ' は対象外です。' });
  }
  const d = p.deductions;
  const social = (d.health || 0) + (d.care || 0) + (d.childSupport || 0) + (d.pension || 0) + (d.employment || 0);
  const nonTax = Math.min(p.commute, COMMUTE_LIMIT.value);
  const a = p.gross - nonTax - social;
  const n = p.dependents === null ? 0 : p.dependents;
  const w = withholdingTax(a, n);
  if (!w.supported) return result('incomeTax', title, { sources, approximate: true, message: '社会保険料等控除後の額が大きすぎて、この算式の範囲外です。' });
  const tol = Math.max(100, Math.ceil(3000 * w.rate / 100000));
  const formula = '社会保険料等控除後の額 = 総支給 ' + yen(p.gross) + ' − 非課税の通勤手当 ' + yen(nonTax) + ' − 社会保険料等 ' + yen(social) + ' = ' + yen(a) +
    '。課税給与所得 = ' + yen(a) + ' − 給与所得控除 ' + yen(w.salaryDeduction) + ' − 扶養控除等 ' + yen(w.dependentDeduction) + '（' + n + '人）− 基礎控除 ' + yen(w.basicDeduction) +
    ' = ' + yen(w.taxable) + '。税額 = ' + yen(w.taxable) + ' × ' + (w.rate / 1000) + '% ' + '…（10円未満四捨五入）= ' + yen(w.tax) + '（電算機計算の特例による近似）';
  const base = { sources, approximate: true, actual, expected: w.tax, difference: actual - w.tax, formula };
  const depNote = p.dependents === null ? ' 扶養の人数がないので 0 人で計算しました。' : '';
  if (Math.abs(actual - w.tax) <= tol) {
    return result('incomeTax', title, Object.assign(base, { status: 'ok',
      message: '所得税 ' + yen(actual) + ' は、近似の額 ' + yen(w.tax) + ' に近いです（±' + yen(tol) + ' の範囲は、月額表との違いとみなします）。' + depNote }));
  }
  let hint = '';
  for (let k = 0; k <= 7; k++) {
    if (k === n) continue;
    const alt = withholdingTax(a, k).tax;
    if (Math.abs(alt - actual) <= tol) { hint = ' 扶養の人数を ' + k + ' 人として計算した額（' + yen(alt) + '）に近いです。'; break; }
  }
  if (!hint && actual > w.tax) hint = ' 乙欄（扶養控除等申告書を出していない）で引かれていると、甲欄より多くなります。';
  return result('incomeTax', title, Object.assign(base, { status: 'confirm',
    message: '所得税 ' + yen(actual) + ' は、近似の額 ' + yen(w.tax) + ' と ' + yen(Math.abs(actual - w.tax)) + ' 違います。' + hint + depNote +
      ' 所得税は年末調整で精算されます。この算式は近似なので、断定はできません。',
    ask: '扶養控除等申告書を出しているか、そこに書いた扶養の人数' }));
}

// ---------------------------------------------------------------------------
// 足し算

export function checkTotals(input) {
  const p = input && input.allowanceTotal !== undefined ? input : normalizePayslip(input);
  const title = '支給・控除・差引の足し算';
  const d = p.deductions;
  const dedTotal = ['health', 'care', 'childSupport', 'pension', 'employment', 'incomeTax', 'residentTax', 'other']
    .reduce((s, k) => s + (d[k] || 0), 0);
  const parts = [];
  let status = 'ok';
  let msg = '';
  if (p.grossReported !== null) {
    if (p.grossReported !== p.grossComputed) {
      status = 'diff';
      msg += '総支給額 ' + yen(p.grossReported) + ' と、入れた支給の合計 ' + yen(p.grossComputed) + ' が ' + yen(Math.abs(p.grossReported - p.grossComputed)) + ' 違います（入れていない支給の欄がないか見てください）。';
    }
    parts.push('支給の合計 ' + yen(p.grossComputed) + '（明細の総支給 ' + yen(p.grossReported) + '）');
  } else parts.push('支給の合計 ' + yen(p.grossComputed));
  const netExpected = p.gross - dedTotal;
  parts.push('控除の合計 ' + yen(dedTotal), '差引 = ' + yen(p.gross) + ' − ' + yen(dedTotal) + ' = ' + yen(netExpected));
  let actual = null;
  let difference = null;
  if (p.netReported !== null) {
    actual = p.netReported;
    difference = p.netReported - netExpected;
    if (difference !== 0) {
      status = 'diff';
      msg += '差引支給額 ' + yen(p.netReported) + ' は、総支給から控除を引いた ' + yen(netExpected) + ' と ' + yen(Math.abs(difference)) + ' 違います（入れていない控除の欄がないか見てください）。';
    }
  }
  if (status === 'ok') msg = p.netReported !== null || p.grossReported !== null ? '足し算は合っています。' : '差引支給額を入れると、足し算も確かめます。';
  return result('totals', title, { status: p.netReported === null && p.grossReported === null ? 'skip' : status, actual, expected: netExpected, difference,
    formula: parts.join('。'), message: msg, ask: status === 'diff' ? '明細の合計が合わない理由' : null, sources: [] });
}

// ---------------------------------------------------------------------------
// まとめて

export const DISCLAIMER = 'このツールは、公開された料率・規則と明細の数字を突き合わせる目安です。法的な判断や、正しい金額の確定はしません。' +
  '気になる点は、まず会社（給与担当）に確認し、必要なら労働基準監督署・年金事務所・税務署などに相談してください。';

export function checkPayslip(input) {
  const p = normalizePayslip(input);
  const checks = [
    checkMinimumWage(p), checkOvertime(p), checkLateNight(p), checkHoliday(p),
    checkHealthInsurance(p), checkPension(p), checkEmploymentInsurance(p), checkIncomeTax(p), checkTotals(p)
  ];
  const summary = { ok: 0, diff: 0, confirm: 0, skip: 0 };
  for (const c of checks) summary[c.status] += 1;
  const asks = checks.filter((c) => c.ask && (c.status === 'diff' || c.status === 'confirm')).map((c) => ({ id: c.id, title: c.title, ask: c.ask }));
  return { input: p, checks, summary, asks, disclaimer: DISCLAIMER, dataChecked: MINIMUM_WAGE_SOURCE.checked };
}
