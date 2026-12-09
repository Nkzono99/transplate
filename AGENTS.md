# Transplate

- Markdown の画像は、画像リンクではなく `![説明](画像のパス)` でプレビューを埋め込む。
- `npm run build` で型チェックと本番ビルド、`npm test` で原稿保存と Git のテストを実行する。
- GUI の主要操作を変更したら `npm run test:desktop` を実行する。実原稿ではなく一時コピーを使う。
- 添削は選択元の言語の TeX に `%>` で保存する。対訳の言語に付け替えない。
- 日英の自動対応は推定として表示する。対応 ID または利用者が確認した対応だけを確定として扱う。
- Git の commit は選択ファイルだけを含める。Pull は fast-forward のみ、Push は通常の push とする。
