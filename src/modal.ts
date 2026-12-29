import { App, Modal, Setting, TextComponent, ButtonComponent, Notice } from "obsidian";
import type { ToggleComponent } from "obsidian";
import { normalizeTags, parseManualTags } from "./constants";
import { parsePostUrl } from "./post-source";
import { errorMessage } from "./types";

export class ClipPostModal extends Modal {
	private pasteRevision = 0;
	private dismissed = false;

	constructor(app: App, onSubmit: (url: string, shouldOpen: boolean, tags: string) => Promise<void>, openAfterSave = false, suggestedTags: string[] = [], lastUsedTags: string[] = [], private onDismiss?: () => void) {
		super(app);
		this.setTitle("Clip post");
		let url = "";
		let tags = normalizeTags(lastUsedTags).map((tag) => `#${tag}`).join(" ");
		let shouldOpen = openAfterSave;
		let busy = false;
		const buttons = new Map<string, HTMLButtonElement>();
		const syncButtons = (): void => {
			const selected = new Set(normalizeTags(tags.trim().split(/\s+/)).map((tag) => tag.toLowerCase()));
			for (const [tag, button] of buttons) {
				const active = selected.has(tag.toLowerCase());
				button.classList.toggle("x-post-saver-tag-btn-active", active);
				button.setAttribute("aria-pressed", String(active));
				button.disabled = busy;
			}
		};
		new Setting(this.contentEl).setName("Post URL").setDesc("Enter the URL of the post you want to save");
		const controls = this.contentEl.createDiv({ cls: "x-post-saver-controls-row" });
		const urlInput = new TextComponent(controls).setPlaceholder("https://x.com/username/status/...").onChange((value) => { this.pasteRevision++; url = value; });
		urlInput.inputEl.classList.add("x-post-saver-text");
		urlInput.inputEl.setAttribute("aria-label", "Post URL");
		urlInput.inputEl.setAttribute("inputmode", "url");
		const paste = new ButtonComponent(controls).setIcon("paste").setTooltip("Paste from clipboard").onClick(async () => {
			const revision = ++this.pasteRevision;
			try {
				const value = await navigator.clipboard.readText();
				if (revision !== this.pasteRevision) return;
				if (value.trim()) { url = value.trim(); urlInput.setValue(url); }
				else new Notice("Clipboard is empty");
			} catch { if (revision === this.pasteRevision) new Notice("Failed to read clipboard"); }
		});
		let tagInput: TextComponent;
		new Setting(this.contentEl).setName("Tags").setDesc("Space-separated tags, for example #tools #art/rigging").addText((input) => {
			tagInput = input;
			input.inputEl.setAttribute("aria-label", "Tags");
			input.setValue(tags).setPlaceholder("#tools #art/rigging").onChange((value) => { tags = value; syncButtons(); });
		});
		const candidates = normalizeTags([...lastUsedTags, ...suggestedTags]);
		if (candidates.length) {
			const container = this.contentEl.createDiv({ cls: "x-post-saver-tag-suggest" });
			container.createDiv({ text: "Recent tags:", cls: "x-post-saver-tag-suggest-label" });
			const row = container.createDiv({ cls: "x-post-saver-tag-buttons" });
			for (const tag of candidates) {
				const button = row.createEl("button", { text: `#${tag}`, cls: "x-post-saver-tag-btn", attr: { type: "button" } });
				buttons.set(tag, button);
				button.addEventListener("click", () => {
					if (busy) return;
					const current = normalizeTags(tags.trim().split(/\s+/).filter(Boolean));
					const selected = current.some((item) => item.toLowerCase() === tag.toLowerCase());
					tags = (selected ? current.filter((item) => item.toLowerCase() !== tag.toLowerCase()) : [...current, tag]).map((item) => `#${item}`).join(" ");
					tagInput.setValue(tags);
					syncButtons();
				});
			}
		}
		const clear = new ButtonComponent(this.contentEl).setButtonText("Clear all").onClick(() => {
			if (busy) return;
			tags = "";
			tagInput.setValue("");
			syncButtons();
		});
		let openToggle: ToggleComponent;
		new Setting(this.contentEl).setName("Open after saving").addToggle((toggle) => {
			openToggle = toggle.setValue(shouldOpen).onChange((value) => { shouldOpen = value; });
		});
		const setBusy = (value: boolean, button: ButtonComponent): void => {
			busy = value;
			button.setDisabled(value).setButtonText(value ? "Saving..." : "Clip post");
			urlInput.setDisabled(value);
			tagInput.setDisabled(value);
			openToggle.setDisabled(value);
			paste.setDisabled(value);
			clear.setDisabled(value);
			syncButtons();
		};
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText("Close").setTooltip("Closing the dialog does not cancel an active save.").onClick(() => this.close()))
			.addButton((button) => button.setButtonText("Clip post").setCta().onClick(async () => {
				if (busy) return;
				try {
					if (!parsePostUrl(url)) throw new Error("Enter a valid X/Twitter post URL.");
					parseManualTags(tags);
					this.pasteRevision++;
					setBusy(true, button);
					await onSubmit(url, shouldOpen, tags);
					if (!this.dismissed) this.close();
				} catch (error) { new Notice(`Could not save post: ${errorMessage(error)}`); }
				finally { if (!this.dismissed) setBusy(false, button); }
			}));
		syncButtons();
	}

	onClose(): void {
		this.dismissed = true;
		this.pasteRevision++;
		this.onDismiss?.();
		this.onDismiss = undefined;
	}
}
