# X Clipper

Save X (Twitter) posts as Obsidian notes, with optional local images and videos.

[日本語](README.ja.md) · [What’s new in 1.5.0](CHANGELOG.md)

![Clip post dialog with URL and tag fields](./assets/clip_post_dialog.png)

Paste a post URL using the ribbon's X icon or the **Clip post** command. Add space-separated tags, choose whether to open the note, then select **Clip post**. A failed save keeps the dialog's input. Closing the dialog does not cancel an active save.

The plugin checks for duplicates directly inside the selected posts folder after fetching the post. It compares the post ID in the `post_url` property or, if unavailable, the ID in a generated filename. It preserves existing notes and skips downloading their media again, including previously failed downloads. Moving a note outside that folder or removing both identifiers can lead to another copy. Existing notes and attachments are never bulk-renamed or migrated.

## Gallery and search

Click the **Open gallery** image icon on the ribbon or run **X Clipper: Open gallery** from the command palette. This opens a dedicated tab or returns to it if already open. The gallery lists clips directly inside **Posts folder**. If the folder setting is empty, only notes at the vault root are included. It recognizes a valid X or Twitter `post_url` (including the legacy `tweet_url` field) or a generated note name containing the post ID. A renamed note without that property may no longer be recognized.

### Browse posts and media

- **All posts** opens by default with one card per note. For mixed posts, local images (including animated GIFs) take priority as the cover. Animations stored as MP4 appear as videos. **Text** shows notes with no local image or video references. Switch between **Thumbnails** and **List** (up to five lines of text) without losing the active filters.
- The underlined tabs reflect the current search and tag filters. All posts and Text count posts. Media, Images, Videos and Missing count attachments.
- **Media** shows local image and video embeds together with files listed in `image_paths` and `video_paths`. Each file appears once per note. Choose **Images** or **Videos** to filter the grid.
- **Missing** lists unresolved local image and video references. Remote embeds and unreferenced attachments are excluded.
- Hover over a video thumbnail for a muted loop. Move the pointer away to return to the initial frame. Select a video marked ▶ and press Play in the details pane. MP4, WebM and MOV playback depends on device and codec support. **Open video** opens the file in a separate tab.
- Select an image to see a preview, author, post text, tags and save date on the right. Use the thumbnails below the preview to switch images from the same post. Click the large preview to open the image file in a separate tab. In panes up to 680px wide, details fill the pane. Select **Back to gallery** to return.
- Sort by save date (file creation time if unavailable). Use **Open note** or **View on X** to visit the source.
- Drag either divider or focus it and use the arrow keys. Widths are saved locally. Double-click a divider to reset it.

### Search by tag and text

- Tag chips in the left sidebar show each tag and its post count. **Find tags** filters the sidebar. **Group by prefix** groups nested tags such as `art/3d` under `art`. In narrow panes use **Tags** and **Done** to open and close the sidebar.
- Select tags for exact matches or type a prefix such as `#hou`. **AND** requires every tag condition and **OR** requires any of them. Tags come from both properties and inline tags.
- Space-separated text terms must all match. Try `#Houdini particle` or `#UE5 lighting`. Search covers note text, author, note name, tags, post URL and media filename. A filename match selects only the matching files. Search ignores case and normalizes full-width characters.

### Replace tags in multiple notes

**Replace tag** includes posts hidden by the current filters. There is no bulk undo.

1. In **Edit**, choose the source and destination tags. Select **Tags property**, **Inline tags**, or both.
2. **New tag** displays the `#` prefix automatically. Focus the field to see up to ten frequently used gallery tags, excluding the source. Typing prioritizes prefix matches over other matches. Click a suggestion or use the arrow keys and Enter. You can also type a new tag or paste one including `#`.
3. Notes identified by a post URL start selected. Uncheck any you want to exclude. **Filename only** matches require individual selection, even when using **Select verified**.
4. In **Review**, check the file paths and locations to update. **Back** keeps your selection. Confirm with **Replace in …** and check the updated count and skipped notes in **Done**.

Matching ignores case and requires the whole tag. Replacing `#art` leaves `#art/3d` and `#artist` intact. The plugin skips unsupported formats, inconsistent tag boundaries, moved notes and notes changed after review. Closing the dialog during replacement leaves completed edits in place.

### Loading and scrolling

