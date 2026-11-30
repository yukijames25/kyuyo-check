// 架空の給与明細を HTML で描く（OCR の確かめ用）。人名・会社名は架空のもの
const css = `body{margin:0;background:#fff;font-family:"Yu Gothic","Meiryo",sans-serif;color:#111}
.sheet{width:820px;padding:28px 30px;box-sizing:border-box}
h1{font-size:24px;margin:0 0 6px;text-align:center;letter-spacing:.3em}
.meta{display:flex;justify-content:space-between;font-size:15px;margin:6px 0 14px}
table{border-collapse:collapse;width:100%;margin:0 0 12px;font-size:16px}
td,th{border:1.5px solid #333;padding:5px 6px;text-align:center}
th{background:#eee;font-weight:600}
.sec{writing-mode:horizontal-tb;width:54px;background:#ddd;font-weight:700}
.list td{text-align:left;border:none;border-bottom:1px solid #999;padding:6px 8px}
.list td.n{text-align:right;font-variant-numeric:tabular-nums}
.big{font-size:20px;font-weight:700}`;

function page(body, extra) { return `<!doctype html><meta charset="utf-8"><style>${css}${extra || ''}</style><div class="sheet">${body}</div>`; }
const yen = (n) => n.toLocaleString('ja-JP');

// 1) 表（見出しの行と値の行が交互）— 明細 A
export const F1 = {
  id: 'img1-grid', title: '格子の表（見出し行と値の行）', width: 820, height: 760,
  html: page(`<h1>給与明細書</h1><div class="meta"><span>2026年11月分</span><span>支給日 2026年12月10日</span></div>
<div class="meta"><span>所属 店舗スタッフ</span><span>氏名 架空 太郎 様</span></div>
<table><tr><th class="sec" rowspan="2">勤怠</th><th>出勤日数</th><th>所定内時間</th><th>残業時間</th><th>深夜時間</th><th>時給</th></tr>
<tr><td>20</td><td>120.00</td><td>10.00</td><td>8.00</td><td>1,250</td></tr></table>
<table><tr><th class="sec" rowspan="2">支給</th><th>基本給</th><th>時間外手当</th><th>深夜手当</th><th>通勤手当</th><th>総支給額</th></tr>
<tr><td>150,000</td><td>15,625</td><td>2,000</td><td>10,000</td><td>177,625</td></tr></table>
<table><tr><th class="sec" rowspan="2">控除</th><th>健康保険</th><th>子育て支援金</th><th>厚生年金</th><th>雇用保険</th><th>所得税</th><th>控除合計</th></tr>
<tr><td>9,117</td><td>207</td><td>16,470</td><td>888</td><td>1,960</td><td>28,642</td></tr></table>
<table><tr><th>差引支給額</th><td class="big">148,983</td></tr></table>`),
  truth: { fields: { workDays: 20, regularHours: 120, overtimeHours: 10, lateNightHours: 8, hourlyWage: 1250, base: 150000, overtimePay: 15625, lateNightPay: 2000,
    gross: 177625, health: 9117, childSupport: 207, pension: 16470, employment: 888, incomeTax: 1960, totalDeductions: 28642, net: 148983, payDate: '2026-12-10' },
  allowances: [{ kind: 'commute', amount: 10000 }] }
};

