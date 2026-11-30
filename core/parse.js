// 給与明細の文字（OCR の結果や、PDF からコピーした文字）から、項目と金額を取り出す（依存なし・純関数）
// 入力: 文字列 / 行の配列 / { lines: [{ text, bbox?, words?: [{ text, bbox }] }] }（bbox は { x0, y0, x1, y1 }）
// 出力の形は docs/API.md の「明細の文字から読み取る」を参照

// ---- 項目の定義
// type: 'yen' | 'hours' | 'days' | 'count' | 'date'
// group: 'wage'（単価）| 'pay'（支給）| 'time'（勤怠）| 'deduct'（控除）| 'total'（合計）| 'other'
export const PARSE_FIELDS = [
  { key: 'hourlyWage', title: '時給', type: 'yen', group: 'wage' },
  { key: 'base', title: '基本給', type: 'yen', group: 'pay' },
  { key: 'overtimePay', title: '残業手当（時間外）', type: 'yen', group: 'pay' },
  { key: 'lateNightPay', title: '深夜手当', type: 'yen', group: 'pay' },
  { key: 'holidayPay', title: '休日手当', type: 'yen', group: 'pay' },
  { key: 'otherPay', title: 'その他の支給', type: 'yen', group: 'pay' },
  { key: 'regularHours', title: '所定内の時間', type: 'hours', group: 'time' },
  { key: 'workHours', title: '労働時間（総）', type: 'hours', group: 'time' },
  { key: 'overtimeHours', title: '残業時間（時間外）', type: 'hours', group: 'time' },
  { key: 'lateNightHours', title: '深夜の時間', type: 'hours', group: 'time' },
  { key: 'holidayHours', title: '休日の時間', type: 'hours', group: 'time' },
  { key: 'workDays', title: '出勤日数', type: 'days', group: 'time' },
  { key: 'health', title: '健康保険', type: 'yen', group: 'deduct' },
  { key: 'care', title: '介護保険', type: 'yen', group: 'deduct' },
  { key: 'childSupport', title: '子ども・子育て支援金', type: 'yen', group: 'deduct' },
  { key: 'pension', title: '厚生年金', type: 'yen', group: 'deduct' },
  { key: 'employment', title: '雇用保険', type: 'yen', group: 'deduct' },
  { key: 'incomeTax', title: '所得税', type: 'yen', group: 'deduct' },
  { key: 'residentTax', title: '住民税', type: 'yen', group: 'deduct' },
  { key: 'otherDeduction', title: 'その他の控除', type: 'yen', group: 'deduct' },
  { key: 'gross', title: '総支給額', type: 'yen', group: 'total' },
  { key: 'totalDeductions', title: '控除合計', type: 'yen', group: 'total' },
  { key: 'net', title: '差引支給額', type: 'yen', group: 'total' },
  { key: 'standardMonthly', title: '標準報酬月額', type: 'yen', group: 'other' },
  { key: 'dependents', title: '扶養の人数', type: 'count', group: 'other' },
  { key: 'payDate', title: '支給日', type: 'date', group: 'other' }
];

// 名前の別名。fields は値の種類ごとの行き先（ラベルだけでは金額か時間か決まらないもの、たとえば「残業」もある）
const PS_CONCEPTS = [
  { fields: { yen: 'hourlyWage' }, aliases: ['時給', '基本時給', '時間給', '時給単価', '基本時間給'] },
  { fields: { yen: 'base' }, section: 'pay', aliases: ['基本給', '基本賃金', '本給', '基本月給', '基本給与', '基本給額', '基本手当'] },
  { fields: { yen: 'overtimePay', hours: 'overtimeHours' }, section: 'pay', aliases: ['時間外手当', '時間外勤務手当', '時間外労働手当', '残業手当', '残業代', '普通残業手当', '超過勤務手当', '超勤手当', '残業代金', '時間外割増', '時間外割増手当', '普通残業'] },
  { fields: { yen: 'lateNightPay', hours: 'lateNightHours' }, section: 'pay', aliases: ['深夜手当', '深夜勤務手当', '深夜割増', '深夜割増手当', '深夜労働手当', '深夜業手当'] },
  { fields: { yen: 'holidayPay', hours: 'holidayHours' }, section: 'pay', aliases: ['休日手当', '休日出勤手当', '休日勤務手当', '法定休日手当', '休出手当', '休日労働手当', '休日割増', '休日割増手当'] },
  { fields: { hours: 'overtimeHours', yen: 'overtimePay' }, prefer: 'hours', section: 'time', aliases: ['残業時間', '時間外時間', '時間外労働時間', '時間外勤務時間', '普通残業時間', '法定外時間', '法定時間外', '法定外残業', '残業', '時間外'] },
  { fields: { hours: 'lateNightHours', yen: 'lateNightPay' }, prefer: 'hours', section: 'time', aliases: ['深夜時間', '深夜労働時間', '深夜勤務時間', '深夜業時間', '深夜'] },
  { fields: { hours: 'holidayHours', yen: 'holidayPay' }, prefer: 'hours', section: 'time', aliases: ['休日時間', '休日労働時間', '休日出勤時間', '法定休日時間', '休日勤務時間', '休出時間', '休日出勤', '休日', '休出'] },
  { fields: { hours: 'regularHours' }, section: 'time', aliases: ['所定内時間', '所定労働時間', '所定時間', '所定内労働時間', '通常勤務時間', '所定内', '通常時間'] },
  { fields: { hours: 'workHours' }, section: 'time', aliases: ['労働時間', '総労働時間', '勤務時間', '実労働時間', '就労時間', '出勤時間', '実働時間', '総勤務時間', '労働時間数', '勤務時間数'] },
  { fields: { days: 'workDays' }, section: 'time', aliases: ['出勤日数', '労働日数', '勤務日数', '出勤日', '就労日数', '出勤'] },
  { fields: { yen: 'health' }, section: 'deduct', aliases: ['健康保険', '健康保険料', '健保', '健保料', '健康保険料一般'] },
  { fields: { yen: 'care' }, section: 'deduct', aliases: ['介護保険', '介護保険料', '介護'] },
  { fields: { yen: 'childSupport' }, section: 'deduct', aliases: ['子ども子育て支援金', '子供子育て支援金', '子育て支援金', '支援金'] },
  { fields: { yen: 'pension' }, section: 'deduct', aliases: ['厚生年金', '厚生年金保険', '厚生年金保険料', '厚生年金料', '厚年', '年金保険'] },
  { fields: { yen: 'employment' }, section: 'deduct', aliases: ['雇用保険', '雇用保険料', '雇保'] },
  { fields: { yen: 'incomeTax' }, section: 'deduct', aliases: ['所得税', '源泉所得税', '源泉税', '源泉徴収税'] },
  { fields: { yen: 'residentTax' }, section: 'deduct', aliases: ['住民税', '市民税', '市県民税', '市町村民税', '特別徴収住民税', '住民税特徴', '県民税'] },
  { fields: { yen: 'gross' }, section: 'total', aliases: ['総支給額', '総支給', '支給合計', '支給額合計', '支給総額', '総支給金額', '支給合計額', '支給計', '総支給額合計'] },
  { fields: { yen: 'totalDeductions' }, section: 'total', aliases: ['控除合計', '控除額合計', '控除計', '総控除額', '控除総額', '控除合計額', '総控除'] },
  { fields: { yen: 'net' }, section: 'total', aliases: ['差引支給額', '差引支給', '差引額', '手取り', '手取額', '手取り額', '振込額', '振込支給額', '差引支給合計', '銀行振込額', '差引支給金額', '差引総支給額', '振込金額'] },
  { fields: { yen: 'standardMonthly' }, aliases: ['標準報酬月額', '標準報酬', '健保標準報酬', '健保標準報酬月額', '厚年標準報酬', '厚年標準報酬月額', '社保標準報酬'] },
  { fields: { count: 'dependents' }, aliases: ['扶養人数', '扶養親族数', '扶養親族等の数', '扶養', '扶養数', '税扶養'] },
  { fields: { date: 'payDate' }, aliases: ['支給日', '支払日', '支給年月日', '振込日'] },
  // 手当（allowances に入る）
  { allowance: 'commute', section: 'pay', aliases: ['通勤手当', '通勤費', '交通費', '通勤交通費', '非課税通勤手当', '通勤手当非課税', '課税通勤手当', '通勤定期代'] },
  { allowance: 'other', section: 'pay', aliases: ['職務手当', '役職手当', '資格手当', '職能手当', '業務手当', '技能手当', '営業手当', '調整手当', '特殊勤務手当', '地域手当', '勤務地手当'] },
  { allowance: 'housing', section: 'pay', aliases: ['住宅手当', '家賃手当', '住居手当'] },
  { allowance: 'family', section: 'pay', aliases: ['家族手当', '扶養手当', '配偶者手当', '子ども手当', '子供手当'] },
  { allowance: 'attendance', section: 'pay', aliases: ['皆勤手当', '精勤手当', '精皆勤手当', '皆勤賞'] },
  { allowance: 'separation', section: 'pay', aliases: ['別居手当', '単身赴任手当'] },
  { allowance: 'education', section: 'pay', aliases: ['子女教育手当', '教育手当'] },
  { allowance: 'fixedOvertime', section: 'pay', aliases: ['固定残業手当', '固定残業代', 'みなし残業手当', 'みなし残業代', '定額残業手当', '定額残業代'] },
  // 値は持つが、どこにも入れない（小計・単価・率など。合計の検算にも入れない）
  { ignore: true, aliases: ['課税支給額', '課税支給合計', '課税対象額', '課税対象', '非課税支給額', '非課税合計', '非課税額', '課税合計', '社会保険料合計', '社会保険合計', '社保合計', '社会保険料計', '時間単価', '残業単価', '単価', '料率', '税率', '保険料率', '前月繰越', '社員番号', '従業員番号', '社員No', '有給残日数', '有給残', '有休残', '有給休暇残', '有給取得', '有給日数', '有休日数', '欠勤日数', '欠勤', '遅刻早退', '遅刻', '早退', '特別休暇', '年齢', '所属', '部署'] }
];

