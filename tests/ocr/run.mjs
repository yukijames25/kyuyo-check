// 架空の明細の画像を作り、本物の index.html で「写真から読み取る」を動かして、項目ごとの正答率と通信を確かめる
// npm run test:ocr   （Microsoft Edge か Google Chrome が要る。場所は環境変数 BROWSER で変えられる）
// 画像と結果は OS の一時フォルダ（kyuyo-check-ocr）に書く。リポジトリには入れない
import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import { FIXTURES } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '../..');
const { scoreParse } = await import(pathToFileURL(path.join(appDir, 'tests/parse_cases.mjs')).href);
const outDir = path.join(os.tmpdir(), 'kyuyo-check-ocr'); mkdirSync(outDir, { recursive: true });
const EDGE = process.env.BROWSER || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));
if (!EDGE) { console.log('Edge / Chrome が見つかりません（環境変数 BROWSER で場所を指定してください）'); process.exit(1); }
const PORT = 8737; const DPORT = 9337;

// ---- 静的サーバー（アプリと、画像を作るための HTML）
const fixtureHtml = Object.fromEntries(FIXTURES.map((f) => [f.id, f.html]));
const served = [];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.traineddata': 'application/octet-stream', '.md': 'text/plain' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  served.push(u.pathname);
  if (u.pathname.startsWith('/fixture/')) { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end(fixtureHtml[u.pathname.slice(9)] || ''); }
  const p = path.join(appDir, decodeURIComponent(u.pathname));
  if (!p.startsWith(appDir) || !existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
}).listen(PORT, '127.0.0.1');

// ---- Edge（ヘッドレス）。外の名前解決はすべて失敗させる（念のため）。通信は CDP で全部記録する
const prof = path.join(outDir, 'browser-profile'); rmSync(prof, { recursive: true, force: true });
const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + DPORT, '--user-data-dir=' + prof, '--no-first-run', '--disable-extensions',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--window-size=1100,1400', 'about:blank'], { stdio: 'ignore' });

async function waitJson(url) {
  for (let i = 0; i < 100; i++) { try { const r = await fetch(url); return await r.json(); } catch (e) { await new Promise((r) => setTimeout(r, 200)); } }
  throw new Error('Edge に接続できません');
}
const targets = await waitJson('http://127.0.0.1:' + DPORT + '/json/list');
const pageT = targets.find((t) => t.type === 'page');
const ws = new WebSocket(pageT.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map(); const listeners = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  else listeners.forEach((l) => l(m));
});
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
const requests = [];
listeners.push((m) => {
  if (m.method === 'Network.requestWillBeSent') requests.push({ url: m.params.request.url, from: m.sessionId ? 'worker' : 'page' });
  if (m.method === 'Target.attachedToTarget') { send('Network.enable', {}, m.params.sessionId).catch(() => {}); send('Runtime.runIfWaitingForDebugger', {}, m.params.sessionId).catch(() => {}); }
});
await send('Page.enable'); await send('Network.enable'); await send('Runtime.enable');
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function nav(url) { await send('Page.navigate', { url }); for (let i = 0; i < 50; i++) { await sleep(100); if (await evaluate('document.readyState') === 'complete') return; } }

// ---- 1. 画像を作る
for (const f of FIXTURES) {
  await send('Emulation.setDeviceMetricsOverride', { width: f.width, height: f.height, deviceScaleFactor: 1, mobile: false });
  await nav('http://127.0.0.1:' + PORT + '/fixture/' + f.id);
  await sleep(300);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  f.png = path.join(outDir, f.id + '.png');
  writeFileSync(f.png, Buffer.from(shot.data, 'base64'));
}
await send('Emulation.clearDeviceMetricsOverride');

// ---- 2. 本物の index.html で読み取る
requests.length = 0;
const report = [];
for (const f of FIXTURES) {
  await nav('http://127.0.0.1:' + PORT + '/index.html');
  // parse の入出力だけを横から記録する（アプリのコードは変えない）
  await evaluate(`(function(){var o=KyuyoCheck.parsePayslipText;KyuyoCheck.parsePayslipText=function(x){var r=o(x);(window.__calls=window.__calls||[]).push({x:x,r:r});return r;};})()`);
  const doc = await send('DOM.getDocument');
  const q = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#photo' });
  const t0 = Date.now();
  await send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [f.png] });
  let ok = false;
  for (let i = 0; i < 600; i++) { await sleep(250); if (await evaluate('!document.getElementById("review").hidden')) { ok = true; break; } }
  const sec = (Date.now() - t0) / 1000;
  const st = await evaluate('document.getElementById("ocrStatus").textContent');
  if (!ok) { report.push({ f, error: '確認画面が出ない: ' + st }); continue; }
  const pick = await evaluate(`(function(){var b=null;window.__calls.forEach(function(c){var q=KyuyoCheck.parseQuality(c.r);if(!b||q>b.q)b={q:q,c:c};});return JSON.parse(JSON.stringify({ocr:b.c.x,parsed:b.c.r,passes:window.__calls.length}));})()`);
  const ocr = pick.ocr; const parsed = pick.parsed;
  const s = scoreParse({ expect: f.truth, consistent: true }, parsed);
  const view = await evaluate(`Array.from(document.querySelectorAll('#review tr')).slice(1).map(function(tr){return [tr.cells[0].textContent, tr.querySelector('input').value, tr.className, tr.cells[3].textContent];})`);
  const cons = await evaluate(`Array.from(document.querySelectorAll('#rvCons li')).map(function(li){return li.textContent;})`);
  // 「この内容で計算」まで押す
  await evaluate(`Array.from(document.querySelectorAll('#review button')).find(function(b){return b.textContent==='この内容で計算';}).click()`);
  await sleep(200);
  const after = await evaluate(`({ base: document.getElementById('p_base').value, net: document.getElementById('netReported').value, pills: Array.from(document.querySelectorAll('#out .pill')).map(function(p){return p.textContent;}), reviewHidden: document.getElementById('review').hidden })`);
  const idb = await evaluate('indexedDB.databases ? indexedDB.databases().then(function(d){return d.map(function(x){return x.name;});}) : []');
  const workers = (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'worker').length;
  report.push({ f, sec, s, ocr, parsed, view, cons, after, idb, workers, st });
  writeFileSync(path.join(outDir, f.id + '.ocr.txt'), ocr.lines.map((l) => l.text).join('\n'));
}

