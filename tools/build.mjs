// core/*.js を 1 つのスクリプトにまとめ、ui/app.html に埋め込んで index.html を作る。
// index.html はネットワークを使わず、file:// で開いても動く（ES モジュールの読み込みをしないため）。
// 使い方: node tools/build.mjs        （index.html を書き出す）
//         node tools/build.mjs --check（index.html が最新かだけを確かめる）
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const order = ['core/data.js', 'core/util.js', 'core/checks.js', 'core/parse.js', 'core/image.js'];

export function bundleCore() {
  const names = [];
  const parts = order.map((f) => {
    const src = readFileSync(new URL(f, root), 'utf8');
    const body = src
      .replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, '')
      .replace(/^export\s+(const|let|var|function)\s+([A-Za-z0-9_$]+)/gm, (m, kw, name) => { names.push(name); return kw + ' ' + name; });
    if (/^\s*export\s/m.test(body)) throw new Error(f + ': この書き方の export はまとめられません');
    return '// ---- ' + f + '\n' + body;
  });
  return 'var KyuyoCheck = (function () {\n"use strict";\n' + parts.join('\n') + '\nreturn { ' + names.join(', ') + ' };\n})();\n';
}

export function buildHtml() {
  const tpl = readFileSync(new URL('ui/app.html', root), 'utf8');
  const marker = '/*__KYUYO_CORE__*/';
  if (tpl.indexOf(marker) < 0) throw new Error('ui/app.html に ' + marker + ' がありません');
  return tpl.replace(marker, () => bundleCore());
}

if (process.argv[1] && /build\.mjs$/.test(process.argv[1])) {
  const html = buildHtml();
  const out = new URL('index.html', root);
  if (process.argv.includes('--check')) {
    let cur = '';
    try { cur = readFileSync(out, 'utf8'); } catch (e) { /* なし */ }
    if (cur !== html) { console.error('index.html が古いです。node tools/build.mjs を実行してください'); process.exit(1); }
    console.log('index.html は最新です');
  } else {
    writeFileSync(out, html);
    console.log('index.html を書き出しました（' + html.length + ' 文字）');
  }
}