const PS_HEADERS = [
  { section: 'pay', words: ['支給', '支給項目', '支給内訳', '支給の部', '支給明細', '支給額'] },
  { section: 'deduct', words: ['控除', '控除項目', '控除内訳', '控除の部', '控除明細', '控除額'] },
  { section: 'time', words: ['勤怠', '勤怠項目', '勤務', '勤務実績', '就業', '勤怠の部', '勤怠明細'] }
];
const PS_SECTION_TOTAL = ['合計', '計', '小計', '合計額'];
const PS_ITEM_SUFFIX = /(手当|費|給|金|料|税|保険|代|額|控除|積立|会費|返済|貸付|調整|精算|立替)$/;

// ---- 文字の正規化
// ラベルの比較用: 記号と空白を落とす
// OCR がよく取り違える漢字は、比べる前にそろえる（給与明細の項目名に出てこない字だけ）
const PS_KANJI_FIX = { '動': '勤', '勒': '勤', '勸': '勤', '倹': '険', '験': '険', '検': '険', '剣': '険', '稅': '税', '説': '税', '脱': '税', '兌': '税', '絵': '給', '拾': '給', '恰': '給' };
function psLabelKey(s) {
  return String(s).normalize('NFKC').replace(/[\s:;・･,、。.()\[\]{}【】「」『』<>〈〉《》|｜\-_=*※#'"’”〔〕~～/ー―—–‐+]/g, '')
    .replace(/[動勒勸倹験検剣稅説脱兌絵拾恰]/g, function (c) { return PS_KANJI_FIX[c]; });
}

let psAliasIndex = null;
function psIndex() {
  if (psAliasIndex) return psAliasIndex;
  const exact = new Map();
  const list = [];
  PS_CONCEPTS.forEach(function (c) {
    c.aliases.forEach(function (a) {
      const k = psLabelKey(a);
      if (!exact.has(k)) exact.set(k, c);
      list.push({ key: k, concept: c, alias: a });
    });
  });
  PS_HEADERS.forEach(function (h) {
    h.words.forEach(function (w) { const k = psLabelKey(w); if (!exact.has(k)) exact.set(k, { header: h.section }); list.push({ key: k, concept: { header: h.section }, alias: w }); });
  });
  PS_SECTION_TOTAL.forEach(function (w) { exact.set(w, { sectionTotal: true }); list.push({ key: w, concept: { sectionTotal: true }, alias: w }); });
  list.sort(function (a, b) { return b.key.length - a.key.length; });
  psAliasIndex = { exact: exact, list: list };
  return psAliasIndex;
}

// OCR の取り違え（O→0、l→1 など）を、数字のとなりにあるときだけ直す
const PS_CONFUSE = { O: '0', o: '0', D: '0', Q: '0', C: '0', c: '0', U: '0', l: '1', I: '1', '|': '1', i: '1', '!': '1', S: '5', s: '5', B: '8', Z: '2', z: '2', b: '6', g: '9', q: '9' };
function psFixDigits(s) {
  const a = s.split('');
  const fixed = new Array(a.length).fill(false);
  const isD = function (ch) { return ch >= '0' && ch <= '9'; };
  // 近くの「意味のある」文字（区切りの , . 1 文字は飛ばす）
  const near = function (i, dir) {
    let j = i + dir;
    if (j >= 0 && j < a.length && (a[j] === ',' || a[j] === '.')) j += dir;
    return j >= 0 && j < a.length ? a[j] : '';
  };
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 20) {
    changed = false;
    for (let i = 0; i < a.length; i++) {
      const rep = PS_CONFUSE[a[i]];
      if (!rep) continue;
      const p = near(i, -1);
      const n = near(i, 1);
      // 英字が続く（単語の一部）なら直さない
      const prevRaw = i > 0 ? a[i - 1] : '';
      const nextRaw = i + 1 < a.length ? a[i + 1] : '';
      if (/[A-Za-z]/.test(prevRaw) && !PS_CONFUSE[prevRaw]) continue;
      if (/[A-Za-z]/.test(nextRaw) && !PS_CONFUSE[nextRaw] && !/^[hH]$/.test(nextRaw)) continue;
      if (isD(p) || isD(n)) { a[i] = rep; fixed[i] = true; changed = true; }
    }
  }
  // 数字が 1 つもない「lO,OOO」のような塊: 区切り（, .）の形が金額なら、全部を数字とみなす
  const joined = a.join('');
  const re = /(^|[\s:：¥])([OoDQlI|0-9]{1,3}(?:[,.][OoDQlI|0-9]{3})+)(?=$|[\s円])/g;
  let mm;
  while ((mm = re.exec(joined)) !== null) {
    const st = mm.index + mm[1].length;
    for (let k = st; k < st + mm[2].length; k++) { const rep = PS_CONFUSE[a[k]]; if (rep) { a[k] = rep; fixed[k] = true; } }
  }
  return { text: a.join(''), fixed: fixed };
}

export function normalizeOcrText(s) {
  let t = String(s === null || s === undefined ? '' : s).normalize('NFKC');
  t = t.replace(/　/g, ' ').replace(/[\\￥]/g, '¥').replace(/[▲△]/g, '-')
    .replace(/(^|[\s:：])[−–—―‐‑](?=[¥\d])/g, '$1-').replace(/(^|[\s:：])ー(?=\d)/g, '$1 ').replace(/[，]/g, ',').replace(/(\d)\s*[、]\s*(?=\d{3})/g, '$1,');
  return t;
}

// ---- 1 行を、ラベルと値の並びにする
// 日付（2026年11月分、令和8年12月10日、2026/12/10）は先に取り出す（年や月を金額と取り違えないため）
const PS_DATE_RE = /(?:(\d{4})|(?:令和|R)\s*(\d{1,2}|元))\s*[年/.\-]\s*(\d{1,2})\s*(?:[月/.\-]\s*(?:(\d{1,2})\s*日?)?)?\s*(分|支給|支払)?/g;
const PS_MONTH_RE = /(?<![\d年])(\d{1,2})\s*月\s*分/g;
const PS_VAL_RE = /((?<=^|[\s:：])-)?(¥\s*)?(\d(?:[,.]\s(?=\d{3}(?!\d))|[\d,.]|\s(?=[,.]\s*\d))*)(\s*(?:時間\s*\d{1,2}\s*分|時間|[hH](?:rs?)?(?:\s*\d{1,2}\s*[mM])?|分|日|円|人|%|:\s*\d{2})(?![぀-ヿ一-鿿]))?/g;

function psTokenizeLine(line, lineIndex) {
  let t = normalizeOcrText(line.text);
  const fx = psFixDigits(t);
  t = fx.text;
  const charX = line.charX || null; // 文字ごとの x（words から作ったとき）
  const tokens = [];
  // 日付を空白に置きかえる（長さは変えない）
  const blank = function (start, len) { t = t.slice(0, start) + ' '.repeat(len) + t.slice(start + len); };
  let m;
  const found = [];
  PS_DATE_RE.lastIndex = 0;
  while ((m = PS_DATE_RE.exec(t)) !== null) {
    const y = m[1] ? Number(m[1]) : (m[2] === '元' ? 2019 : 2018 + Number(m[2]));
    const mo = Number(m[3]);
    if (mo < 1 || mo > 12 || y < 2000 || y > 2100) continue;
    const d = m[4] ? Number(m[4]) : null;
    found.push({ start: m.index, len: m[0].length, y: y, m: mo, d: d && d >= 1 && d <= 31 ? d : null, suffix: m[5] || null });
  }
  found.forEach(function (f) { blank(f.start, f.len); });
  PS_MONTH_RE.lastIndex = 0;
  const months = [];
  while ((m = PS_MONTH_RE.exec(t)) !== null) months.push({ start: m.index, len: m[0].length, y: null, m: Number(m[1]), d: null, suffix: '分' });
  months.forEach(function (f) { blank(f.start, f.len); found.push(f); });
  found.forEach(function (f) { tokens.push({ type: 'date', start: f.start, end: f.start + f.len, date: f }); });

  PS_VAL_RE.lastIndex = 0;
  while ((m = PS_VAL_RE.exec(t)) !== null) {
    if (m[0].trim() === '' || !/\d/.test(m[3])) continue;
    const start = m.index;
    const end = start + m[0].length;
    let fixes = 0;
    for (let i = start; i < end; i++) if (fx.fixed[i]) fixes++;
    tokens.push({ type: 'value', start: start, end: end, neg: !!m[1], yenMark: !!m[2], digits: m[3], unit: (m[4] || '').replace(/\s+/g, ''), fixes: fixes, raw: m[0].trim() });
  }
  tokens.sort(function (a, b) { return a.start - b.start; });
  // 値と日付のあいだの文字をラベルの候補にする
  const out = [];
  let pos = 0;
  const pushText = function (s, start) {
    if (s.replace(/[\s¥円,.:\-]/g, '') === '') return;
    out.push({ type: 'text', text: s, start: start, end: start + s.length });
  };
  tokens.forEach(function (tk) {
    if (tk.start > pos) pushText(t.slice(pos, tk.start), pos);
    out.push(tk);
    pos = tk.end;
  });
  if (pos < t.length) pushText(t.slice(pos), pos);
  // x の位置
  out.forEach(function (tk) {
    tk.line = lineIndex;
    if (charX) {
      const xs = [];
      for (let i = tk.start; i < tk.end && i < charX.length; i++) if (charX[i] !== null && t[i] !== ' ') xs.push(charX[i]);
      tk.x = xs.length ? (Math.min.apply(null, xs.map(function (v) { return v[0]; })) + Math.max.apply(null, xs.map(function (v) { return v[1]; }))) / 2 : null;
    }
  });
  return out;
}

function psSpanX(charX, a, b) {
  let lo = Infinity; let hi = -Infinity;
  for (let i = a; i < b && i < charX.length; i++) if (charX[i]) { lo = Math.min(lo, charX[i][0]); hi = Math.max(hi, charX[i][1]); }
  return lo === Infinity ? null : (lo + hi) / 2;
}

// ラベルの文字を、知っている名前に分ける（「基 本 給」「基本給 時間外手当」「基本給時間外手当」など）
function psSplitLabels(text) {
  const idx = psIndex();
  // 比較用の文字列と、その各文字が元の何文字目か
  let s = '';
  const pos = [];
  for (let c = 0; c < text.length; c++) { const k = psLabelKey(text[c]); if (k) { s += k; for (let q = 0; q < k.length; q++) pos.push(c); } }
  const res = [];
  const span = function (from, len) { return [pos[from], pos[from + len - 1] + 1]; };
  let i = 0;
  let unknown = '';
  const flushUnknown = function () {
    if (unknown) { const u = psFuzzy(unknown); u.span = span(i - unknown.length, unknown.length); res.push(u); unknown = ''; }
  };
  while (i < s.length) {
    let hit = null;
    for (let k = 0; k < idx.list.length; k++) {
      const e = idx.list[k];
      if (e.key.length >= 1 && s.startsWith(e.key, i)) {
        // 1 文字の名前（計）や短い名前は、前後に知らない文字がつながっているときは使わない
        if (e.key.length <= 2 && (unknown || (i + e.key.length < s.length && !psStartsKnown(s, i + e.key.length)))) continue;
        hit = e; break;
      }
    }
    if (hit) {
      flushUnknown();
      const whole = hit.key.length === s.length;
      res.push({ concept: hit.concept, text: hit.alias, conf: whole ? 1 : 0.92, how: whole ? 'exact' : 'split', span: span(i, hit.key.length) });
      i += hit.key.length;
    } else { unknown += s[i]; i++; }
  }
  flushUnknown();
  return res;
}
function psStartsKnown(s, i) {
  const idx = psIndex();
  for (let k = 0; k < idx.list.length; k++) if (idx.list[k].key.length >= 2 && s.startsWith(idx.list[k].key, i)) return true;
  return false;
}

// 1 文字違い（置きかえ・抜け・余分）なら、確信度を下げて同じ名前とみなす
function psEdit1(a, b) {
  if (a === b) return 0;
  const la = a.length; const lb = b.length;
  if (Math.abs(la - lb) > 1) return 2;
  let i = 0; let j = 0; let d = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return 2;
    if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
  }
  return d + (la - i) + (lb - j);
}
// OCR が取り違えやすい字の組（形が似ている字）。同じ組の中の置きかえは、ふつうの 1 文字違いの半分の重さに数える
// 決め打ちにならないよう、置きかえを「安く」するだけで、どの名前に合わせるかは編集距離で決める
const PS_LOOKALIKE = ['給絵結紿拾', '年午牛', '税悦説祝現', '険除験検陰', '保係', '健徒建婦', '厚庫原', '金全', '控捧接', '除陸隊', '勤動', '額頼客額', '雇庸誠',
  '支文', '合令', '手于チ', '当ヨ', '計針', '費融貨', '料科', '所听', '源原', '得復', '住佳', '民氏', '残殘', '業華', '深探', '夜液', '休体', '時特', '間問閲',
  '数教', '基墓', '本木', '日目曰', '外处', '引弓', '差羞', '総絵', '介全', '護穫', '育盲'];
