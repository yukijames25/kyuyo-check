# core の API

`core/` は依存なしの ES モジュールです。Node 18 以上・ブラウザ・バンドラー（Vite など）でそのまま読めます。家計簿アプリなど、ほかのアプリから使うことを想定しています。

```js
import { checkPayslip } from 'kyuyo-check';          // package.json の exports（"." → core/index.js）
// または相対パスで: import { checkPayslip } from './vendor/kyuyo-check/core/index.js';

const r = checkPayslip({
  prefecture: '大阪', periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-11-15',
  wageType: 'hourly', hourlyWage: 1250,
  hours: { regular: 120, overtime: 10, lateNight: 8 },
  pay: { base: 150000, overtime: 15625, lateNight: 2000 },
  allowances: [{ name: '通勤手当', amount: 10000, kind: 'commute' }],
  deductions: { health: 9117, childSupport: 207, pension: 16470, employment: 888, incomeTax: 1960 },
  age: 25, insurer: 'kyoukai', standardMonthly: 180000, dependents: 0
});
r.summary;   // { ok: 7, diff: 1, confirm: 0, skip: 1 }
r.checks;    // CheckResult の配列
r.asks;      // 会社に確認すること [{ id, title, ask }]
```

副作用はありません（通信・保存・グローバルの書き換えなし）。同じ入力には同じ結果を返します。

## 入力（Payslip）

すべて省略できます。足りない項目にかかわる検算は `status: 'skip'` になります。数値は数でも文字列（`'12,345円'`、全角数字も可）でも渡せます。

| キー | 型 | 意味 |
|---|---|---|
| `prefecture` | string | 働く都道府県（`'東京'`・`'東京都'` どちらでも） |
| `periodStart` / `periodEnd` | `'YYYY-MM-DD'` | 働いた期間（最低賃金の年度を決める） |
| `payDate` | `'YYYY-MM-DD'` | 支給日（雇用保険・社会保険・所得税の年度を決める）。省略時は `periodEnd` |
| `wageType` | `'hourly' \| 'daily' \| 'monthly'` | 給与の形。既定 `'hourly'` |
| `hourlyWage` | number | 時給 |
| `dailyWage`, `dailyHours` | number | 日給と 1 日の所定労働時間 |
| `monthlyWage`, `monthlyAvgHours` | number | 月給（基本給）と 1 か月平均所定労働時間 |
| `allowances` | `{ name, amount, kind }[]` | 手当。`kind` は下の表 |
| `hours.regular` | number | 所定内の時間 |
| `hours.overtime` | number | **法定**時間外の時間（1日8時間・週40時間を超えた分） |
| `hours.lateNight` | number | 深夜（22〜5時）の時間 |
| `hours.holiday` | number | 法定休日の時間 |
| `pay.base` / `pay.overtime` / `pay.lateNight` / `pay.holiday` / `pay.other` | number | 支給の各欄。`pay.lateNight` は**割増分（25%）だけ**の額として扱う |
| `grossReported` / `netReported` | number | 明細に書かれた総支給額・差引支給額 |
| `deductions.health` / `care` / `childSupport` / `pension` / `employment` / `incomeTax` / `residentTax` / `other` | number | 控除の各欄。介護保険・支援金が健康保険と同じ欄なら `health` に合計を入れ、`care`・`childSupport` は省く |
| `age` | number | 年齢（介護保険 40〜64 歳の判定。40・64・65 歳は両方で見る） |
| `insurer` | `'kyoukai' \| 'kumiai' \| 'none'` | 協会けんぽ（既定）・健康保険組合（健康保険は見ない）・加入なし |
| `standardMonthly` | number | 標準報酬月額。省略すると総支給から等級の見当を付け、結果は `approximate: true`・最大でも `confirm` |
| `dependents` | number | 源泉徴収の扶養親族等の数（省略時 0） |
| `taxColumn` | `'kou' \| 'otsu'` | 甲欄（既定）・乙欄（見ない） |
| `business` | `'general' \| 'agri' \| 'construction'` | 雇用保険の事業の種類 |

手当の `kind`:

| kind | 最低賃金の計算 | 割増の基礎 | 所得税 |
|---|---|---|---|
| `other`（職務手当など） | 入れる | 入れる | 課税 |
| `commute` 通勤手当 | 入れない | 入れない | 15万円まで非課税 |
| `family` 家族手当 | 入れない | 入れない | 課税 |
| `attendance` 精皆勤手当 | 入れない | 入れる | 課税 |
| `housing` 住宅手当・`separation` 別居手当・`education` 子女教育手当 | 入れる | 入れない | 課税 |
| `fixedOvertime` 固定残業代 | 入れない | 入れない（残業手当と合わせて比べ、結果は最大 `confirm`） | 課税 |

## 結果（CheckResult）