// 2) 項目名と金額が同じ行（左に名前、右に金額）— 明細 B
const B = [['基本給', 210000], ['職務手当', 10000], ['住宅手当', 15000], ['通勤手当', 12000], ['時間外勤務手当', 120313], ['休日出勤手当', 14850]];
const BD = [['健康保険料', 17856], ['介護保険料', 2916], ['子ども・子育て支援金', 414], ['厚生年金保険料', 32940], ['雇用保険料', 2102], ['源泉所得税', 5250], ['住民税', 12300]];
const rows = (a) => a.map((r) => `<tr><td>${r[0]}</td><td class="n">${yen(r[1])}円</td></tr>`).join('');
export const F2 = {
  id: 'img2-list', title: '一覧（名前と金額が同じ行）', width: 820, height: 1180,
  html: page(`<h1>給与明細</h1><div class="meta"><span>2026年11月分</span><span>支給日 2026年12月25日</span></div>
<p class="big">【勤怠】</p><table class="list"><tr><td>出勤日数</td><td class="n">21日</td></tr><tr><td>時間外労働時間</td><td class="n">70:00</td></tr><tr><td>法定休日時間</td><td class="n">8:00</td></tr></table>
<p class="big">【支給】</p><table class="list">${rows(B)}<tr><td><b>支給合計</b></td><td class="n"><b>382,163円</b></td></tr></table>
<p class="big">【控除】</p><table class="list">${rows(BD)}<tr><td><b>控除合計</b></td><td class="n"><b>73,778円</b></td></tr></table>
<table class="list"><tr><td class="big">差引支給額</td><td class="n big">308,385円</td></tr></table>`),
  truth: { fields: { workDays: 21, overtimeHours: 70, holidayHours: 8, base: 210000, overtimePay: 120313, holidayPay: 14850, gross: 382163,
    health: 17856, care: 2916, childSupport: 414, pension: 32940, employment: 2102, incomeTax: 5250, residentTax: 12300, totalDeductions: 73778, net: 308385, payDate: '2026-12-25' },
  allowances: [{ kind: 'other', amount: 10000 }, { kind: 'housing', amount: 15000 }, { kind: 'commute', amount: 12000 }] }
};

// 3) 横に 2 列（支給と控除が左右）— 明細 D
export const F3 = {
  id: 'img3-two-col', title: '左右 2 列（支給と控除が横並び）', width: 820, height: 640,
  html: page(`<h1>給与支給明細書</h1><div class="meta"><span>令和8年11月分</span><span>架空サービス合同会社</span></div>
<table><tr><th colspan="2">支給</th><th colspan="2">控除</th></tr>
<tr><td>基本給</td><td>185,000</td><td>健康保険</td><td>11,880</td></tr>
<tr><td>残業手当</td><td>23,125</td><td>厚生年金</td><td>21,960</td></tr>
<tr><td>深夜手当</td><td>3,700</td><td>雇用保険</td><td>1,169</td></tr>
<tr><td>役職手当</td><td>5,000</td><td>所得税</td><td>3,270</td></tr>
<tr><td>特別手当</td><td>8,000</td><td>住民税</td><td>7,800</td></tr>
<tr><td>通勤手当</td><td>9,000</td><td>社宅費</td><td>15,000</td></tr>
<tr><td>総支給額</td><td>233,825</td><td>控除合計</td><td>61,079</td></tr></table>
<table><tr><th>差引支給額</th><td class="big">172,746</td></tr></table>`),
  truth: { fields: { base: 185000, overtimePay: 23125, lateNightPay: 3700, gross: 233825, health: 11880, pension: 21960, employment: 1169, incomeTax: 3270,
    residentTax: 7800, totalDeductions: 61079, net: 172746 },
  allowances: [{ kind: 'other', amount: 5000 }, { kind: 'commute', amount: 9000 }], others: [{ section: 'pay', amount: 8000 }, { section: 'deduct', amount: 15000 }] }
};

// 4) 写真らしく: 少し傾け、ぼかし、紙の色・影 — 明細 C
export const F4 = {
  id: 'img4-photo', title: '写真らしい画像（傾き 1.5°・ぼかし・紙の色・影）', width: 760, height: 820,
  html: `<!doctype html><meta charset="utf-8"><style>${css}
body{background:#6b6257}
.sheet{background:#f3efe4;margin:30px;width:680px;transform:rotate(1.5deg);filter:blur(0.6px);box-shadow:8px 10px 18px rgba(0,0,0,.45)}
.sheet:after{content:"";position:absolute;inset:0;background:linear-gradient(120deg,rgba(255,255,255,0) 40%,rgba(0,0,0,.10));}
.sheet{position:relative}</style><div class="sheet">
<h1>給与明細</h1><div class="meta"><span>2026年11月分</span><span>アルバイト</span></div>
<table class="list"><tr><td>出勤日数</td><td class="n">16日</td></tr><tr><td>労働時間</td><td class="n">64:00</td></tr><tr><td>時給</td><td class="n">1,100円</td></tr>
<tr><td>基本給</td><td class="n">70,400円</td></tr><tr><td>通勤手当</td><td class="n">4,800円</td></tr><tr><td>総支給額</td><td class="n">75,200円</td></tr>
<tr><td>雇用保険</td><td class="n">376円</td></tr><tr><td>所得税</td><td class="n">0円</td></tr><tr><td>控除合計</td><td class="n">376円</td></tr>
<tr><td class="big">差引支給額</td><td class="n big">74,824円</td></tr></table></div>`,
  truth: { fields: { workDays: 16, workHours: 64, hourlyWage: 1100, base: 70400, gross: 75200, employment: 376, incomeTax: 0, totalDeductions: 376, net: 74824 },
    allowances: [{ kind: 'commute', amount: 4800 }] }
};

