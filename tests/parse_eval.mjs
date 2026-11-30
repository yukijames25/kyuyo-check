// node tests/parse_eval.mjs — 明細の文字の読み取りを、架空の明細 16 件の正解と照らし合わせる
import { parsePayslipText } from '../core/parse.js';
import { PARSE_CASES, scoreParse } from './parse_cases.mjs';

let sumC = 0; let sumT = 0; let bad = 0;
const verbose = process.argv.includes('-v');
for (const c of PARSE_CASES) {
  const parsed = parsePayslipText(c.lines ? { lines: c.lines } : c.text);
  const s = scoreParse(c, parsed);
  sumC += s.correct; sumT += s.total;
  const consOk = s.consistencyOk === s.consistencyExpected;
  const okCase = s.correct === s.total && !s.extras.length && consOk && s.detected !== false;
  if (!okCase) bad++;
  let line = c.id + ' ' + (s.correct + '/' + s.total).padStart(5) + ' (' + Math.round(100 * s.correct / s.total) + '%)' +
    '  整合 ' + (s.consistencyOk ? '合う' : '合わない') + (consOk ? '' : '（想定と違う）') +
    (s.detected === null ? '' : '  誤読の検出 ' + (s.detected ? 'できた' : 'できない') + (s.falseSuspects ? '（ほかに候補 ' + s.falseSuspects + ' 欄）' : '（1 か所に特定）')) + '  ' + c.title;
  if (s.extras.length) line += '\n      余分: ' + s.extras.join(', ');
  const miss = s.items.filter(function (it) { return !it.ok && !it.misread; });
  if (miss.length) line += '\n      違う: ' + miss.map(function (it) { return it.name + ' 正解 ' + it.want + ' / 読み ' + it.got; }).join(', ');
  if (verbose) line += '\n      ' + parsed.consistency.map(function (x) { return x.id + ':' + x.message; }).join(' / ');
  console.log(line);
}
console.log('\n項目の正答 ' + sumC + '/' + sumT + '（' + (100 * sumC / sumT).toFixed(1) + '%）、全部合ったパターン ' + (PARSE_CASES.length - bad) + '/' + PARSE_CASES.length);
process.exit(bad ? 1 : 0);
