#!/usr/bin/env node
// kyuyo-check のコマンドライン版。給与台帳の CSV を読み、検算結果を画面と HTML・JSON に出す。
// 元の CSV は読むだけで、書き換えない。外部とは通信しない。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSheet, toText, toHtml, fieldLabels, prefList, VERSION } from './src/core/index.js';

const USAGE = `kyuyo-check ${VERSION} — 給与台帳の検算（控除額を公式の料率と突き合わせる）

使い方:
  node cli.mjs 給与台帳.csv --pref 大阪 --year 2026 --month 4

必ず指定するもの:
  --pref 都道府県     協会けんぽの支部の都道府県（例: 大阪、東京）
  --year 年           給与を支給する年（西暦。対応は 2026）
  --month 月          給与を支給する月（1〜12）

必要なときだけ:
  --timing same       社会保険料を「当月分」で引いている会社（既定は next = 前月分を引く）
  --business 建設     雇用保険の事業の種類（一般 / 農林水産 / 建設。既定は一般）
  --health-rate 9.5   健康保険組合の料率（%）。指定すると --pref の料率の代わりに使う
  --care-rate 1.7     健康保険組合の介護保険料率（%）
  --map 項目=見出し   列の見出しが自動で分からないとき。例: --map 健康保険=健保料 --map 支給=皆勤賞
  --out フォルダ      報告書を出す場所（既定は CSV と同じ場所の「kyuyo-check-結果」）
  --json              画面に JSON を出す（文章の代わり）
  --no-files          報告書のファイルを作らない
  --strict            ERROR が 1 件でもあれば終了コード 1 にする
  --columns           自動で分かる見出しの一覧を出す

CSV は 1 行目を見出しにします（氏名、生年月日、扶養人数、標準報酬月額、基本給、通勤手当(非課税)、総支給額、
健康保険、介護保険、厚生年金、雇用保険、所得税、住民税、控除合計、差引支給額 など）。
Excel は「名前を付けて保存」で CSV にしてください（Shift_JIS でも UTF-8 でも読めます）。
`;

function fail(msg) {
  console.error('エラー: ' + msg + '\n\n使い方は node cli.mjs --help で見られます。');
  process.exit(2);
}

function parseArgs(argv) {
  const o = { map: {}, files: true };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) fail(a + ' のあとに値がありません。'); return argv[++i]; };
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--pref') o.pref = next();
    else if (a === '--year') o.year = next();
    else if (a === '--month') o.month = next();
    else if (a === '--timing') o.timing = next();
    else if (a === '--business') o.business = next();
    else if (a === '--health-rate') o.healthRate = next();
    else if (a === '--care-rate') o.careRate = next();
    else if (a === '--out') o.out = next();
    else if (a === '--json') o.json = true;
    else if (a === '--no-files') o.files = false;
    else if (a === '--strict') o.strict = true;
    else if (a === '--columns') o.columns = true;
    else if (a === '--map') {
      const v = next();
      const eq = v.indexOf('=');
      if (eq < 1) fail('--map は 項目=見出し の形で指定します。例: --map 健康保険=健保料');
      const k = v.slice(0, eq), h = v.slice(eq + 1);
      (o.map[k] = o.map[k] || []).push(h);
    } else if (a.startsWith('--')) fail('知らない指定です: ' + a);
    else rest.push(a);
  }
  o.file = rest[0];
  if (rest.length > 1) fail('CSV は 1 つだけ指定してください（' + rest.join('、') + '）。');
  return o;
}

// UTF-8（BOM あり・なし）か Shift_JIS の CSV を文字列にする。
export function decodeCsv(buf) {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return new TextDecoder('utf-8').decode(buf.subarray(3));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('shift_jis').decode(buf); }
}

// CSV を 2 次元の配列にする（"" の中のカンマ・改行・"" に対応）。タブ区切りも読む。
export function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') inQ = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help || process.argv.length <= 2) { console.log(USAGE); return; }
  if (o.columns) {
    const labels = fieldLabels();
    console.log('自動で分かる項目（--map の左側に書ける名前）:');
    for (const k of Object.keys(labels)) if (k !== 'ignore') console.log('  ' + labels[k] + '  （' + k + '）');
    console.log('\n都道府県: ' + prefList().join('、'));
    return;
  }
  if (!o.file) fail('給与台帳の CSV を指定してください。例: node cli.mjs 給与台帳.csv --pref 大阪 --year 2026 --month 4');
  if (!fs.existsSync(o.file)) fail('ファイルが見つかりません: ' + o.file);
  if (/\.(xlsx|xlsm|xls)$/i.test(o.file)) fail('Excel のファイルはそのままでは読めません。Excel で「名前を付けて保存」→「CSV（コンマ区切り）」にしてから指定してください。');
  const missing = [];
  if (o.pref === undefined && o.healthRate === undefined) missing.push('--pref 都道府県（例: --pref 大阪）');
  if (o.year === undefined) missing.push('--year 年（例: --year 2026）');
  if (o.month === undefined) missing.push('--month 月（例: --month 4）');
  if (missing.length) fail('次の指定が足りません: ' + missing.join('、'));

  const table = parseCsv(decodeCsv(fs.readFileSync(o.file)));
  const ctx = { year: o.year, month: o.month, pref: o.pref, timing: o.timing, businessType: o.business,
    healthRate: o.healthRate, careRate: o.careRate, columns: Object.keys(o.map).length ? o.map : null };
  const result = checkSheet(table, ctx);
  result.file = path.basename(o.file);

  if (o.json) console.log(JSON.stringify(result, null, 2));
  else process.stdout.write(toText(result));

  if (o.files && result.ok) {
    const dir = o.out || path.join(path.dirname(path.resolve(o.file)), 'kyuyo-check-結果');
    fs.mkdirSync(dir, { recursive: true });
    const stem = path.basename(o.file).replace(/\.[^.]+$/, '');
    const html = path.join(dir, stem + '.html');
    const json = path.join(dir, stem + '.json');
    fs.writeFileSync(html, toHtml(result, '給与計算の検算結果 — ' + path.basename(o.file)));
    fs.writeFileSync(json, JSON.stringify(result, null, 2));
    if (!o.json) console.log('\n報告書を作りました（ブラウザで開けます）:\n  ' + html + '\n  ' + json);
  }
  if (!result.ok) process.exit(2);
  if (o.strict && result.summary.ERROR > 0) process.exit(1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