Both **Thumbnails** and **List** start with 24 results and append 24 more as you approach the bottom. The footer shows the loaded and total counts. Turn off **Gallery infinite scroll** to use **Load more** manually. **Gallery initial items** and **Gallery items per load** can each be set to 12, 24, 48, or 96.

The loaded count includes results outside the viewport. The gallery renders nearby cards on demand and releases distant video previews. The selected post stays open in the details pane as you scroll.

**Remember gallery scroll position** keeps separate positions for each tab and layout when browsing unfiltered results in newest-first order. Reopening the gallery restores the **All posts** thumbnail position. **Gallery video hover previews** controls muted playback on hover.

The gallery uses Obsidian's metadata cache while open. Recent edits can take a moment to appear. The gallery reads Markdown notes for visible excerpts and text searches from the vault. The gallery writes no index, makes no requests to X or the post APIs, and uses only local media previews. Following **View on X** opens the external site.

## Network and privacy

Clipping sends the account handle (or `i`) and post ID in an HTTPS GET request to FxTwitter (`api.fxtwitter.com`) to fetch public post data. If that fails, the plugin tries vxTwitter (`api.vxtwitter.com`). It drops the input URL's query and fragment. Neither an X login nor an API key is required. Private, deleted or unavailable posts may be inaccessible. Enabled media downloads request the supplied media paths and query strings on `twimg.com` or its subdomains. These services can see your IP address.

The plugin stores settings and tag history in its local `data.json`. It does not send vault contents, manual tags or templates to the post services. Paste reads the clipboard on request. By default, saving copies the note link to the clipboard. Disabling the plugin stops retries and subsequent save steps. A request or write already in progress may finish. A completed note is kept.

## Installation

Requires Obsidian **1.7.2 or later**. On Obsidian 1.13.0+, plugin settings appear in settings search. Earlier supported versions use the same settings through the legacy settings page.