const PS_LOOK = {};
PS_LOOKALIKE.forEach(function (grp, gi) { for (const ch of grp) (PS_LOOK[ch] = PS_LOOK[ch] || []).push(gi); });
function psLookalike(a, b) {
  const x = PS_LOOK[a]; const y = PS_LOOK[b];
  if (!x || !y) return false;
  return x.some(function (g) { return y.indexOf(g) >= 0; });
}
// 重みつきの編集距離（似た字の置きかえ 0.4、ほかの置きかえ・抜け・余分 1）
function psWeightedEdit(a, b) {
  const la = a.length; const lb = b.length;
  let prev = new Array(lb + 1); let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    for (let j = 1; j <= lb; j++) {
      const sub = a[i - 1] === b[j - 1] ? 0 : (psLookalike(a[i - 1], b[j - 1]) ? 0.4 : 1);
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[lb];
}
function psFuzzy(text) {
  const idx = psIndex();
  let best = null; let bestCost = Infinity;
  if (text.length >= 2) {
    for (let k = 0; k < idx.list.length; k++) {
      const e = idx.list[k];
      if (e.key.length < 2 || e.concept.sectionTotal) continue;
      if (Math.abs(e.key.length - text.length) > 2) continue;
      const cost = psWeightedEdit(text, e.key);
      // 許す重さ: 2 文字の名前は似た字 1 つまで、3〜4 文字は 1、5 文字以上は 長さ × 0.3
      const limit = e.key.length <= 2 ? 0.4 : e.key.length <= 4 ? 1 : e.key.length * 0.3;
      if (cost > 0 && cost <= limit && (cost < bestCost || (cost === bestCost && e.key.length > best.key.length))) { best = e; bestCost = cost; }
    }
  }
  if (best) return { concept: best.concept, text: text, conf: Math.max(0.45, 0.75 - 0.15 * bestCost), how: 'fuzzy', alias: best.alias };
  return { concept: null, text: text, conf: 0.6, how: 'unknown' };
}

// ---- 値の読み取り
function psReadNumber(tok, type) {
  const flags = [];
  const alts = [];
  let conf = 1;
  let d = tok.digits.replace(/\s+/g, '');
  if (d !== tok.digits) { conf *= 0.9; flags.push('spaced'); }
  if (tok.fixes) { conf *= Math.max(0.6, Math.pow(0.85, tok.fixes)); flags.push('ocr-fix'); }
  let value;
  const unit = tok.unit;
  if (type === 'hours') {
    const hm = unit.match(/^(?:時間|[hH](?:rs?)?)(\d{1,2})(?:分|[mM])$/) || unit.match(/^:(\d{2})$/);
    let base = d.replace(/,/g, '');
    if (/\..*\./.test(base)) { base = base.replace(/\.(?=.*\.)/g, ''); conf *= 0.7; flags.push('grouping'); }
    value = Number(base);
    if (hm) value += Number(hm[1]) / 60;
    if (unit === '分') value = value / 60;
    value = Math.round(value * 100) / 100;
  } else {
    // 金額・日数・人数: 小数点の 3 桁は桁区切りの読み違いとみなす
    let s = d.replace(/[,.]{2,}/g, ',');
    if (s !== d) { conf *= 0.85; flags.push('grouping'); }
    if (/^\d{1,3}(\.\d{3})+$/.test(s) && type === 'yen') { s = s.replace(/\./g, ','); conf *= 0.8; flags.push('period-as-comma'); }
    const tail = type === 'yen' && s.match(/^(\d{1,3}(?:[.,]\d{3})+)(\d{1,2})$/);
    if (tail) {
      // 「225,0000」: 桁区切りのあとに 1〜2 桁が余分（「円」を 0 と読んだなど）。区切りの形に合う 225,000 を使い、全部の桁も候補に残す
      s = tail[1].replace(/\./g, ','); conf *= 0.6; flags.push('trailing-digits');
      alts.push(Number((tail[1] + tail[2]).replace(/[.,]/g, '')));
    } else if (/[.]/.test(s)) {
      if (type === 'yen') { conf *= 0.6; flags.push('grouping'); s = s.replace(/\.\d{1,2}$/, '').replace(/\./g, ''); }
    }
    if (/,/.test(s) && !/^\d{1,3}(,\d{3})+$/.test(s)) {
      conf *= 0.6; flags.push('grouping');
      // 「1,5625」「17,7625」など: 区切りの位置から見て、余分な 1 桁を落とした読みも候補に
      const m = s.match(/^(\d{1,3}),(\d{4})$/);
      if (m) { alts.push(Number(m[1] + m[2].slice(0, 3))); alts.push(Number(m[1] + m[2].slice(1))); }
    }
    value = Number(s.replace(/,/g, ''));
  }
  if (!isFinite(value)) return null;
  if (tok.neg) value = -value;
  return { value: value, conf: conf, flags: flags, alts: alts.filter(function (a) { return isFinite(a) && a !== value; }) };
}

// 値の種類（金額・時間・日数・人数）を、単位と形から推す
function psValueType(tok, concept) {
  const u = tok.unit;
  if (/^(時間|[hH]|分|:)/.test(u)) return { type: 'hours', sure: true };
  if (u === '日') return { type: 'days', sure: true };
  if (u === '人') return { type: 'count', sure: true };
  if (u === '%') return { type: 'rate', sure: true };
  if (u === '円' || tok.yenMark) return { type: 'yen', sure: true };
  const f = concept && concept.fields || {};
  const kinds = Object.keys(f);
  if (concept && concept.allowance) return { type: 'yen', sure: false };
  if (kinds.length === 1) return { type: kinds[0], sure: false };
  // 金額か時間か決まらない名前（残業・深夜・休日）
  const d = tok.digits.replace(/\s+/g, '');
  const n = Number(d.replace(/,/g, ''));
  if (/,/.test(d) || n >= 1000 || /^\d+\.\d{3}$/.test(d)) return { type: 'yen', sure: false };
  if (/\.\d{1,2}$/.test(d) || n < 400) return { type: 'hours', sure: false };
  return { type: concept && concept.prefer || 'yen', sure: false };
}

function psPlausible(key, v) {
  const f = PS_FIELD_MAP[key];
  if (!f) return true;
  if (f.type === 'hours') return v >= 0 && v <= 400;
  if (f.type === 'days') return v >= 0 && v <= 31;
  if (f.type === 'count') return v >= 0 && v <= 20 && Math.floor(v) === v;
  if (key === 'hourlyWage') return v >= 300 && v <= 20000;
  if (f.type === 'yen') return Math.abs(v) <= 50000000;
  return true;
}
const PS_FIELD_MAP = {};
PARSE_FIELDS.forEach(function (f) { PS_FIELD_MAP[f.key] = f; });

function psInputLines(input) {
  let lines;
  if (typeof input === 'string') lines = input.split(/\r?\n/).map(function (s) { return { text: s }; });
  else if (Array.isArray(input)) lines = input.map(function (l) { return typeof l === 'string' ? { text: l } : l; });
  else if (input && Array.isArray(input.lines)) lines = input.lines.map(function (l) { return typeof l === 'string' ? { text: l } : l; });
  else lines = [];
  return lines.map(function (l) {
    const o = { text: String(l.text || ''), bbox: l.bbox || null };
    if (Array.isArray(l.words) && l.words.length && l.words.every(function (w) { return w && w.bbox; })) {
      // words から行の文字列を作り直し、文字ごとの x の範囲を持つ（表の列の対応づけに使う）
      let text = '';
      const charX = [];
      l.words.forEach(function (w, i) {
        if (i) { text += ' '; charX.push(null); }
        const wt = String(w.text || '').normalize('NFKC');
        const x0 = w.bbox.x0; const x1 = w.bbox.x1;
        for (let k = 0; k < wt.length; k++) {
          const a = x0 + (x1 - x0) * k / wt.length;
          charX.push([a, a + (x1 - x0) / wt.length]);
        }
        text += wt;
      });
      o.text = text; o.charX = charX;
    }
    return o;
  });
}

// 名前が 2 行に分かれたもの（「時間外」「手当 15,625」）をつなぐ
function psMergeSplitLabels(lines) {
  const idx = psIndex();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i];
    const b = lines[i + 1];
    if (b && !a.charX && !b.charX && !/[\d０-９]/.test(a.text) && a.text.trim()) {
      const ta = normalizeOcrText(a.text).trim().split(/\s+/);
      const mb = normalizeOcrText(b.text).trim().match(/^[^\d¥\-\s]+/);
      const tail = psLabelKey(ta[ta.length - 1]);
      const head = mb ? psLabelKey(mb[0]) : '';
      if (head && tail) {
        const j = idx.exact.get(tail + head);
        const isA = idx.exact.has(tail); const isB = idx.exact.has(head);
        if (j && !j.header && (!isA || !isB)) {
          const joined = ta.slice(0, -1).concat([tail + normalizeOcrText(b.text).trim()]).join(' ');
          out.push({ text: joined, bbox: a.bbox, mergedFrom: [i, i + 1] });
          i++;
          continue;
        }
      }
    }
    out.push(a);
  }
  return out;
}

