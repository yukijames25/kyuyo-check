// 小さな道具（依存なし）

// 50銭以下は切り捨て、50銭を超えたら切り上げ（社会保険料・雇用保険料の本人負担の端数処理）。
// num / den を整数のまま丸める（小数の誤差を避ける）。
export function roundHalfDown(num, den) {
  const q = Math.floor(num / den);
  const rem = num - q * den;
  return 2 * rem > den ? q + 1 : q;
}

export function yen(n) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  const r = Math.round(n * 100) / 100;
  const s = Math.abs(r).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
  return (r < 0 ? '−' : '') + s + '円';
}

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v).replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[,，円\s]/g, '').replace(/[−ー－]/g, '-');
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
}

export function monthOf(dateStr) { return dateStr.slice(0, 7); }

export function addMonths(ym, k) {
  let y = Number(ym.slice(0, 4));
  let m = Number(ym.slice(5, 7)) + k;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return y + '-' + (m < 10 ? '0' : '') + m;
}

export function prevDay(dateStr) {
  const d = new Date(Date.parse(dateStr + 'T00:00:00Z') - 86400000);
  return d.toISOString().slice(0, 10);
}

export function normalizePrefecture(name) {
  if (name === null || name === undefined) return null;
  let s = String(name).replace(/\s+/g, '');
  if (s !== '北海道' && s.length > 2 && /[都府県]$/.test(s)) s = s.slice(0, -1);
  return s;
}

export function src(item) {
  return { name: item.name, url: item.url, checked: item.checked, status: item.status, note: item.sourceNote || item.note || null };
}
