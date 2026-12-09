# Transplate

<img src="src/assets/app-icon.svg" width="72" height="72" alt="Transplate アイコン" />

**transparent + translate** — 日本語と英語を透かして読む、LaTeX 原稿の添削デスクトップ。

paperops で書いた日本語・英語の LaTeX 原稿を読むためのデスクトップアプリです。文を反転して対訳を読んだり、反転させずに添削コメントを付けられます。コメントは **選択元の言語の TeX** に `%>` で保存します。

![日本語を選択し、英語の対応段落を確認して添削する画面](docs/images/review-ja.png)

## 起動

[最新リリース](https://github.com/Nkzono99/transplate/releases/latest) の **Transplate-Setup-…-x64.exe** をダウンロードして実行してください。Windows x64 用です。ユーザー単位で `%LOCALAPPDATA%\Programs\Transplate` にインストールし、通常のインストール・更新に管理者権限は不要です。スタートメニューから起動できます。

初回配布は Authenticode 未署名のため、Windows SmartScreen の確認が表示される場合があります。

## 更新

左サイドバーの **設定と更新** で **バックグラウンドで自動更新** を ON にできます（初期値 OFF）。原稿を開いていない画面からも設定できます。

- **ON:** 起動の20秒後と6時間ごとに GitHub Releases を確認し、更新をバックグラウンドでダウンロードします。通常の終了時に適用し、次回から新版で起動します。作業中に自動再起動はしません。
- **OFF:** **更新を確認 → ダウンロード → 再起動して更新** で適用します。ダウンロード後に OFF にした場合も終了時には適用しません。

更新ファイルの SHA-512 を検証してから適用します。設定と入力途中のコメントはこのPCのユーザーデータに保持し、更新後も復元します。下書きは TeX へ保存するまではローカルデータで、Git には含まれません。GitHub の認証トークンはアプリに同梱しません。

自動更新はインストーラー版で利用できます。開発版・フォルダー版ではネットワーク確認やインストーラーの起動を行いません。PC の管理ポリシーによりインストールが制限される場合は、そのポリシーに従います。

## ソースから起動

ソースから起動する場合は Node.js 22.13 以降を用意します。

```powershell
git clone https://github.com/Nkzono99/transplate.git
cd transplate
npm ci
npm run dev
```

Electron版に一本化しています。[性能計測と最適化](docs/performance.md) に計測条件と改善結果を記載しています。

本番ビルドを起動する場合は `npm run build`、`npm start` の順で実行します。Windows で `npm run package` を実行すると、`release/` に NSIS インストーラー、差分更新用の blockmap、`latest.yml` を作ります。`npm run package:dir` は検証用の `release/win-unpacked/Transplate.exe` を作ります。配布物を Git にコミットする必要はありません。

PDF の閲覧には TeX のインストールは不要です。**PDF を新しく作るには、原稿に必要な TeX 環境が必要**です。`paper.toml` の `[build] engine`、`bib`、`tex_bin` を読み、XeLaTeX / LuaLaTeX / pdfLaTeX / upLaTeX / pLaTeX と BibTeX / Biber に対応します。日本語フォントなども原稿側の設定に従います。TeX が見つからない場合は本文プレビューから添削できます。

Git の操作には Git と、普段そのリポジトリへアクセスしている認証設定を使います。アプリ内でアクセストークンを保管する必要はありません。

## 使い方

1. **開く**から `paper.toml` があるフォルダーを選びます。GitHub ボタンから HTTPS / SSH URL を指定してクローンすることもできます。
2. 左サイドバーの **JA 日本語 / EN English** で読む言語、**PDF / 本文 / TeX** で表示形式を選びます。操作メニューとズームはサイドバーに集め、本文の上に固定バーを置きません。既存の `build/main.pdf`、`build/en/main.pdf` を表示し、**ビルド**で更新します。
3. 対訳を読むには、左の **クリック反転** を ON にして文をクリックします。OFF のまま **Shift＋クリック／ドラッグ**も使えます。もう一度同じ操作で戻し、**Esc** で全て戻せます。本文では対訳が元の行内に収まる場合、元の占有幅を保って後続テキストを動かしません。長い対訳は必要に応じて領域を広げます。PDF では文の位置に対訳を重ねます。
4. 添削するには、**通常のドラッグでテキストを選択し、現れる「コメント」をクリック**します。段落の左の **＋** からも直接入力でき、反転は不要です。右下に固定したコメント欄へフォーカスが移るので、そのまま入力して **コメントを追加**、または **Ctrl＋Enter** で保存します。長い原文・対訳は入力欄と別にスクロールできます。日本語の選択なら日本語 TeX、英語の選択なら英語 TeX に保存します。
5. **Commit & Push** でファイルを選び、差分を確認して **Commit**、**Push** の順に実行します。変更がなければ Push だけ実行できます。**Pull** は未コミットの変更がない場合の fast-forward に対応します。

ヘッダーのプロジェクト名から、最近開いた論文を切り替えられます。「別のプロジェクトを開く」で一覧へ追加します。最近の一覧、クリック反転の設定、プロジェクトごとの表示言語・表示形式・ズーム・読んでいた位置・入力途中のコメントを次回起動にも引き継ぎます。元の段落が外部で変更されていた場合は、古い選択を自動で復元しません。

本文プレビューは `numbers.tex` や preamble の `\newcommand` などを読み込み、`\textmu`、上付き・下付き、複数行の数式も表示します。`\includegraphics` の図は `\graphicspath` を解決して埋め込みます。PDF、PNG、JPEG、SVG、WebP、GIF に対応し、PDF の `page=N` 指定も使えます。

本文と目次には章・節・小節の番号を表示します。標準の LaTeX カウンター、番号なしの `\section*`、`secnumdepth`、付録の A / A.1 に対応し、入力ファイルをまたいで数えます。独自のクラスや `\thesection` などで番号の書式を変更している原稿では、TeX で作った PDF を確認してください。

添削用のサンプルは `examples/demo-paper/` にあります。試す際はこのフォルダーをコピーして開いてください。サンプル内の論文は操作説明のための架空の原稿です。

## 日英の対応

段落の対応を決めたうえで、**文単位**で対訳を表示します。同じ文数なら文の順序を使い、文が分割・統合されている場合は長さと共通の数式・参照記号から対応を推定します。複数文をまとめて表示する場合もあります。文の対応は推定として表示し、意味を理解して自動翻訳する機能や LLM API の呼び出しはありません。

| 表示 | 対応の根拠 |
| --- | --- |
| 対応 ID | 日英双方の段落の直前に、同じ `% transplate:pair intro-1` がある |
| 確認済み | 画面の「対応を確認・変更」で、利用者が選んで保存した対応 |
| 推定対応 | 同じ相対ファイル名と段落順からの候補。内容を確認して使う |

段落の分割・統合や順序の変更がある原稿では、推定対応がずれることがあります。右側の段落一覧から修正して保存してください。確認した対応は `.transplate/alignment.json` に記録します。本文の内容が変わった場合、その対応を確認済みとは扱わなくなります。

標準の配置は日本語 `manuscript/main.tex`、英語 `manuscript/en/main.tex` です。別の配置では `paper.toml` に指定します。主言語が英語のプロジェクトでは `[paper] main` を英語原稿として扱い、日本語は既定で `manuscript/ja/main.tex` を探します。

```toml
[transplate]
ja_main = "manuscript/main.tex"
en_main = "manuscript/en/main.tex"
```

`\input` / `\include` のパスは paperops と同じく、それぞれの `main.tex` のディレクトリを基準に解決します。原稿は UTF-8、段落は空行で区切る形式です。

## 保存形式

アプリのコメントは次の形で、対象段落の直前に入ります。選択した文章も `%>` の中に平文で残るため、paperops の添削処理から対象が分かります。コメントは段落に付き、選択範囲は引用として保持します。

```tex
% transplate:comment <ID> <引用のbase64url>
%> [selection] 本研究では、境界条件が計算結果に与える影響を調べた。
%> 比較する境界条件を具体的に述べてください。
本研究では、境界条件が計算結果に与える影響を調べた。
```

既存の `%>` コメントも一覧表示します。アプリで追加したコメントは画面から削除できます。原稿の BOM と改行コードを保持し、選択後に対象の本文が他のエディターで更新されていた場合は保存を止めます。外部で編集した後は **再読込み**で最新版を開けます。

Git の初期選択は、添削がある原稿と対応情報のファイルです。Commit はチェックしたファイルだけを含み、別のファイルのステージ済み変更を混ぜません。Pull は `--ff-only`、Push は通常の push を使います。競合の手動解消や履歴の書き換えは Git クライアント側で行ってください。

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

35 件の自動テストに加え、Windows のパッケージ版で GUI 操作を検証します。更新制御は、二重実行、通信失敗、設定の切替、終了時の適用条件も検証します。

入力・対訳切替時は本文と数式の描画を再利用します。PDFページ・図は表示範囲の前後だけ描画し、画面外の画像とテキスト層を解放します。メモリ・レスポンスの計測方法と改善前後の数値は [性能の計測](docs/performance.md) にまとめています。

## リリース管理

`package.json` のバージョンを更新してコミットし、一致する `v0.2.0` などのタグを push すると、[Windows installer and update](.github/workflows/windows-release.yml) が動きます。手動実行では配布せず、検証用の成果物を保存します。

Windows CI でテスト・ビルド・GUI 操作に続き、旧版 `0.0.0` を一時環境へ実際にインストールし、ローカル配信から新版をダウンロード、終了時に更新、下書き・設定の復元まで確認します。成功したタグのみ、インストーラー・blockmap・`latest.yml` の3点を GitHub Releases に公開します。更新メタデータと実行ファイルは同じリリースから配布します。

コード署名を導入する場合は GitHub Actions secrets の `CSC_LINK`（証明書）と `CSC_KEY_PASSWORD` を設定します。署名設定があるビルドは更新元の発行者検証も有効にします。証明書や鍵はリポジトリに入れないでください。公開済みバージョンのファイルを差し替えず、修正には新しいバージョンとタグを使います。

関連: [paperops](https://github.com/Nkzono99/paperops)

## ライセンス

Transplate は [Apache License 2.0](LICENSE) で公開しています。著作権表示は [NOTICE](NOTICE)、同梱する外部ライブラリのライセンスは [Third-party notices](docs/THIRD_PARTY_NOTICES.md) を参照してください。

アプリアイコンの元データは `src/assets/app-icon.svg` です。`npm run icons:build` で Windows 用の複数サイズを含む ICO と PNG を生成します。通常のビルド時にも生成し、アプリ本体・ウィンドウ・インストーラーに使用します。

旧名 Transpalate の `% transpalate:comment`・`% transpalate:pair`、`.transpalate/alignment.json`、`[transpalate]` 設定も読み込めます。新しく保存するコメント・対応情報は Transplate の名前を使います。
