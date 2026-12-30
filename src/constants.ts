export const GALLERY_ICON_ID = "x-clipper-gallery-icon";
export const GALLERY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">
	<rect x="23" y="10" width="67" height="65" rx="8"/>
	<circle cx="43" cy="30" r="5" fill="currentColor" stroke="none"/>
	<path d="M24 62l16-15 12 11 18-20 19 19M10 28v53a9 9 0 0 0 9 9h54"/>
</svg>`;
export const X_ICON_ID = "x-clipper-logo";
export const X_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="currentColor"><path d="M58.17 43.09 79.7 18h-5.1L55.9 40.08 41.82 18H24l22.58 32.87L24 76.84h5.1l19.74-22.95L63.18 76.84H81L58.17 43.09ZM51.38 51.57l-2.29-3.27L31.34 21.5h7.83l14.69 21.01 2.29 3.27 19.09 27.31h-7.83L51.38 51.57Z"/></svg>`;

export const DEFAULT_NOTE_TEMPLATE = `# [title][if tags_inline]

[tags_inline][/if][if media]

[media][/if][if post_text]

[post_text][/if][if author_line]

[author_line][/if]

[original_line]

[saved_line]`;

const LEGACY_DEFAULT_NOTE_TEMPLATE = DEFAULT_NOTE_TEMPLATE
	.replace(/\[if (\w+)\]/g, "{{#if $1}}")
	.replace(/\[\/if\]/g, "{{/if}}")
	.replace(/\[(\w+)\]/g, "{{$1}}");
const PREVIOUS_DEFAULT_NOTE_TEMPLATE = LEGACY_DEFAULT_NOTE_TEMPLATE + `{{#if properties}}

## Properties

{{properties}}{{/if}}`;

export const DEFAULT_FRONTMATTER_TEMPLATE = `author: "[author_name]"
author_url: "[author_url]"
post_url: "[post_url]"
date_saved: "[date_saved]"
tags: "[tags]"`;
const LEGACY_DEFAULT_FRONTMATTER_TEMPLATE = DEFAULT_FRONTMATTER_TEMPLATE.replace(/\[(\w+)\]/g, "{{$1}}");