// ---- 本体
export function parsePayslipText(input) {
  const lines = psMergeSplitLabels(psInputLines(input));
  const fields = {};
  const allowances = [];
  const others = []; // 知らない名前の項目（支給・控除の合計の検算には入れる）
  const notes = [];
  const meta = { month: null, payDate: null };
  let section = null;

  // 行ごとに、ラベル（labels）と値（values）を取り出す
  const rows = lines.map(function (line, li) {
    const toks = psTokenizeLine(line, li);
    const labels = [];
    const values = [];
    const dates = [];
    let hasText = false;
    toks.forEach(function (tk) {
      if (tk.type === 'text') {
        hasText = true;
        psSplitLabels(tk.text).forEach(function (lb) {
          lb.line = li; lb.order = tk.start + lb.span[0];
          lb.x = line.charX ? psSpanX(line.charX, tk.start + lb.span[0], tk.start + lb.span[1]) : null;
          labels.push(lb);
        });
      } else if (tk.type === 'value') values.push(tk);
      else if (tk.type === 'date') dates.push(tk);
    });
    return { li: li, text: line.text, labels: labels, values: values, dates: dates, hasText: hasText };
  });

  function record(key, value, info) {
    const f = PS_FIELD_MAP[key];
    const rec = { key: key, title: f ? f.title : key, value: value, line: info.line, raw: lines[info.line] ? lines[info.line].text : '', label: info.label,
      confidence: Math.round(info.conf * 100) / 100, flags: info.flags.slice(), how: info.how };
    if (info.alts && info.alts.length) rec.alts = info.alts.slice();
    if (!psPlausible(key, value)) { rec.flags.push('range'); rec.confidence = Math.round(rec.confidence * 50) / 100; }
    if (fields[key]) {
      const prev = fields[key];
      if (prev.value === value) { if (rec.confidence > prev.confidence) { rec.alternatives = prev.alternatives; fields[key] = rec; } return; }
      const keep = rec.confidence > prev.confidence ? rec : prev;
      const drop = keep === rec ? prev : rec;
      keep.alternatives = (keep.alternatives || []).concat([{ value: drop.value, line: drop.line, raw: drop.raw, confidence: drop.confidence }]);
      if (keep.flags.indexOf('duplicate') < 0) keep.flags.push('duplicate');
      fields[key] = keep;
      return;
    }
    fields[key] = rec;
  }

  // ラベル 1 つに値を割り当てる
  function assign(lb, vals, pairConf, how, sec) {
    const c = lb.concept;
    if (!c || c.header) return;
    vals.forEach(function (tok, vi) {
      let concept = c;
      let s = sec;
      if (c.sectionTotal) {
        if (s === 'pay') concept = { fields: { yen: 'gross' } };
        else if (s === 'deduct') concept = { fields: { yen: 'totalDeductions' } };
        else return;
      }
      if (concept.ignore) return;
      const vt = psValueType(tok, concept);
      if (vt.type === 'rate') return;
      const flags = [];
      let conf = lb.conf * pairConf * (vi > 0 ? 0.95 : 1);
      if (concept.allowance) {
        if (vt.type !== 'yen') return;
        const n = psReadNumber(tok, 'yen');
        if (!n) return;
        allowances.push({ name: lb.text, kind: concept.allowance, amount: n.value, alts: n.alts.length ? n.alts : undefined, line: tok.line, raw: lines[tok.line].text,
          label: lb.text, confidence: Math.round(conf * n.conf * 100) / 100, flags: n.flags.concat(lb.how === 'fuzzy' ? ['fuzzy-label'] : []), how: how });
        return;
      }
      if (concept.unknown) {
        if (vt.type !== 'yen') return;
        const n = psReadNumber(tok, 'yen');
        if (!n) return;
        others.push({ name: lb.text, section: s, amount: n.value, alts: n.alts.length ? n.alts : undefined, line: tok.line, raw: lines[tok.line].text, confidence: Math.round(conf * n.conf * 100) / 100, flags: n.flags.concat(['unknown-label']), how: how });
        return;
      }
      let key = concept.fields[vt.type];
      if (!key) {
        // 単位がない値は、名前のほうの種類を優先する
        if (vt.sure) return;
        const kinds = Object.keys(concept.fields);
        key = concept.fields[kinds[0]];
        vt.type = kinds[0];
      }
      if (vt.type === 'date') return;
      if (!vt.sure && Object.keys(concept.fields)[0] !== vt.type) { conf *= 0.8; flags.push('type-guess'); }
      const n = psReadNumber(tok, vt.type);
      if (!n) return;
      if (lb.how === 'fuzzy') flags.push('fuzzy-label');
      record(key, n.value, { line: tok.line, label: lb.text, conf: conf * n.conf, flags: flags.concat(n.flags), how: how, alts: n.alts });
    });
  }

  // 値を持たない行のラベルは、あとの「値だけの行」と組にする（表の見出し行・縦並び）
  let queue = [];
  let queueRows = 0;
  let lastWasValues = false;
  let blockLabelCount = 0;
  let pending = []; // 値だけの行のまとまり

  function flushValues() {
    if (!pending.length) return;
    const vals = [];
    pending.forEach(function (r) { r.values.forEach(function (v) { vals.push(v); }); });
    const usable = queue.filter(function (q) { return q.concept && !q.concept.header; });
    const countOk = usable.length === vals.length;
    const haveX = usable.length && vals.length && usable.every(function (q) { return q.x !== null && q.x !== undefined; }) && vals.every(function (v) { return v.x !== null && v.x !== undefined; });
    if (haveX && queueRows === 1 && pending.length >= 1) {
      // 列の位置で組にする: 値ごとに、x がいちばん近い見出し
      pending.forEach(function (r) {
        r.values.forEach(function (v) {
          let best = null; let bd = Infinity;
          usable.forEach(function (q) { const dd = Math.abs(q.x - v.x); if (dd < bd) { bd = dd; best = q; } });
          if (best) assign(best, [v], 0.9, 'column', best.sec);
        });
      });
    } else {
      const n = Math.min(usable.length, vals.length);
      const distant = pending[0].li - (usable.length ? usable[0].line : 0) > usable.length + 1;
      const pc = countOk ? (usable.length === 1 ? 0.92 : (distant ? 0.8 : 0.88)) : 0.5;
      for (let i = 0; i < n; i++) {
        assign(usable[i], [vals[i]], pc, usable.length === 1 ? 'next-line' : 'column-order', usable[i].sec);
      }
      if (!countOk) notes.push({ line: pending[0].li, message: '見出し ' + usable.length + ' 個に対して値が ' + vals.length + ' 個でした。順番で組にしたので、ずれているかもしれません' });
    }
    queue = []; queueRows = 0; pending = [];
  }

  rows.forEach(function (r) {
    // 日付
    r.dates.forEach(function (d) {
      const dd = d.date;
      if (dd.suffix === '分' && meta.month === null && dd.y !== undefined) meta.month = (dd.y ? dd.y + '-' : '') + String(dd.m).padStart(2, '0');
    });
    // 名前として読めた文字があるか（OCR のごみ「勤」「|」などは数えない）
    const meaningful = r.labels.some(function (lb) { return lb.concept || PS_ITEM_SUFFIX.test(lb.text); });
    // 空の行・ごみだけの行は、無いものとして飛ばす（表の値の行のあいだに空行が入ることがあるため）
    if (!r.values.length && !meaningful && !r.dates.length) return;
    const isValuesOnly = r.values.length > 0 && !meaningful && !r.dates.length;
    if (isValuesOnly) { pending.push(r); lastWasValues = true; return; }
    if (pending.length) flushValues();
    // 見出し（支給・控除・勤怠）
    const labelsHere = [];
    r.labels.forEach(function (lb) {
      if (lb.concept && lb.concept.header) { section = lb.concept.header; return; }
      const c = lb.concept;
      // 名前から区分がはっきりわかるときは、それを今の区分にする（「合計」の解釈に使う）
      if (c && c.section && c.section !== 'total' && (c.allowance || (c.fields && Object.keys(c.fields).length === 1))) section = c.section;
      if (!c) {
        // 知らない名前: 「〜手当」「〜費」などなら項目として扱う（支給・控除の区分の中なら、合計の検算に入れる）
        if (PS_ITEM_SUFFIX.test(lb.text)) lb.concept = { unknown: true };
        else return;
      }
      lb.sec = section;
      // 名前の終わりで区分がわかるもの（「〜手当」は支給、「〜税」「〜保険料」は控除）は、それを優先する（左右 2 列の明細で区分がまざるため）
      if (lb.concept.unknown) {
        if (/(手当|給|賞与)$/.test(lb.text)) lb.sec = 'pay';
        else if (/(税|保険料|控除|会費|返済|積立|貸付)$/.test(lb.text)) lb.sec = 'deduct';
      }
      labelsHere.push(lb);
    });
    // 支給日
    if (r.dates.length) {
      const pd = labelsHere.find(function (lb) { return lb.concept && lb.concept.fields && lb.concept.fields.date; });
      const d = r.dates.find(function (x) { return x.date.d; });
      if (pd && d && d.date.y) {
        const v = d.date.y + '-' + String(d.date.m).padStart(2, '0') + '-' + String(d.date.d).padStart(2, '0');
        record('payDate', v, { line: r.li, label: pd.text, conf: pd.conf * 0.95, flags: [], how: 'same-line' });
      }
    }
    if (!r.values.length) {
      // 値のない行: ラベルをためる
      const usable = labelsHere.filter(function (lb) { return !(lb.concept && lb.concept.fields && lb.concept.fields.date); });
      if (usable.length) {
        if (lastWasValues) { queue = []; queueRows = 0; }
        usable.forEach(function (lb) { queue.push(lb); });
        queueRows++;
      }
      lastWasValues = false;
      return;
    }
    // ラベルと値が同じ行: 順に組にする（ラベル L1 L2 V1 V2 → L1-V1, L2-V2。余った値は最後のラベルへ）
    queue = []; queueRows = 0; lastWasValues = false;
    const items = labelsHere.map(function (lb) { return { k: 'l', o: lb.order, lb: lb }; })
      .concat(r.values.map(function (v) { return { k: 'v', o: v.start, v: v }; }))
      .sort(function (a, b) { return a.o - b.o; });
    const waiting = [];
    let last = null;
    let lastVals = null;
    items.forEach(function (it) {
      if (it.k === 'l') { waiting.push(it.lb); return; }
      if (waiting.length) {
        const lb = waiting.shift();
        const pc = waiting.length || items.indexOf(it) === 0 ? 0.9 : 1;
        last = lb; lastVals = [it.v];
        assign(lb, [it.v], pc, 'same-line', lb.sec);
      } else if (last) {
        // 同じ名前に値が 2 つ（「残業 10.0 15,625」）: 種類が違うときだけ使う
        const t1 = psValueType(lastVals[0], last.concept).type;
        const t2 = psValueType(it.v, last.concept).type;
        if (t1 !== t2) { assign(last, [it.v], 0.95, 'same-line', last.sec); lastVals.push(it.v); }
      }
    });
  });
  if (pending.length) flushValues();

  // 支給日の年がないときなどは使わない。対象月は meta に
  const parsed = { fields: fields, allowances: allowances, others: others, meta: meta, notes: notes, lines: lines.map(function (l) { return l.text; }) };
  psResolveByAlternatives(parsed);
  parsed.consistency = checkParsedConsistency(parsed);
  // 整合の結果を各欄の印に反映する
  parsed.consistency.forEach(function (c) {
    c.terms.forEach(function (t) {
      const rec = psTermRecord(parsed, t);
      if (!rec) return;
      if (c.ok) { if (rec.flags.indexOf('verified') < 0) rec.flags.push('verified'); }
      else if (rec.flags.indexOf('mismatch') < 0) rec.flags.push('mismatch');
    });
    (c.candidates || []).forEach(function (cand) {
      const rec = psTermRecord(parsed, cand.term);
      if (!rec) return;
      if (rec.flags.indexOf('suspect') < 0) rec.flags.push('suspect');
      // 候補が 1 つのときだけ、直す値の案を持たせる（複数なら、どれを直すかは見て決めてもらう）
      if (c.candidates.length === 1) rec.suggestion = cand.value;
      else rec.possible = (rec.possible || []).concat([cand.value]);
    });
  });
  return parsed;
}

