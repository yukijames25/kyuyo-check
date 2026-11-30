// 写真を OCR に渡す前の下ごしらえ（依存なし・DOM なし。画素の配列だけを扱う）
// 灰色にする → 照明のむらをならす（暗い背景・影も消える）→ 二値化 → 文字の高さと傾きを測る
// → 傾きを直し、文字の高さが targetHeight くらいになるよう拡大・縮小 → 文字のある範囲だけ切り出す → 表の罫線を消す
// 画像はこの関数の中だけで使う（保存も送信もしない）

// RGBA（canvas の ImageData.data）→ 灰色
export function grayFromRGBA(data, w, h) {
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8;
  return g;
}

// 大きさを変える（縮小は面積平均、拡大は双線形）
export function resizeGray(src, w, h, nw, nh) {
  const out = new Uint8ClampedArray(nw * nh);
  const sx = w / nw; const sy = h / nh;
  if (sx > 1 || sy > 1) {
    for (let y = 0; y < nh; y++) {
      const y0 = Math.floor(y * sy); const y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * sy)));
      for (let x = 0; x < nw; x++) {
        const x0 = Math.floor(x * sx); const x1 = Math.max(x0 + 1, Math.min(w, Math.floor((x + 1) * sx)));
        let s = 0;
        for (let yy = y0; yy < y1; yy++) { const r = yy * w; for (let xx = x0; xx < x1; xx++) s += src[r + xx]; }
        out[y * nw + x] = s / ((y1 - y0) * (x1 - x0));
      }
    }
    return out;
  }
  for (let y = 0; y < nh; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5)); const y0 = Math.floor(fy); const y1 = Math.min(h - 1, y0 + 1); const dy = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5)); const x0 = Math.floor(fx); const x1 = Math.min(w - 1, x0 + 1); const dx = fx - x0;
      const a = src[y0 * w + x0] * (1 - dx) + src[y0 * w + x1] * dx;
      const b = src[y1 * w + x0] * (1 - dx) + src[y1 * w + x1] * dx;
      out[y * nw + x] = a * (1 - dy) + b * dy;
    }
  }
  return out;
}

// 照明のむらをならす: ブロックごとの明るい側（92 パーセンタイル）を「紙の明るさ」とみなし、それで割る
// 暗い背景は「その場所の紙の明るさ」も暗いので白に近くなり、影の中の文字は濃く戻る
export function flattenBackground(g, w, h, block) {
  const bw = Math.max(1, Math.ceil(w / block)); const bh = Math.max(1, Math.ceil(h / block));
  const bg = new Float32Array(bw * bh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      hist.fill(0);
      const x0 = bx * block; const y0 = by * block; const x1 = Math.min(w, x0 + block); const y1 = Math.min(h, y0 + block);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[g[y * w + x]]++;
      const n = (x1 - x0) * (y1 - y0); let acc = 0; let v = 255;
      for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= n * 0.92) { v = k; break; } }
      bg[by * bw + bx] = Math.max(v, 1);
    }
  }
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / block - 0.5)); const y0 = Math.floor(fy); const y1 = Math.min(bh - 1, y0 + 1); const dy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / block - 0.5)); const x0 = Math.floor(fx); const x1 = Math.min(bw - 1, x0 + 1); const dx = fx - x0;
      const b = (bg[y0 * bw + x0] * (1 - dx) + bg[y0 * bw + x1] * dx) * (1 - dy) + (bg[y1 * bw + x0] * (1 - dx) + bg[y1 * bw + x1] * dx) * dy;
      out[y * w + x] = 255 * g[y * w + x] / b;
    }
  }
  return out;
}

// コントラストの正規化: 暗い側 p% を 0、明るい側を 255 に引きのばす
export function stretchContrast(g, lowPct, highPct) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let lo = 0; let hi = 255; let acc = 0;
  for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= g.length * lowPct) { lo = k; break; } }
  acc = 0;
  for (let k = 255; k >= 0; k--) { acc += hist[k]; if (acc >= g.length * (1 - highPct)) { hi = k; break; } }
  if (hi - lo < 16) return g;
  const out = new Uint8ClampedArray(g.length);
  for (let i = 0; i < g.length; i++) out[i] = (g[i] - lo) * 255 / (hi - lo);
  return out;
}