export interface TagHistoryEntry { manual: string[]; auto: string[]; all: string[]; }
export type SkippedMediaMode = "omit" | "links" | "remote";
export const GALLERY_SIZES = [12, 24, 48, 96];
export interface XClipperSettings {
	galleryAutoLoad: boolean;
	galleryInitialSize: number;
	galleryBatchSize: number;
	galleryRememberPosition: boolean;
	galleryHover: boolean;
	settingsVersion: number;
	postsFolder: string;
	copyPathToClipboard: boolean;
	openAfterSave: boolean;
	recentTagHistory: TagHistoryEntry[];
	lastManualTags: string[];
	downloadImages: boolean;
	downloadVideos: boolean;
	skippedMediaMode: SkippedMediaMode;
	templateMode: "default" | "custom";
	noteTemplate: string;
	frontmatterTemplate: string;
}
export const DEFAULT_SETTINGS: XClipperSettings = {
	galleryAutoLoad: true, galleryInitialSize: 24, galleryBatchSize: 24, galleryRememberPosition: true, galleryHover: true,
	settingsVersion: 1, postsFolder: "X_Posts", copyPathToClipboard: true, openAfterSave: false,
	recentTagHistory: [], lastManualTags: [], downloadImages: true, downloadVideos: true,
	skippedMediaMode: "links", templateMode: "default", noteTemplate: DEFAULT_NOTE_TEMPLATE,
	frontmatterTemplate: DEFAULT_FRONTMATTER_TEMPLATE,
};
export function record(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
export function stripControlCharacters(value: string): string {
	return [...value].filter((character) => character.charCodeAt(0) >= 0x20).join("");
}
export function normalizeFolder(value: string): string {
	const input = value.trim().replace(/\\/g, "/");
	if (input.startsWith("/")) throw new Error("Use a vault-relative folder, or leave it empty for the vault root.");
	const folder = input.replace(/\/+$/, "");
	if (!folder) return "";
	if (folder.split("/").some((part) => !part || part === "." || part === ".." || stripControlCharacters(part) !== part || /[<>:"|?*#[\]^]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
		throw new Error("Use a vault-relative folder without invalid characters or '..'.");
	}
	return folder;
}
export function normalizeTags(values: string[]): string[] {
	const unique = new Map<string, string>();
	for (const value of values) {
		const clean = value.replace(/^[#\uff03]/, "");
		if (clean && !unique.has(clean.toLowerCase())) unique.set(clean.toLowerCase(), clean);
	}
	return [...unique.values()];
}
export function isValidTag(tag: string): boolean {
	return /^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}_/\-\u200D]+$/u.test(tag) && /[^\p{N}]/u.test(tag) && !tag.startsWith("/") && !tag.endsWith("/") && !tag.includes("//");
}
export function parseManualTags(input: string): string[] {
	const tags = normalizeTags(input.trim().split(/\s+/).filter(Boolean));
	const invalid = tags.filter((tag) => !isValidTag(tag));
	if (invalid.length) throw new Error(`Invalid tag(s): ${invalid.join(", ")}`);
	return tags;
}
export function extractTags(text: string): string[] {
	return normalizeTags(text.match(/[#\uff03][\p{L}\p{N}\p{M}\p{Extended_Pictographic}_/\-\u200D]+/gu) || []).filter(isValidTag);
}
export function normalizeSettings(value: unknown): XClipperSettings {
	const raw = record(value);
	const history = Array.isArray(raw.recentTagHistory) ? raw.recentTagHistory.map((item) => {
		if (Array.isArray(item)) { const tags = strings(item); return { manual: [...tags], auto: [], all: [...tags] }; }
		const entry = record(item);
		return { manual: strings(entry.manual), auto: strings(entry.auto), all: strings(entry.all) };
	}) : [];
	let folder = DEFAULT_SETTINGS.postsFolder;
	try { if (typeof raw.postsFolder === "string") folder = normalizeFolder(raw.postsFolder); } catch { /* Keep the safe default. */ }
	const bool = (key: string, fallback: boolean): boolean => {
		const value = raw[key];
		return typeof value === "boolean" ? value : fallback;
	};
	const size = (value: unknown): number => typeof value === "number" && GALLERY_SIZES.includes(value) ? value : 24;
	const last = history[history.length - 1];
	return {
		...raw, settingsVersion: 1, postsFolder: folder,
		galleryAutoLoad: bool("galleryAutoLoad", true), galleryInitialSize: size(raw.galleryInitialSize), galleryBatchSize: size(raw.galleryBatchSize),
		galleryRememberPosition: bool("galleryRememberPosition", true), galleryHover: bool("galleryHover", true),
		copyPathToClipboard: bool("copyPathToClipboard", true), openAfterSave: bool("openAfterSave", false), recentTagHistory: history,
		lastManualTags: normalizeTags(Array.isArray(raw.lastManualTags) ? strings(raw.lastManualTags) : last?.manual || []).filter(isValidTag),
		downloadImages: bool("downloadImages", true), downloadVideos: bool("downloadVideos", true),
		skippedMediaMode: raw.skippedMediaMode === "omit" || raw.skippedMediaMode === "remote" ? raw.skippedMediaMode : "links",
		templateMode: raw.templateMode === "custom" ? "custom" : "default",
		noteTemplate: typeof raw.noteTemplate === "string" && ![LEGACY_DEFAULT_NOTE_TEMPLATE, PREVIOUS_DEFAULT_NOTE_TEMPLATE].includes(raw.noteTemplate) ? raw.noteTemplate : DEFAULT_NOTE_TEMPLATE,
		frontmatterTemplate: typeof raw.frontmatterTemplate === "string" && raw.frontmatterTemplate !== LEGACY_DEFAULT_FRONTMATTER_TEMPLATE ? raw.frontmatterTemplate : DEFAULT_FRONTMATTER_TEMPLATE,
	};
}
