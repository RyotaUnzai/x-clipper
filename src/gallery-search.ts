import { getFrontMatterInfo } from "obsidian";
import type { App, TFile } from "obsidian";
import type { GalleryPost } from "./gallery-source";

const MAX_CACHED_NOTES = 512;
const MAX_CACHED_CHARACTERS = 2_000_000;

export interface GalleryQuery {
	text: string;
	tags: string[];
	match: "AND" | "OR";
}

function fold(value: string): string {
	return value.normalize("NFKC").toLowerCase();
}

export function galleryTags(posts: GalleryPost[]): { name: string; count: number }[] {
	const counts = new Map<string, { name: string; count: number }>();
	for (const post of posts) for (const name of post.tags) {
		const key = fold(name);
		const entry = counts.get(key);
		if (entry) entry.count++;
		else counts.set(key, { name, count: 1 });
	}
	return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// Scope text to one open gallery. No binary reads or search data written to the vault.
export class GallerySearch {
	private readonly bodies = new Map<TFile, { text: string; summary?: string }>();
	private characters = 0;
	private generations = new WeakMap<TFile, number>();
	private last?: { posts: GalleryPost[]; key: string; matches: GalleryPost[] };
	private revision = 0;
	constructor(private readonly app: App) {}

	clear(): void {
		this.bodies.clear();
		this.characters = 0;
		this.generations = new WeakMap();
		this.last = undefined;
		this.revision++;
	}

	invalidate(note: TFile): void {
		this.generations.set(note, (this.generations.get(note) ?? 0) + 1);
		this.last = undefined;
		this.revision++;
		this.evict(note);
	}

	private evict(note: TFile): void {
		this.characters -= this.bodies.get(note)?.text.length ?? 0;
		this.bodies.delete(note);
	}

	private recent(note: TFile) {
		const cached = this.bodies.get(note);
		if (cached !== undefined) {
			this.bodies.delete(note);
			this.bodies.set(note, cached);
		}
		return cached;
	}

	cachedSummary(note: TFile): string | undefined {
		return this.recent(note)?.summary;
	}

	summarize(note: TFile, text: string, excerpt: string): string {
		const summary = excerpt.length > 320 ? excerpt.slice(0, 320) + "…" : excerpt;
		const entry = this.bodies.get(note);
		if (entry?.text === text) entry.summary = summary;
		return summary;
	}

	async body(note: TFile, signal: AbortSignal): Promise<string> {
		const cached = this.recent(note);
		if (cached) return cached.text;
		const generations = this.generations;
		const generation = generations.get(note);
		const source = await this.app.vault.cachedRead(note);
		if (signal.aborted || generations !== this.generations || generation !== generations.get(note)) return "";
		// Exclude embeds so a filename match doesn't include every attachment in the post.
		const embeds = this.app.metadataCache.getFileCache(note)?.embeds ?? [];
		let start = getFrontMatterInfo(source).contentStart;
		const parts: string[] = [];
		for (const { position } of embeds) {
			if (position.start.offset < start || position.end.offset > source.length) continue;
			parts.push(source.slice(start, position.start.offset));
			start = position.end.offset;
		}
		parts.push(source.slice(start));
		const text = parts.join(" ").replace(/\\([\\\x60*_[\]<>#!|~])/g, "$1");
		// A large note still participates in this search even if it won't fit in memory for reuse.
		if (text.length <= MAX_CACHED_CHARACTERS) {
			this.evict(note);
			// Bound short and empty notes too, evicting the least recently used first.
			while (this.bodies.size >= MAX_CACHED_NOTES || this.characters + text.length > MAX_CACHED_CHARACTERS) {
				const oldest = this.bodies.keys().next();
				if (oldest.done) break;
				this.evict(oldest.value);
			}
			this.bodies.set(note, { text });
			this.characters += text.length;
		}
		return text;
	}

	async run(posts: GalleryPost[], query: GalleryQuery, signal: AbortSignal): Promise<{ matches: GalleryPost[]; unreadable: number }> {
		const key = JSON.stringify([query.text, query.tags, query.match]);
		const revision = this.revision;
		if (!signal.aborted && this.last?.posts === posts && this.last.key === key) {
			return { matches: this.last.matches.slice(), unreadable: 0 };
		}
		const tokens = fold(query.text).split(/\s+/).filter(Boolean);
		const words = tokens.filter(token => !token.startsWith("#"));
		const prefixes = tokens.filter(token => token.startsWith("#") && token.length > 1).map(token => token.slice(1));
		const exact = query.tags.map(fold);
		const matches: GalleryPost[] = [];
		let unreadable = 0;
		for (const post of posts) {
			if (signal.aborted) break;
			const tags = post.tags.map(fold);
			const checks = [...exact.map(tag => tags.includes(tag)), ...prefixes.map(term => tags.some(tag => tag.startsWith(term)))];
			if (checks.length && !(query.match === "AND" ? checks.every(Boolean) : checks.some(Boolean))) continue;
			if (!words.length) { matches.push(post); continue; }
			const metadata = fold([post.author, post.note.name, post.url, ...tags].join(" "));
			let remaining = words.filter(word => !metadata.includes(word));
			if (remaining.length) {
				try {
					const body = fold(await this.body(post.note, signal));
					if (signal.aborted) break;
					remaining = remaining.filter(word => !body.includes(word));
				} catch { unreadable++; }
			}
			if (!remaining.length) { matches.push(post); continue; }
			const media = post.media.filter(attachment => {
				const name = fold(attachment.path.slice(attachment.path.lastIndexOf("/") + 1));
				return remaining.every(word => name.includes(word));
			});
			if (media.length) matches.push({ ...post, media });
		}
		// The view may reverse the returned array. Keep one independent snapshot per catalog.
		if (!signal.aborted && revision === this.revision && !unreadable) this.last = { posts, key, matches: matches.slice() };
		return { matches, unreadable };
	}
}