// 大津法のしきい値（これ未満を黒とする値）。分け目の値そのものより暗い画素が 1 つもないとき（2 色だけの画像など）は、分け目の値も黒に入れる
export function otsuThreshold(g) {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let sum = 0; for (let k = 0; k < 256; k++) sum += k * hist[k];
  let wB = 0; let sumB = 0; let best = 0; let th = 128;
  for (let k = 0; k < 256; k++) {
    wB += hist[k]; if (!wB) continue;
    const wF = g.length - wB; if (!wF) break;
    sumB += k * hist[k];
    const mB = sumB / wB; const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = k; }
  }
  let below = 0; for (let k = 0; k < th; k++) below += hist[k];
  return below ? th : th + 1;
}

// 局所適応しきい値（Bradley 法）: 周り win×win の平均より t だけ暗ければ黒。照明のむらに強い
export function adaptiveBinarize(g, w, h, win, t) {
  const W = w + 1;
  const S = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0;
    for (let x = 0; x < w; x++) { rs += g[y * w + x]; S[(y + 1) * W + x + 1] = S[y * W + x + 1] + rs; }
  }
  const r = Math.max(1, Math.floor(win / 2));
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r); const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r); const x1 = Math.min(w - 1, x + r);
      const cnt = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = S[(y1 + 1) * W + x1 + 1] - S[y0 * W + x1 + 1] - S[(y1 + 1) * W + x0] + S[y0 * W + x0];
      out[y * w + x] = g[y * w + x] * cnt < sum * (1 - t) ? 0 : 255;
    }
  }
  return out;
}

// 黒（文字）のつながり。{ x0, y0, x1, y1, n } の配列
export function connectedComponents(bin, w, h) {
  const label = new Int32Array(w * h);
  const comps = [];
  const stack = new Int32Array(w * h);
  let next = 1;
  for (let i = 0; i < w * h; i++) {
    if (!bin[i] || label[i]) continue;
    let sp = 0; stack[sp++] = i; label[i] = next;
    let x0 = w; let y0 = h; let x1 = 0; let y1 = 0; let n = 0;
    while (sp) {
      const p = stack[--sp]; const x = p % w; const y = (p - x) / w; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && bin[p - 1] && !label[p - 1]) { label[p - 1] = next; stack[sp++] = p - 1; }
      if (x < w - 1 && bin[p + 1] && !label[p + 1]) { label[p + 1] = next; stack[sp++] = p + 1; }
      if (y > 0 && bin[p - w] && !label[p - w]) { label[p - w] = next; stack[sp++] = p - w; }
      if (y < h - 1 && bin[p + w] && !label[p + w]) { label[p + w] = next; stack[sp++] = p + w; }
    }
    comps.push({ x0: x0, y0: y0, x1: x1, y1: y1, n: n, id: next });
    next++;
  }
  return { comps: comps, label: label };
}

// 文字らしいつながり（小さすぎる点や、罫線・背景の大きな塊を除く）の高さの中央値
export function estimateTextHeight(comps, w, h) {
  const hs = [];
  comps.forEach(function (c) {
    const ch = c.y1 - c.y0 + 1; const cw = c.x1 - c.x0 + 1;
    if (ch < 4 || cw < 2 || ch > h / 8 || cw > w / 4) return;
    if (cw / ch > 6 || ch / cw > 6) return; // 線
    if (c.n / (cw * ch) > 0.85) return; // 塗りつぶしの塊
    hs.push(ch);
  });
  if (hs.length < 5) return null;
  hs.sort(function (a, b) { return a - b; });
  // 漢字 1 文字の高さに近い上側（75 パーセンタイル）を使う（点や「ー」などの低い部品を避ける）
  return hs[Math.floor(hs.length * 0.75)];
}

