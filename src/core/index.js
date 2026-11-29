// kyuyo-check の核。依存なしの ES モジュールで、Node・ブラウザ・（tools/build.mjs を通して）Google Apps Script で動く。
// 公開している関数はここに並べたものだけ。型は index.d.ts。

export { checkRow, checkSheet, listSources, fieldLabels } from './check.js';
export { expectedDeductions, resolveContext, careApplies } from './expected.js';
export { detectColumns, guessField } from './columns.js';
export { toText, toHtml, toRows, contextLine, timingLine, DISCLAIMER } from './report.js';
export { withholdingTax } from './rules/withholding.js';
export { parseAmount, parseDate, round50, toHalfWidth } from './util.js';
export { prefList, normalizePref } from './rules/health.js';

export var VERSION = '0.1.0';
