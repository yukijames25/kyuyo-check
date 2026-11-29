// src/core（ES モジュール）から、Google Apps Script と古いブラウザ用の 1 ファイルを作る。
//   dist/kyuyo-check.es5.js … グローバル変数 KyuyoCheck を作る
//   gas/Code.gs            … 上のファイル ＋ src/gas/wrapper.js（スプレッドシートに貼る 1 枚）
// 元は src/core だけ。この 2 つは生成物なので、手で直さない。
//
//   node tools/build.mjs          作る
//   node tools/build.mjs --check  作らずに、いまの生成物が src と合っているかだけ確かめる
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORDER = ['util.js', 'rules/health.js', 'rules/pension.js', 'rules/employment.js', 'rules/withholding.js',
  'expected.js', 'columns.js', 'check.js', 'report.js'];

export function buildBundle() {
  const parts = [];
  const seen = new Map();
  for (const rel of ORDER) {
    const src = fs.readFileSync(path.join(root, 'src/core', rel), 'utf8').replace(/\r\n/g, '\n');
    const body = src.split('\n').filter(l => !/^import\s/.test(l)).join('\n')
      .replace(/^export (function|var) /gm, '$1 ');
    if (/^(import|export)\b/m.test(body)) throw new Error(rel + ': 1行に収まっていない import / export があります');
    for (const m of body.matchAll(/^(?:function|var) ([A-Za-z_$][\w$]*)/gm)) {
      if (seen.has(m[1])) throw new Error(`名前 ${m[1]} が ${seen.get(m[1])} と ${rel} の両方にあります`);
      seen.set(m[1], rel);
    }
    const bad = body.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n')
      .match(/=>|\blet\s|\bconst\s|`|\bclass\s|\.\.\.[A-Za-z_\[]|\basync\s|\bawait\s|\bfor\s*\([^)]*\sof\s/);
    if (bad) throw new Error(`${rel}: ES5 にない書き方があります: ${bad[0]}`);
    parts.push('// ---- src/core/' + rel + '\n' + body.trim() + '\n');
  }
  const index = fs.readFileSync(path.join(root, 'src/core/index.js'), 'utf8');
  const names = [];
  for (const m of index.matchAll(/^export \{([^}]+)\} from/gm)) names.push(...m[1].split(',').map(s => s.trim()).filter(Boolean));
  for (const n of names) if (!seen.has(n)) throw new Error('index.js が公開している ' + n + ' が見つかりません');
  const version = /export var VERSION = '([^']+)'/.exec(index)[1];
  return '// kyuyo-check ' + version + ' — src/core から tools/build.mjs が作ったファイルです。手で直さないでください。\n' +
    '// https://github.com/yukijames25/kyuyo-check （MIT License）\n' +
    'var KyuyoCheck = (function () {\n\'use strict\';\n\n' + parts.join('\n') +
    '\nreturn { VERSION: \'' + version + '\', ' + names.map(n => n + ': ' + n).join(', ') + ' };\n})();\n';
}

export function buildGas() {
  const wrapper = fs.readFileSync(path.join(root, 'src/gas/wrapper.js'), 'utf8').replace(/\r\n/g, '\n');
  return wrapper.trim() + '\n\n' + buildBundle();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const targets = [['dist/kyuyo-check.es5.js', buildBundle()], ['gas/Code.gs', buildGas()]];
  let stale = false;
  for (const [rel, text] of targets) {
    const file = path.join(root, rel);
    if (process.argv.includes('--check')) {
      const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
      if (now !== text) { console.error('古い: ' + rel + '（node tools/build.mjs で作り直してください）'); stale = true; }
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      console.log('作りました: ' + rel + '（' + text.length + ' 文字）');
    }
  }
  if (stale) process.exit(1);
}
