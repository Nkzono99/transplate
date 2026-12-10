# 開発・リリース

以下のコマンドはリポジトリのルートで実行します。

## ソースから起動

ソースから起動する場合は Node.js 22.13 以降を用意します。

```powershell
git clone https://github.com/Nkzono99/transplate.git
cd transplate
npm ci
npm run dev
```

Electron版に一本化しています。[性能計測と最適化](performance.md) に計測条件と改善結果を記載しています。

本番ビルドを起動する場合は `npm run build`、`npm start` の順で実行します。Windows で `npm run package` を実行すると、`release/` に NSIS インストーラー、差分更新用の blockmap、`latest.yml` を作ります。`npm run package:dir` は検証用の `release/win-unpacked/Transplate.exe` を作ります。配布物を Git にコミットする必要はありません。

## 実装と検証

GUI の配色は **Night Owl Light (No Italics)** を基にしています。白・薄灰の背景、紫がかった文字、青緑のアクセントを使い、配色は `src/theme.css` にまとめています。

Electron + React + TypeScript、PDF.js、KaTeX で構成しています。PDF.js と worker はローカルに同梱し、PDF は表示範囲の周辺だけ描画します。選択時に TeX を再ビルドせず、読み込んだ原稿から対訳を探します。SyncTeX があればページ単位で原稿の探索範囲を絞ります。本文プレビューと対訳欄の数式には KaTeX を使い、完全な組版は TeX から生成した PDF で確認します。

```powershell
npm run build
npm test
npm run test:desktop
# パッケージ版でも同じ操作を確認
node scripts/smoke.mjs --packaged release/win-unpacked/Transplate.exe
```

- 原稿保存のテスト: 保存先言語、BOM / CRLF、コメント削除、外部編集の検知、日英対応、既存コメント、曖昧な選択。
- Git の統合テスト: 一時的な bare remote を使った Commit・Push・Pull、別のステージ済みファイルを含めないこと。
- デスクトップの操作試験: クリック反転トグル、反転しないコメント、文単位の Shift＋クリック・Esc、短い対訳の幅保持、数式と単位、図の埋込み、プロジェクト切替時の下書き保持、両言語への添削保存、対応の保存、差分表示、Commit。

操作試験は一時プロジェクトを使い、画面画像を `artifacts/` に保存します。試験用 PDF は PDF ライブラリで生成しています。実際の TeX コンパイルはこの自動試験の対象外です。

自動テストに加え、Windows のパッケージ版で GUI 操作を検証します。更新制御は、二重実行、通信失敗、設定の切替、終了時の適用条件も検証します。

入力・対訳切替時は本文と数式の描画を再利用します。PDFページ・図は表示範囲の前後だけ描画し、画面外の画像とテキスト層を解放します。メモリ・レスポンスの計測方法と改善前後の数値は [性能の計測](performance.md) にまとめています。

## リリース管理

`package.json` のバージョンを更新してコミットし、一致する `v0.2.0` などのタグを push すると、[Windows installer and update](../.github/workflows/windows-release.yml) が動きます。手動実行では配布せず、検証用の成果物を保存します。

Windows CI でテスト・ビルド・GUI 操作に続き、旧版 `0.0.0` を一時環境へ実際にインストールし、ローカル配信から新版をダウンロード、終了時に更新、下書き・設定の復元まで確認します。成功したタグのみ、インストーラー・blockmap・`latest.yml` の3点を GitHub Releases に公開します。更新メタデータと実行ファイルは同じリリースから配布します。

コード署名を導入する場合は GitHub Actions secrets の `CSC_LINK`（証明書）と `CSC_KEY_PASSWORD` を設定します。署名設定があるビルドは更新元の発行者検証も有効にします。証明書や鍵はリポジトリに入れないでください。公開済みバージョンのファイルを差し替えず、修正には新しいバージョンとタグを使います。

関連: [paperops](https://github.com/Nkzono99/paperops)

## アイコン

アプリアイコンの元データは `src/assets/app-icon.svg` です。`npm run icons:build` で Windows 用の複数サイズを含む ICO と PNG を生成します。通常のビルド時にも生成し、アプリ本体・ウィンドウ・インストーラーに使用します。

## ライセンス

Transplate は [Apache License 2.0](../LICENSE) で公開しています。著作権表示は [NOTICE](../NOTICE)、同梱する外部ライブラリのライセンスは [Third-party notices](THIRD_PARTY_NOTICES.md) を参照してください。
