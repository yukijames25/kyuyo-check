// ヘッドレスの Edge / Chrome を CDP で動かす小さな道具（依存なし。Node 22 以上の WebSocket を使う）
// 外の名前解決はすべて失敗させる。ページと Worker の通信は requests にすべて記録する
import http from 'node:http';
import { readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const CANDIDATES = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.traineddata': 'application/octet-stream' };

// root の下を配る。pages: { '/パス': 'HTML の文字列' } も配る
export function serve(root, port, pages = {}) {
  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (pages[u.pathname] !== undefined) { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end(pages[u.pathname]); }
    const p = path.join(root, decodeURIComponent(u.pathname));
    if (!p.startsWith(root) || !existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    res.end(readFileSync(p));
  }).listen(port, '127.0.0.1');
}

export async function launch(profileDir, port) {
  const exe = process.env.BROWSER || CANDIDATES.find((p) => existsSync(p));
  if (!exe) throw new Error('Edge / Chrome が見つかりません（環境変数 BROWSER で場所を指定してください）');
  rmSync(profileDir, { recursive: true, force: true }); mkdirSync(profileDir, { recursive: true });
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profileDir, '--no-first-run', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--force-color-profile=srgb',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--window-size=1100,1400', 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 100 && !targets; i++) { try { targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json(); } catch (e) { await sleep(200); } }
  if (!targets) throw new Error('ブラウザに接続できません');
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(); const requests = [];
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
    if (m.method === 'Network.requestWillBeSent') requests.push({ url: m.params.request.url, from: m.sessionId ? 'worker' : 'page' });
    if (m.method === 'Target.attachedToTarget') { send('Network.enable', {}, m.params.sessionId).catch(() => {}); send('Runtime.runIfWaitingForDebugger', {}, m.params.sessionId).catch(() => {}); }
  });
  await send('Page.enable'); await send('Network.enable'); await send('Runtime.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
    return r.result.value;
  };
  const nav = async (url) => { await send('Page.navigate', { url }); for (let i = 0; i < 100; i++) { await sleep(100); if (await evaluate('document.readyState') === 'complete') return; } };
  const close = () => { try { ws.close(); } catch (e) { /* */ } proc.kill(); };
  return { send, evaluate, nav, close, requests };
}

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
