# 同梱している OCR エンジン（第三者のソフトウェア）

kyuyo-check の「写真から読み取る」は、次のファイルを使って、端末の中（ブラウザの中）だけで文字を読み取ります。
どのファイルも、このリポジトリから読み込みます。CDN など外のサーバーには取りに行きません（`ui/app.html` で workerPath・corePath・langPath を、この `vendor/tesseract/` の中に固定しています）。

| ファイル | 元 | 版 | ライセンス |
|---|---|---|---|
| `tesseract.min.js`、`worker.min.js` | tesseract.js（npm `tesseract.js` の `dist/`） | 5.1.1 | Apache-2.0（`LICENSE-tesseract.js.md`）。中に含まれる部品のライセンス表示は `*.LICENSE.txt` |
| `core/tesseract-core-simd-lstm.wasm.js`、`core/tesseract-core-lstm.wasm.js` | tesseract.js-core（npm `tesseract.js-core`） | 5.1.1 | Apache-2.0（`core/LICENSE-tesseract.js-core`） |
| `lang/jpn.traineddata` | Tesseract の学習済みデータ tessdata_fast の日本語（`jpn`） | tessdata_fast | Apache-2.0（tesseract-ocr/tessdata_fast） |

- tesseract.js-core は Tesseract OCR（Apache-2.0）を WebAssembly にしたものです。
- core は、ブラウザが SIMD に対応していれば `simd-lstm` を、していなければ `lstm` を使います（LSTM のみのエンジン。ほかの組は同梱していません）。
- ファイルは手を加えずにそのまま置いています。

SHA-256（置いたときの値）:

```
a8e29918d098b2b06e1012bdaeffb4aec0445c5d5654709023e0bd1f442a80e8  tesseract.min.js
aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc  worker.min.js
ce20eda9533cbed1e6c2b4276fbae1e0adc61b6754b5513084be601787b457cf  core/tesseract-core-simd-lstm.wasm.js
8f04aa0cc81e7bde33f80e92fa01a7a665f0b4884d098acf5de9c7104a11dfaa  core/tesseract-core-lstm.wasm.js
1f5de9236d2e85f5fdf4b3c500f2d4926f8d9449f28f5394472d9e8d83b91b4d  lang/jpn.traineddata
```
