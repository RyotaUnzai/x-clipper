# Changelog

## 1.5.0

Changes since 1.2.2. This release combines the gallery, search and scrolling work developed across 1.3.0–1.5.0.

### English

- **Gallery** opens from the ribbon or the **X Clipper: Open gallery** command. Browse all posts, filter by media type, or find missing local attachments. Switch between masonry thumbnails and a text list. Resize the tag sidebar and the details pane independently.
- **Search** combines text with exact tag selections or typed tag prefixes. Group nested tags, choose AND or OR, and sort by save date. Changing tabs or sort order reuses the current search results. Editing a note invalidates cached text.
- **Media** includes local images, animated GIFs and video. Hover over a video thumbnail for a muted preview. Browse attachments from the same post in the details pane.
- **Scrolling** loads 24 items initially and 24 more near the bottom by default. Adjust both sizes, use manual loading, or turn off position restoration in settings. Virtual scrolling limits rendered cards and releases offscreen video previews.
- **Tag replacement** supports existing tag suggestions, individual note selection, property and inline tag scopes, and a review step. Filename-only matches require explicit selection. The plugin skips moved notes, stale tag boundaries and edits made after review.

**Before replacing tags**, check the file list. Hidden posts are eligible and there is no bulk undo. Upgrading does not automatically rewrite your notes. Keep your existing `data.json` and reload the plugin after replacing the installation files. The minimum Obsidian version remains 1.7.2.

[Installation and usage](README.md)

### 日本語

1.2.2からの変更点です。1.3.0〜1.5.0で開発したGallery、検索、スクロール機能をまとめました。

- **Gallery** をリボンの画像アイコンまたは **X Clipper: Open gallery** コマンドから開けます。全投稿からメディアの種類やリンク切れで絞り込み、サムネイル表示とリスト表示を切り替えられます。タグ欄と詳細パネルの幅は個別に調整できます。
- **検索** では、本文などの文字検索と、タグ選択による完全一致や入力による前方一致を組み合わせられます。階層タグのグループ化、AND・OR条件、保存日時順の並べ替えにも対応しました。タブや並び順の変更時は検索結果を再利用し、ノートの編集時は古い本文キャッシュを無効にします。
- **メディア** はローカルの画像・アニメーションGIF・動画に対応します。動画にマウスを乗せるとミュートでプレビューします。詳細パネルで同じ投稿の添付を切り替えられます。
- **スクロール** は初回24件、下端付近で24件ずつ自動追加する設定が標準です。件数の調整、手動読み込みへの切り替え、位置の記憶の無効化が可能です。仮想スクロールで描画するカード数を抑え、画面から離れた動画プレビューを解放します。
- **タグ一括置換** に既存タグ候補、ノートの個別選択、プロパティ・本文の範囲指定、確認画面を追加しました。ファイル名だけで判定したノートは個別選択が必要です。移動されたノート、タグの境界が一致しないノート、確認後に変更されたノートはスキップします。

**置換前に対象ファイルを確認してください。** 絞り込みで非表示の投稿も対象になり、一括で元に戻す機能はありません。アップデートによるノートの自動書き換えはありません。手動更新時は既存の `data.json` を残し、ファイルを上書きした後にプラグインを再読み込みしてください。最低対応バージョンは引き続きObsidian 1.7.2です。

[インストールと使い方](README.ja.md)