export const FIXTURES = [F1, F2, F3, F4];

// ---- 調整に使っていない画像（上の 4 枚で前処理と parse を直したあとに作り、1 回だけ測る）
// 5) 明朝体・小さい文字・別名（残業代・健保・厚年・源泉税・手取り）・格子の表で左右 2 列 — 明細 A
export const F5 = {
  id: 'img5-mincho', title: '明朝体・小さい文字・別名・左右 2 列の格子', width: 640, height: 560, holdout: true,
  html: page(`<h1 style="font-size:20px">給 与 明 細</h1><div class="meta" style="font-size:12px"><span>令和8年11月分</span><span>支払日 2026年12月10日</span></div>
<table style="font-size:13px"><tr><th>勤怠</th><th>日数・時間</th><th>支給</th><th>金額</th><th>控除</th><th>金額</th></tr>
<tr><td>出勤日数</td><td>20</td><td>基本給</td><td>150,000</td><td>健保</td><td>9,117</td></tr>
<tr><td>残業時間</td><td>10.00</td><td>残業代</td><td>15,625</td><td>支援金</td><td>207</td></tr>
<tr><td>深夜時間</td><td>8.00</td><td>深夜割増</td><td>2,000</td><td>厚年</td><td>16,470</td></tr>
<tr><td>時給</td><td>1,250</td><td>交通費</td><td>10,000</td><td>雇用保険</td><td>888</td></tr>
<tr><td></td><td></td><td>支給計</td><td>177,625</td><td>源泉税</td><td>1,960</td></tr>
<tr><td></td><td></td><td></td><td></td><td>控除計</td><td>28,642</td></tr></table>
<table style="font-size:13px"><tr><th>手取り</th><td>148,983</td></tr></table>`, 'body{font-family:"Yu Mincho","MS Mincho",serif}.sheet{width:640px;padding:18px}'),
  truth: { fields: { workDays: 20, overtimeHours: 10, lateNightHours: 8, hourlyWage: 1250, base: 150000, overtimePay: 15625, lateNightPay: 2000, gross: 177625,
    health: 9117, childSupport: 207, pension: 16470, employment: 888, incomeTax: 1960, totalDeductions: 28642, net: 148983, payDate: '2026-12-10' },
  allowances: [{ kind: 'commute', amount: 10000 }] }
};
// 6) 写真らしく強めに: 傾き −3°・ぼかし 1px・暗い背景・明るさのむら — 明細 B
export const F6 = {
  id: 'img6-photo-hard', title: '写真らしい画像・強め（傾き −3°・ぼかし 1px・むら）', width: 900, height: 1300, holdout: true,
  html: `<!doctype html><meta charset="utf-8"><style>${css}
body{background:#3d3a36}
.sheet{background:#ece6d6;margin:40px;width:780px;transform:rotate(-3deg);filter:blur(1px) contrast(.85);position:relative;box-shadow:10px 14px 24px rgba(0,0,0,.6)}
.sheet:after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 80% 20%,rgba(255,255,255,.35),rgba(0,0,0,.18) 70%)}</style>
<div class="sheet"><h1>給与明細</h1><div class="meta"><span>2026年11月分</span><span>支給日 2026年12月25日</span></div>
<p class="big">【勤怠】</p><table class="list"><tr><td>出勤日数</td><td class="n">21日</td></tr><tr><td>時間外労働時間</td><td class="n">70:00</td></tr><tr><td>法定休日時間</td><td class="n">8:00</td></tr></table>
<p class="big">【支給】</p><table class="list">${rows(B)}<tr><td><b>支給合計</b></td><td class="n"><b>382,163円</b></td></tr></table>
<p class="big">【控除】</p><table class="list">${rows(BD)}<tr><td><b>控除合計</b></td><td class="n"><b>73,778円</b></td></tr></table>
<table class="list"><tr><td class="big">差引支給額</td><td class="n big">308,385円</td></tr></table></div>`,
  truth: F2.truth
};
FIXTURES.push(F5, F6);
