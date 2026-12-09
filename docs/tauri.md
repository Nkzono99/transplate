# Tauri 比較版

UIを共有した Windows 向けの比較実装です。通常のインストーラーは引き続き Electron 版です。

Tauri版は Node.js のサイドカーを使いません。Rust がフォルダー選択・ファイル操作・Git・TeXの実行を担当し、原稿の解析は Web Worker で行います。原稿解析・添削・対応付けの TypeScript は Electron と共有しています。本文の文が特定できる操作は、どちらの版でも画面内で対応を計算して通信を省きます。

## 試す

Node.js に加えて Rust の MSVC ツールチェーン、Microsoft C++ Build Tools、WebView2 が必要です。

```powershell
npm ci
npm run build:tauri
.\src-tauri\target\release\transplate-native.exe
```

開発時は `npm run dev:tauri` を使えます。通常の `npm run dev`、`npm run package` は Electron 版です。Electron の配布物に Tauri のブリッジや解析 Worker は含めません。

比較版の履歴と下書きは `%APPDATA%\io.transplate.desktop\tauri-evaluation` 内の専用プロファイルに保存します。Electron 版のプロファイルからの下書き移行と、自動更新は未実装です。比較版の TeX への保存は通常どおり実ファイルに反映されます。実行ファイルは約8MBですが、別途インストールされている WebView2 とその子プロセスを使います。

## 確認

```powershell
npm test
npm run test:tauri
node scripts/profile-memory.mjs --tauri src-tauri/target/release/transplate-native.exe --pages 20 --assert-bounds --output artifacts/tauri-memory.json
```

GUI試験では一時原稿を使い、日英の文の切替、反転しない添削、元の幅の保持、数式・マクロ・単位、PDF/SVG図、PDF選択、コメント保存、対応付け、差分と選択ファイルのコミット、プロジェクト切替、下書きの再読込を確認します。

全体メモリと応答の比較条件・結果は [性能計測](performance.md) に記載します。現状の計測では、Tauriへの変更だけで大幅に軽くなる結果は得られていません。配布版の基盤変更は、応答性能とデータ移行・更新を検証してから判断します。
