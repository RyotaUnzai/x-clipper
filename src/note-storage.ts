import { TFile, TFolder, parseYaml } from "obsidian";
import type { App, Vault } from "obsidian";
import { record } from "./constants";
import { parsePostUrl } from "./post-source";
import type { PostData } from "./types";

export interface CreatedFile { file: TFile; path: string; mtime: number; size: number; }
export interface CreatedFolder { folder: TFolder; path: string; }

export async function findExisting(app: App, post: PostData, folder: string): Promise<TFile | undefined> {
	const directory = folder ? app.vault.getAbstractFileByPath(folder) : app.vault.getRoot();
	if (!(directory instanceof TFolder)) return undefined;
	const legacyClean = (value: string): string => value.replace(/[\r\n]+/g, " ").replace(/\p{Extended_Pictographic}[\uFE00-\uFE0F\u20E3]?(?:\u200D\p{Extended_Pictographic}[\uFE00-\uFE0F\u20E3]?)*/gu, "");
	const legacySafe = (value: string): string => value.replace(/[^a-zA-Z0-9\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF ]/g, "").replace(/\s+/g, " ").trim();
	const legacyName = `${legacySafe(legacyClean(post.authorName)) || "unknown"} - ${legacySafe(legacyClean(post.text).substring(0, 30)).substring(0, 20) || "post"}....md`;
	const idSuffix = new RegExp(`\\(${post.id}\\)(?: \\d+)?\\.md$`);
	for (const file of directory.children) {
		if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") continue;
		const metadata: unknown = app.metadataCache.getFileCache(file)?.frontmatter;
		let url = record(metadata).post_url;
		const matchesId = idSuffix.test(file.name);
		if (typeof url !== "string" && (matchesId || file.name === legacyName)) {
			const content = await app.vault.cachedRead(file);
			const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
			if (match) {
				try { url = record(parseYaml(match[1]) as unknown).post_url; }
				catch { /* Preserve malformed legacy notes. */ }
			}
		}
		if (typeof url === "string" ? parsePostUrl(url)?.statusId === post.id : matchesId) return file;
	}
	return undefined;
}

export async function savePostAsNote(vault: Vault, name: string, folder: string, content: string, signal: AbortSignal): Promise<TFile> {
	const encoder = new TextEncoder();
	const idStart = name.match(/ \(\d+\)\.md$/)?.index ?? name.length - 3;
	const prefix = [...name.slice(0, idStart)];
	for (let suffix = 0; suffix < 100; suffix++) {
		if (signal.aborted) throw new Error("Save cancelled.");
		const tail = name.slice(idStart, -3) + (suffix ? ` ${suffix}.md` : ".md");
		// Shorten only overlong filenames, preserving the post ID and collision suffix.
		while (prefix.length && encoder.encode(prefix.join("") + tail).length > 255) prefix.pop();
		const fileName = prefix.join("") + tail;
		const path = folder ? `${folder}/${fileName}` : fileName;
		if (vault.getAbstractFileByPath(path)) continue;
		try { return await vault.create(path, content); }
		catch (error) { if (!vault.getAbstractFileByPath(path)) throw error; }
	}
	throw new Error("Could not find an unused note filename");
}

export async function cleanup(app: App, files: CreatedFile[], folders: CreatedFolder[]): Promise<number> {
	let failures = 0;
	for (const { file, path, mtime, size } of files) {
		try {
			// Obsidian keeps the same TFile object when a user moves or edits it.
			if (file.path !== path || file.stat.mtime !== mtime || file.stat.size !== size) continue;
			if (app.vault.getAbstractFileByPath(path) !== file) continue;
			const referenced = Object.values(app.metadataCache.resolvedLinks || {}).some((targets) => Object.prototype.hasOwnProperty.call(targets, path));
			if (!referenced) await app.fileManager.trashFile(file);
		} catch { failures++; }
	}
	for (const { folder, path } of [...folders].reverse()) {
		try {
			if (folder.path === path && folder.children.length === 0 && app.vault.getAbstractFileByPath(path) === folder) await app.fileManager.trashFile(folder);
		} catch { failures++; }
	}
	return failures;
}
