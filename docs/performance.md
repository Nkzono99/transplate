# メモリとレスポンスの計測

2026-12-09、v0.2.2 と v0.2.3 の実装を同じ Windows x64 環境で比較しました。Electron 45.6.2、本番ビルド、1480×900 の表示領域、独立したユーザープロファイルを使っています。GC や OS のメモリトリムは強制していません。

## 原稿での操作

数式の表示が389個、PDF図が4個ある同じ原稿を開いて計測しました。原稿への書込みやコメント保存は行わず、原稿の内容・パス・画面画像は公開していません。

| 指標 | v0.2.2 | v0.2.3 |
| --- | ---: | ---: |
| コメント入力処理 p95 | 20.2 ms | 7.0 ms |
| 文の対訳切替 p95 | 25.8 ms | 6.6 ms |
| 本文を開いたときの専用メモリ合計 | 612 MiB | 386 MiB |

入力は24回、切替は12回の測定です。入力処理は入力イベントから次のタスクまで、切替はクリック相当のイベントから対象文の DOM 更新までを測ります。画面全体の描画完了時間や FPS を表す数値ではありません。機種、原稿、GPU、ブラウザのキャッシュ状態によって変動します。

## 再現可能な負荷試験

架空の40ページPDFと16個のPDF図を生成し、本文と全PDFページをスクロールしました。

| 指標 | v0.2.2 | v0.2.3 |
| --- | ---: | ---: |
| 本文先頭の専用メモリ合計 | 564 MiB | 314 MiB |
| 本文スクロール後の専用メモリ合計 | 565 MiB | 333 MiB |
| 全PDFページ表示後の専用メモリ合計 | 504 MiB | 440 MiB |
| 同時点のキャンバス容量の見積り | 84.3 MiB | 4.4 MiB |
| 同時点で保持するPDFテキスト要素 | 1320 | 66 |

専用メモリは Electron `app.getAppMetrics()` の全プロセスの `privateBytes` を合計した値です。Windows タスクマネージャーの既定の「メモリ」とは集計方法が異なります。共有メモリを含む Working Set の単純合計は比較表に使用していません。キャンバス容量は幅×高さ×4バイトの見積りで、GPUの実確保量ではありません。

画面外のページ画像を解放しても、ChromiumやGPU側のキャッシュ・確保済み領域は残るため、全体の専用メモリは同じ比率では減りません。原稿なしの計測用起動でも約250MiBの基礎使用量があります。

## 変更内容

- 本文・数式の React 描画と共有コンテキストを安定させ、入力のたびの KaTeX 処理を省きます。
- 下書きのメモリ内状態は即座に更新し、ローカル保存は250msまとめます。終了・プロジェクト切替・更新適用前には即座に保存します。
- PDFページと図は表示範囲の前後だけ描画し、範囲外のキャンバス・テキスト層・ページ資源を解放します。図の縦横比は保持します。
- 図と本文PDFで解析 worker を共有します。切替・スクロールのため10秒間待機して再利用し、利用がなくなれば終了します。
- 図ファイルのキャッシュは32MiB・24件を上限とする LRU です。表示中のデータは別に保持します。コメント保存だけでは図を再読込みしません。
- 本文表示中は本文PDFファイルを読み込まず、更新ライブラリも更新確認時まで読み込みません。

## 実行方法

```powershell
npm run build
node scripts/profile-memory.mjs --assert-bounds --output artifacts/memory.json
# 手元の原稿でも計測できます。原稿には書き込みません。
node scripts/profile-memory.mjs --project C:/path/to/paper --response-only --output artifacts/response.json
# パッケージ版
node scripts/profile-memory.mjs --packaged release/win-unpacked/Transplate.exe --assert-bounds
```

結果は無視対象の `artifacts/` に保存します。CIでは合成原稿を使い、ページを全部読んだ後も描画領域と worker 数が上限内に収まることを検証します。

参考: [Electron の性能ガイド](https://www.electronjs.org/docs/latest/tutorial/performance)、[PDF.js のページ資源解放](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html)。
