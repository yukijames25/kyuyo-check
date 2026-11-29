// 検算結果を、文章（テキスト）と HTML にする。文字列を作るだけで、ファイルには触らない。

import { yen } from './util.js';
import { BUSINESS_LABEL } from './rules/employment.js';
import { FIELD_LABELS } from './columns.js';

export var DISCLAIMER = 'この結果は、公開されている料率・算式と台帳の数字を突き合わせたものです。社会保険労務士・税理士の助言ではありません。' +
  '被保険者になるかどうか、扶養、随時改定などの判断はしていません。直す前に、年金事務所・協会けんぽ・労働局・税務署、または顧問の社労士・税理士に確かめてください。';

var SEV_LABEL = { ERROR: '誤りの疑い', WARN: '要確認', INFO: '参考' };

function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function num(v) { return typeof v === 'number' ? yen(v) : '―'; }

function diffText(d) {
  if (typeof d !== 'number') return '―';
  return (d > 0 ? '+' : '') + yen(d);
}

export function contextLine(result) {
  var c = result.context;
  if (!c) return '';
  var s = c.year + '年' + c.month + '月支給分';
  s += ' ／ ' + (c.healthRate !== null ? '健康保険料率 ' + (c.healthRate / 100) + '%（指定）' : '協会けんぽ ' + c.pref);
  s += ' ／ 社会保険料は ' + c.premiumMonth.year + '年' + c.premiumMonth.month + '月分（' + (c.timing === 'next' ? '前の月の分を引く会社' : 'その月の分を引く会社') + 'として検算）';
  s += ' ／ 雇用保険は' + BUSINESS_LABEL[c.businessType];
  return s;
}

export function timingLine(result) {
  var c = result.context;
  if (!c) return '';
  return c.month + '月に支給する給与から、' + c.premiumMonth.month + '月分の健康保険・介護保険・厚生年金の保険料を引いている、として見ています。' +
    '雇用保険と所得税は、' + c.month + '月に支給する額そのものから計算します。';
}

function sevOrder(s) { return s === 'ERROR' ? 0 : (s === 'WARN' ? 1 : 2); }

function sortedFindings(result) {
  var a = result.findings.slice();
  a.sort(function (x, y) {
    if (x.row !== y.row) return x.row - y.row;
    return sevOrder(x.severity) - sevOrder(y.severity);
  });
  return a;
}

export function toText(result) {
  var L = [];
  var i;
  L.push('給与計算の検算結果（kyuyo-check）');
  if (!result.ok) {
    L.push('');
    L.push('検算できませんでした。');
    for (i = 0; i < result.errors.length; i++) L.push('  ・' + result.errors[i]);
    if (result.columns && result.columns.used.length > 0) {
      L.push('');
      L.push('読み取れた列:');
      for (i = 0; i < result.columns.used.length; i++) L.push('  ' + result.columns.used[i].header + ' → ' + FIELD_LABELS[result.columns.used[i].field]);
    }
    return L.join('\n') + '\n';
  }
  var s = result.summary;
  L.push(contextLine(result));
  L.push(timingLine(result));
  L.push('');
  L.push(s.rows + '人ぶんを見ました。 誤りの疑い（ERROR）' + s.ERROR + '件 ／ 要確認（WARN）' + s.WARN + '件 ／ 参考（INFO）' + s.INFO + '件 ／ 指摘なし ' + s.cleanRows + '人');
  for (i = 0; i < result.notes.length; i++) L.push('※ ' + result.notes[i]);
  L.push('');
  var f = sortedFindings(result);
  if (f.length === 0) L.push('公式の料率・算式と合わない行は見つかりませんでした。');
  var lastRow = -1;
  for (i = 0; i < f.length; i++) {
    var x = f[i];
    if (x.row !== lastRow) { L.push('■ ' + x.row + '行目 ' + x.name); lastRow = x.row; }
    L.push('  [' + x.severity + ' ' + SEV_LABEL[x.severity] + '] ' + x.item +
      (typeof x.expected === 'number' || typeof x.actual === 'number' ? '  台帳 ' + num(x.actual) + ' ／ 規則どおりなら ' + num(x.expected) + ' ／ 差 ' + diffText(x.diff) : ''));
    L.push('    ' + x.reason);
    if (x.rule) L.push('    規則: ' + x.rule + (x.status === 'partial' ? '【一次資料の全文は未確認】' : ''));
    if (x.source) L.push('    出典: ' + x.source + (x.effectiveFrom ? '（適用: ' + x.effectiveFrom + '）' : ''));
  }
  L.push('');
  L.push('読み取った列: ' + usedColumns(result));
  L.push('');
  L.push(DISCLAIMER);
  return L.join('\n') + '\n';
}

