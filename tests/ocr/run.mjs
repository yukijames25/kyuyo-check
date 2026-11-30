// 写真の読み取りを、本物の index.html で測る（tests/ocr/images/ の固定した 13 枚と truth.json の正解）
//   npm run test:ocr                 調整に使う組（tune）だけ
//   npm run test:ocr -- --holdout    調整に使わない組（holdout）だけ（最後にだけ測る）
//   npm run test:ocr -- --all        両方。--json 結果.json で詳しい結果を書く。--paste で貼り付けの流れも確かめる
//   --out 途中結果.jsonl  1 枚終わるごとに 1 行ずつ追記する。--resume を付けると、そこにある画像は飛ばして続きから測る
//   1 枚あたり 90 秒（--limit 秒 で変更）を超えたら、その画像は「時間切れ」として次へ進む
// Edge か Chrome が要る（環境変数 BROWSER で場所を変えられる）。ページと OCR の Worker の通信をすべて記録し、外部への通信があれば失敗にする
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve, launch, sleep } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '../..');
const { scoreParse } = await import(pathToFileURL(path.join(appDir, 'tests/parse_cases.mjs')).href);
const truth = JSON.parse(readFileSync(path.join(here, 'truth.json'), 'utf8'));
const args = process.argv.slice(2);
const sets = args.includes('--all') ? ['tune', 'holdout'] : args.includes('--holdout') ? ['holdout'] : ['tune'];
const only = args.find((a) => /^[th]\d\d/.test(a));
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const preOpts = args.includes('--pre') ? args[args.indexOf('--pre') + 1] : '{}'; // 前処理の設定を試すとき用（JSON）
const dumpDir = args.includes('--dump') ? args[args.indexOf('--dump') + 1] : null; // 前処理のあとの画像を書き出す（調べるとき用）

const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const limitSec = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : 90;
const done = {};
if (outFile && args.includes('--resume') && existsSync(outFile)) {
  readFileSync(outFile, 'utf8').split(/\r?\n/).filter(Boolean).forEach((l) => { const r = JSON.parse(l); done[r.id] = r; });
}
function isLocal(url) { return /^(http:\/\/127\.0\.0\.1:|data:|blob:|about:)/.test(url); }
function withTimeout(p, sec, what) {
  let tm;
  return Promise.race([p, new Promise((_, rej) => { tm = setTimeout(() => rej(new Error(what + ' が ' + sec + ' 秒で終わらない')), sec * 1000); })]).finally(() => clearTimeout(tm));
}
const PORT = 8737;
const server = serve(appDir, PORT);
const b = await launch(path.join(os.tmpdir(), 'kyuyo-check-ocr-run'), 9337);
const report = [];
for (const id of Object.keys(truth)) {
  const t = truth[id];
  if (!sets.includes(t.set) || (only && !id.startsWith(only))) continue;
  if (done[id]) { report.push(done[id]); continue; }
  const reqBefore = b.requests.length;
  const one = async () => {
  await b.nav('http://127.0.0.1:' + PORT + '/index.html');
  // parse の入出力だけを横から記録する（アプリのコードは変えない）
  await b.evaluate(`(function(){var o=KyuyoCheck.parsePayslipText;window.__calls=[];KyuyoCheck.parsePayslipText=function(x){var r=o(x);window.__calls.push({x:x,r:r});return r;};
    var pp=KyuyoCheck.preprocessForOcr;KyuyoCheck.preprocessForOcr=function(a,w,h,op){var r=pp(a,w,h,Object.assign({},op||{},${preOpts}));window.__pre=r.info;
      if(${dumpDir ? 'true' : 'false'}){var c=document.createElement('canvas');c.width=r.width;c.height=r.height;var g=c.getContext('2d');var d=g.createImageData(r.width,r.height);for(var i=0;i<r.data.length;i++){d.data[i*4]=d.data[i*4+1]=d.data[i*4+2]=r.data[i];d.data[i*4+3]=255;}g.putImageData(d,0,0);window.__preImg=c.toDataURL('image/png');}
      return r;};})()`);
  const doc = await b.send('DOM.getDocument');
  const q = await b.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#photo' });
  const t0 = Date.now();
  await b.send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [path.join(here, 'images', t.file)] });
  let shown = false;
  while (!shown && Date.now() - t0 < limitSec * 1000) { await sleep(250); shown = await b.evaluate('!document.getElementById("review").hidden'); }
  const sec = (Date.now() - t0) / 1000;
  if (!shown) return { id, set: t.set, error: '時間切れ（' + limitSec + ' 秒）: ' + await b.evaluate('document.getElementById("ocrStatus").textContent') };
  // 確認画面に出た値（利用者が見るもの）で採点する
  const used = await b.evaluate(`(function(){var best=null;window.__calls.forEach(function(c){var q=KyuyoCheck.parseQuality(c.r);if(!best||q>best.q)best={q:q,c:c};});
    return JSON.parse(JSON.stringify({ocr:best.c.x,parsed:best.c.r,calls:window.__calls.length}));})()`);
  const s = scoreParse({ expect: t.truth, consistent: true }, used.parsed);
  const pre = await b.evaluate('window.__pre || null');
  if (dumpDir) { const u = await b.evaluate('window.__preImg || ""'); if (u) writeFileSync(path.join(dumpDir, id + '.pre.png'), Buffer.from(u.split(',')[1], 'base64')); }
  const marked = await b.evaluate(`Array.from(document.querySelectorAll('#review tr')).slice(1).map(function(tr){return [tr.cells[0].textContent, tr.querySelector('input').value, tr.className];})`);
  const workers = (await b.send('Target.getTargets')).targetInfos.filter((x) => x.type === 'worker').length;
  const idb = await b.evaluate('indexedDB.databases ? indexedDB.databases().then(function(d){return d.length;}) : 0');
  return { id, set: t.set, note: t.note, sec, s, pre, ocr: used.ocr, parsed: used.parsed, marked, workers, idb };
  };
  let r;
  try { r = await withTimeout(one(), limitSec + 30, id); } catch (e) { r = { id, set: t.set, error: String(e.message || e) }; }
  // この画像のあいだの、外部への通信の数
  r.external = b.requests.slice(reqBefore).filter((q) => !isLocal(q.url)).length;
  report.push(r);
  if (outFile) appendFileSync(outFile, JSON.stringify(r) + '\n');
  console.log(id + ' ' + (r.error ? 'エラー: ' + r.error : r.s.correct + '/' + r.s.total));
}

