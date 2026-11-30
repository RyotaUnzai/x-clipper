import { App, ButtonComponent, Component, DropdownComponent, ItemView, MarkdownRenderer, Modal, Notice, Setting, TextAreaComponent } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";
import type XClipperPlugin from "./main";
import { DEFAULT_FRONTMATTER_TEMPLATE, DEFAULT_NOTE_TEMPLATE } from "./constants";
import type { XClipperSettings } from "./constants";
import { compileTemplates, DATA_VARIABLES, DISPLAY_VARIABLES, escapeMarkdown, previewData, renderNote } from "./note-template";
import { errorMessage } from "./types";

export const TEMPLATE_EDITOR_VIEW = "x-clipper-template-editor";

// Preview the layout without requesting remote images or opening local embeds.
// The source tab still shows the exact output that would be saved.
export function preparePreviewMarkdown(markdown: string): string {
	return markdown
		.replace(/!\[\[([^\]\n]+)\]\]/g, (_match, path: string) => {
			const label = /\.(mp4|webm|mov)(?:[|#]|$)/i.test(path) ? "Video" : "Image";
			return `\n> **${label} preview**\n> ${escapeMarkdown(path)}\n`;
		})
		.replace(/!\[([^\]\n]*)\]\((?:<[^>\n]*>|[^)\n]*)\)/g, (_match, label: string) => `\n> **Remote image preview**\n> ${escapeMarkdown(label)}\n`)
		.replace(/\\*!\[/g, "\\!\\[")
		.replace(/</g, "&lt;");
}

export class TemplateEditor extends Component {
	private body: string;
	private yaml: string;
	private savedSignature: string;
	private sample = "media";
	private previewMode = "rendered";
	private sequence = 0;
	private closed = false;
	private saving = false;
	private valid = false;
	private timer?: ReturnType<typeof setTimeout>;
	private previewOwner?: Component;
	private bodyInput!: TextAreaComponent;
	private yamlInput!: TextAreaComponent;
	private saveButton!: ButtonComponent;
	private resetButton!: ButtonComponent;
	private feedback!: HTMLElement;
	private previewEl!: HTMLElement;
	private yamlPreview!: HTMLElement;

	constructor(private app: App, private plugin: XClipperPlugin, private container: HTMLElement, private closeEditor: () => void) {
		super();
		this.body = plugin.settings.templateMode === "default" ? DEFAULT_NOTE_TEMPLATE : plugin.settings.noteTemplate;
		this.yaml = plugin.settings.templateMode === "default" ? DEFAULT_FRONTMATTER_TEMPLATE : plugin.settings.frontmatterTemplate;
		this.savedSignature = this.signature();
	}

	private signature(): string { return JSON.stringify([this.body, this.yaml]); }
	private draft(): XClipperSettings {
		return {
			...this.plugin.settings,
			templateMode: this.body === DEFAULT_NOTE_TEMPLATE && this.yaml === DEFAULT_FRONTMATTER_TEMPLATE ? "default" : "custom",
			noteTemplate: this.body, frontmatterTemplate: this.yaml,
		};
	}
	private validate(settings = this.draft()): ReturnType<typeof compileTemplates> {
		const compiled = compileTemplates(settings);
		for (const sample of ["media", "text", "quotes"]) renderNote(previewData(settings, sample), settings, compiled);
		return compiled;
	}