// 桁区切りの形から、別の読み方（alts）を持つ欄がある: その欄だけを別の読みに変えると、合わなかった足し算が合い、
// 合っていた足し算も崩れないときに限り、別の読みを使う（flags に 'corrected'。元の読みは readAs に残す）
function psResolveByAlternatives(parsed) {
  for (let round = 0; round < 3; round++) {
    const base = checkParsedConsistency(parsed);
    const failing = base.filter(function (c) { return !c.ok; });
    if (!failing.length) return;
    const okCount = base.length - failing.length;
    let best = null;
    const terms = {};
    base.forEach(function (c) { c.terms.forEach(function (t) { terms[t] = true; }); });
    Object.keys(terms).forEach(function (t) {
      const rec = psTermRecord(parsed, t);
      if (!rec || !rec.alts) return;
      const key = rec.value !== undefined ? 'value' : 'amount';
      const orig = rec[key];
      rec.alts.forEach(function (alt) {
        rec[key] = alt;
        const r = checkParsedConsistency(parsed);
        const ok = r.filter(function (c) { return c.ok; }).length;
        const kept = base.every(function (c, i) { return !c.ok || r[i].ok; });
        if (kept && ok > okCount && (!best || ok > best.ok)) best = { rec: rec, key: key, alt: alt, orig: orig, ok: ok, n: 1 };
        else if (best && kept && ok === best.ok && best.rec !== rec) best.n++;
        rec[key] = orig;
      });
    });
    if (!best || best.n > 1) return;
    best.rec.readAs = best.orig;
    best.rec[best.key] = best.alt;
    best.rec.alts = best.rec.alts.filter(function (a) { return a !== best.alt; }).concat([best.orig]);
    best.rec.flags.push('corrected');
  }
}

