import type { XClipperSettings } from "./constants";

export type GalleryOptions = Pick<XClipperSettings, "galleryAutoLoad" | "galleryInitialSize" | "galleryBatchSize" | "galleryRememberPosition" | "galleryHover">;

// Own the rendered range independently of thumbnail and list layout.
// A replacement feed must never consume an intersection queued for an old one.
export class GalleryFeed {
	private observer?: IntersectionObserver;
	private readonly footer: HTMLElement;
	private disposed = false;
	private end = 0;

	constructor(
		private viewport: HTMLElement,
		private total: number,
		private options: GalleryOptions,
		private render: (start: number, end: number) => void,
	) {
		this.footer = viewport.createDiv({ cls: "xc-gallery-footer" });
	}

	get loaded(): number { return this.end; }

	extend(minimum = 0): void {
		if (this.disposed || this.end >= this.total) return;
		this.disconnect();
		const start = this.end;
		const size = start ? this.options.galleryBatchSize : this.options.galleryInitialSize;
		this.end = Math.min(this.total, Math.max(start + size, minimum));
		this.render(start, this.end);
		this.watch();
	}

	watch(): void {
		this.disconnect();
		this.footer.empty();
		if (this.disposed || (this.end === this.total && this.total <= this.options.galleryInitialSize)) return;
		this.footer.createSpan({ text: this.end + " / " + this.total, attr: { role: "status" } });
		if (this.end >= this.total) return;
		const more = this.footer.createEl("button", { text: "Load more", attr: { type: "button" } });
		more.addEventListener("click", () => this.extend());
		if (!this.options.galleryAutoLoad || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(entries => {
			if (this.observer === observer && entries.some(entry => entry.isIntersecting)) this.extend();
		}, { root: this.viewport, rootMargin: "0px 0px 360px 0px" });
		this.observer = observer;
		observer.observe(this.footer);
	}

	private disconnect(): void {
		this.observer?.disconnect();
		this.observer = undefined;
	}

	dispose(): void {
		this.disposed = true;
		this.disconnect();
	}
}
