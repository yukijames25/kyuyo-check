// 文字と数の小道具。Node の API もブラウザの API も使わない。
// 構文は ES5 の範囲（import / export の行だけが例外で、tools/build.mjs が取り除く）。

export function toHalfWidth(s) {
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
export function parseAmount(v) {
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
export function parseDate(v) {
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
export function round50(num, den) {
  var q = Math.floor(num / den);
  var rem = num - q * den;
  return (rem * 2 > den) ? q + 1 : q;
}

export function ymIndex(y, m) { return y * 12 + (m - 1); }

export function ymFromIndex(i) { return { year: Math.floor(i / 12), month: (i % 12) + 1 }; }

export function yen(n) {
  if (n === null || n === undefined) return '―';
  var neg = n < 0;
  var s = String(Math.abs(Math.round(n)));
  var out = '';
  while (s.length > 3) { out = ',' + s.substring(s.length - 3) + out; s = s.substring(0, s.length - 3); }
  return (neg ? '-' : '') + s + out + '円';
}

export function pct(bp) {
  // bp は料率の 100 倍（10.13% → 1013）
  var s = String(bp);
  while (s.length < 3) s = '0' + s;
  return s.substring(0, s.length - 2) + '.' + s.substring(s.length - 2) + '%';
}

// 誕生日の前日が属する月（年齢に達する月）を、ymIndex で返す。
// 例: 4月1日生まれが 40 歳に達するのは 3月31日なので、3月。
export function reachMonthIndex(birth, age) {
  var y = birth.y + age;
  var m = birth.m;
  if (birth.d === 1) { m = m - 1; if (m === 0) { m = 12; y = y - 1; } }
  return ymIndex(y, m);
}