// ---- 足し算の整合
// term は 'f:base'（fields）、'a:0'（allowances の 0 番目）、'o:1'（others の 1 番目）
function psTermRecord(parsed, t) {
  const k = t.slice(0, 1); const id = t.slice(2);
  if (k === 'f') return parsed.fields[id] || null;
  if (k === 'a') return parsed.allowances[Number(id)] || null;
  if (k === 'o') return parsed.others[Number(id)] || null;
  return null;
}
function psTermValue(parsed, t) {
  const r = psTermRecord(parsed, t);
  if (!r) return null;
  const v = r.value !== undefined ? r.value : r.amount;
  return typeof v === 'number' && isFinite(v) ? v : null;
}

// 読み違いらしい差か（1 桁だけ違う・となりの 2 桁が入れかわった・1 桁多いか少ない）
function psNearMiss(a, b) {
  if (a === null || b === null || a === b || b < 0) return false;
  const x = String(Math.round(Math.abs(a))); const y = String(Math.round(Math.abs(b)));
  // 桁数が違う（1 桁多い・少ない）場合は数えない: 項目が 1 つ読めなかったときの差（15,000 円など）と見分けにくいため
  if (x.length !== y.length) return false;
  const diff = [];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff.push(i);
  if (diff.length === 1) return true;
  return diff.length === 2 && diff[1] === diff[0] + 1 && x[diff[0]] === y[diff[1]] && x[diff[1]] === y[diff[0]];
}