	onload(): void {
		this.container.empty();
		this.container.classList.add("x-clipper-template-workspace");
		const header = this.container.createDiv({ cls: "x-clipper-template-header" });
		header.createEl("h2", { text: "Note template" });
		header.createEl("p", { text: "Edit on the left and preview on the right. Changes are saved only when you select Save template." });
		const columns = this.container.createDiv({ cls: "x-clipper-template-columns" });
		const editor = columns.createDiv({ cls: "x-clipper-template-pane x-clipper-template-inputs" });
		editor.createEl("h3", { text: "Template" });
		new Setting(editor).setName("Markdown body").setDesc("Use [name] and [if name]...[/if]. Editing automatically creates a custom template.").addTextArea((input) => {
			this.bodyInput = input;
			input.setValue(this.body).onChange((value) => { this.body = value; this.schedulePreview(); });
			input.inputEl.classList.add("x-clipper-template-editor", "x-clipper-template-body");
			input.inputEl.setAttribute("aria-label", "Markdown note template");
			input.inputEl.spellcheck = false;
		});
		new Setting(editor).setName("YAML frontmatter").setDesc('Without --- delimiters. Quote placeholders, e.g. tags: "[tags]". Empty removes frontmatter.').addTextArea((input) => {
			this.yamlInput = input;
			input.setValue(this.yaml).onChange((value) => { this.yaml = value; this.schedulePreview(); });
			input.inputEl.classList.add("x-clipper-template-editor", "x-clipper-template-yaml");
			input.inputEl.setAttribute("aria-label", "YAML frontmatter template");
			input.inputEl.spellcheck = false;
		});
		const help = editor.createEl("details", { cls: "x-clipper-template-help" });
		help.createEl("summary", { text: "Variables and syntax" });
		help.createEl("p", { text: "Data variables (Markdown and YAML): " + DATA_VARIABLES.join(", ") });
		help.createEl("p", { text: "Markdown display variables: " + DISPLAY_VARIABLES.join(", ") });
		help.createEl("p", { text: "Use [tags_inline] and [media]/[images]/[videos] to display lists. *_paths contain successful downloads only. [image_links]/[video_links] explicitly include URL links even with omit selected. A whole quoted YAML placeholder preserves its type. Use flat values/lists and plain keys; quote literal dates. Backslash before a bracket token keeps it literal. Only listed bracket names are variables; other labels, Markdown links and [[wiki links]] remain unchanged. Legacy {{name}} and {{#if name}}...{{/if}} also work. Nested conditions, else, scripts, YAML anchors and duplicate keys are not supported." });
		const preview = columns.createDiv({ cls: "x-clipper-template-pane x-clipper-template-output" });
		preview.createEl("h3", { text: "Live preview" });
		const toolbar = preview.createDiv({ cls: "x-clipper-template-preview-controls" });
		const sampleField = toolbar.createEl("label", { cls: "x-clipper-template-preview-field" });
		sampleField.createEl("span", { text: "Sample" });
		const sampleSelect = new DropdownComponent(sampleField).addOption("media", "Images and video").addOption("text", "Text only").addOption("quotes", "Quoted author / no tags").setValue(this.sample).onChange((value) => { this.sample = value; this.schedulePreview(); });
		sampleSelect.selectEl.setAttribute("aria-label", "Preview sample");
		const viewField = toolbar.createEl("label", { cls: "x-clipper-template-preview-field" });
		viewField.createEl("span", { text: "View" });
		const viewSelect = new DropdownComponent(viewField).addOption("rendered", "Rendered note").addOption("source", "Markdown source").setValue(this.previewMode).onChange((value) => { this.previewMode = value; this.schedulePreview(); });
		viewSelect.selectEl.setAttribute("aria-label", "Preview display mode");
		preview.createEl("p", { text: "Sample data only. Media is shown as placeholders; HTML is displayed as text. No note or attachment is created.", cls: "x-clipper-template-preview-hint" });
		this.yamlPreview = preview.createDiv({ cls: "x-clipper-template-yaml-preview" });
		this.previewEl = preview.createDiv({ cls: "x-clipper-template-rendered markdown-rendered" });
		const footer = this.container.createDiv({ cls: "x-clipper-template-footer" });
		this.feedback = footer.createEl("p", { cls: "x-clipper-template-feedback", attr: { role: "status", "aria-live": "polite" } });
		new Setting(footer).addButton((button) => button.setButtonText("Close").onClick(this.closeEditor))
			.addButton((button) => {
				this.resetButton = button;
				button.setButtonText("Reset draft to default").onClick(() => {
					if (this.saving) return;
					this.body = DEFAULT_NOTE_TEMPLATE;
					this.yaml = DEFAULT_FRONTMATTER_TEMPLATE;
					this.bodyInput.setValue(this.body);
					this.yamlInput.setValue(this.yaml);
					this.schedulePreview();
				});
			}).addButton((button) => {
				this.saveButton = button;
				button.setButtonText("Save template").setCta().onClick(() => this.save());
			});
		void this.refreshPreview();
	}

	private schedulePreview(): void {
		this.sequence++;
		if (this.timer) clearTimeout(this.timer);
		this.valid = false;
		this.saveButton.setDisabled(true);
		this.feedback.setText("Updating preview...");
		this.timer = setTimeout(() => { this.timer = undefined; void this.refreshPreview(); }, 150);
	}

