import { loadGalleryState, saveGalleryState } from "./gallery-storage";
import { Component, ItemView, Notice, SearchComponent, TFile, TFolder } from "obsidian";
import type { TAbstractFile, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, GALLERY_ICON_ID, record } from "./constants";
import { addGallerySplit } from "./gallery-split";
import { GalleryReplaceModal } from "./gallery-replace";
import { GalleryFeed } from "./gallery-feed";
import type { GalleryOptions } from "./gallery-feed";
import { GalleryWindow } from "./gallery-window";
import type { GalleryAnchor } from "./gallery-masonry";
import { galleryKind, readGallery } from "./gallery-source";
import type { GalleryMedia, GalleryPost } from "./gallery-source";
import { GallerySearch, galleryTags } from "./gallery-search";
import type { GalleryQuery } from "./gallery-search";

export const GALLERY_VIEW = "x-clipper-gallery";
const POSITION_KEY = "x-clipper:gallery-scroll";
interface Position { top: number; loaded: number; anchor?: GalleryAnchor; }
const THUMBNAIL_TIME = 0.1;
const MODES = ["All posts", "Media", "Images", "Videos", "Text", "Missing"] as const;
type Row = { post: GalleryPost; attachment?: GalleryMedia };

function coverFor({ post, attachment }: Row): GalleryMedia | undefined {
	return attachment ?? post.media.find(item => item.file && item.kind === "image")
		?? post.media.find(item => item.file) ?? post.media[0];
}

function button(parent: HTMLElement, text: string, action: () => void, pressed?: boolean): HTMLButtonElement {
	const el = parent.createEl("button", { text, attr: { type: "button" } });
	if (pressed !== undefined) el.setAttribute("aria-pressed", String(pressed));
	el.addEventListener("click", action);
	return el;
}

function createCaption(card: HTMLElement, missingPath?: string) {
	const root = card.createSpan({ cls: "xc-gallery-caption" });
	const heading = root.createSpan({ cls: "xc-gallery-byline" });
	const author = heading.createEl("strong");
	const info = heading.createSpan({ cls: "xc-gallery-path" });
	const summary = root.createSpan({ cls: "xc-gallery-summary" });
	if (missingPath !== undefined) root.createSpan({ cls: "xc-gallery-path", text: "Missing attachment · " + missingPath });
	const keywords = root.createSpan({ cls: "xc-gallery-keywords" });
	return { root, author, info, summary, keywords };
}

type Caption = ReturnType<typeof createCaption>;

export class GalleryView extends ItemView {
	private readonly events = new Component();
	private readonly search: GallerySearch;
	private readonly query: GalleryQuery = { text: "", tags: [], match: "AND" };
	private catalog: ReturnType<typeof readGallery> = { posts: [], pending: 0, skipped: 0 };
	private tags: ReturnType<typeof galleryTags> = [];
	private tagList!: HTMLElement;
	private tagInput!: SearchComponent;
	private tagFilter = "";
	private grouped = false;
	private replaceModal?: GalleryReplaceModal;
	private replaceButton!: HTMLButtonElement;
	private readonly counters = new Map<string, HTMLElement>();
	private readonly tabs = new Map<string, HTMLButtonElement>();
	private readonly collapsed = new Set<string>();
	private hovering?: HTMLVideoElement;
	private dirty = true;
	private mode: typeof MODES[number] = "All posts";
	private player?: HTMLVideoElement;
	private stopHover?: () => void;
	private oldest = false;
	private layout: "Thumbnails" | "List" = "Thumbnails";
	private feed?: GalleryFeed;
	private positions = new Map<string, Position>();
	private currentKey = "";
	private timer?: number;
	private request?: AbortController;
	private closed = false;
	private controls!: HTMLElement;
	private status!: HTMLElement;
	private results!: HTMLElement;
	private input!: SearchComponent;
	private details!: HTMLElement;
	private shell!: HTMLElement;
	private virtual?: GalleryWindow;
	private selected?: Row;
	private selectedMedia?: GalleryMedia;
	private displayedQuery = "";
	private readonly cards = new Map<Row, HTMLButtonElement>();
	private rows: Row[] = [];
	private detailRequest?: AbortController;
	private readonly shutdown = (): void => this.disposeGallery();

