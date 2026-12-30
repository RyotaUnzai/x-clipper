import type { App } from "obsidian";

// Obsidian added the vault-scoped storage methods in 1.8.7.
function legacyKey(app: App, key: string): string {
	const vault = app.vault;
	const root = vault.adapter.getResourcePath(vault.configDir).split("?")[0];
	return JSON.stringify([key, vault.getName(), root]);
}

export function loadGalleryState(app: App, key: string): unknown {
	try {
		if (typeof app.loadLocalStorage === "function" && typeof app.saveLocalStorage === "function") return app.loadLocalStorage(key);
		const raw = window.localStorage.getItem(legacyKey(app, key));
		return raw === null ? null : JSON.parse(raw);
	} catch {
		// A blocked store or malformed preference must not prevent opening the gallery.
		return null;
	}
}

export function saveGalleryState(app: App, key: string, value: unknown): void {
	try {
		if (typeof app.loadLocalStorage === "function" && typeof app.saveLocalStorage === "function") {
			app.saveLocalStorage(key, value);
			return;
		}
		const scoped = legacyKey(app, key);
		if (value === null) window.localStorage.removeItem(scoped);
		else window.localStorage.setItem(scoped, JSON.stringify(value));
	} catch {
		// Resizing and cleanup still work if storage is unavailable.
	}
}