function usedColumns(result) {
  var a = [];
  for (var i = 0; i < result.columns.used.length; i++) {
    var u = result.columns.used[i];
    if (u.field !== 'ignore') a.push(u.header + '→' + FIELD_LABELS[u.field]);
  }
  return a.join('、');
}

export function toHtml(result, title) {
  var h = [];
  var i;
  var t = title || '給与計算の検算結果';
  h.push('<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">');
  h.push('<title>' + esc(t) + '</title><style>');
  h.push('body{margin:0;background:#f4f5f7;color:#1c2330;font-family:"Yu Gothic UI","Hiragino Sans","Noto Sans JP",Meiryo,sans-serif;font-size:14px;line-height:1.7}');
  h.push('.wrap{max-width:1080px;margin:0 auto;padding:28px 24px 48px}');
  h.push('h1{font-size:24px;margin:0 0 4px;letter-spacing:.02em}h2{font-size:16px;margin:32px 0 10px;padding-left:10px;border-left:4px solid #1f4e79}');
  h.push('.ctx{color:#4a5568;font-size:13px}.tiles{display:flex;gap:12px;margin:18px 0 6px;flex-wrap:wrap}');
  h.push('.tile{flex:1;min-width:150px;background:#fff;border:1px solid #dfe3ea;border-radius:8px;padding:12px 16px}.tile b{display:block;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}');
  h.push('.tile span{font-size:12px;color:#4a5568}.tile.e b{color:#b3261e}.tile.w b{color:#9a6700}.tile.i b{color:#1f4e79}.tile.ok b{color:#1b6e3c}');
  h.push('table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #dfe3ea}th,td{padding:8px 10px;border-bottom:1px solid #e8ebf0;text-align:left;vertical-align:top}');
  h.push('th{background:#eef1f5;font-size:12px;color:#39424e;white-space:nowrap}td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}');
  h.push('.chip{display:inline-block;padding:1px 9px;border-radius:10px;font-size:12px;font-weight:700;white-space:nowrap;color:#fff}');
  h.push('.chip.ERROR{background:#b3261e}.chip.WARN{background:#b7791f}.chip.INFO{background:#4a6fa5}');
  h.push('.who{white-space:nowrap;font-weight:700}.who small{display:block;font-weight:400;color:#6b7280}');
  h.push('.src{font-size:12px;color:#4a5568;margin-top:4px;word-break:break-all}.src a{color:#1f4e79}.partial{color:#9a6700;font-weight:700}');
  h.push('.note{background:#fff;border:1px solid #dfe3ea;border-radius:8px;padding:10px 16px;margin:10px 0;font-size:13px}');
  h.push('.disc{background:#fff8e1;border:1px solid #e6c97a;border-radius:8px;padding:12px 16px;margin-top:28px;font-size:13px}');
  h.push('.err{background:#fdecea;border:1px solid #e3a59f;border-radius:8px;padding:12px 16px;margin-top:16px}');
  h.push('@media print{body{background:#fff}.wrap{padding:0}}');
  h.push('</style></head><body><div class="wrap">');
  h.push('<h1>' + esc(t) + '</h1>');
  if (!result.ok) {
    h.push('<div class="err"><b>検算できませんでした。</b><ul>');
    for (i = 0; i < result.errors.length; i++) h.push('<li>' + esc(result.errors[i]) + '</li>');
    h.push('</ul></div></div></body></html>');
    return h.join('\n');
  }
  var s = result.summary;
  h.push('<div class="ctx">' + esc(contextLine(result)) + '<br>' + esc(timingLine(result)) + '</div>');
  h.push('<div class="tiles">');
  h.push('<div class="tile e"><b>' + s.ERROR + '</b><span>誤りの疑い（ERROR）<br>公式の料率と合わない</span></div>');
  h.push('<div class="tile w"><b>' + s.WARN + '</b><span>要確認（WARN）<br>事情しだいで正しいこともある</span></div>');
  h.push('<div class="tile i"><b>' + s.INFO + '</b><span>参考（INFO）<br>検算の対象外・前提の説明</span></div>');
  h.push('<div class="tile ok"><b>' + s.cleanRows + '<small style="font-size:14px"> / ' + s.rows + '人</small></b><span>指摘なし<br>ERROR も WARN もない人</span></div>');
  h.push('</div>');
  for (i = 0; i < result.notes.length; i++) h.push('<div class="note">※ ' + esc(result.notes[i]) + '</div>');

  h.push('<h2>合わなかった所</h2>');
  var f = sortedFindings(result);
  if (f.length === 0) {
    h.push('<div class="note">公式の料率・算式と合わない行は見つかりませんでした。</div>');
  } else {
    h.push('<table><thead><tr><th>行・氏名</th><th>判定</th><th>項目</th><th>台帳の額</th><th>規則どおりなら</th><th>差</th><th>理由と出典</th></tr></thead><tbody>');
    for (i = 0; i < f.length; i++) {
      var x = f[i];
      h.push('<tr><td class="who">' + esc(x.name) + '<small>' + x.row + '行目</small></td>' +
        '<td><span class="chip ' + x.severity + '">' + x.severity + '</span><div style="font-size:12px;color:#4a5568">' + SEV_LABEL[x.severity] + '</div></td>' +
        '<td style="white-space:nowrap">' + esc(x.item) + '</td><td class="n">' + num(x.actual) + '</td><td class="n">' + num(x.expected) + '</td><td class="n">' + diffText(x.diff) + '</td>' +
        '<td>' + esc(x.reason) +
        (x.rule ? '<div class="src">規則: ' + esc(x.rule) + (x.status === 'partial' ? ' <span class="partial">【一次資料の全文は未確認】</span>' : '') + '</div>' : '') +
        (x.source ? '<div class="src">出典: <a href="' + esc(x.source) + '">' + esc(x.source) + '</a>' + (x.effectiveFrom ? '（適用: ' + esc(x.effectiveFrom) + '）' : '') + '</div>' : '') +
        '</td></tr>');
    }
    h.push('</tbody></table>');
  }

  h.push('<h2>使った規則と出典</h2>');
  h.push('<table><thead><tr><th>規則</th><th>適用</th><th>確認</th><th>出典</th></tr></thead><tbody>');
  for (i = 0; i < result.sources.length; i++) {
    var r = result.sources[i];
    h.push('<tr><td>' + esc(r.name) + (r.note ? '<div class="src">' + esc(r.note) + '</div>' : '') + '</td><td>' + esc(r.effectiveFrom) + '</td>' +
      '<td>' + (r.status === 'partial' ? '<span class="partial">部分確認</span>' : '一次資料') + '<div class="src">' + esc(r.checked) + '</div></td>' +
      '<td class="src"><a href="' + esc(r.source) + '">' + esc(r.source) + '</a>' + (r.sourceNote ? '<br>' + esc(r.sourceNote) : '') + '</td></tr>');
  }
  h.push('</tbody></table>');

  h.push('<h2>読み取った列</h2><div class="note">' + esc(usedColumns(result)) + '</div>');
  h.push('<div class="disc">' + esc(DISCLAIMER) + '</div>');
  h.push('</div></body></html>');
  return h.join('\n');
}