	constructor(leaf: WorkspaceLeaf, private folder: string, private readonly signal: AbortSignal, private readonly options: GalleryOptions = DEFAULT_SETTINGS) {
		super(leaf);
		this.search = new GallerySearch(this.app);
	}

	getViewType(): string { return GALLERY_VIEW; }
	getDisplayText(): string { return "X Clipper gallery"; }
	getIcon(): string { return GALLERY_ICON_ID; }

	updateOptions(): void {
		if (!this.options.galleryHover) this.stopHover?.();
		if (!this.options.galleryRememberPosition) {
			this.positions.clear();
			saveGalleryState(this.app, POSITION_KEY, null);
		}
		this.feed?.watch();
	}

	setFolder(folder: string): void {
		if (folder === this.folder || this.closed) return;
		this.replaceModal?.close();
		this.folder = folder;
		this.search.clear();
		this.displayedQuery = "";
		this.currentKey = "";
		this.positions.clear();
		this.dirty = true;
		this.query.tags = [];
		if (this.controls) void this.refresh();
	}

	async onOpen(): Promise<void> {
		if (this.signal.aborted) return;
		if (this.options.galleryRememberPosition) {
			const stored = record(loadGalleryState(this.app, POSITION_KEY));
			if (stored.folder === this.folder && typeof stored.top === "number" && stored.top > 0 &&
				typeof stored.loaded === "number" && Number.isSafeInteger(stored.loaded) && stored.loaded > 0) {
				const { index, offset } = record(stored.anchor);
				const anchor = typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && index < stored.loaded &&
					typeof offset === "number" && Number.isFinite(offset) ? { index, offset } : undefined;
				this.positions.set("All posts:Thumbnails", { top: stored.top, loaded: stored.loaded, anchor });
			}
		}
		this.signal.addEventListener("abort", this.shutdown, { once: true });
		this.contentEl.classList.add("x-clipper-gallery");
		this.shell = this.contentEl.createDiv({ cls: "xc-gallery-shell" });
		const sidebar = this.shell.createEl("aside", { cls: "xc-gallery-sidebar", attr: { "aria-label": "Gallery tags" } });
		const header = sidebar.createDiv({ cls: "xc-gallery-bar" });
		header.createEl("strong", { text: "Tags" });
		button(header, "Done", () => this.shell.classList.remove("show-tags")).classList.add("xc-gallery-toggle");
		this.tagInput = new SearchComponent(sidebar.createDiv()).setPlaceholder("Find tags");
		this.tagInput.inputEl.setAttribute("aria-label", "Find tags");
		this.tagInput.onChange(value => { this.tagFilter = value; this.tagList.scrollTop = 0; this.drawTags(); });
		const tools = sidebar.createDiv({ cls: "xc-gallery-tag-tools" });
		const grouping = button(tools, "Group by prefix", () => {
			this.grouped = !this.grouped;
			grouping.setAttribute("aria-pressed", String(this.grouped));
			this.drawTags();
		}, false);
		grouping.classList.add("xc-gallery-group");
		this.replaceButton = button(tools, "Replace tag", () => {
			this.replaceModal = new GalleryReplaceModal(this.app, this.catalog.posts, this.tags.map(tag => tag.name), this.query.tags[0] ?? "", (from, to, complete) => {
				if (this.closed) return;
				if (complete) this.query.tags = [...new Set(this.query.tags.map(tag => tag === from ? to : tag))];
				for (const post of this.catalog.posts) this.search.invalidate(post.note);
				this.dirty = true;
				this.schedule();
			}, () => { this.replaceModal = undefined; });
			this.replaceModal.open();
		});
		this.tagList = sidebar.createDiv({ cls: "xc-gallery-tags" });
		const main = this.shell.createDiv({ cls: "xc-gallery-main" });
		const toolbar = main.createDiv({ cls: "xc-gallery-toolbar" });
		toolbar.createEl("h2", { text: "Gallery" });
		this.input = new SearchComponent(toolbar.createDiv({ cls: "xc-gallery-search" })).setPlaceholder("Search posts, authors, files or #tags");
		this.input.inputEl.setAttribute("aria-label", "Search saved posts and media");
		this.input.onChange(text => { this.query.text = text; this.schedule(); });
		const sort = toolbar.createEl("select", { cls: "dropdown xc-gallery-sort", attr: { "aria-label": "Sort posts" } });
		sort.createEl("option", { text: "Newest first" });
		sort.createEl("option", { text: "Oldest first" });
		sort.addEventListener("change", () => { this.oldest = sort.selectedIndex === 1; void this.refresh(); });
		this.controls = main.createDiv({ cls: "xc-gallery-controls" });
		this.status = main.createDiv({ cls: "xc-gallery-status", attr: { role: "status" } });
		this.results = main.createDiv({ cls: "xc-gallery-results" });
		this.details = this.shell.createEl("aside", { cls: "xc-gallery-details", attr: { "aria-label": "Gallery details" } });
		addGallerySplit(this.app, this.shell, sidebar, "left");
		addGallerySplit(this.app, this.shell, this.details, "right");
		this.events.load();
		const { metadataCache, vault } = this.app;
		const changed = (file: TAbstractFile, oldPath?: string): void => {
			if (file instanceof TFile && file.extension.toLowerCase() === "md") {
				const parent = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
				if (parent(file.path) !== this.folder && (!oldPath || parent(oldPath) !== this.folder)) return;
				this.search.invalidate(file);
			} else if (file instanceof TFolder) {
				const contains = (path: string): boolean => this.folder === path || this.folder.startsWith(path + "/") ||
					this.catalog.posts.some(post => post.media.some(item => item.path.startsWith(path + "/")));
				if (!contains(file.path) && !(oldPath && contains(oldPath))) return;
			} else {
				const referenced = (path: string): boolean => {
					if (!galleryKind(path)) return false;
					return this.catalog.posts.some(post => post.media.some(item => item.file === file || item.path === path ||
						(!item.file && path.endsWith("/" + item.path))));
				};
				if (!referenced(file.path) && !(oldPath && referenced(oldPath))) return;
			}
			this.dirty = true;
			this.schedule();
		};
		this.events.registerEvent(metadataCache.on("changed", file => changed(file)));
		this.events.registerEvent(metadataCache.on("resolved", () => {
			if (this.catalog.pending) { this.dirty = true; this.schedule(); }
		}));
		this.events.registerEvent(vault.on("create", file => changed(file)));
		this.events.registerEvent(vault.on("delete", file => changed(file)));
		this.events.registerEvent(vault.on("rename", changed));
		await this.refresh();
	}

