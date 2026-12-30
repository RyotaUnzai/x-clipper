interface Placement { left: number; top: number; width: number; height: number; }
export interface GalleryAnchor { index: number; offset: number; }

// Each column is sorted by both index and vertical position, even for very tall tiles.
export class GalleryLayout {
	readonly tiles: Placement[] = [];
	private columns: number[][] = [];
	private width = 0;
	height = 0;

	constructor(private readonly tiled: boolean) {}

	update(width: number, sizes: number[], from: number): void {
		if (width <= 0) return;
		if (!this.tiled) {
			this.updateList(width, sizes, from);
			return;
		}
		const gap = 6;
		const count = width < 280 ? 1 : Math.max(2, Math.floor((width + gap) / (190 + gap)));
		if (this.width !== width) {
			this.width = width;
			this.columns = Array.from({ length: count }, () => []);
			from = 0;
		}
		// Appending a batch only needs the previous bottom of each column.
		const heights = this.columns.map(column => {
			while (column.length && column[column.length - 1] >= from) column.pop();
			const last = this.tiles[column[column.length - 1]];
			return last ? last.top + last.height + gap : 0;
		});
		const tileWidth = (width - gap * (count - 1)) / count;
		this.tiles.length = sizes.length;
		for (let i = from; i < sizes.length; i++) {
			const top = Math.min(...heights);
			const column = heights.indexOf(top);
			const size = sizes[i];
			const height = tileWidth * (Number.isFinite(size) && size > 0 ? size : 1);
			const left = column * (tileWidth + gap);
			const tile = this.tiles[i];
			if (tile) {
				tile.top = top;
				tile.left = left;
				tile.width = tileWidth;
				tile.height = height;
			} else this.tiles[i] = { top, left, width: tileWidth, height };
			this.columns[column].push(i);
			heights[column] = top + height + gap;
		}
		this.height = Math.max(0, Math.max(...heights) - gap);
	}

	// List rows never switch columns. Reuse their indices and placements on every measurement.
	private updateList(width: number, sizes: number[], from: number): void {
		const column = this.columns[0] ?? (this.columns[0] = []);
		if (width !== this.width) from = 0;
		this.width = width;
		const previous = this.tiles[from - 1];
		let top = previous ? previous.top + previous.height + 8 : 0;
		for (let i = from; i < sizes.length; i++) {
			const height = sizes[i];
			const tile = this.tiles[i];
			if (tile) {
				tile.top = top;
				tile.height = height;
				tile.width = width;
			} else {
				column[i] = i;
				this.tiles[i] = { top, left: 0, width, height };
			}
			top += height + 8;
		}
		column.length = this.tiles.length = sizes.length;
		this.height = Math.max(0, top - 8);
	}

	range(start: number, end: number): number[] {
		const visible: number[] = [];
		for (const column of this.columns) {
			let low = 0, high = column.length;
			while (low < high) {
				const mid = (low + high) >>> 1;
				const tile = this.tiles[column[mid]];
				if (tile.top + tile.height <= start) low = mid + 1;
				else high = mid;
			}
			for (let i = low; i < column.length && this.tiles[column[i]].top < end; i++) visible.push(column[i]);
		}
		return visible.sort((a, b) => a - b);
	}

	anchor(top: number): GalleryAnchor | undefined {
		if (top <= 0) return;
		const candidates = this.range(top, top + 10);
		const index = candidates[candidates.length - 1];
		if (index !== undefined) return { index, offset: top - this.tiles[index].top };
	}
}

export function masonryLayout(width: number, ratios: number[]): { tiles: Placement[]; height: number } {
	const layout = new GalleryLayout(true);
	layout.update(width, ratios, 0);
	return { tiles: layout.tiles, height: layout.height };
}
