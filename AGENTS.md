# Transplate

- デスクトップ基盤は Electron に一本化する。見た目と主要操作を維持して最適化する。
- iPad・ブラウザ版（`src/web`、`vite.web.config.ts`）は同じ画面と `electron/project.ts` を使い、ファイルは IndexedDB の作業コピー、Git は GitHub API に差し替える。デスクトップ専用の機能は `api.platform === 'web'` で隠し、タッチ用の UI は `is-touch` の中に閉じてデスクトップの見た目を変えない。

- Markdown の画像は、画像リンクではなく `![説明](画像のパス)` でプレビューを埋め込む。
- `npm run build` で型チェックと本番ビルド、`npm test` で原稿保存や選択ファイルのコミットなどを確認する。一時リポジトリへの Push・Pull は `npm run test:all` に含める。iPad・ブラウザ版を変えたら `npm run test:web` で、偽の GitHub を相手に開く・タッチ操作・オフラインのコメント・Sync を確認する。
- GUI の主要操作を変更したら `npm run test:desktop` で一時コピーを使って対訳切替と添削保存を確認する。リリース時や詳しい挙動の確認が必要なときは `npm run test:desktop:full` を使う。
- テストを追加するときは、既存の検証で拾えない回帰に絞る。回帰を検出できる最も軽い方法を選び、同じ検証の重複を避ける。
- 添削は選択元の言語の TeX に `%>` で保存する。対訳の言語に付け替えない。
- 日英の自動対応は推定として表示する。対応 ID または利用者が確認した対応だけを確定として扱う。
- Git の commit は選択ファイルだけを含める。Pull は fast-forward を優先し、履歴が分かれているときは利用者が選んだ `merge --no-ff` か `rebase` で取り込む。Sync では設定（既定で ON）に従い、選択を求めずに `rebase` する。競合したら中止して元に戻す。そのうえで利用者が選んだときだけ、リモートの原稿を優先して手元の `%>` コメントを同じ文の前に付け直す（本文も手元で変えたファイルは付け直さない。元のコミットは `refs/transplate/before-reapply` に残す）。Push は通常の push とし、Commit & Push と Push も先に取り込んでから push する。
