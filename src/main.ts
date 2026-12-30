import { Plugin, Notice, TFile, TFolder, Platform, addIcon, requestUrl, removeIcon } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";
import { GALLERY_ICON_ID, GALLERY_ICON_SVG, X_ICON_ID, X_ICON_SVG, normalizeSettings, normalizeFolder, normalizeTags, parseManualTags, extractTags, isValidTag, stripControlCharacters } from "./constants";
import type { XClipperSettings } from "./constants";
import { XClipperSettingTab } from "./settings-tab";
import { ClipPostModal } from "./modal";
import { GALLERY_VIEW, GalleryView } from "./gallery-view";
import { parsePostUrl, fetchPostData } from "./post-source";
import { downloadMedia } from "./media";
import { compileTemplates, renderNote, previewData } from "./note-template";
import { errorMessage } from "./types";
import type { PostData } from "./types";
import { TEMPLATE_EDITOR_VIEW, TemplateEditorModal, TemplateEditorView } from "./template-editor";
import { registerMediaSizing } from "./media-size";
import { cleanup, findExisting, savePostAsNote } from "./note-storage";
import type { CreatedFile, CreatedFolder } from "./note-storage";

type TemplateSettings = Pick<XClipperSettings, "templateMode" | "noteTemplate" | "frontmatterTemplate">;

function checkActive(signal: AbortSignal): void {
	if (signal.aborted) throw new Error("X Clipper was disabled.");
}

export default class XClipperPlugin extends Plugin {
	settings = normalizeSettings(undefined);
	private settingsWrite: Promise<void> = Promise.resolve();
	private readonly inProgress = new Set<string>();
	private readonly pendingFolders: CreatedFolder[] = [];
	private templateModal?: TemplateEditorModal;
	private openingGallery = false;
	private lifecycle = new AbortController();
	private readonly clipModals = new Set<ClipPostModal>();
	private openingEditor = false;

	async onload(): Promise<void> {
		if (this.lifecycle.signal.aborted) this.lifecycle = new AbortController();
		const { signal } = this.lifecycle;
		await this.loadSettings();
		if (signal.aborted) return;
		registerMediaSizing(this);
		this.registerView(TEMPLATE_EDITOR_VIEW, (leaf) => new TemplateEditorView(leaf, this));
		addIcon(GALLERY_ICON_ID, GALLERY_ICON_SVG);
		this.register(() => removeIcon(GALLERY_ICON_ID));
		this.registerView(GALLERY_VIEW, leaf => new GalleryView(leaf, this.settings.postsFolder, signal, this.settings));
		addIcon(X_ICON_ID, X_ICON_SVG);
		this.register(() => removeIcon(X_ICON_ID));
		this.addRibbonIcon(X_ICON_ID, "Clip post", () => this.openClipPostModal());
		const openGallery = (): void => { void this.openGallery(); };
		this.addRibbonIcon(GALLERY_ICON_ID, "Open gallery", openGallery);
		this.addCommand({ id: "clip-post", name: "Clip post", callback: () => this.openClipPostModal() });
		this.addCommand({ id: "open-gallery", name: "Open gallery", callback: openGallery });
		this.addCommand({ id: "edit-note-template", name: "Edit note template", callback: () => { void this.openTemplateEditor(); } });
		this.addSettingTab(new XClipperSettingTab(this.app, this));
	}

	private async openGallery(): Promise<void> {
		const { signal } = this.lifecycle;
		if (this.openingGallery || signal.aborted) return;
		this.openingGallery = true;
		try {
			const workspace = this.app.workspace;
			const existing = workspace.getLeavesOfType(GALLERY_VIEW)[0];
			const leaf = existing ?? workspace.getLeaf("tab");
			if (!existing) await leaf.setViewState({ type: GALLERY_VIEW, active: true });
			if (!signal.aborted) await workspace.revealLeaf(leaf);
		} catch {
			if (!signal.aborted) new Notice("Could not open the gallery.");
		} finally { this.openingGallery = false; }
	}