// ---- 2b. テキストの貼り付け（例）→ 確認画面 → 案のボタン → 整合が全部合う
await nav('http://127.0.0.1:' + PORT + '/index.html');
await evaluate(`document.getElementById('pasteOpen').click();document.getElementById('pasteEx').click();document.getElementById('pasteRun').click();true`);
await sleep(300);
const shot1 = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: await evaluate(`(function(){var r=document.getElementById('review').getBoundingClientRect();return {x:0,y:r.top+scrollY-10,width:1100,height:r.height+20,scale:1};})()`) });
writeFileSync(path.join(outDir, 'review.png'), Buffer.from(shot1.data, 'base64'));
const pasteRes = await evaluate(`(function(){var before=Array.from(document.querySelectorAll('#rvCons li')).map(function(l){return l.textContent;});var b=Array.from(document.querySelectorAll('#review button')).find(function(x){return /にする/.test(x.textContent);});var had=!!b; if(b) b.click(); var after=Array.from(document.querySelectorAll('#rvCons li')).map(function(l){return l.className;}); return {before:before, suggestionButton:had, afterAllOk: after.every(function(c){return c==='okk';}), bad: document.querySelectorAll('#review tr.bad').length};})()`);
console.log('貼り付け: ' + JSON.stringify(pasteRes));

// ---- 3. 結果
let C = 0; let T = 0;
for (const r of report) {
  if (r.error) { console.log(r.f.id, r.error); continue; }
  C += r.s.correct; T += r.s.total;
  console.log(`\n${r.f.id}（${r.f.title}）: 項目 ${r.s.correct}/${r.s.total}（${Math.round(100 * r.s.correct / r.s.total)}%）  ${r.sec.toFixed(1)} 秒`);
  const miss = r.s.items.filter((it) => !it.ok);
  if (miss.length) console.log('  違う: ' + miss.map((it) => it.name + ' 正解 ' + it.want + ' / 読み ' + it.got).join(', '));
  if (r.s.extras.length) console.log('  余分: ' + r.s.extras.join(', '));
  console.log('  整合: ' + r.cons.join(' / '));
  const flagged = r.view.filter((v) => v[2]).map((v) => v[0] + '=' + v[1] + '[' + v[2] + ']');
  if (flagged.length) console.log('  色つきの行: ' + flagged.join(', '));
  // 誤りの欄に色が付いたか（読み違いを利用者が見つけられるか）
  const wrongKeys = miss.map((it) => it.name);
  console.log('  計算後: 基本給欄=' + r.after.base + ' 差引欄=' + r.after.net + ' 確認画面を閉じた=' + r.after.reviewHidden + ' 結果=' + r.after.pills.join(' '));
  console.log('  IndexedDB: ' + JSON.stringify(r.idb) + '  読み取り後に残った worker: ' + r.workers);
}
console.log(`\n合計 項目 ${C}/${T}（${(100 * C / T).toFixed(1)}%）`);
const ext = requests.filter((q) => !/^(http:\/\/127\.0\.0\.1:|data:|blob:|about:)/.test(q.url));
console.log('読み取り中の通信: ' + requests.length + ' 件（page ' + requests.filter((q) => q.from === 'page').length + '、worker ' + requests.filter((q) => q.from === 'worker').length + '）、うち外部 ' + ext.length + ' 件');
console.log([...new Set(requests.map((q) => q.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '')))].join('\n'));
if (ext.length) console.log('外部: ' + ext.map((q) => q.url).join('\n'));
writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report.map((r) => ({ id: r.f.id, score: r.s, cons: r.cons, view: r.view, sec: r.sec, error: r.error })), null, 1));
ws.close(); edge.kill(); server.close();
console.log('画像と結果: ' + outDir);
process.exit(ext.length ? 1 : 0);