// 傾き（度）: 文字の下端の点を角度ごとに y 方向へ射影し、行がいちばんそろう角度を探す
export function estimateSkew(comps, textHeight, maxDeg) {
  const pts = [];
  comps.forEach(function (c) {
    const ch = c.y1 - c.y0 + 1; const cw = c.x1 - c.x0 + 1;
    if (ch < textHeight * 0.4 || ch > textHeight * 2 || cw > textHeight * 4) return;
    pts.push([(c.x0 + c.x1) / 2, c.y1]);
  });
  if (pts.length < 10) return 0;
  const bin = Math.max(1, textHeight / 4);
  const score = function (deg) {
    const t = Math.tan(deg * Math.PI / 180);
    const m = new Map();
    for (let i = 0; i < pts.length; i++) { const k = Math.round((pts[i][1] - pts[i][0] * t) / bin); m.set(k, (m.get(k) || 0) + 1); }
    let s = 0; m.forEach(function (v) { s += v * v; });
    return s;
  };
  let best = 0; let bs = -1;
  for (let d = -maxDeg; d <= maxDeg + 1e-9; d += 0.25) { const s = score(d); if (s > bs) { bs = s; best = d; } }
  const c = best;
  for (let d = c - 0.25; d <= c + 0.25 + 1e-9; d += 0.05) { const s = score(d); if (s > bs) { bs = s; best = d; } }
  return Math.round(best * 100) / 100;
}

// 回してから、大きさを変えて切り出す（逆写像・双線形。外側は白）
// crop は「回したあとの、元の大きさの座標」での範囲 { x0, y0, x1, y1 }
export function rotateScaleCrop(g, w, h, deg, scale, crop) {
  const a = -deg * Math.PI / 180; const cs = Math.cos(a); const sn = Math.sin(a);
  const cx = w / 2; const cy = h / 2;
  const nw = Math.max(1, Math.round((crop.x1 - crop.x0) * scale)); const nh = Math.max(1, Math.round((crop.y1 - crop.y0) * scale));
  const out = new Uint8ClampedArray(nw * nh);
  for (let y = 0; y < nh; y++) {
    const ry = crop.y0 + (y + 0.5) / scale - cy;
    for (let x = 0; x < nw; x++) {
      const rx = crop.x0 + (x + 0.5) / scale - cx;
      // 回したあとの点 (rx, ry) → 元の点
      const sx = cs * rx + sn * ry + cx - 0.5; const sy = -sn * rx + cs * ry + cy - 0.5;
      const x0 = Math.floor(sx); const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { out[y * nw + x] = 255; continue; }
      const dx = sx - x0; const dy = sy - y0; const p = y0 * w + x0;
      out[y * nw + x] = (g[p] * (1 - dx) + g[p + 1] * dx) * (1 - dy) + (g[p + w] * (1 - dx) + g[p + w + 1] * dx) * dy;
    }
  }
  return { g: out, w: nw, h: nh };
}

// 点 (x, y) を、画像の中心のまわりに deg 度回した位置
function imRotPoint(x, y, w, h, deg) {
  const a = deg * Math.PI / 180; const cs = Math.cos(a); const sn = Math.sin(a);
  const rx = x - w / 2; const ry = y - h / 2;
  return [cs * rx - sn * ry + w / 2, sn * rx + cs * ry + h / 2];
}

// 罫線を見つける（二値画像 0=黒 / 255=白 の上で）: 横は文字の高さの 8 倍、縦は 2.2 倍より長い黒の連なり。消す画素を 1 にした配列を返す
export function removeRuleLines(b, w, h, textHeight) {
  const runH = Math.max(40, Math.round(textHeight * 8)); const runV = Math.max(20, Math.round(textHeight * 2.2));
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let r = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && b[y * w + x] === 0) r++;
      else { if (r >= runH) for (let k = x - r; k < x; k++) mask[y * w + k] = 1; r = 0; }
    }
  }
  for (let x = 0; x < w; x++) {
    let r = 0;
    for (let y = 0; y <= h; y++) {
      if (y < h && b[y * w + x] === 0 && !mask[y * w + x]) r++;
      else { if (r >= runV) for (let k = y - r; k < y; k++) mask[k * w + x] = 1; r = 0; }
    }
  }
  return mask;
}

