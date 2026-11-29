// kyuyo-check — Google スプレッドシート用（Apps Script）
//
// 使い方:
//   1. 給与台帳のスプレッドシートで「拡張機能」→「Apps Script」を開き、このファイルの中身をすべて貼り付けて保存する。
//   2. スプレッドシートを開き直すと、メニューに「給与の検算」が出る。
//   3. 給与台帳のシートを開いて「給与の検算」→「このシートを検算する」。
//      初回は「検算設定」シートができるので、都道府県などを入れてもう一度実行する。
//   4. 「検算結果」シートに、合わなかった所と理由・出典が出る。
//
// このスクリプトは、給与台帳のシートを読むだけで、書き換えません。
// 書き込むのは「検算設定」と「検算結果」の 2 つのシートだけです。外部とは通信しません。

var KENSAN_SETTINGS = '検算設定';
var KENSAN_RESULT = '検算結果';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('給与の検算')
    .addItem('このシートを検算する', 'kensan')
    .addToUi();
}

function kensanReadSettings_(ss) {
  var sh = ss.getSheetByName(KENSAN_SETTINGS);
  var created = false;
  if (!sh) {
    var now = new Date();
    sh = ss.insertSheet(KENSAN_SETTINGS);
    sh.getRange(1, 1, 8, 3).setValues([
      ['項目', '値', '説明'],
      ['支給年', now.getFullYear(), '給与を支給する年（西暦）'],
      ['支給月', now.getMonth() + 1, '給与を支給する月（1〜12）'],
      ['都道府県', '', '協会けんぽの支部の都道府県。例: 大阪'],
      ['社会保険料', '前月分を引く', '「前月分を引く」（例: 3月分を4月の給与から。多くの会社はこちら）か「当月分を引く」'],
      ['事業の種類', '一般', '雇用保険の区分。一般 / 農林水産 / 建設'],
      ['健康保険料率', '', '健康保険組合のときだけ、料率を % で（例: 9.5）。協会けんぽなら空欄'],
      ['介護保険料率', '', '健康保険組合のときだけ、料率を % で（例: 1.7）。協会けんぽなら空欄']
    ]);
    created = true;
  }
  var v = sh.getRange(1, 1, 8, 2).getValues();
  var map = {};
  for (var i = 0; i < v.length; i++) map[String(v[i][0]).replace(/\s+/g, '')] = v[i][1];
  return {
    created: created,
    ctx: {
      year: Number(map['支給年']), month: Number(map['支給月']), pref: String(map['都道府県'] || ''),
      timing: /当月/.test(String(map['社会保険料'] || '')) ? 'same' : 'next',
      businessType: String(map['事業の種類'] || '一般'),
      healthRate: map['健康保険料率'] === '' ? null : map['健康保険料率'],
      careRate: map['介護保険料率'] === '' ? null : map['介護保険料率']
    }
  };
}

function kensan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  var name = sheet.getName();
  if (name === KENSAN_SETTINGS || name === KENSAN_RESULT) {
    ss.toast('給与台帳のシートを開いてから、もう一度実行してください。', '給与の検算');
    return null;
  }
  var values = sheet.getDataRange().getValues();
  var st = kensanReadSettings_(ss);
  if (st.created || (!st.ctx.pref && (st.ctx.healthRate === null || st.ctx.healthRate === undefined))) {
    ss.toast('「検算設定」シートに都道府県などを入れてから、給与台帳のシートに戻ってもう一度実行してください。', '給与の検算', 10);
    return null;
  }
  var result = KyuyoCheck.checkSheet(values, st.ctx);
  var rows = KyuyoCheck.toRows(result);
  var out = ss.getSheetByName(KENSAN_RESULT);
  if (!out) out = ss.insertSheet(KENSAN_RESULT);
  out.clearContents();
  out.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  if (result.ok) {
    ss.toast('ERROR ' + result.summary.ERROR + '件、WARN ' + result.summary.WARN + '件。「検算結果」シートを見てください。', '給与の検算', 10);
  } else {
    ss.toast('検算できませんでした。「検算結果」シートに理由を書きました。', '給与の検算', 10);
  }
  return result;
}
