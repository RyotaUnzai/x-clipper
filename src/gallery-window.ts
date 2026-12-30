import { GalleryLayout } from "./gallery-masonry";
import type { GalleryAnchor } from "./gallery-masonry";

const LIST_ESTIMATE = 144;
const BUFFER = 480;
type Card = { element: HTMLButtonElement; media?: HTMLImageElement | HTMLVideoElement; release: () => void; suspend?: () => void; resume?: () => void };

export class GalleryWindow {
	private readonly layout: GalleryLayout;
	private readonly sizes: number[] = [];
	private readonly mounted = new Map<number, Card>();
	private readonly observer: ResizeObserver;
	private readonly measurements?: ResizeObserver;
	private readonly win: Window | null;
	private frame?: number;
	private dirty = 0;
	private width = 0;
	private disposed = false;
	private restore?: { top: number; anchor?: GalleryAnchor };

	constructor(
		private readonly grid: HTMLElement,
		private readonly viewport: HTMLElement,
		private readonly tiled: boolean,
		private readonly create: (index: number) => Card,
		position?: { top: number; anchor?: GalleryAnchor },
	) {
		this.layout = new GalleryLayout(tiled);
		this.restore = position;
		this.win = viewport.ownerDocument.defaultView;
		this.observer = new ResizeObserver(this.schedule);
		this.observer.observe(viewport);
		if (!tiled) this.measurements = new ResizeObserver(() => {
			for (const [index, { element }] of this.mounted) this.measure(index, element.offsetHeight);
		});
		viewport.addEventListener("scroll", this.schedule, { passive: true });
		grid.addEventListener("focusout", this.schedule);
	}

	extend(end: number): void {
		while (this.sizes.length < end) this.sizes.push(this.tiled ? 1 : LIST_ESTIMATE);
		this.paint();
	}

	anchor(): GalleryAnchor | undefined {
		return this.layout.anchor(this.viewport.scrollTop);
	}

	reveal(index: number): void {
		const tile = this.layout.tiles[index];
		if (!tile) return;
		const { scrollTop, clientHeight } = this.viewport;
		if (tile.top < scrollTop || tile.top + tile.height > scrollTop + clientHeight) {
			this.viewport.scrollTop = tile.top;
		}
		this.paint();
	}

	private readonly schedule = (): void => {
		if (this.disposed || this.frame !== undefined) return;
		if (!this.win) this.paint();
		else this.frame = this.win.requestAnimationFrame(() => {
			this.frame = undefined;
			this.paint();
		});
	};

	private measure(index: number, size: number): void {
		if (this.disposed || !Number.isFinite(size) || !(size > 0) || size === this.sizes[index]) return;
		this.sizes[index] = size;
		this.dirty = Math.min(this.dirty, index);
		this.schedule();
	}

	private paint(): void {
		const width = this.grid.clientWidth;
		if (this.disposed || !width) return;
		const reflow = this.width !== width || this.dirty < this.sizes.length;
		if (reflow) {
			const anchor = this.restore?.anchor ?? this.anchor();
			if (!this.tiled && this.width !== width) {
				this.sizes.fill(LIST_ESTIMATE);
				// A width change may leave some text rows at exactly their previous height.
				for (const [index, { element }] of this.mounted) {
					if (element.offsetHeight) this.sizes[index] = element.offsetHeight;
				}
			}
			this.width = width;
			this.layout.update(width, this.sizes, this.dirty);
			this.dirty = this.sizes.length;
			this.grid.setCssStyles({ height: this.layout.height + "px" });
			if (anchor && this.layout.tiles[anchor.index]) {
				this.viewport.scrollTop = this.layout.tiles[anchor.index].top + anchor.offset;
			} else if (this.restore) this.viewport.scrollTop = this.restore.top;
			this.restore = undefined;
		}
		const top = this.viewport.scrollTop;
		const range = this.layout.range(top - BUFFER, top + this.viewport.clientHeight + BUFFER);
		const wanted = new Set(range);
		for (const [index, card] of this.mounted) {
			if (wanted.has(index)) {
				card.resume?.();
				continue;
			}
			if (this.grid.ownerDocument.activeElement === card.element) {
				card.suspend?.();
				range.push(index);
			} else this.remove(index, card);
		}
		range.sort((a, b) => a - b);
		let previous: HTMLButtonElement | undefined;
		for (const index of range) {
			let card = this.mounted.get(index);
			const added = !card;
			if (!card) {
				card = this.create(index);
				this.mounted.set(index, card);
				const next = previous ? previous.nextElementSibling : this.grid.firstElementChild;
				if (next && next !== card.element) this.grid.insertBefore(card.element, next);
				this.observe(index, card);
			}
			previous = card.element;
			if (!added && !reflow) continue;
			const { left, top, width, height } = this.layout.tiles[index];
			card.element.setCssStyles({ left: left + "px", top: top + "px", width: this.tiled ? width + "px" : "100%", height: this.tiled ? height + "px" : "auto" });
		}
	}

	private observe(index: number, card: Card): void {
		const { element, media } = card;
		this.measurements?.observe(element);
		if (!this.tiled || !media) return;
		const video = "videoWidth" in media;
		const loaded = (): void => {
			if (this.mounted.get(index) !== card) return;
			this.measure(index, video ? media.videoHeight / media.videoWidth : media.naturalHeight / media.naturalWidth);
		};
		if (video ? media.readyState >= 1 : media.complete) loaded();
		else media.addEventListener(video ? "loadedmetadata" : "load", loaded, { once: true });
	}

	private remove(index: number, card: Card): void {
		this.mounted.delete(index);
		this.measurements?.unobserve(card.element);
		card.release();
		card.element.remove();
	}

	dispose(): void {
		this.disposed = true;
		if (this.frame !== undefined) this.win?.cancelAnimationFrame(this.frame);
		this.viewport.removeEventListener("scroll", this.schedule);
		this.grid.removeEventListener("focusout", this.schedule);
		this.observer.disconnect();
		this.measurements?.disconnect();
		for (const [index, card] of this.mounted) this.remove(index, card);
	}
}