Install [X Clipper](https://community.obsidian.md/plugins/x-clipper) from Community plugins and enable it. For manual installation, copy `main.js`, `manifest.json` and `styles.css` from the same [GitHub release](https://github.com/RyotaUnzai/x-clipper/releases) into `.obsidian/plugins/x-clipper/`.

For ZIP installation, extract `x-clipper1.5.0.zip` and place the inner `x-clipper` folder in your vault’s `.obsidian/plugins/` directory. To upgrade, replace the three installation files and keep your existing `data.json`. **Disable and re-enable X Clipper or restart Obsidian to load the updated code.**

## Settings

| Setting | Default | Behavior |
|---|---|---|
| Posts folder | X_Posts | Vault-relative folder; empty means the vault root. Saved when the field loses focus. |
| Copy note link to clipboard | On | Copies a link including the vault-relative path. Failure does not fail the saved note. |
| Open saved note after saving | Off | Also configurable for each clip. |
| Download images | On | Saves images under `{Posts folder}/attachments/`. |
| Download videos | On | Independently controls videos. |
| Media when downloading is disabled | Keep URL links | Choose links, omit, or remote images / video links. |
| Note template | Default | Open the dedicated two-pane editor to customize new notes with live preview. |

Disabling downloads prevents media requests, attachment writes and attachment-directory creation for that media type. The post-data API is still requested. Remote images load when the note is viewed and can use network traffic, memory and application caches. Videos in remote mode remain ordinary links. Remote URLs may stop working; they are not an offline archive. Linked media is requested only when followed. Existing downloaded files are not deleted when the setting changes. If your plugin settings sync between devices, these settings can apply to those devices too.

Downloaded media is fetched sequentially. Only HTTPS media on twimg.com hosts is accepted, and content types are validated. Failed media does not stop text-note saving; safe source URLs are retained as links labeled download failed. Only successfully saved files get local embeds. If note creation fails, newly created attachments and empty folders are cleaned up where safe using Obsidian's configured deletion preference; existing files are not removed. Cleanup failures are reported without falling back to permanent deletion.

## Templates

The default body is ordered **Title → Tags → Images / Videos → Post Content → Author → Original Tweet → Saved**. It does not append a Properties summary. Empty sections are omitted. A post does not have a dedicated title field here: the default title is Post by Author.

Properties remain YAML frontmatter at the start of the file, as required by Obsidian. Obsidian can still show its native Properties panel at the top; configure Properties in document in Obsidian if you want to hide it. The plugin does not change that global setting. The optional `[properties]` variable remains available for custom templates, but it is not included in the default. Existing saved notes are not rewritten.

Select **Open template editor** in the plugin settings, or use **X Clipper: Edit note template** from the command palette. On desktop it opens a separate Obsidian window, reusing an existing editor window if one is already open. Mobile, and desktop environments without popout support, use a large dialog. Narrow screens stack the panes vertically.

Edit the Markdown body and YAML on the left; the right updates automatically after a short pause. Switch between **Rendered note** and **Markdown source**. One sample note shows landscape and portrait placeholders shared by images and videos; there is no sample selector. Adjacent media placeholders appear side by side for comparison, reflecting the requested size and known aspect ratio. Raw HTML is displayed as text in the rendered preview; the source view shows exact generated Markdown. No preview note or attachment is written. Frontmatter can be inspected in the collapsible block above the rendered note.

Editing automatically creates a custom template. **Save template** applies valid changes and closes the editor after saving succeeds. Invalid drafts or save failures keep the editor open and retain the draft. The footer buttons are ordered Close, Reset draft to default, Save template. **Reset draft to default** changes only the draft, so select Save template to apply the reset. Closing the editor discards unsaved edits. Media settings and tag history are not changed. Saved invalid templates are preserved for correction and fall back to the default when clipping. Unmodified built-in templates from 1.1.0/1.1.1 are updated to bracket notation and the old Properties footer is removed; unrelated custom templates are preserved.

Markdown uses `[variable]` and `[if variable]...[/if]`. There are no nested conditions, else branches, loops, expressions or executable scripts. In Markdown, `\[title]` displays a literal `[title]`. Only listed bracket names are variables: unrelated labels, normal Markdown links and `[[wiki links]]` remain literal. Reference-link labels remain intact. Legacy `{{variable}}` and `{{#if variable}}...{{/if}}` are still supported, including in custom templates. Values are inserted once, so brackets or braces inside post data are not evaluated. Text values are escaped for Markdown, preserving line breaks. Invalid conditions and unknown legacy variables are errors. Optional empty values/lists are false in conditions; zero and false are retained in YAML.

For example, a compact custom body could be:

```markdown
# [title]

[tags_inline]

[media]

[post_text]

[original_line]
```

Keep YAML in the separate frontmatter editor, without `---` delimiters:

```yaml
author: "[author_name]"
author_url: "[author_url]"
post_url: "[post_url]"
date_saved: "[date_saved]"
tags: "[tags]"
category: research
reviewed: false
rating: 0
```

An entire placeholder preserves its type: `tags: "[tags]"` produces a YAML list, not a string. The template is parsed before data insertion, then serialized using Obsidian's YAML API. Quotes and line breaks in author names therefore cannot introduce YAML keys. For a string with a prefix/suffix, only scalar variables are allowed. An empty optional whole-value variable omits the property; a literal empty list stays an empty list. An empty YAML editor removes frontmatter. Removed default properties are not silently re-added.

Use plain property names and flat scalar values/lists. Quote literal dates. Nested objects, duplicate names, multiple YAML documents, anchors, aliases and explicit YAML tags are not supported. The tags property must contain valid Obsidian tags as a list. Frontmatter keys cannot contain template variables.

| Variables | Type / meaning |
|---|---|
| title, post_text | Generated title and post text. |
| post_id, post_url | Post ID as a string, canonical post URL. |
| author_name, author_screen_name, author_url | Author information. |
| tags, manual_tags, auto_tags | Lists without #; combined, typed, and extracted tags. |
| image_urls, video_urls | Validated HTTPS media URLs on twimg.com and its subdomains. |
| image_paths, video_paths | Vault-relative paths of successful downloads only. |
| image_count, video_count | Original media counts, including skipped files. |
| downloaded_media_count | Number of successfully saved media files. |
| date_saved, saved_display | ISO saving timestamp and localized Japanese display. Not the posting time. |
| tags_inline | Markdown tags with #. |
| media, images, videos | Media display respecting download results and skip settings. |
| image_links, video_links | Explicit safe URL links, even when skip mode is omit. |
| author_line, original_line, saved_line | Complete Markdown metadata lines. |
| properties | Static table of final frontmatter values. |

Data variables above are available in YAML. Markdown display variables are body-only. Use display variables instead of directly printing lists in Markdown. Templates never trigger downloads. If downloads are enabled while a custom template omits all media/path variables, disable downloads to avoid unused attachments; Save displays a reminder.

Tag suggestions reflect usage frequency, and the last manually selected tags are remembered, including an intentionally empty selection. Typed tags and suggestion buttons stay synchronized. Clear all clears both. Tags support Unicode, hyphens and nested paths such as art/rigging; numeric-only tags are invalid.

## Image and video display sizes

Set display sizes directly on a media placeholder in the Markdown body:

```markdown
[media landscape=640 portrait=x640]
```

Images and videos share the same sizing: landscape media uses a 640px width; portrait media uses a 640px height. The original mixed media order is preserved. Aspect ratio is preserved and narrow panes can reduce the rendered width. These are display sizes only: downloaded files are not resized or recompressed.

| Value | Meaning |
|---|---|
| `640` | Width of 640px, proportional height. |
| `x640` | Height of 640px, proportional width calculated from source dimensions. |
| `640x480` | Fit within a 640px by 480px box without stretching or cropping. |

`landscape`, `portrait`, `square` and `size` are supported. Square media uses `square`, then `landscape`, then `size` as fallbacks. If the API does not provide valid width and height, only `size` is used; its width can still be applied, but a height-only rule cannot be resolved. For example, `[media size=480 landscape=640 portrait=x640]` provides a width fallback. Dimensions must be integers between 1 and 10,000; do not add px or percent units. Options are space-separated and use no spaces around `=`. Invalid or duplicate options are rejected.

Existing `[images]`, `[videos]` and kind-specific overrides remain supported for custom templates. Use `[media]` with common options above to share sizes. To explicitly override them by media type:

```markdown
[media image_landscape=640 image_portrait=x640 video_landscape=800 video_portrait=x600]
```

The combined placeholder also accepts common options such as `size=480`, plus `image_size`, `video_size`, `image_square` and `video_square`. Kind-specific orientation rules override common orientation rules, which override generic size fallbacks. Options apply only to that placeholder, so `[images size=200]` elsewhere can use a different size. Legacy `{{images landscape=640 portrait=x640}}` notation also works.

Local files remain ordinary Obsidian embeds with a width suffix, for example `![[X_Posts/attachments/post_123_image_1.jpg|640]]`. Keep X Clipper enabled for the video-width correction in Reading view and Live Preview, including popout windows. Remote images can be sized; remote videos and failed-download URLs remain links. Skip/omit rules and download settings are unchanged, and plain `[media]` retains its previous behavior. Changes apply to newly generated notes; existing notes are not rewritten.

The editor uses one preview note with generic landscape and portrait cards. They show requested widths and known aspect ratios without loading media; the Markdown source view shows the generated embeds. The variable help contains copyable shared-sizing examples.

## Development

Development requires Node.js 20.19+, 22.13+, or 24+. Use `npm ci`, `npm test`, `npm run lint`, and `npm run build`. Tests run in memory with Obsidian API stand-ins. They do not access X, write notes, or change user settings. Production adds no new runtime dependencies. Lint runs the official `eslint-plugin-obsidianmd` recommended rules with type information and fails on warnings as well as errors. It is read-only; use `npm run lint:fix` explicitly for fixes. Build writes main.js and an unpacked Release directory; release.mjs does not create a ZIP.

Automated coverage includes gallery search, virtual scrolling, tag replacement, both API formats, template validation and YAML types, all download/skip combinations, note preservation, rollback through FileManager, settings migration, clipboard failures and tag UI state. Compatibility tests also cover settings-search indexing without side effects, shared legacy/declarative persistence, retained editor leaves, window-timer cleanup, Unicode tags and control characters. Native Obsidian behavior, the minimum supported app version, mobile memory limits and remote rendering still require device testing.

API references: [FxTwitter](https://github.com/FxEmbed/FxEmbed/wiki/Status-Fetch-API), [vxTwitter](https://github.com/dylanpdx/BetterTwitFix/blob/main/api.md).

For a GitHub release, attach the three installation files individually and use the exact version from `manifest.json` as the tag, without a leading `v`.

## License

[MIT](LICENSE)
