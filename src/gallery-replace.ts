import { getFrontMatterInfo, Modal, parseYaml } from "obsidian";
import type { App, CachedMetadata, TFile } from "obsidian";
import { isValidTag, record } from "./constants";
import type { GalleryPost } from "./gallery-source";

function clean(tag: string): string {
	return tag.trim().normalize("NFKC").replace(/^#/, "");
}

function same(a: string, b: string): boolean {
	return clean(a).toLowerCase() === clean(b).toLowerCase();
}

function check(from: string, to: string): void {
	if (!isValidTag(from) || !isValidTag(to) || from === to) throw new Error("Choose two different, valid tags.");
}

// Only replace the tags field. Refuse unfamiliar YAML instead of serializing unrelated properties.
function updateYaml(yaml: string, from: string, to: string): string {
	const data = record(parseYaml(yaml));
	const field = data.tags;
	const values = Array.isArray(field) ? field : [field];
	if (!values.some(value => typeof value === "string" && same(value, from))) return yaml;
	if (!values.every(value => typeof value === "string")) throw new Error("Unsupported tags property");
	const result: string[] = [];
	for (const value of values) {
		const next = same(value, from) ? to : value;
		if (!same(next, to) || !result.some(tag => same(tag, to))) result.push(next);
	}
	const expected = Array.isArray(field) ? result : result[0];
	const match = /^tags:[ \t]*(?:\[[^\r\n]*\]|[^\r\n]+|(?:\r?\n[ \t]*-[ \t]+[^\r\n]+)+)/m.exec(yaml);
	if (!match || /[ \t]#/.test(match[0])) throw new Error("Unsupported tags format");
	const eol = yaml.includes("\r\n") ? "\r\n" : "\n";
	const replacement = Array.isArray(expected) && match[0].includes("\n")
		? "tags:" + expected.map(tag => eol + "  - " + JSON.stringify(tag)).join("")
		: "tags: " + JSON.stringify(expected);
	const updated = yaml.slice(0, match.index) + replacement + yaml.slice(match.index + match[0].length);
	if (JSON.stringify(parseYaml(updated)) !== JSON.stringify({ ...data, tags: expected })) throw new Error("Unexpected property change");
	return updated;
}

interface Scope { property: boolean; body: boolean; }
const both: Scope = { property: true, body: true };

export function replaceGalleryTag(source: string, cache: CachedMetadata, from: string, to: string, scope = both): string {
	return prepare(source, cache, from, to, scope).after;
}

// The cached range can still match a prefix after a note was edited.
function verifyInline(source: string, start: number, end: number, tag: string, contentStart: number): void {
	if (start < contentStart || source.slice(start, end) !== tag || source.slice(Math.max(contentStart, start - 2), start) === "](") throw new Error("Metadata out of date");
	const after = source.slice(end, end + 2).normalize("NFKC");
	if ((start > contentStart && !/[\s([{「『【（]/u.test(source[start - 1])) ||
		/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}_/#\-\u200D]/u.test(after)) {
		throw new Error("Tag boundary changed");
	}
}

function prepare(source: string, cache: CachedMetadata, from: string, to: string, scope: Scope): { after: string; scope: Scope } {
	check(from, to);
	const info = getFrontMatterInfo(source);
	let updated = source;
	const changedScope = { property: false, body: false };
	// Use Obsidian's parsed tag positions, never a global replacement in prose, links or code.
	for (const token of scope.body ? [...(cache.tags ?? [])].reverse() : []) {
		if (!same(token.tag, from)) continue;
		const start = token.position.start.offset, end = token.position.end.offset;
		verifyInline(source, start, end, token.tag, info.contentStart);
		changedScope.body = true;
		updated = updated.slice(0, start) + "#" + to + updated.slice(end);
	}
	if (scope.property && info.exists) {
		const yaml = source.slice(info.from, info.to);
		const changed = updateYaml(yaml, from, to);
		changedScope.property = changed !== yaml;
		updated = updated.slice(0, info.from) + changed + updated.slice(info.to);
	}
	return { after: updated, scope: changedScope };
}

interface Change { note: TFile; path: string; before: string; after: string; scope: Scope; }

export async function planReplacement(app: App, posts: GalleryPost[], from: string, to: string, signal: AbortSignal, scope = both,
	paths = new Map(posts.map(({ note }) => [note, note.path])),
	approvedInferred: ReadonlySet<TFile> = new Set()): Promise<{ changes: Change[]; skipped: string[] }> {
	check(from, to);
	const changes: Change[] = [], skipped: string[] = [];
	for (const { note, tags, inferred } of posts) {
		if (signal.aborted) break;
		if (!tags.some(tag => same(tag, from))) continue;
		const path = paths.get(note);
		if (!path || note.path !== path || (inferred && !approvedInferred.has(note))) {
			skipped.push(path ?? note.path);
			continue;
		}
		try {
			const before = await app.vault.read(note);
			const cache = app.metadataCache.getFileCache(note);
			if (!cache || note.path !== path) throw new Error("Metadata unavailable");
			const plan = prepare(before, cache, from, to, scope);
			if (plan.after !== before) changes.push({ note, path, before, ...plan });
			else skipped.push(path);
		} catch { skipped.push(path); }
	}
	return { changes, skipped };
}

export async function applyReplacement(app: App, changes: Change[], signal: AbortSignal): Promise<string[]> {
	const failed: string[] = [];
	for (const { note, path, before, after } of changes) {
		try {
			if (signal.aborted || app.vault.getAbstractFileByPath(path) !== note) throw new Error("Unavailable");
			await app.vault.process(note, current => {
				if (signal.aborted || note.path !== path || current !== before) throw new Error("Changed since preview");
				return after;
			});
		} catch { failed.push(path); }
	}
	return failed;
}

function noteCount(count: number): string {
	return count + (count === 1 ? " note" : " notes");
}

function checkbox(parent: HTMLElement, text: string, checked: boolean, cls: string): HTMLInputElement {
	const label = parent.createEl("label", { cls: "xc-replace-check" });
	const input = label.createEl("input", { attr: { type: "checkbox" }, cls });
	input.checked = checked;
	label.createSpan({ text });
	return input;
}

function locations(scope: Scope): string {
	return [scope.property ? "Property" : "", scope.body ? "Body" : ""].filter(Boolean).join(" + ");
}

let fieldId = 0;

function destinationField(parent: HTMLElement, names: string[], source: HTMLSelectElement, value: string, changed: (value: string) => void): void {
	const id = "xc-tag-" + ++fieldId;
	const field = parent.createDiv({ cls: "xc-replace-field" });
	field.createEl("label", { text: "New tag", attr: { for: id } });
	const box = field.createDiv({ cls: "xc-replace-combo" });
	box.createSpan({ cls: "xc-replace-prefix", text: "#", attr: { "aria-hidden": "true" } });
	const input = box.createEl("input", { cls: "xc-replace-input", attr: {
		id, type: "text", role: "combobox", placeholder: "Choose or type a tag", autocomplete: "off",
		"aria-autocomplete": "list", "aria-controls": id + "-list", "aria-expanded": "false",
	} });
	input.value = value;
	const list = box.createDiv({ cls: "xc-replace-suggestions", attr: { id: id + "-list", role: "listbox", "aria-label": "Existing gallery tags" } });
	let active = -1;
	const options: HTMLElement[] = [];
	const close = (): void => {
		active = -1;
		options.length = 0;
		list.empty();
		input.setAttribute("aria-expanded", "false");
		input.removeAttribute("aria-activedescendant");
	};
	const suggest = (): void => {
		close();
		const term = clean(input.value).toLowerCase();
		const prefix: string[] = [], partial: string[] = [];
		for (const name of names) {
			if (same(name, source.value)) continue;
			const key = clean(name).toLowerCase();
			if (key.startsWith(term)) prefix.push(name);
			else if (key.includes(term)) partial.push(name);
			if (prefix.length === 10) break;
		}
		for (const name of prefix.concat(partial).slice(0, 10)) {
			const item = list.createDiv({ cls: "xc-replace-option", text: "#" + name, attr: {
				id: id + "-" + options.length, role: "option", "aria-selected": "false",
			} });
			options.push(item);
			item.onmousedown = event => event.preventDefault();
			item.onclick = () => {
				input.value = name;
				close();
				changed(name);
			};
		}
		if (options.length) input.setAttribute("aria-expanded", "true");
	};
	const edit = (): void => {
		// Strip only the prefix here. Normalizing the rest during IME composition moves the caret.
		const stripped = input.value.replace(/^\s*[#＃]+/, "");
		if (stripped !== input.value) input.value = stripped;
		changed(input.value);
		suggest();
	};
	let composing = false;
	input.addEventListener("compositionstart", () => { composing = true; close(); });
	input.addEventListener("compositionend", () => {
		composing = false;
		edit();
		if (input.ownerDocument.activeElement && input.ownerDocument.activeElement !== input) close();
	});
	input.oninput = () => { if (!composing) edit(); };
	input.onfocus = suggest;
	input.onclick = () => { if (!options.length && !composing) suggest(); };
	input.onblur = close;
	input.onkeydown = event => {
		if (composing || event.isComposing) return;
		if (event.key === "Escape" && options.length) close();
		else if (event.key === "Enter" && active >= 0) options[active].click();
		else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			if (!options.length) suggest();
			if (!options.length) return;
			options[active]?.setAttribute("aria-selected", "false");
			active = event.key === "ArrowDown" ? (active + 1) % options.length : (active <= 0 ? options.length : active) - 1;
			const item = options[active];
			item.setAttribute("aria-selected", "true");
			input.setAttribute("aria-activedescendant", item.id);
			item.scrollIntoView({ block: "nearest" });
		} else return;
		event.preventDefault();
		event.stopPropagation();
	};
}

export class GalleryReplaceModal extends Modal {
	private readonly controller = new AbortController();
	private readonly paths: Map<TFile, string>;
	private readonly excluded = new Set<TFile>();
	private from: string;
	private to = "";
	private locations: Scope = { ...both };
	private step = 0;
	private revision = 0;

	constructor(app: App, private posts: GalleryPost[], private names: string[], initial: string, private done: (from: string, to: string, complete: boolean) => void, private afterClose?: () => void) {
		super(app);
		this.paths = new Map(posts.map(({ note }) => [note, note.path]));
		this.resetSelection();
		this.from = names.includes(initial) ? initial : names[0];
	}

	private resetSelection(): void {
		this.excluded.clear();
		for (const post of this.posts) if (post.inferred) this.excluded.add(post.note);
	}

	onOpen(): void {
		this.setTitle("Replace tag");
		this.contentEl.classList.add("xc-replace");
		this.edit();
	}

	private screen(step: number): HTMLElement {
		this.step = step;
		this.revision++;
		const root = this.contentEl;
		root.empty();
		root.scrollTop = 0;
		const steps = root.createDiv({ cls: "xc-replace-steps" });
		["Edit", "Review", "Done"].forEach((name, i) => {
			const item = steps.createSpan({ text: (i + 1) + "  " + name });
			if (i === step) item.setAttribute("aria-current", "step");
		});
		return root;
	}

	private comparison(parent: HTMLElement, from: string, to: string, scope: Scope): void {
		parent.empty();
		for (const [name, prefix] of [["Property", ""], ["Body", "#"]]) {
			if (!(prefix ? scope.body : scope.property)) continue;
			const row = parent.createDiv({ cls: "xc-replace-diff" });
			row.createSpan({ text: name });
			row.createEl("del", { text: prefix + from });
			row.createSpan({ text: "→" });
			row.createEl("ins", { text: to ? prefix + to : "…" });
		}
		if (to && this.names.some(name => name !== from && same(name, to))) {
			parent.createDiv({ cls: "xc-replace-hint", text: "The destination tag already exists. Matching notes will share this tag." });
		}
	}

	private edit(): void {
		const root = this.screen(0);
		root.createDiv({ cls: "xc-replace-hint", text: "All gallery posts, including filtered-out posts. Whole tags only, ignoring case." });
		if (this.posts.some(post => post.inferred)) {
			root.createDiv({ cls: "xc-replace-hint", text: "Filename-only matches may be unrelated notes. Select them individually to include them." });
		}
		const fields = root.createDiv({ cls: "xc-replace-pair" });
		const from = fields.createEl("label", { text: "Current tag", cls: "xc-replace-field" }).createEl("select");
		for (const name of this.names) from.createEl("option", { text: "#" + name, attr: { value: name } });
		from.value = this.from;
		destinationField(fields, this.names, from, this.to, value => { this.to = value; update(); });
		const options = root.createDiv({ cls: "xc-replace-options" });
		options.createEl("strong", { text: "Replace in" });
		const property = checkbox(options, "Tags property", this.locations.property, "xc-replace-property");
		const body = checkbox(options, "Inline tags", this.locations.body, "xc-replace-body");
		const diff = root.createDiv({ cls: "xc-replace-comparison" });
		const header = root.createDiv({ cls: "xc-replace-options" });
		const count = header.createEl("strong", { cls: "xc-replace-count" });
		const toggle = header.createEl("button", { cls: "xc-replace-toggle" });
		const files = root.createDiv({ cls: "xc-replace-files" });
		const status = root.createDiv({ cls: "xc-replace-hint", attr: { role: "status" } });
		const actions = root.createDiv({ cls: "modal-button-container" });
		actions.createEl("button", { text: "Cancel" }).onclick = () => this.close();
		const next = actions.createEl("button", { cls: "mod-cta" });
		const candidates = new Map<GalleryPost, HTMLInputElement>();
		const selected = (): GalleryPost[] => [...candidates.keys()].filter(p => !this.excluded.has(p.note));
		const canSelect = (): boolean => [...candidates.keys()].some(p => !p.inferred && this.excluded.has(p.note));
		const update = (): void => {
			this.revision++;
			const total = candidates.size, size = selected().length, target = clean(this.to);
			count.setText("Selected " + size + " / " + noteCount(total));
			toggle.setText(canSelect() ? "Select verified" : "Deselect all");
			toggle.disabled = !size && !canSelect();
			next.setText("Review " + noteCount(size));
			const message = !this.locations.property && !this.locations.body ? "Choose at least one location."
				: !total ? "No matching notes in these locations."
				: !size ? "Select at least one note."
				: !target ? "Choose an existing tag or type a new one. The # is added automatically."
				: !isValidTag(target) || target === this.from ? "Enter a different, valid tag name." : "";
			status.setText(message);
			next.disabled = !!message;
			this.comparison(diff, this.from, target, this.locations);
		};
		const populate = (): void => {
			files.empty();
			candidates.clear();
			for (const post of this.posts) {
				if (!post.tags.some(tag => same(tag, this.from))) continue;
				const cache = this.app.metadataCache.getFileCache(post.note);
				const values = record(cache?.frontmatter).tags;
				const match = {
					property: this.locations.property && (Array.isArray(values) ? values : [values]).some(v => typeof v === "string" && same(v, this.from)),
					body: this.locations.body && !!cache?.tags?.some(t => same(t.tag, this.from)),
				};
				if (!match.property && !match.body) continue;
				const row = files.createDiv({ cls: "xc-replace-row" });
				const input = checkbox(row, post.note.name, !this.excluded.has(post.note), "xc-replace-note");
				row.createSpan({ text: (post.inferred ? "Filename only · " : "") + locations(match), cls: "xc-replace-hint" });
				candidates.set(post, input);
				input.onchange = () => {
					if (input.checked) this.excluded.delete(post.note);
					else this.excluded.add(post.note);
					update();
				};
			}
			update();
		};
		from.onchange = () => { this.from = from.value; this.resetSelection(); populate(); };
		property.onchange = body.onchange = () => {
			this.locations = { property: property.checked, body: body.checked };
			populate();
		};
		toggle.onclick = () => {
			const deselect = !canSelect();
			for (const [post, input] of candidates) {
				if (deselect) this.excluded.add(post.note);
				else if (!post.inferred) this.excluded.delete(post.note);
				input.checked = !this.excluded.has(post.note);
			}
			update();
		};
		populate();
		next.onclick = async () => {
			if (next.disabled || this.step !== 0 || this.controller.signal.aborted) return;
			const revision = this.revision;
			const target = clean(this.to);
			const chosen = selected();
			next.disabled = true;
			status.setText("Checking notes…");
			try {
				const approved = new Set(chosen.filter(post => post.inferred).map(post => post.note));
				const plan = await planReplacement(this.app, chosen, this.from, target, this.controller.signal, this.locations, this.paths, approved);
				if (this.controller.signal.aborted || this.revision !== revision) return;
				this.review(target, plan.changes, plan.skipped);
			} catch {
				if (this.revision === revision) {
					status.setText("Could not prepare changes. Check the tags and try again.");
					next.disabled = false;
				}
			}
		};
	}

	private list(parent: HTMLElement, label: string, paths: string[]): void {
		if (!paths.length) return;
		parent.createEl("strong", { text: label + " (" + paths.length + ")" });
		const files = parent.createDiv({ cls: "xc-replace-files" });
		for (const path of paths) files.createDiv({ text: path });
	}

	private review(target: string, changes: Change[], skipped: string[]): void {
		const root = this.screen(1);
		const revision = this.revision;
		const original = this.from;
		this.comparison(root.createDiv({ cls: "xc-replace-comparison" }), original, target, {
			property: changes.some(c => c.scope.property),
			body: changes.some(c => c.scope.body),
		});
		this.list(root, "Will update", changes.map(c => c.path + " · " + locations(c.scope)));
		this.list(root, "Skipped", skipped);
		const status = root.createDiv({ cls: "xc-replace-hint", text: changes.length ? "There is no bulk undo. Notes edited after review will be skipped." : "No notes can be updated.", attr: { role: "status" } });
		const actions = root.createDiv({ cls: "modal-button-container" });
		const back = actions.createEl("button", { text: "Back" });
		back.onclick = () => { if (!back.disabled && this.revision === revision) this.edit(); };
		back.focus();
		if (!changes.length) return;
		const apply = actions.createEl("button", { text: "Replace in " + noteCount(changes.length), cls: "mod-warning" });
		apply.onclick = async () => {
			const signal = this.controller.signal;
			if (signal.aborted || this.revision !== revision || apply.disabled) return;
			back.disabled = apply.disabled = true;
			status.setText("Updating notes…");
			const failed = await applyReplacement(this.app, changes, signal);
			const count = changes.length - failed.length;
			if (count) {
				const matching = this.posts.filter(post => post.tags.some(tag => same(tag, original))).length;
				this.done(original, target, count === matching && this.locations.property && this.locations.body);
			}
			if (signal.aborted) return;
			this.screen(2);
			root.createEl("strong", { text: "Updated " + noteCount(count) + "." });
			this.list(root, "Skipped", skipped);
			this.list(root, "Changed or unavailable", failed);
			const close = root.createDiv({ cls: "modal-button-container" }).createEl("button", { text: "Close", cls: "mod-cta" });
			close.onclick = () => this.close();
			close.focus();
		};
	}

	onClose(): void {
		this.controller.abort();
		this.contentEl.empty();
		this.afterClose?.();
	}
}