```ts
{
  id: 'minimumWage' | 'overtime' | 'lateNight' | 'holiday' | 'health' | 'pension' | 'employment' | 'incomeTax' | 'totals',
  title: string,                 // 日本語の見出し
  status: 'ok' | 'diff' | 'confirm' | 'skip',
  approximate: boolean,          // 近似（算式の一部が未確認、または標準報酬月額を見当で出した）
  actual: number | null,         // 明細の額（最低賃金は時間あたりの額）
  expected: number | null,       // 規則どおりの額（最低賃金は比べた最低賃金額）
  difference: number | null,     // actual − expected
  formula: string,               // 数字を入れた計算式（日本語）
  message: string,               // ふつうの言葉での説明（断定しない）
  ask: string | null,            // 会社に確認すること
  sources: { name, url, checked, status, note }[]   // 出典（status: 'primary' | 'partial' | 'unconfirmed'）
}
```

- `diff` は「一次資料で確認した規則より少ない・合わない」。それでも事情（契約・数え方）で正しいことがあるので、文は「少なく見えます」「会社に確認してください」にとどめます。
- `confirm` は「近似のため、または事情しだいで正しいこともあるため、断定しない」。所得税・標準報酬月額を見当にした社会保険・固定残業代・発効予定の最低賃金は、合わなくても `diff` になりません。
- 結果の文には「違法」「未払い」「違反」を使いません（テストで確かめています）。

## 関数

| 関数 | 説明 |
|---|---|
| `checkPayslip(input)` | 全部の検算。`{ input, checks, summary, asks, disclaimer, dataChecked }` |
| `normalizePayslip(input)` | 入力を整える（数の読み取り、総支給の合計など）。各 check 関数は整えた入力も、生の入力も受け取る |
| `checkMinimumWage(input)` | 地域別最低賃金（期間の途中の改定も見る） |
| `checkOvertime(input)` / `checkLateNight(input)` / `checkHoliday(input)` | 割増賃金 |
| `checkHealthInsurance(input)` | 健康保険・介護保険・子ども・子育て支援金（協会けんぽ） |
| `checkPension(input)` | 厚生年金 |
| `checkEmploymentInsurance(input)` | 雇用保険 |
| `checkIncomeTax(input)` | 源泉所得税（甲欄・電算機計算の特例による近似） |
| `checkTotals(input)` | 総支給・差引の足し算 |
| `minimumWageAt(prefecture, date)` | その日の最低賃金 `{ amount, start, fiscal, startKnown, scheduled }` |
| `minimumWagePeriods(prefecture, start, end)` | 期間にかかる最低賃金の区切り |
| `premiumBaseHourly(input)` | 割増の基礎になる時間あたりの額 `{ value, formula }` |
| `healthRate(prefecture, 'YYYY-MM')` | 協会けんぽの料率（% の 100 倍の整数） |
| `healthPremium(prefecture, 'YYYY-MM', standard, { care })` | 本人負担の内訳 `{ health, care, child }` |
| `pensionPremium(standard)` | 厚生年金の本人負担 |
| `employmentRateAt(date)` / `employmentPremium(wage, date, business)` | 雇用保険 |
| `withholdingTax(a, dependents)` | 社会保険料等控除後の額 `a` からの税額（近似） |
| `standardFromPay(pay)` | 報酬月額から標準報酬月額の見当 `{ standard, grade }` |
| `roundHalfDown(num, den)` | 50銭以下切り捨て・50銭超切り上げ |
| `num(v)`・`yen(n)` | 数の読み取り・円の表示 |

データ（`core/data.js`）も同じ名前で export しています: `PREFECTURES`、`MINIMUM_WAGES`、`HEALTH_RATES`、`EMPLOYMENT_RATES`、`PENSION`、`WITHHOLDING`、`CHILD_SUPPORT` など。どれも `url`・`checked`（確認日）・`status` を持ちます。

## 明細の文字から読み取る（core/parse.js）

OCR の結果や、PDF からコピーした文字から、明細の項目と金額を取り出します。依存なしの純関数です（OCR エンジンは含みません）。

```js
import { parsePayslipText, payslipFromParsed, checkPayslip } from 'kyuyo-check';

const parsed = parsePayslipText('基本給 15O,OOO
通勤手当 10,000
総支給額 160,000');
parsed.fields.base;        // { key: 'base', title: '基本給', value: 150000, line: 0, raw: '基本給 15O,OOO', label: '基本給', confidence: 0.6, flags: ['ocr-fix', 'verified'], how: 'same-line' }
parsed.consistency;        // [{ id: 'grossSum', title: '総支給額 = 支給の合計', ok: true, expected: 160000, actual: 160000, difference: 0, terms: [...], message: '合っています' }]
const r = checkPayslip(payslipFromParsed(parsed, { prefecture: '東京', payDate: '2026-12-10' }));
```

入力は、文字列（改行で行に分ける）・行の配列・`{ lines: [{ text, bbox?, words?: [{ text, bbox }] }] }`（OCR の出力の形。`bbox` は `{ x0, y0, x1, y1 }`）のどれでも受け取ります。`words` に位置があると、表の見出しと値を列の位置で組にします（空欄のある表に強くなる）。