// parsed（parsePayslipText の結果、または同じ形に直したもの）の足し算を確かめる
export function checkParsedConsistency(parsed) {
  const f = parsed.fields || {};
  const has = function (k) { return f[k] && typeof f[k].value === 'number'; };
  const payTerms = ['base', 'overtimePay', 'lateNightPay', 'holidayPay', 'otherPay'].filter(has).map(function (k) { return 'f:' + k; })
    .concat((parsed.allowances || []).map(function (a, i) { return 'a:' + i; }))
    .concat((parsed.others || []).map(function (o, i) { return o.section === 'pay' ? 'o:' + i : null; }).filter(Boolean));
  const dedTerms = ['health', 'care', 'childSupport', 'pension', 'employment', 'incomeTax', 'residentTax', 'otherDeduction'].filter(has).map(function (k) { return 'f:' + k; })
    .concat((parsed.others || []).map(function (o, i) { return o.section === 'deduct' ? 'o:' + i : null; }).filter(Boolean));
  const eqs = [];
  // lhs = Σ plus − Σ minus
  if (has('gross') && payTerms.length) eqs.push({ id: 'grossSum', title: '総支給額 = 支給の合計', lhs: 'f:gross', plus: payTerms, minus: [] });
  if (has('totalDeductions') && dedTerms.length) eqs.push({ id: 'deductionSum', title: '控除合計 = 控除の合計', lhs: 'f:totalDeductions', plus: dedTerms, minus: [] });
  if (has('net') && has('gross') && has('totalDeductions')) eqs.push({ id: 'net', title: '差引支給額 = 総支給額 − 控除合計', lhs: 'f:net', plus: ['f:gross'], minus: ['f:totalDeductions'] });
  else if (has('net') && has('gross') && dedTerms.length) eqs.push({ id: 'net', title: '差引支給額 = 総支給額 − 控除の合計', lhs: 'f:net', plus: ['f:gross'], minus: dedTerms });
  else if (has('net') && !has('gross') && payTerms.length && has('totalDeductions')) eqs.push({ id: 'net', title: '差引支給額 = 支給の合計 − 控除合計', lhs: 'f:net', plus: payTerms, minus: ['f:totalDeductions'] });

  const results = eqs.map(function (e) {
    const val = function (t) { return psTermValue(parsed, t); };
    const rhs = e.plus.reduce(function (s, t) { return s + val(t); }, 0) - e.minus.reduce(function (s, t) { return s + val(t); }, 0);
    const lhs = val(e.lhs);
    return { id: e.id, title: e.title, ok: lhs === rhs, expected: rhs, actual: lhs, difference: lhs - rhs, terms: [e.lhs].concat(e.plus, e.minus), eq: e };
  });
  // 合っている式に出てくる欄は「確か」とみなし、合わない式の中から読み違いの候補を探す
  const verified = {};
  results.forEach(function (r) { if (r.ok) r.terms.forEach(function (t) { verified[t] = true; }); });
  const val = function (t) { return psTermValue(parsed, t); };
  const failing = results.filter(function (r) { return !r.ok; });
  failing.forEach(function (r) {
    const e = r.eq;
    r.cands = r.terms.map(function (t) {
      // その欄だけが違うとしたら、いくらであるべきか
      const cur = val(t);
      let need;
      if (t === e.lhs) need = r.expected;
      else if (e.plus.indexOf(t) >= 0) need = cur + r.difference;
      else need = cur - r.difference;
      return { term: t, value: need, near: psNearMiss(cur, need), verified: !!verified[t] };
    });
  });
  // 合わない式が 2 つ以上あるとき: どちらの式でも「同じ値なら合う」読み違いの候補になる欄を優先する
  const shared = {};
  failing.forEach(function (r) {
    r.cands.forEach(function (c) {
      if (!c.near || c.verified) return;
      const k = c.term + '=' + c.value;
      shared[k] = (shared[k] || 0) + 1;
    });
  });
  failing.forEach(function (r) {
    const near = r.cands.filter(function (c) { return c.near && !c.verified; });
    const unverified = r.cands.filter(function (c) { return !c.verified && c.value >= 0; });
    let pick = null;
    const multi = near.filter(function (c) { return shared[c.term + '=' + c.value] >= 2; });
    if (multi.length === 1) pick = multi[0];
    else if (near.length === 1) pick = near[0];
    else if (unverified.length === 1) pick = unverified[0];
    const diff = Math.abs(r.difference).toLocaleString('ja-JP');
    const titleOf = function (t) { const rec = psTermRecord(parsed, t); return rec ? (rec.title || rec.name) : t; };
    if (pick) {
      r.suspect = { term: pick.term, value: pick.value, title: titleOf(pick.term) };
      r.candidates = [r.suspect];
      r.message = '合計が ' + diff + ' 円合いません。「' + r.suspect.title + '」の読み取りが違うかもしれません（' + pick.value.toLocaleString('ja-JP') + ' 円なら合います）' +
        (pick.near ? '' : '。読み取れなかった項目があるだけかもしれません');
    } else if (near.length && near.length <= 4) {
      // 1 か所には決められない: 1 桁違いで合う欄を、候補として全部示す
      r.candidates = near.map(function (c) { return { term: c.term, value: c.value, title: titleOf(c.term) }; });
      r.message = '合計が ' + diff + ' 円合いません。次のどれかの読み取りが違うかもしれません: ' +
        r.candidates.map(function (c) { return '「' + c.title + '」（' + c.value.toLocaleString('ja-JP') + ' 円なら合う）'; }).join('、') + '。または、読み取れなかった項目があるかもしれません';
    } else {
      r.candidates = [];
      r.message = '合計が ' + diff + ' 円合いません。読み取りの違い、または読み取れなかった項目があるかもしれません';
    }
    delete r.cands;
  });
  results.forEach(function (r) { if (r.ok) r.message = '合っています'; });
  results.forEach(function (r) { delete r.eq; });
  return results;
}