if (args.includes('--paste')) {
  await b.nav('http://127.0.0.1:' + PORT + '/index.html');
  const r = await b.evaluate(`(function(){document.getElementById('pasteOpen').click();document.getElementById('pasteEx').click();document.getElementById('pasteRun').click();
    var btn=Array.from(document.querySelectorAll('#review button')).find(function(x){return /にする/.test(x.textContent);});var had=!!btn;if(btn)btn.click();
    return {suggestion:had, allOk:Array.from(document.querySelectorAll('#rvCons li')).every(function(l){return l.className==='okk';})};})()`);
  console.log('貼り付けの流れ: 直す案のボタン ' + (r.suggestion ? 'あり' : 'なし') + '、押したあと足し算 ' + (r.allOk ? 'すべて合う' : '合わない'));
}

const tally = {};
for (const r of report) {
  if (r.error) { console.log(r.id + '  確認画面が出ない: ' + r.error); continue; }
  const k = tally[r.set] = tally[r.set] || { c: 0, t: 0, n: 0 };
  k.c += r.s.correct; k.t += r.s.total; k.n++;
  const bad = r.s.items.filter((i) => !i.ok);
  // 間違った欄のうち、確認画面で色が付いた（利用者が気づける）数
  console.log(`${r.id.padEnd(24)} ${(r.s.correct + '/' + r.s.total).padStart(5)} (${String(Math.round(100 * r.s.correct / r.s.total)).padStart(3)}%) ${r.sec.toFixed(1).padStart(5)}s  ${r.note}`);
  if (r.pre) console.log('    前処理: 文字の高さ ' + r.pre.textHeight + 'px、傾き ' + r.pre.skew + '°、倍率 ' + r.pre.scale + '、出力 ' + r.pre.width + '×' + r.pre.height);
  if (bad.length) console.log('    違う: ' + bad.map((i) => i.name + ' ' + i.want + '→' + i.got).join(', '));
  if (r.s.extras.length) console.log('    余分: ' + r.s.extras.join(', '));
  if (r.workers || r.idb) console.log('    !! 読み取り後に worker ' + r.workers + ' 個、IndexedDB ' + r.idb + ' 個');
}
for (const k of Object.keys(tally)) console.log(`\n${k === 'tune' ? '調整に使う組' : '調整に使わない組'}（${tally[k].n} 枚）: 項目 ${tally[k].c}/${tally[k].t}（${(100 * tally[k].c / tally[k].t).toFixed(1)}%）`);
// 外部への通信: この実行の分（b.requests）と、--resume で読み込んだ分（r.external）の両方を数える
const ext = b.requests.filter((q) => !isLocal(q.url));
const extAll = ext.length + report.filter((r) => done[r.id]).reduce((n, r) => n + (r.external || 0), 0);
console.log('通信（この実行）: ' + b.requests.length + ' 件（ページ ' + b.requests.filter((q) => q.from === 'page').length + '、Worker ' + b.requests.filter((q) => q.from === 'worker').length + '）、外部への通信（再開前の分も含む）' + extAll + ' 件');
if (ext.length) console.log(ext.map((q) => q.url).join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
b.close(); server.close();
process.exit(extAll || report.some((r) => r.error || r.workers || r.idb) ? 1 : 0);