	async refreshPreview(): Promise<void> {
		if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
		const sequence = ++this.sequence;
		if (this.closed) return;
		let owner: Component | undefined;
		try {
			const settings = this.draft();
			const compiled = this.validate(settings);
			const output = renderNote(previewData(settings, this.sample), settings, compiled);
			const match = output.match(/^---\n([\s\S]*?)\n---\n\n/);
			const content = match ? output.slice(match[0].length) : output;
			const stage = this.container.ownerDocument.createElement("div");
			if (this.previewMode === "source") {
				stage.createEl("pre", { text: output, cls: "x-clipper-template-source" });
			} else {
				owner = new Component();
				owner.load();
				await MarkdownRenderer.render(this.app, preparePreviewMarkdown(content), stage, `${settings.postsFolder ? settings.postsFolder + "/" : ""}__template_preview__.md`, owner);
			}
			if (sequence !== this.sequence || this.closed) { owner?.unload(); return; }
			this.previewOwner?.unload();
			this.previewOwner = owner;
			this.previewEl.replaceChildren(stage);
			this.yamlPreview.empty();
			if (match && this.previewMode === "rendered") {
				const details = this.yamlPreview.createEl("details");
				details.createEl("summary", { text: "Frontmatter (stored at the top of the note)" });
				details.createEl("pre", { text: match[1], cls: "x-clipper-template-source" });
			}
			this.valid = true;
			this.feedback.setText(this.signature() === this.savedSignature ? "Preview is up to date. No unsaved changes." : "Preview is up to date. Unsaved changes.");
		} catch (error) {
			owner?.unload();
			if (sequence !== this.sequence || this.closed) return;
			this.previewOwner?.unload();
			this.previewOwner = undefined;
			this.previewEl.empty();
			this.yamlPreview.empty();
			this.valid = false;
			this.feedback.setText(`Invalid template: ${errorMessage(error)}`);
		} finally {
			if (sequence === this.sequence && !this.closed) this.saveButton.setDisabled(!this.valid || this.saving);
		}
	}

	async save(): Promise<void> {
		if (this.saving || this.closed) return;
		const previous = { templateMode: this.plugin.settings.templateMode, noteTemplate: this.plugin.settings.noteTemplate, frontmatterTemplate: this.plugin.settings.frontmatterTemplate };
		try {
			const settings = this.draft();
			this.validate(settings);
			this.saving = true;
			this.saveButton.setDisabled(true);
			this.resetButton.setDisabled(true);
			this.bodyInput.setDisabled(true);
			this.yamlInput.setDisabled(true);
			this.plugin.settings.templateMode = settings.templateMode;
			this.plugin.settings.noteTemplate = settings.noteTemplate;
			this.plugin.settings.frontmatterTemplate = settings.frontmatterTemplate;
			await this.plugin.saveSettings();
			this.savedSignature = JSON.stringify([settings.noteTemplate, settings.frontmatterTemplate]);
			if (!this.closed) {
				const unusedMedia = (settings.downloadImages || settings.downloadVideos) && !/(?:\{\{\s*(?:media|images|videos|image_paths|video_paths)\s*\}\}|\[\s*(?:media|images|videos|image_paths|video_paths)\s*\])/.test(settings.noteTemplate + "\n" + settings.frontmatterTemplate);
				if (unusedMedia) new Notice("Template saved. Downloads are enabled but the template has no media/path variable. Disable downloads if attachments are unnecessary.");
				this.feedback.setText("Template saved.");
				try { this.closeEditor(); }
				catch (error) { new Notice(`Template saved, but the editor could not be closed: ${errorMessage(error)}`); }
			}
		} catch (error) {
			Object.assign(this.plugin.settings, previous);
			if (!this.closed) this.feedback.setText(`Template not saved: ${errorMessage(error)}`);
		} finally {
			this.saving = false;
			if (!this.closed) {
				this.saveButton.setDisabled(!this.valid);
				this.resetButton.setDisabled(false);
				this.bodyInput.setDisabled(false);
				this.yamlInput.setDisabled(false);
			}
		}
	}

	onunload(): void {
		this.closed = true;
		this.sequence++;
		if (this.timer) clearTimeout(this.timer);
		this.previewOwner?.unload();
		this.container.empty();
	}
}

export class TemplateEditorView extends ItemView {
	private editor?: TemplateEditor;
	constructor(leaf: WorkspaceLeaf, private plugin: XClipperPlugin) { super(leaf); }
	getViewType(): string { return TEMPLATE_EDITOR_VIEW; }
	getDisplayText(): string { return "X Clipper template"; }
	getIcon(): string { return "file-code"; }
	onOpen(): Promise<void> {
		this.editor = new TemplateEditor(this.app, this.plugin, this.contentEl, () => this.leaf.detach());
		this.editor.load();
		return Promise.resolve();
	}
	onClose(): Promise<void> { this.editor?.unload(); return Promise.resolve(); }
}

export class TemplateEditorModal extends Modal {
	private editor?: TemplateEditor;
	constructor(app: App, private plugin: XClipperPlugin) { super(app); this.setTitle("X Clipper template"); this.modalEl.classList.add("x-clipper-template-modal"); }
	onOpen(): void { this.editor = new TemplateEditor(this.app, this.plugin, this.contentEl, () => this.close()); this.editor.load(); }
	onClose(): void { this.editor?.unload(); }
}
