// kyuyo-check core の型（手書き）。src/core/index.js と対になっている。

export type Severity = 'ERROR' | 'WARN' | 'INFO';
/** primary: 一次資料の本文を確認済み / partial: 一部だけ確認（この規則の指摘は WARN まで） */
export type RuleStatus = 'primary' | 'partial';
export type BusinessType = 'general' | 'agri' | 'construction';

export interface Context {
  /** 給与を支給する年（西暦） */
  year: number;
  /** 給与を支給する月（1〜12） */
  month: number;
  /** 協会けんぽの支部の都道府県。「大阪」「大阪府」どちらでもよい。healthRate を指定するなら省略できる */
  pref?: string;
  /** 社会保険料を引く月。next = 前月分を引く（既定）、same = 当月分を引く */
  timing?: 'next' | 'same';
  /** 雇用保険の事業の種類。日本語（一般 / 農林水産 / 建設）でもよい。既定は general */
  businessType?: BusinessType | string;
  /** 健康保険組合などの健康保険料率（%）。指定すると pref の料率の代わりに使う */
  healthRate?: number;
  /** 介護保険料率（%）。健康保険組合の場合 */
  careRate?: number;
  /** 列の対応の指定（checkSheet 用）。{ health: '健保料', earnings: ['基本給', '皆勤'] } */
  columns?: Record<string, string | string[]>;
}

export interface DeductionInput {
  /** 標準報酬月額。0 か省略なら社会保険に入っていないものとして扱う */
  standardMonthly?: number;
  /** 厚生年金の標準報酬月額が健康保険と違うとき */
  pensionStandardMonthly?: number;
  /** 総支給額（非課税の通勤手当を含む） */
  gross: number;
  /** 非課税の通勤手当 */
  nonTaxableCommute?: number;
  /** 生年月日。'1986/4/1'、'昭和61年4月1日'、Date、{ y, m, d } */
  birth?: string | Date | { y: number; m: number; d: number } | null;
  /** 扶養親族等の数 */
  dependents?: number;
  /** 雇用保険の対象か。false なら 0円を期待する */
  employmentInsured?: boolean;
  /** 税区分。'乙' '丙' なら所得税は検算しない */
  taxCategory?: string;
  /** 実際に引かれた社会保険料の合計。渡すと、所得税はこの額を使って計算する */
  socialInsuranceActual?: number;
  /** 住民税（手取りの計算に使うだけ。検算はしない） */
  residentTax?: number;
}

export interface DeductionItem {
  key: 'health' | 'care' | 'childSupport' | 'pension' | 'employment' | 'incomeTax';
  label: string;
  /** true: かかる / false: かからない / null: このツールでは判定・検算できない（note に理由） */
  applies: boolean | null;
  /** 期待する額（円） */
  value: number;
  /** 料率。保険は % の100倍（10.13% → 1013）、雇用保険は 1/1,000 の10倍、所得税は 1/100,000 */
  rate?: number;
  base?: number;
  /** 計算式（日本語） */
  formula: string;
  /** 規則の名前 */
  rule: string;
  /** 出典の URL */
  source: string;
  effectiveFrom: string;
  status: RuleStatus;
  note: string;
}

export interface ExpectedDeductions {
  ok: boolean;
  errors: string[];
  payMonth: { year: number; month: number } | null;
  /** 社会保険料の対象の月 */
  premiumMonth: { year: number; month: number } | null;
  careApplies: boolean | null;
  items: Record<DeductionItem['key'], DeductionItem>;
  totals: { socialInsurance: number; incomeTax: number; residentTax: number; deductions: number; takeHome: number } | null;
  taxBase?: { afterSocialInsurance: number; dependents: number; detail: WithholdingDetail } | null;
  notes: string[];
}

export interface WithholdingDetail {
  tax: number;
  salaryDeduction: number;
  dependentDeduction: number;
  basicDeduction: number;
  taxable: number;
  rate: number;
  supported: boolean;
}

export type Cell = string | number | Date | boolean | null | undefined;

