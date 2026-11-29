// 総当たりの測定: 誤りの型 14種類を、架空の会社の 45行（15人×3か月）それぞれに「1件だけ」仕込み、
// 検算器がその行を指摘するかを数える。答え合わせ用の 14件（answer_key.json）は作者が場所を選んだものなので、
// 場所を選ばずに測るとどうなるかを見るためのもの。
//
//   node tests/sweep.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMonth, PLANTED, EXPECTED_WARN } from './make_fixture.mjs';
import { parseCsv } from '../cli.mjs';
import { checkSheet } from '../src/core/index.js';

const TYPES = {};
for (const p of Object.values(PLANTED)) TYPES[p.id] = p;
// E3 と E14 は同じ操作（介護保険料がかからない人から引く）なので、E3 にまとめる
delete TYPES.E14;

const stats = {};
let cleanRows = 0, cleanFalse = 0;
const misses = [];
for (const month of [3, 4, 5]) {
  const clean = buildMonth(month, {});
  const cleanRes = checkSheet(parseCsv(clean.lines.join('\n')), { year: 2026, month, pref: '大阪' });
  for (const r of clean.rows) {
    if (EXPECTED_WARN[month + '-' + r.no]) continue;
    cleanRows++;
    if (cleanRes.findings.some(f => f.row === r.row && f.severity !== 'INFO')) cleanFalse++;
  }
  for (const [id, type] of Object.entries(TYPES)) {
    stats[id] = stats[id] || { what: type.what.replace(/（.*$/, ''), applicable: 0, flagged: 0, cause: 0, info: 0, collateral: 0 };
    for (const r of clean.rows) {
      const k = month + '-' + r.no;
      const m = buildMonth(month, { [k]: { id } });
      const line = m.lines[r.row - 1];
      if (line === clean.lines[r.row - 1]) continue;           // この人・この月では、その誤りを仕込んでも数字が変わらない
      stats[id].applicable++;
      const res = checkSheet(parseCsv(m.lines.join('\n')), { year: 2026, month, pref: '大阪' });
      const mine = res.findings.filter(f => f.row === r.row);
      const base = cleanRes.findings.filter(f => f.row === r.row).map(f => f.code);
      const fresh = mine.filter(f => !base.includes(f.code));
      const loud = fresh.filter(f => f.severity !== 'INFO');
      if (loud.length) stats[id].flagged++;
      else if (fresh.length) { stats[id].info++; misses.push(`${id} ${month}月 ${r.name}: INFO だけ（${fresh.map(f => f.code).join(',')}）`); }
      else misses.push(`${id} ${month}月 ${r.name}: 指摘なし`);
      if (loud.some(f => type.codes.includes(f.code))) stats[id].cause++;
      // ほかの行に飛び火していないか
      const others = res.findings.filter(f => f.row !== r.row && f.severity !== 'INFO').length - cleanRes.findings.filter(f => f.row !== r.row && f.severity !== 'INFO').length;
      if (others !== 0) stats[id].collateral++;
    }
  }
}

let app = 0, flg = 0, cause = 0, info = 0, coll = 0;
console.log('誤りの型 | 仕込めた行 | 指摘した（ERROR/WARN） | 原因まで当てた | INFO だけ');
for (const [id, s] of Object.entries(stats)) {
  console.log(`${id} ${s.what} | ${s.applicable} | ${s.flagged} | ${s.cause} | ${s.info}`);
  app += s.applicable; flg += s.flagged; cause += s.cause; info += s.info; coll += s.collateral;
}
console.log(`合計 | ${app} | ${flg} | ${cause} | ${info}`);
console.log(`誤りのない台帳（随時改定の候補 3行を除く ${cleanRows}行）への誤報: ${cleanFalse}行。ほかの行への飛び火: ${coll}件`);
if (misses.length) console.log('指摘できなかったもの:\n  ' + misses.join('\n  '));
void path; void fileURLToPath;