// 本体: RGBA → OCR 向けの白黒画像 { data: Uint8ClampedArray(0/255), width, height, info }
// opts.targetHeight: 文字の高さの目標（px。既定 36）。opts.maxPixels: 出力の画素数の上限（既定 600 万）
export function preprocessForOcr(rgba, w, h, opts) {
  const o = Object.assign({ targetHeight: 36, maxPixels: 6e6, maxSkew: 8, binarize: 'otsu', otsuBias: 1, adaptiveT: 0.15, adaptiveWin: 4, removeRules: true }, opts || {});
  const info = {};
  let g = grayFromRGBA(rgba, w, h);
  // 1. 解析用に長い辺 1600px 以下へ縮めて、照明をならし、二値化する
  const as = Math.min(1, 1600 / Math.max(w, h));
  const aw = Math.max(1, Math.round(w * as)); const ah = Math.max(1, Math.round(h * as));
  const small = as < 1 ? resizeGray(g, w, h, aw, ah) : g;
  const flatS = stretchContrast(flattenBackground(small, aw, ah, Math.max(16, Math.round(Math.max(aw, ah) / 24))), 0.005, 0.995);
  const thS = otsuThreshold(flatS);
  const binS = new Uint8Array(aw * ah);
  for (let i = 0; i < binS.length; i++) binS[i] = flatS[i] < thS ? 1 : 0;
  const cc = connectedComponents(binS, aw, ah);
  const th = estimateTextHeight(cc.comps, aw, ah);
  info.textHeight = th === null ? null : Math.round(th / as * 10) / 10;
  // 2. 傾き
  const deg = th === null ? 0 : estimateSkew(cc.comps, th, o.maxSkew);
  info.skew = deg;
  // 3. 文字のある範囲（文字らしい大きさのつながりの外接矩形 + 余白）を、回したあとの座標で
  let crop = { x0: 0, y0: 0, x1: w, y1: h };
  if (th !== null) {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let used = 0;
    cc.comps.forEach(function (c) {
      const ch = c.y1 - c.y0 + 1; const cw = c.x1 - c.x0 + 1;
      if (ch < th * 0.3 || ch > th * 3 || cw > th * 8) return;
      if (c.n / (cw * ch) > 0.85 && cw * ch > th * th) return;
      [[c.x0, c.y0], [c.x1, c.y0], [c.x0, c.y1], [c.x1, c.y1]].forEach(function (p) {
        const q = imRotPoint(p[0] / as, p[1] / as, w, h, -deg);
        if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1];
      });
      used++;
    });
    if (used >= 5) {
      const m = th / as * 2;
      crop = { x0: Math.max(0, x0 - m), y0: Math.max(0, y0 - m), x1: Math.min(w, x1 + m), y1: Math.min(h, y1 + m) };
    }
  }
  info.crop = { x0: Math.round(crop.x0), y0: Math.round(crop.y0), x1: Math.round(crop.x1), y1: Math.round(crop.y1) };
  // 4. 文字の高さが targetHeight になる倍率（0.5〜4 倍。画素数の上限も守る）
  let scale = th === null ? Math.max(1, 1600 / w) : o.targetHeight / (th / as);
  scale = Math.min(4, Math.max(0.5, scale));
  const area = (crop.x1 - crop.x0) * (crop.y1 - crop.y0) * scale * scale;
  if (area > o.maxPixels) scale *= Math.sqrt(o.maxPixels / area);
  info.scale = Math.round(scale * 100) / 100;
  const r = rotateScaleCrop(g, w, h, deg, scale, crop);
  g = null;
  // 5. 照明をならして、コントラストを正規化し、二値化。罫線を消す
  let out = stretchContrast(flattenBackground(r.g, r.w, r.h, Math.max(24, Math.round(o.targetHeight * 3))), 0.005, 0.995);
  // 二値化（大津法、または局所適応しきい値）。binarize: false のときは、ならした灰色のまま（罫線だけ白にする）
  let b;
  if (o.binarize === 'adaptive') b = adaptiveBinarize(out, r.w, r.h, Math.round(o.targetHeight * o.adaptiveWin), o.adaptiveT);
  else {
    const t = Math.round(otsuThreshold(out) * o.otsuBias);
    info.threshold = t;
    b = new Uint8ClampedArray(out.length);
    for (let i = 0; i < out.length; i++) b[i] = out[i] < t ? 0 : 255;
  }
  const mask = o.removeRules ? removeRuleLines(b, r.w, r.h, o.targetHeight) : null;
  const clean = function (img) { if (mask) for (let i = 0; i < img.length; i++) if (mask[i]) img[i] = 255; return img; };
  // alsoGray: 二値化したものに加えて、ならした灰色（罫線は白）も返す（OCR を 2 通りで試すため）
  const gray = o.alsoGray && o.binarize ? clean(out) : null;
  out = clean(o.binarize ? b : out);
  info.width = r.w; info.height = r.h;
  return { data: out, gray: gray, width: r.w, height: r.h, info: info };
}