// ---- 読み取った結果を checkPayslip の入力に直す
export function payslipFromParsed(parsed, base) {
  const f = parsed.fields || {};
  const v = function (k) { return f[k] && f[k].value !== null && f[k].value !== undefined ? f[k].value : null; };
  const out = Object.assign({}, base || {});
  out.hours = Object.assign({}, out.hours || {});
  out.pay = Object.assign({}, out.pay || {});
  out.deductions = Object.assign({}, out.deductions || {});
  if (v('hourlyWage') !== null) { out.hourlyWage = v('hourlyWage'); out.wageType = out.wageType || 'hourly'; }
  let regular = v('regularHours');
  if (regular === null && v('workHours') !== null) {
    regular = v('workHours') - (v('overtimeHours') || 0) - (v('holidayHours') || 0);
    regular = Math.round(regular * 100) / 100;
  }
  if (regular !== null) out.hours.regular = regular;
  if (v('overtimeHours') !== null) out.hours.overtime = v('overtimeHours');
  if (v('lateNightHours') !== null) out.hours.lateNight = v('lateNightHours');
  if (v('holidayHours') !== null) out.hours.holiday = v('holidayHours');
  if (v('base') !== null) out.pay.base = v('base');
  if (v('overtimePay') !== null) out.pay.overtime = v('overtimePay');
  if (v('lateNightPay') !== null) out.pay.lateNight = v('lateNightPay');
  if (v('holidayPay') !== null) out.pay.holiday = v('holidayPay');
  let otherPay = v('otherPay') || 0;
  let otherDed = v('otherDeduction') || 0;
  (parsed.others || []).forEach(function (o) { if (o.section === 'pay') otherPay += o.amount; else if (o.section === 'deduct') otherDed += o.amount; });
  if (otherPay) out.pay.other = otherPay;
  out.allowances = (parsed.allowances || []).map(function (a) { return { name: a.name, amount: a.amount, kind: a.kind }; });
  ['health', 'care', 'childSupport', 'pension', 'employment', 'incomeTax', 'residentTax'].forEach(function (k) { if (v(k) !== null) out.deductions[k] = v(k); });
  if (otherDed) out.deductions.other = otherDed;
  if (v('gross') !== null) out.grossReported = v('gross');
  if (v('net') !== null) out.netReported = v('net');
  if (v('standardMonthly') !== null) out.standardMonthly = v('standardMonthly');
  if (v('dependents') !== null) out.dependents = v('dependents');
  if (v('payDate') !== null) out.payDate = v('payDate');
  return out;
}

// 読み取り結果のよさの目安（OCR の設定を変えて何回か読んだとき、どれを使うかを選ぶため）
// 足し算が合った欄・式を重く数える。値そのものの正しさは保証しない
export function parseQuality(parsed) {
  let q = 0;
  const recs = Object.keys(parsed.fields || {}).map(function (k) { return parsed.fields[k]; })
    .concat(parsed.allowances || [], parsed.others || []);
  recs.forEach(function (r) {
    const f = r.flags || [];
    q += f.indexOf('verified') >= 0 ? 2 : 1;
    if (f.indexOf('mismatch') >= 0) q -= 0.5;
  });
  (parsed.consistency || []).forEach(function (c) { q += c.ok ? 3 : -1; });
  return q;
}