	updateGallerySettings(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(GALLERY_VIEW)) {
			if (leaf.view instanceof GalleryView) {
				leaf.view.setFolder(this.settings.postsFolder);
				leaf.view.updateOptions();
			}
		}
	}

	async openTemplateEditor(): Promise<void> {
		if (this.openingEditor) return;
		this.openingEditor = true;
		const { signal } = this.lifecycle;
		let leaf: WorkspaceLeaf | undefined;
		try {
			const existing = this.app.workspace.getLeavesOfType(TEMPLATE_EDITOR_VIEW)[0];
			if (existing) { await this.app.workspace.revealLeaf(existing); return; }
			if (Platform.isDesktopApp) {
				leaf = this.app.workspace.openPopoutLeaf({ size: { width: 1400, height: 950 } });
				await leaf.setViewState({ type: TEMPLATE_EDITOR_VIEW, active: true });
				if (!signal.aborted) await this.app.workspace.revealLeaf(leaf);
				return;
			}
		} catch {
			if (signal.aborted) return;
			leaf?.detach();
			new Notice("A separate window is unavailable; opening the template editor in a dialog.");
		} finally { this.openingEditor = false; }
		if (!this.templateModal) this.templateModal = new TemplateEditorModal(this.app, this);
		this.templateModal.open();
	}

	onunload(): void {
		this.lifecycle.abort();
		for (const modal of this.clipModals) modal.close();
		this.templateModal?.close();
		this.templateModal = undefined;
	}

	async loadSettings(): Promise<void> {
		const { signal } = this.lifecycle;
		const saved: unknown = await this.loadData();
		if (signal.aborted) return;
		this.settings = normalizeSettings(saved);
		if (JSON.stringify(saved) !== JSON.stringify(this.settings)) {
			try { await this.saveSettings(); }
			catch { new Notice("Settings are available, but their migration could not be saved."); }
		}
	}

	async saveSettings(template?: TemplateSettings): Promise<void> {
		const { signal } = this.lifecycle;
		const snapshot: XClipperSettings = JSON.parse(JSON.stringify(this.settings)) as XClipperSettings;
		const write = this.settingsWrite.catch(() => undefined).then(async () => {
			checkActive(signal);
			// Earlier template writes may have succeeded or failed since this snapshot.
			const { templateMode, noteTemplate, frontmatterTemplate } = template ?? this.settings;
			const fields = { templateMode, noteTemplate, frontmatterTemplate };
			await this.saveData({ ...snapshot, ...fields });
			if (template && !signal.aborted) Object.assign(this.settings, fields);
		});
		this.settingsWrite = write;
		await write;
	}

	getTopRecentTags(maxTags = 20): string[] {
		const counts = new Map<string, { tag: string; count: number }>();
		for (const entry of this.settings.recentTagHistory) {
			for (const tag of normalizeTags(entry.all).filter(isValidTag)) {
				const key = tag.toLowerCase();
				const current = counts.get(key);
				counts.set(key, { tag: current?.tag || tag, count: (current?.count || 0) + 1 });
			}
		}
		return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, maxTags).map((item) => item.tag);
	}

	async recordTagHistory(manual: string[], auto: string[]): Promise<void> {
		this.settings.lastManualTags = [...manual];
		if (manual.length || auto.length) this.settings.recentTagHistory.push({ manual: [...manual], auto: [...auto], all: normalizeTags([...manual, ...auto]) });
		await this.saveSettings();
	}

	openClipPostModal(): void {
		const { signal } = this.lifecycle;
		const modal = new ClipPostModal(this.app, async (url, open, tags) => {
			if (signal.aborted) return;
			try { await this.clipPost(url, open, tags); }
			catch (error) { if (!signal.aborted) throw error; }
		}, this.settings.openAfterSave, this.getTopRecentTags(), this.settings.lastManualTags, () => this.clipModals.delete(modal));
		this.clipModals.add(modal);
		modal.open();
	}

	async ensureFolderExists(path: string, created: CreatedFolder[], signal = this.lifecycle.signal): Promise<void> {
		const folder = normalizeFolder(path);
		if (!folder) return;
		let current = "";
		for (const part of folder.split("/")) {
			checkActive(signal);
			current = current ? `${current}/${part}` : part;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (existing) {
				if (!(existing instanceof TFolder)) throw new Error(`A file already occupies the folder path: ${current}`);
				continue;
			}
			try { created.push({ folder: await this.app.vault.createFolder(current), path: current }); }
			catch (error) { if (!(this.app.vault.getAbstractFileByPath(current) instanceof TFolder)) throw error; }
		}
	}

	private fileName(post: PostData): string {
		const clean = (value: string, limit: number): string => [...stripControlCharacters(value).replace(/[/\\:*?"<>|#[\]^]/g, "").replace(/\s+/g, " ").trim()].slice(0, limit).join("").replace(/[. ]+$/, "");
		return `${clean(post.authorName, 60) || "Unknown"} - ${clean(post.text, 20) || "post"} (${post.id}).md`;
	}

	private async afterSave(file: TFile, settings: XClipperSettings, shouldOpen: boolean, signal: AbortSignal): Promise<void> {
		if (!signal.aborted && settings.copyPathToClipboard) {
			try { await navigator.clipboard.writeText(`[[${file.path.slice(0, -3)}]]`); }
			catch { new Notice("Note saved, but its link could not be copied to the clipboard."); }
		}
		if (!signal.aborted && shouldOpen) {
			try { await this.app.workspace.getLeaf().openFile(file); }
			catch { new Notice("Note saved, but it could not be opened."); }
		}
	}

	async clipPost(url: string, shouldOpen: boolean, tags: string): Promise<void> {
		const { signal } = this.lifecycle;
		checkActive(signal);
		const reference = parsePostUrl(url);
		if (!reference) throw new Error("Enter a valid X/Twitter post URL.");
		const manualTags = parseManualTags(tags);
		if (this.inProgress.has(reference.statusId)) throw new Error("This post is already being saved.");
		this.inProgress.add(reference.statusId);
		let createdFiles: CreatedFile[] = [];
		let committed = false;
		try {
			let settings: XClipperSettings = { ...this.settings, postsFolder: normalizeFolder(this.settings.postsFolder) };
			let compiled;
			try {
				compiled = compileTemplates(settings);
				renderNote(previewData(settings), settings, compiled);
			} catch (error) {
				new Notice(`Invalid saved template; using the default for this clip. ${errorMessage(error)}`);
				settings = { ...settings, templateMode: "default" };
				compiled = compileTemplates(settings);
			}
			new Notice("Fetching post data...");
			const post = await fetchPostData(reference, (apiUrl) => requestUrl({ url: apiUrl, method: "GET", throw: false }), undefined, signal);
			checkActive(signal);
			const existing = await findExisting(this.app, post, settings.postsFolder);
			checkActive(signal);
			if (existing) {
				new Notice("This post is already saved. The existing note was kept unchanged.");
				await this.afterSave(existing, settings, shouldOpen, signal);
				return;
			}
			await this.ensureFolderExists(settings.postsFolder, this.pendingFolders, signal);
			const batch = await downloadMedia(post, settings, this.app.vault, (path) => this.ensureFolderExists(path, this.pendingFolders, signal), undefined, signal);
			createdFiles = batch.createdFiles;
			checkActive(signal);
			if (createdFiles.some(({ file, path }) => file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file)) {
				throw new Error("An attachment changed while saving. Please try again.");
			}
			const autoTags = extractTags(post.text);
			const content = renderNote({ post, media: batch.items, manualTags, autoTags, savedAt: new Date() }, settings, compiled);
			const file = await savePostAsNote(this.app.vault, this.fileName(post), settings.postsFolder, content, signal);
			committed = true;
			if (signal.aborted) return;
			const count = (status: "downloaded" | "skipped" | "failed"): number => batch.items.filter((item) => item.status === status).length;
			new Notice(`Post saved. Media: ${count("downloaded")} downloaded, ${count("skipped")} skipped, ${count("failed")} failed.`);
			const errors = batch.items.filter((item) => item.status === "failed").map((item) => `${item.kind} ${item.index}: ${item.error}`);
			if (errors.length) new Notice(`Some media could not be saved. ${errors.join("; ")}`);
			try { await this.recordTagHistory(manualTags, autoTags); }
			catch { new Notice("Note saved, but tag history could not be saved."); }
			await this.afterSave(file, settings, shouldOpen, signal);
		} finally {
			let failures = 0;
			try {
				if (!committed) failures = await cleanup(this.app, createdFiles, []);
			} finally { this.inProgress.delete(reference.statusId); }
			// A different clip may still need an empty folder while waiting for media.
			if (!this.inProgress.size) failures += await cleanup(this.app, [], this.pendingFolders.splice(0));
			if (failures) new Notice("Some newly created attachments or empty folders could not be cleaned up.");
		}
	}
}