| 関数 | 説明 |
|---|---|
| `parsePayslipText(input)` | `{ fields, allowances, others, consistency, meta, notes, lines }` を返す |
| `checkParsedConsistency(parsed)` | 足し算の整合（総支給 = 支給の合計、控除合計 = 控除の合計、差引 = 総支給 − 控除）。値を直したあとの再確認に使う |
| `payslipFromParsed(parsed, base?)` | `checkPayslip` の入力に直す。所定内の時間が無ければ、労働時間 − 残業 − 休日の時間 |
| `parseQuality(parsed)` | 読み取り結果のよさの目安（OCR を何通りか試したときに選ぶため） |
| `normalizeOcrText(s)` | 全角→半角、￥→¥、▲→− など |
| `PARSE_FIELDS` | 取り出す項目の一覧（`key`・`title`・`type`・`group`） |

- `fields` のキー: `hourlyWage`、`base`、`overtimePay`、`lateNightPay`、`holidayPay`、`otherPay`、`regularHours`、`workHours`、`overtimeHours`、`lateNightHours`、`holidayHours`、`workDays`、`health`、`care`、`childSupport`、`pension`、`employment`、`incomeTax`、`residentTax`、`otherDeduction`、`gross`、`totalDeductions`、`net`、`standardMonthly`、`dependents`、`payDate`。
- `allowances`: 通勤手当・住宅手当などの手当 `{ name, kind, amount, line, raw, confidence, flags }`（`kind` は上の手当の表と同じ）。
- `others`: 名前を知らない「〜手当」「〜費」など `{ name, section: 'pay' | 'deduct' | null, amount, ... }`。支給・控除の区分がわかるものは、合計の確認に入れます。
- `confidence`（0〜1）: 名前の一致の度合い × 名前と値の組み方 × 数字の読みやすさ。O→0 などを直した、桁区切りが崩れていた、項目名が 1 文字違った、などで下がります。
- `flags`: `ocr-fix`（文字を数字に直した）・`grouping`（桁区切りの形が崩れている）・`period-as-comma`・`spaced`・`fuzzy-label`・`type-guess`（金額か時間かを推した）・`range`（ありそうにない値）・`duplicate`・`unknown-label`・`verified`（合っている足し算に入っている）・`mismatch`（合わない足し算に入っている）・`suspect`（読み違いの候補）。
- `corrected`: 「225,0000」のように桁区切りの形から別の読み方（`alts`）があり、その欄だけを変えると足し算が合う（ほかの足し算も崩れない）読みが 1 つに決まったときに使った印。元の読みは `readAs` に残します。
- `suspect` の欄には、候補が 1 つなら `suggestion`（合計が合う値）、複数なら `possible` を付けます。1 桁違い・隣の 2 桁の入れ替わりだけを読み違いの候補にします（項目が 1 つ読めなかったときの差と見分けるため、桁数の違いは数えません）。
- 都道府県・働いた期間・年齢などは読み取りません。

## 写真の前処理（core/image.js）

写真を OCR に渡す前の下ごしらえです。依存なし・DOM なしで、画素の配列だけを扱います（Node でも動きます）。`core/index.js` からは export していません（取り込む側の互換のため）。必要なら `core/image.js` を直接読み込んでください。`index.html` には入っています。

```js
import { preprocessForOcr } from './core/image.js';
const r = preprocessForOcr(imageData.data, width, height, { alsoGray: true });
// r.data: 白黒（0 / 255）の Uint8ClampedArray、r.gray: ならした灰色（罫線は白）、r.width, r.height
// r.info: { textHeight, skew（度）, scale, crop, threshold, width, height }
```

| 関数 | 説明 |
|---|---|
| `preprocessForOcr(rgba, w, h, opts)` | 灰色 → 照明のむらをならす → コントラストの正規化 → 二値化 → 文字の高さ・傾きの推定 → 傾きの補正と拡大・縮小 → 切り出し → 罫線の消去。`opts`: `targetHeight`（既定 36）、`maxPixels`（600 万）、`maxSkew`（8°）、`binarize`（`'otsu'` / `'adaptive'` / `false`）、`removeRules`、`alsoGray` |
| `grayFromRGBA`・`resizeGray`・`flattenBackground`・`stretchContrast`・`otsuThreshold`・`adaptiveBinarize`・`connectedComponents`・`estimateTextHeight`・`estimateSkew`・`rotateScaleCrop`・`removeRuleLines` | 上の各段 |

## 収録している期間

| データ | 期間 |
|---|---|
| 地域別最低賃金 | 令和7年度の額（多くの都道府県で開始日は未収録）と令和8年度の額 |
| 協会けんぽ | 2025年3月分〜2027年2月分 |
| 雇用保険 | 2025年4月1日〜2027年3月31日 |
| 源泉所得税 | 2026年1〜12月に支払う給与（令和8年分） |

範囲の外の日付は `skip` になります（推測で前後の年度の値を使いません）。

## 年度が変わったら

`core/data.js` の値を一次資料で確認して足し、`checked` を確認日にします。`node tools/build.mjs` で `index.html` を作り直し、`npm test` を通します。
