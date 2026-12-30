import { getAllTags, parseLinktext, TFile, TFolder } from "obsidian";
import type { App, CachedMetadata } from "obsidian";
import { normalizeFolder, normalizeTags, record } from "./constants";
import { parsePostUrl } from "./post-source";

export interface GalleryMedia {
	kind: "image" | "video";
	path: string;
	file: TFile | null;
}

export interface GalleryPost {
	note: TFile;
	id: string;
	inferred: boolean;
	url: string;
	author: string;
	saved: number;
	tags: string[];
	media: GalleryMedia[];
}

export function galleryKind(path: string): GalleryMedia["kind"] | undefined {
	if (/\.(?:mp4|webm|mov)$/i.test(path)) return "video";
	return /\.(?:jpe?g|png|gif|webp|avif|bmp)$/i.test(path) ? "image" : undefined;
}

function mediaForNote(app: App, note: TFile, cache: CachedMetadata, ...lists: unknown[]): GalleryMedia[] {
	const media = new Map<string, GalleryMedia>();
	function add(link: string, embed: boolean): void {
		if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link)) return;
		const path = embed ? parseLinktext(link.split("|", 1)[0]).path : link;
		const kind = galleryKind(path);
		if (!kind) return;
		// Template paths are literal vault paths. Only embeds use Obsidian's link resolution.
		let target = embed ? app.metadataCache.getFirstLinkpathDest(path, note.path) : app.vault.getAbstractFileByPath(path);
		// Older clips embed just the filename. Resolve it locally while the link index is warming up.
		if (!target && embed && !path.includes("/") && !path.includes("\\")) {
			const directory = note.path.slice(0, note.path.lastIndexOf("/") + 1);
			target = app.vault.getAbstractFileByPath(directory + "attachments/" + path);
		}
		const file = target instanceof TFile && galleryKind(target.name) === kind ? target : null;
		const key = file?.path ?? path;
		if (!media.has(key)) media.set(key, { kind, path: key, file });
	}
	for (const embed of cache.embeds ?? []) add(embed.link, true);
	for (const paths of lists) {
		for (const path of Array.isArray(paths) ? paths : [paths]) if (typeof path === "string") add(path, false);
	}
	return [...media.values()];
}

function readPost(app: App, note: TFile, cache: CachedMetadata): GalleryPost | undefined {
	const fm = record(cache.frontmatter);
	const source = (typeof fm.post_url === "string" ? parsePostUrl(fm.post_url) : null)
		?? (typeof fm.tweet_url === "string" ? parsePostUrl(fm.tweet_url) : null);
	const generated = note.name.match(/^(.+?) - .+ \((\d+)\)(?: \d+)?\.md$/i);
	const id = source?.statusId ?? generated?.[2];
	if (!id) return;
	const author = typeof fm.author === "string" && fm.author.trim() ? fm.author.trim() : source?.screenName || generated?.[1] || "Unknown";
	const date = typeof fm.date_saved === "string" ? Date.parse(fm.date_saved) : NaN;
	return {
		note, id, inferred: !source, author, url: "https://x.com/" + (source?.screenName || "i") + "/status/" + id,
		saved: Number.isFinite(date) ? date : note.stat.ctime,
		tags: normalizeTags((getAllTags(cache) ?? []).filter(tag => typeof tag === "string").map(tag => tag.normalize("NFKC"))),
		media: mediaForNote(app, note, cache, fm.image_paths, fm.video_paths),
	};
}

// Keep the same scope as duplicate detection, including when saving to the vault root.
export function readGallery(app: App, folder: string): { posts: GalleryPost[]; pending: number; skipped: number } {
	const path = normalizeFolder(folder);
	const directory = path ? app.vault.getAbstractFileByPath(path) : app.vault.getRoot();
	const posts: GalleryPost[] = [];
	let pending = 0, skipped = 0;
	if (directory instanceof TFolder) {
		for (const file of directory.children) {
			if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") continue;
			try {
				const cache = app.metadataCache.getFileCache(file);
				if (!cache) { pending++; continue; }
				const post = readPost(app, file, cache);
				if (post) posts.push(post);
			} catch { skipped++; }
		}
	}
	posts.sort((a, b) => b.saved - a.saved || a.note.path.localeCompare(b.note.path));
	return { posts, pending, skipped };
}