	private schedule(): void {
		if (this.closed) return;
		this.request?.abort();
		if (this.timer !== undefined) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => { this.timer = undefined; void this.refresh(false); }, 160);
	}

	private async refresh(updateControls = true): Promise<void> {
		if (this.closed) return;
		if (this.timer !== undefined) { window.clearTimeout(this.timer); this.timer = undefined; }
		this.request?.abort();
		this.request = new AbortController();
		const { signal } = this.request;
		this.status.setText("Searching…");
		try {
			const rebuild = this.dirty;
			if (rebuild) {
				this.catalog = readGallery(this.app, this.folder);
				this.tags = galleryTags(this.catalog.posts);
				updateControls = true;
				this.dirty = false;
			}
			if (updateControls) this.drawControls();
			const { matches, unreadable } = await this.search.run(this.catalog.posts, this.query, signal);
			if (signal.aborted) return;
			const rows: Row[] = [];
			const counts = { "All posts": matches.length, Text: 0, Images: 0, Videos: 0, Media: 0, Missing: 0 };
			for (const post of matches) {
				if (!post.media.length) counts.Text++;
				for (const item of post.media) {
					if (!item.file) counts.Missing++;
					else if (item.kind === "video") counts.Videos++;
					else counts.Images++;
				}
			}
			counts.Media = counts.Images + counts.Videos;
			for (const mode of MODES) this.counters.get(mode)?.setText(String(counts[mode]));
			if (this.oldest) matches.reverse();
			for (const post of matches) {
				if (this.mode === "All posts" || this.mode === "Text") {
					if (this.mode === "All posts" || !post.media.length) rows.push({ post });
				}
				else for (const attachment of post.media) {
					const mode = attachment.kind === "video" ? "Videos" : "Images";
					if (attachment.file ? this.mode === "Media" || this.mode === mode : this.mode === "Missing") rows.push({ post, attachment });
				}
			}
			const { pending, skipped } = this.catalog;
			const messages = [this.mode + " · " + rows.length, this.folder || "Vault root"];
			if (pending) messages.push(pending + " notes awaiting metadata");
			if (skipped + unreadable) messages.push((skipped + unreadable) + " notes could not be fully searched");
			this.status.setText(messages.join(" · "));
			this.drawResults(rows);
		} catch {
			if (!signal.aborted) { this.clearResults(); this.status.setText("Could not read the gallery. Check your posts folder."); }
		}
	}

	private drawControls(): void {
		this.controls.empty();
		const modes = this.controls.createDiv({ cls: "xc-gallery-bar xc-gallery-tabs", attr: { role: "tablist", "aria-label": "Post type" } });
		for (const [index, mode] of MODES.entries()) {
			const activate = (): void => {
				if (this.mode === mode) return;
				this.mode = mode;
				void this.refresh();
				this.tabs.get(mode)?.focus();
			};
			const tab = button(modes, mode, activate);
			this.tabs.set(mode, tab);
			tab.setAttribute("role", "tab");
			tab.setAttribute("aria-selected", String(this.mode === mode));
			tab.tabIndex = this.mode === mode ? 0 : -1;
			tab.addEventListener("keydown", event => {
				const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 :
					event.key === "Home" ? 0 : event.key === "End" ? MODES.length - 1 : undefined;
				if (next === undefined) return;
				event.preventDefault();
				this.tabs.get(MODES[(next + MODES.length) % MODES.length])?.click();
			});
			this.counters.set(mode, tab.createSpan({ cls: "xc-gallery-count", text: this.counters.get(mode)?.textContent ?? "" }));
		}
		const views = this.controls.createDiv({ cls: "xc-gallery-bar xc-gallery-views" });
		for (const layout of ["Thumbnails", "List"] as const) {
			const choice = button(views, layout, () => {
				if (layout === this.layout) return;
				this.layout = layout;
				this.drawControls();
				this.drawResults(this.rows);
			}, this.layout === layout);
			choice.classList.add(layout === "List" ? "xc-list-choice" : "xc-grid-choice");
		}
		const filters = this.controls.createDiv({ cls: "xc-gallery-bar" });
		button(filters, "Tags (" + this.tags.length + ")", () => {
			this.shell.classList.add("show-tags");
			this.tagInput.inputEl.focus();
		}).classList.add("xc-gallery-toggle");
		for (const rule of ["AND", "OR"] as const) {
			button(filters, rule, () => { this.query.match = rule; void this.refresh(); }, this.query.match === rule);
		}
		button(filters, "Clear all", () => {
			this.input.setValue("");
			this.tagInput.setValue("");
			this.tagFilter = "";
			this.mode = "All posts";
			this.query.text = "";
			this.query.tags = [];
			void this.refresh();
		});
		for (const tag of this.query.tags) {
			button(filters, "#" + tag + " ×", () => this.toggleTag(tag), true);
		}
		this.drawTags();
	}

	private toggleTag(tag: string): void {
		const selected = this.query.tags;
		this.query.tags = selected.includes(tag) ? selected.filter(t => t !== tag) : [...selected, tag];
		void this.refresh();
	}

	private drawTags(): void {
		this.replaceButton.disabled = !this.tags.length;
		const scroll = this.tagList.scrollTop;
		this.tagList.empty();
		const term = this.tagFilter.normalize("NFKC").trim().replace(/^#/, "").toLowerCase();
		const groups = new Map<string, HTMLElement>();
		let shown = 0;
		for (const { name, count } of this.tags) {
			if (!name.toLowerCase().includes(term)) continue;
			let container = this.tagList;
			if (this.grouped) {
				const prefix = name.includes("/") ? name.split("/")[0] : "";
				let group = groups.get(prefix);
				if (!group) {
					const section = this.tagList.createEl("details");
					section.open = !!term || !this.collapsed.has(prefix);
					section.addEventListener("toggle", () => {
						if (term || !section.isConnected) return;
						if (section.open) this.collapsed.delete(prefix);
						else this.collapsed.add(prefix);
					});
					section.createEl("summary", { text: prefix || "Other tags" });
					group = section.createDiv({ cls: "xc-gallery-chip-group" });
					groups.set(prefix, group);
				}
				container = group;
			}
			const item = button(container, "#" + name, () => this.toggleTag(name), this.query.tags.includes(name));
			item.classList.add("xc-gallery-chip");
			item.setAttribute("aria-label", "#" + name + ", " + count + (count === 1 ? " post" : " posts"));
			item.createSpan({ text: String(count), cls: "xc-gallery-count" });
			shown++;
		}
		if (!shown) this.tagList.createDiv({ text: "No tags found" });
		this.tagList.scrollTop = scroll;
	}

	private stopPlayer(): void {
		for (const video of Array.from(this.details.querySelectorAll<HTMLVideoElement>("button video"))) {
			if (this.hovering === video) this.stopHover?.();
			video.pause();
			video.removeAttribute("src");
			video.load();
		}
		if (!this.player) return;
		this.player.pause();
		this.player.removeAttribute("src");
		this.player.load();
		this.player = undefined;
	}

	private rememberPosition(): void {
		if (!this.currentKey || !this.feed || !this.options.galleryRememberPosition) return;
		this.positions.set(this.currentKey, { top: this.results.scrollTop, loaded: this.feed.loaded, anchor: this.virtual?.anchor() });
	}

	private clearResults(): void {
		this.feed?.dispose();
		this.feed = undefined;
		this.stopHover?.();
		this.stopPlayer();
		this.virtual?.dispose();
		this.virtual = undefined;
		this.detailRequest?.abort();
		this.cards.clear();
		this.details.empty();
		this.results.empty();
	}

	private drawResults(rows: Row[]): void {
		this.rememberPosition();
		const key = this.query.text.trim() || this.query.tags.length || this.oldest ? "" : this.mode + ":" + this.layout;
		const query = JSON.stringify([this.mode, this.layout, this.oldest, this.query]);
		const sameView = this.displayedQuery === query;
		this.displayedQuery = query;
		const position = sameView && this.feed
			? { top: this.results.scrollTop, loaded: this.feed.loaded, anchor: this.virtual?.anchor() }
			: this.positions.get(key);
		const keepSelection = rows === this.rows || sameView;
		this.currentKey = key;
		this.clearResults();
		this.rows = rows;
		this.results.scrollTop = 0;
		if (!rows.length) {
			this.selected = undefined;
			this.selectedMedia = undefined;
			this.shell.classList.remove("show-details");
			this.details.createDiv({ cls: "xc-gallery-status", text: "No selection" });
			this.results.createDiv({ text: this.catalog.posts.length ? "No matches in this view." : "No saved posts found in this folder." });
			return;
		}
		const tiled = this.layout === "Thumbnails";
		const grid = this.results.createDiv({ cls: tiled ? "xc-gallery-grid" : "xc-gallery-list" });
		// Only reuse plain text nodes within this result set. Media and click handlers stay row-specific.
		const captions: Caption[] = [];
		const virtual = new GalleryWindow(grid, this.results, tiled, index => this.createCard(grid, tiled, rows[index], captions), position);
		this.virtual = virtual;
		this.feed = new GalleryFeed(this.results, rows.length, this.options, (_, end) => virtual.extend(end));
		const retained = rows.find(row => row.post.note === this.selected?.post.note && row.attachment?.path === this.selected.attachment?.path);
		const needed = keepSelection && retained ? rows.indexOf(retained) + 1 : 0;
		this.feed.extend(Math.max(needed, position?.top ? position.loaded : 0));
		const selected = retained && (keepSelection || this.cards.has(retained)) ? retained : undefined;
		if (!selected) this.shell.classList.remove("show-details");
		const attachment = selected?.post.media.find(item => item.path === this.selectedMedia?.path ||
			(item.file && item.file === this.selectedMedia?.file));
		this.select(selected ?? rows[0], false, attachment);
	}

	private createCard(grid: HTMLElement, tiled: boolean, row: Row, captions: Caption[]) {
		const { post, attachment } = row;
		const card = button(grid, "", () => this.select(row, true));
		this.cards.set(row, card);
		const cover = coverFor(row);
		let reusable: Caption | undefined;
		let request: AbortController | undefined;
		let media: HTMLImageElement | HTMLVideoElement | undefined;
		card.setAttribute("aria-pressed", String(this.selected === row));
		if (tiled) card.classList.add("xc-gallery-image");
		if (tiled && cover?.file) {
			media = this.preview(card, cover.file, true);
			if (post.media.length > 1) {
				const label = attachment ? (post.media.indexOf(attachment) + 1) + " / " + post.media.length : String(post.media.length);
				card.createSpan({ cls: "xc-gallery-badge", text: label });
			}
		} else {
			card.classList.add(tiled ? "xc-gallery-text" : "xc-gallery-item");
			if (cover?.file) media = this.preview(card, cover.file);
			const missing = !cover?.file && post.media.length > 0;
			const recycled = !tiled && !missing ? captions.pop() : undefined;
			const caption = recycled ?? createCaption(card, missing ? (attachment ?? post.media[0]).path : undefined);
			if (recycled) card.appendChild(caption.root);
			if (!tiled && !missing) reusable = caption;
			caption.author.setText(post.author);
			const kind = attachment ? (attachment.kind === "video" ? "Video" : "Image") : post.media.length ? "Media: " + post.media.length : "Text";
			caption.info.setText(new Date(post.saved).toLocaleDateString() + " · " + kind);
			const { summary } = caption;
			const cached = this.search.cachedSummary(post.note);
			if (cached !== undefined) summary.setText(cached || post.note.basename);
			else {
				summary.setText("");
				request = new AbortController();
				void this.showExcerpt(post.note, summary, request.signal);
			}
			caption.keywords.setText(post.tags.map(tag => "#" + tag).join(" "));
		}
		const video = media && "videoWidth" in media ? media : undefined;
		const source = video?.src;
		let suspended = false;
		const suspend = (): void => {
			if (!video || suspended) return;
			suspended = true;
			if (this.hovering === video) this.stopHover?.();
			video.pause();
			video.removeAttribute("src");
			video.load();
		};
		const resume = (): void => {
			if (!suspended || !source || !video) return;
			suspended = false;
			video.src = source;
		};
		return { element: card, media, suspend: video && suspend, resume: video && resume, release: () => {
			request?.abort();
			if (reusable && captions.length < 16) {
				reusable.root.remove();
				captions.push(reusable);
			}
			this.cards.delete(row);
			if (video) suspend();
			else media?.removeAttribute("src");
		} };
	}

	private enableHover(parent: HTMLElement, video: HTMLVideoElement, badge: HTMLElement): void {
		let cancel: (() => void) | undefined;
		parent.addEventListener("pointerenter", event => {
			if (!this.options.galleryHover || event.pointerType !== "mouse" || video.hidden || this.closed) return;
			this.stopHover?.();
			const win = parent.ownerDocument.defaultView;
			// Each play request owns its cleanup, even after a rapid leave and re-entry.
			const stop = (): void => {
				if (this.stopHover !== stop) return;
				this.stopHover = cancel = undefined;
				this.hovering = undefined;
				win?.removeEventListener("blur", stop);
				video.pause();
				if (video.readyState >= 1 && !video.error) video.currentTime = THUMBNAIL_TIME;
				badge.hidden = false;
			};
			this.stopHover = cancel = stop;
			this.hovering = video;
			win?.addEventListener("blur", stop);
			video.muted = true;
			video.loop = true;
			void video.play().then(() => {
				if (this.stopHover === stop) badge.hidden = true;
			}).catch(stop);
		});
		parent.addEventListener("pointerleave", () => cancel?.());
		parent.addEventListener("pointercancel", () => cancel?.());
		video.addEventListener("error", () => {
			cancel?.();
			video.hidden = true;
			badge.setText("Video");
		}, { once: true });
	}

	private preview(parent: HTMLElement, file: TFile, tile = false): HTMLImageElement | HTMLVideoElement {
		if (galleryKind(file.name) === "video") {
			const video = parent.createEl("video", { attr: { "aria-hidden": "true" } });
			video.muted = true;
			video.playsInline = true;
			video.preload = "metadata";
			const badge = parent.createSpan({ cls: "xc-gallery-play", text: "▶" });
			if (!parent.hasAttribute("aria-label")) parent.setAttribute("aria-label", "Video " + file.name);
			this.enableHover(parent, video, badge);
			video.src = this.app.vault.getResourcePath(file) + "#t=" + THUMBNAIL_TIME;
			return video;
		}
		// The grid starts at zero height. Load each new batch without waiting for viewport intersection.
		const img = parent.createEl("img", { attr: { alt: file.name, loading: tile ? "eager" : "lazy", decoding: "async" } });
		img.addEventListener("error", () => {
			img.hidden = true;
			parent.createSpan({ cls: "xc-gallery-error", text: "Preview unavailable" });
		}, { once: true });
		img.src = this.app.vault.getResourcePath(file);
		return img;
	}

	private select(row: Row, reveal: boolean, attachment = coverFor(row)): void {
		this.stopHover?.();
		this.selected = row;
		this.selectedMedia = attachment;
		for (const [entry, card] of this.cards) card.setAttribute("aria-pressed", String(entry === row));
		this.detailRequest?.abort();
		this.detailRequest = new AbortController();
		const { post } = row;
		this.stopPlayer();
		const details = this.details;
		details.empty();
		details.scrollTop = 0;
		const heading = details.createDiv({ cls: "xc-gallery-bar" });
		const back = button(heading, "Back to gallery", () => {
			this.shell.classList.remove("show-details");
			this.player?.pause();
			this.virtual?.reveal(this.rows.indexOf(row));
			this.cards.get(row)?.focus({ preventScroll: true });
		});
		back.classList.add("xc-gallery-back");
		heading.createEl("strong", { text: !attachment ? "Post details" : attachment.kind === "video" ? "Video details" : "Image details" });
		if (attachment) {
			heading.createSpan({ cls: "xc-gallery-status", text: (post.media.indexOf(attachment) + 1) + " / " + post.media.length });
			const file = attachment.file;
			if (file && attachment.kind === "video") {
				const player = details.createEl("video", { cls: "xc-gallery-player" });
				this.player = player;
				player.controls = true;
				player.playsInline = true;
				player.preload = "metadata";
				player.setAttribute("aria-label", file.name);
				player.addEventListener("error", () => {
					if (this.player === player) player.insertAdjacentText("afterend", "Playback unavailable on this device.");
				}, { once: true });
				player.src = this.app.vault.getResourcePath(file);
				button(details, "Open video", () => { player.pause(); void this.openFile(file); });
			} else if (file) {
				const open = button(details, "", () => { void this.openFile(file); });
				open.classList.add("xc-gallery-preview");
				open.setAttribute("aria-label", "Open attachment " + file.name);
				this.preview(open, file);
			} else details.createDiv({ cls: "xc-gallery-error", text: "Missing attachment" });
		}
		if (post.media.length > 1) {
			const strip = details.createDiv({ cls: "xc-gallery-strip" });
			for (const [index, sibling] of post.media.entries()) {
				const thumb = button(strip, "", () => {
					if (row.attachment && sibling.file) {
						const target = this.rows.findIndex(entry => entry.post === post && entry.attachment === sibling);
						if (target >= 0) {
							const next = this.rows[target];
							if (target >= (this.feed?.loaded ?? 0)) this.feed?.extend(target + 1);
							this.virtual?.reveal(target);
							this.select(next, true);
							this.cards.get(next)?.scrollIntoView({ block: "nearest" });
							return;
						}
					}
					this.select(row, true, sibling);
				}, attachment === sibling);
				thumb.setAttribute("aria-label", sibling.kind + " " + (index + 1));
				if (sibling.file) this.preview(thumb, sibling.file);
				else thumb.setText("Missing");
			}
		}
		details.createEl("h3", { text: post.author });
		const excerpt = details.createDiv({ cls: "xc-gallery-excerpt" });
		void this.showExcerpt(post.note, excerpt, this.detailRequest.signal, true);
		const labels = details.createDiv({ cls: "xc-gallery-bar xc-gallery-labels" });
		for (const tag of post.tags) labels.createSpan({ text: "#" + tag });
		const meta = details.createEl("dl", { cls: "xc-gallery-meta" });
		const field = (name: string, value: string): void => {
			meta.createEl("dt", { text: name });
			meta.createEl("dd", { text: value });
		};
		field("Saved", new Date(post.saved).toLocaleString());
		field("Note", post.note.path);
		if (attachment) field("File", attachment.path);
		field("Post ID", post.id);
		const actions = details.createDiv({ cls: "xc-gallery-bar" });
		button(actions, "Open note", () => { void this.openFile(post.note); });
		actions.createEl("a", { text: "View on X", href: post.url, attr: { target: "_blank", rel: "noopener noreferrer" } });
		if (reveal) {
			this.shell.classList.remove("show-tags");
			this.shell.classList.add("show-details");
			if (back.offsetWidth) back.focus({ preventScroll: true });
		}
	}

	private async showExcerpt(note: TFile, target: HTMLElement, signal: AbortSignal, full = false): Promise<void> {
		try {
			const text = await this.search.body(note, signal);
			if (signal.aborted) return;
			const excerpt = text.split(/\r?\n/).filter(line => !/^(?:# Post by |\*\*(?:Author|Original Tweet|Saved):\*\*|#[^\s]+(?:\s+#[^\s]+)*$)/.test(line)).join("\n").trim();
			if (full) target.setText(excerpt);
			else target.setText(this.search.summarize(note, text, excerpt) || note.basename);
		} catch { if (!signal.aborted) target.setText("Note preview unavailable."); }
	}

	private async openFile(file: TFile): Promise<void> {
		try {
			if (this.app.vault.getAbstractFileByPath(file.path) !== file) throw new Error("File unavailable");
			await this.app.workspace.getLeaf("tab").openFile(file);
		} catch { if (!this.closed) new Notice("Could not open this file."); }
	}

	private disposeGallery(): void {
		if (this.closed) return;
		this.closed = true;
		this.replaceModal?.close();
		this.signal.removeEventListener("abort", this.shutdown);
		this.request?.abort();
		if (this.timer !== undefined) window.clearTimeout(this.timer);
		this.rememberPosition();
		const position = this.positions.get("All posts:Thumbnails");
		if (position && this.options.galleryRememberPosition) {
			saveGalleryState(this.app, POSITION_KEY, { folder: this.folder, ...position });
		}
		this.events.unload();
		this.clearResults();
		this.rows = [];
		this.search.clear();
		this.contentEl.empty();
	}

	onClose(): Promise<void> {
		this.disposeGallery();
		return Promise.resolve();
	}
}