// スプレッドシートの「検算結果」シートに書く 2次元の配列にする。
export function toRows(result) {
  var rows = [];
  var i;
  rows.push(['給与計算の検算結果（kyuyo-check）', '', '', '', '', '', '', '', '']);
  if (!result.ok) {
    rows.push(['検算できませんでした', '', '', '', '', '', '', '', '']);
    for (i = 0; i < result.errors.length; i++) rows.push([result.errors[i], '', '', '', '', '', '', '', '']);
    return rows;
  }
  var s = result.summary;
  rows.push([contextLine(result), '', '', '', '', '', '', '', '']);
  rows.push([timingLine(result), '', '', '', '', '', '', '', '']);
  rows.push([s.rows + '人 ／ ERROR ' + s.ERROR + '件 ／ WARN ' + s.WARN + '件 ／ INFO ' + s.INFO + '件 ／ 指摘なし ' + s.cleanRows + '人', '', '', '', '', '', '', '', '']);
  for (i = 0; i < result.notes.length; i++) rows.push(['※ ' + result.notes[i], '', '', '', '', '', '', '', '']);
  rows.push(['', '', '', '', '', '', '', '', '']);
  rows.push(['行', '氏名', '判定', '項目', '台帳の額', '規則どおりなら', '差', '理由', '規則と出典']);
  var f = sortedFindings(result);
  for (i = 0; i < f.length; i++) {
    var x = f[i];
    rows.push([x.row, x.name, x.severity + '（' + SEV_LABEL[x.severity] + '）', x.item,
      typeof x.actual === 'number' ? x.actual : '', typeof x.expected === 'number' ? x.expected : '', typeof x.diff === 'number' ? x.diff : '',
      x.reason, (x.rule || '') + (x.status === 'partial' ? '【一次資料の全文は未確認】' : '') + (x.source ? ' ' + x.source : '') + (x.effectiveFrom ? '（適用: ' + x.effectiveFrom + '）' : '')]);
  }
  if (f.length === 0) rows.push(['', '', '', '公式の料率・算式と合わない行は見つかりませんでした。', '', '', '', '', '']);
  rows.push(['', '', '', '', '', '', '', '', '']);
  rows.push([DISCLAIMER, '', '', '', '', '', '', '', '']);
  return rows;
}
