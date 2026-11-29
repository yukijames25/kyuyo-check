// 代役テスト: docs/EVALUATION.md の 5 件を動かし、先に書いた答え（判定と金額）と比べる。
import { readFileSync } from 'node:fs';
import { checkPayslip } from '../core/index.js';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));

// 手計算の「規則どおりの額」（docs/EVALUATION.md と同じ数字）
const HAND = [
  { minimumWage: 1280, employment: 530, incomeTax: 0 },
  { minimumWage: 1231, overtime: 15625, lateNight: 2500, health: 9324, pension: 16470, employment: 888, incomeTax: 1960 },
  { minimumWage: 1279, overtime: 123750, holiday: 14850, health: 21186, pension: 32940, employment: 1911, incomeTax: 5250 },
  { minimumWage: 1114, employment: 550, incomeTax: 350 }, // 最初は 0 と書いた（手計算の誤り。EVALUATION.md の結果を参照）
  { minimumWage: 1195, health: 13208, pension: 23790, employment: 1290, incomeTax: 4860, totals: 208058 }
];

let fail = 0;
let statusMatch = 0;
let statusTotal = 0;
let amountMatch = 0;
let amountTotal = 0;
const falseAlarms = [];
const missed = [];
cases.forEach((c, k) => {
  const r = checkPayslip(c.input);
  console.log('\n## ' + c.name);
  for (const ch of r.checks) {
    const want = c.expect.diff.indexOf(ch.id) >= 0 ? 'diff' : c.expect.confirm.indexOf(ch.id) >= 0 ? 'confirm' : ['ok', 'skip'];
    const okStatus = Array.isArray(want) ? want.indexOf(ch.status) >= 0 : want === ch.status;
    statusTotal++;
    if (okStatus) statusMatch++;
    else {
      fail++;
      if (ch.status === 'diff' || ch.status === 'confirm') falseAlarms.push(c.name + ' / ' + ch.id + ' = ' + ch.status);
      else missed.push(c.name + ' / ' + ch.id + ' = ' + ch.status + '（期待 ' + want + '）');
    }
    let amt = '';
    if (HAND[k][ch.id] !== undefined) {
      amountTotal++;
      const same = ch.expected === HAND[k][ch.id];
      if (same) amountMatch++; else fail++;
      amt = '  規則どおりの額 ' + ch.expected + (same ? ' = 手計算' : ' ≠ 手計算 ' + HAND[k][ch.id]);
    }
    console.log((okStatus ? '  [一致] ' : '  [不一致] ') + ch.id.padEnd(12) + ch.status.padEnd(8) + (ch.approximate ? '近似 ' : '     ') + amt);
    if (ch.status === 'diff' || ch.status === 'confirm') console.log('           ' + ch.message);
  }
});
console.log('\n判定の一致 ' + statusMatch + '/' + statusTotal + '、金額の一致 ' + amountMatch + '/' + amountTotal);
console.log('誤報（期待していない 差あり・要確認）: ' + (falseAlarms.length ? falseAlarms.join('; ') : 'なし'));
console.log('見逃し: ' + (missed.length ? missed.join('; ') : 'なし'));
process.exit(fail ? 1 : 0);
