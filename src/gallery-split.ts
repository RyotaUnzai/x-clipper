import { loadGalleryState, saveGalleryState } from "./gallery-storage";
import type { App } from "obsidian";

// CSS also constrains both tracks as the workspace itself gets narrower.
export function addGallerySplit(app: App, shell: HTMLElement, pane: HTMLElement, side: "left" | "right"): void {
	const left = side === "left";
	const min = left ? 156 : 208;
	const max = left ? 440 : 640;
	const key = "x-clipper:gallery-" + side;
	const prop = "--xc-" + side + "-width";
	const bar = shell.createDiv({ cls: "xc-gallery-split xc-gallery-" + side, attr: {
		role: "separator", tabindex: "0", "aria-label": left ? "Tags width" : "Details width",
		"aria-orientation": "vertical", "aria-valuemin": String(min), "aria-valuemax": String(max),
	} });
	const saved: unknown = loadGalleryState(app, key);
	let width = 0;
	const apply = (value: number): void => {
		width = Math.round(Math.min(max, Math.max(min, value)));
		shell.setCssProps({ [prop]: width + "px" });
		bar.setAttribute("aria-valuenow", String(width));
	};
	if (typeof saved === "number" && Number.isFinite(saved)) apply(saved);
	else bar.setAttribute("aria-valuenow", String(pane.clientWidth || min));
	let drag: { id: number; start: number; size: number } | undefined;
	bar.addEventListener("pointerdown", event => {
		if (event.button !== 0 || drag) return;
		bar.setPointerCapture(event.pointerId);
		drag = { id: event.pointerId, start: event.clientX, size: pane.getBoundingClientRect().width };
		bar.classList.add("is-dragging");
	});
	bar.addEventListener("pointermove", event => {
		if (drag?.id === event.pointerId) apply(drag.size + (event.clientX - drag.start) * (left ? 1 : -1));
	});
	bar.addEventListener("lostpointercapture", () => {
		drag = undefined;
		bar.classList.remove("is-dragging");
		if (width) saveGalleryState(app, key, width);
	});
	bar.addEventListener("keydown", event => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		apply(pane.getBoundingClientRect().width + ((event.key === "ArrowRight") === left ? 16 : -16));
		saveGalleryState(app, key, width);
	});
	bar.addEventListener("dblclick", () => {
		width = 0;
		shell.setCssProps({ [prop]: "" });
		bar.setAttribute("aria-valuenow", String(pane.clientWidth));
		saveGalleryState(app, key, null);
	});
}