export interface PayrollRow {
  name?: string;
  birth?: Cell;
  dependents?: Cell;
  standardMonthly?: Cell;
  pensionStandardMonthly?: Cell;
  taxCategory?: Cell;
  employmentInsured?: Cell;
  earnings?: { label: string; value: Cell }[];
  nonTaxableCommute?: Cell;
  gross?: Cell;
  health?: Cell;
  care?: Cell;
  childSupport?: Cell;
  pension?: Cell;
  employment?: Cell;
  incomeTax?: Cell;
  residentTax?: Cell;
  otherDeductions?: { label: string; value: Cell }[];
  totalDeductions?: Cell;
  net?: Cell;
}

export interface Finding {
  severity: Severity;
  /** 機械で読むための種類。例: OLD_RATE, WRONG_GRADE, CARE_NOT_ELIGIBLE, CARE_MISSING, ROUNDING, NET */
  code: string;
  item: string;
  expected: number | null;
  actual: number | null;
  diff: number | null;
  rule: string;
  source: string;
  effectiveFrom: string;
  status: RuleStatus;
  /** ふつうの言葉での理由 */
  reason: string;
  /** checkSheet のときだけ: 表の行番号（1 始まり）と氏名 */
  row?: number;
  name?: string;
}

export interface RowResult {
  name: string;
  findings: Finding[];
  expected: ExpectedDeductions | null;
}

export interface ColumnDetection {
  fields: Record<string, number | number[]>;
  unknown: string[];
  unknownIndex: number[];
  used: { header: string; field: string }[];
  errors: string[];
}

export interface RuleSource {
  name: string;
  source: string;
  sourceNote: string;
  effectiveFrom: string;
  checked: string;
  status: RuleStatus;
  note: string;
}

export interface SheetResult {
  ok: boolean;
  errors: string[];
  context: { year: number; month: number; pref: string | null; timing: 'next' | 'same'; businessType: BusinessType;
    premiumMonth: { year: number; month: number }; healthRate: number | null; careRate: number | null } | null;
  columns: ColumnDetection | null;
  rows: (RowResult & { row: number })[];
  findings: Finding[];
  summary: { rows: number; ERROR: number; WARN: number; INFO: number; rowsWithError: number; rowsWithWarn: number; cleanRows: number } | null;
  sources: RuleSource[];
  notes: string[];
}

/** 1行（明細1枚）を検算する */
export function checkRow(row: PayrollRow, ctx: Context): RowResult;
/** 表（1行目が見出しの2次元配列）を検算する */
export function checkSheet(table: Cell[][], ctx: Context): SheetResult;
/** 規則どおりの控除額を、規則と出典つきで返す */
export function expectedDeductions(input: DeductionInput, ctx: Context): ExpectedDeductions;
/** 使っている規則と出典の一覧 */
export function listSources(): RuleSource[];
export function fieldLabels(): Record<string, string>;
export function resolveContext(ctx: Context): { errors: string[]; [k: string]: unknown };
/** 保険料の月（年×12＋月−1）に介護保険料がかかるか。生年月日が読めなければ null */
export function careApplies(birth: DeductionInput['birth'], premiumMonthIndex: number): boolean | null;
export function detectColumns(headers: Cell[], overrides?: Record<string, string | string[]> | null): ColumnDetection;
export function guessField(header: string): string | null;
export function toText(result: SheetResult): string;
export function toHtml(result: SheetResult, title?: string): string;
export function toRows(result: SheetResult): (string | number)[][];
export function contextLine(result: SheetResult): string;
/** 「4月に支給する給与から、3月分の保険料を引いている、として見ています」の一文 */
export function timingLine(result: SheetResult): string;
/** 令和8年分・甲欄の電算機計算の特例（部分確認） */
export function withholdingTax(afterSocialInsurance: number, dependents: number): WithholdingDetail;
export function parseAmount(v: Cell): { value: number | null; blank: boolean; fullWidth: boolean; raw: Cell };
export function parseDate(v: Cell | { y: number; m: number; d: number }): { y: number; m: number; d: number } | null;
export function round50(numerator: number, denominator: number): number;
export function toHalfWidth(s: string): string;
export function prefList(): string[];
export function normalizePref(name: string): string | null;
export const DISCLAIMER: string;
export const VERSION: string;
