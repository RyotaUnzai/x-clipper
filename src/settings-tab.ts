import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type XClipperPlugin from "./main";
import { GALLERY_SIZES, normalizeFolder } from "./constants";
import { errorMessage } from "./types";

export class XClipperSettingTab extends PluginSettingTab {
	constructor(app: App, public plugin: XClipperPlugin) { super(app, plugin); }

	private async persist(): Promise<void> {
		try { await this.plugin.saveSettings(); }
		catch (error) { new Notice(`Could not save settings: ${errorMessage(error)}`); }
	}

	// The definitions contain only data and deferred render callbacks. Building
	// the search index must not create controls, save settings or open windows.
	private definitions(): { name: string; desc?: string; render: (setting: Setting) => void }[] {
		return [
			{
				name: "Posts folder", desc: "Vault-relative folder. Leave empty to save in the vault root.",
				render: (setting) => {
					let folder = this.plugin.settings.postsFolder;
					setting.addText((text) => {
						text.setValue(folder).setPlaceholder("X_Posts").onChange((value) => { folder = value; });
						text.inputEl.addEventListener("blur", () => {
							try {
								folder = normalizeFolder(folder);
								if (folder !== this.plugin.settings.postsFolder) {
									this.plugin.settings.postsFolder = folder;
									this.plugin.updateGallerySettings();
									void this.persist();
								}
							} catch (error) { new Notice(errorMessage(error)); folder = this.plugin.settings.postsFolder; }
							text.setValue(folder);
						});
					});
				},
			},
			...([["copyPathToClipboard", "Copy note link to clipboard"], ["openAfterSave", "Open saved note after saving"], ["downloadImages", "Download images"], ["downloadVideos", "Download videos"]] as const).map(([key, name]) => ({
				name,
				render: (setting: Setting): void => {
					setting.addToggle((toggle) => toggle.setValue(this.plugin.settings[key]).onChange(async (value) => {
						this.plugin.settings[key] = value;
						await this.persist();
					}));
				},
			})),
			{
				name: "Media when downloading is disabled", desc: "Links avoid automatic media requests. Remote mode embeds images; videos remain links. Remote URLs may stop working. Synced settings can affect other devices.",
				render: (setting) => {
					setting.addDropdown((dropdown) => dropdown
						.addOption("links", "Keep URL links").addOption("omit", "Omit media").addOption("remote", "Remote images / video links")
						.setValue(this.plugin.settings.skippedMediaMode).onChange(async (value) => {
							if (value !== "omit" && value !== "links" && value !== "remote") return;
							this.plugin.settings.skippedMediaMode = value;
							await this.persist();
						}));
				},
			},
			...([
				["galleryAutoLoad", "Gallery infinite scroll", "Load more results near the bottom. Turn off to use the Load more button."],
				["galleryRememberPosition", "Remember gallery scroll position", "Remember browsing positions and restore the default gallery when reopened."],
				["galleryHover", "Gallery video hover previews", "Play muted previews when hovering over video thumbnails."],
			] as const).map(([key, name, desc]) => ({
				name, desc,
				render: (setting: Setting): void => {
					setting.addToggle(toggle => toggle.setValue(this.plugin.settings[key]).onChange(async value => {
						this.plugin.settings[key] = value;
						this.plugin.updateGallerySettings();
						await this.persist();
					}));
				},
			})),
			...([["galleryInitialSize", "Gallery initial items"], ["galleryBatchSize", "Gallery items per load"]] as const).map(([key, name]) => ({
				name,
				render: (setting: Setting): void => {
					setting.addDropdown(dropdown => {
						for (const size of GALLERY_SIZES) dropdown.addOption(String(size), String(size));
						dropdown.setValue(String(this.plugin.settings[key])).onChange(async value => {
							if (!GALLERY_SIZES.includes(Number(value))) return;
							this.plugin.settings[key] = Number(value);
							this.plugin.updateGallerySettings();
							await this.persist();
						});
					});
				},
			})),
			{
				name: "Note template", desc: "Open the two-pane editor to edit Markdown and YAML with a live preview. Desktop opens a separate window; mobile uses a full-size dialog. Frontmatter remains at the top of the note.",
				render: (setting) => {
					setting.addButton((button) => button.setButtonText("Open template editor").setCta().onClick(() => this.plugin.openTemplateEditor()));
				},
			},
		];
	}

	getSettingDefinitions(): SettingDefinitionItem[] { return this.definitions(); }

	// Obsidian < 1.13.0 uses display(); newer versions render the definitions.
	display(): void {
		this.containerEl.empty();
		for (const definition of this.definitions()) {
			const setting = new Setting(this.containerEl).setName(definition.name);
			if (definition.desc) setting.setDesc(definition.desc);
			definition.render(setting);
		}
	}
}
