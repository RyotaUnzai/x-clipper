import { record } from "./constants";
import type { PostData, PostReference, SourceMedia } from "./types";

const POST_HOSTS = new Set(["x.com", "www.x.com", "mobile.x.com", "m.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "m.twitter.com"]);
export function parsePostUrl(input: string): PostReference | null {
	try {
		const url = new URL(input.trim());
		if (!["https:", "http:"].includes(url.protocol) || !POST_HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
		const match = url.pathname.match(/^\/(?:([A-Za-z0-9_]{1,50})\/status|i\/web\/status)\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/);
		return match ? { screenName: match[1] === "i" ? "" : match[1] || "", statusId: match[2] } : null;
	} catch { return null; }
}
function list(value: unknown): unknown[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new Error("Invalid media list in API response");
	return value;
}
function mediaItem(value: unknown, kind?: SourceMedia["kind"]): SourceMedia {
	const item = record(value);
	const type = kind || (item.type === "photo" || item.type === "image" ? "image" : item.type === "video" || item.type === "gif" ? "video" : undefined);
	if (!type || typeof item.url !== "string" || !item.url) throw new Error("Invalid media item in API response");
	const size = record(item.size);
	const width = item.width ?? size.width;
	const height = item.height ?? size.height;
	const dimension = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 1000000;
	return {
		kind: type, sourceUrl: item.url, index: 0,
		...(dimension(width) && dimension(height) ? { width, height } : {}),
	};
}
export function normalizePostResponse(value: unknown, provider: "fx" | "vx", reference: PostReference): PostData {
	const root = record(value);
	if (typeof root.code === "number" && root.code >= 400) throw new Error(`API error ${root.code}`);
	const post = provider === "fx" ? record(root.tweet) : root;
	let items: SourceMedia[];
	if (provider === "vx") items = list(post.media_extended).map((item) => mediaItem(item));
	else {
		if (post.media != null && (typeof post.media !== "object" || Array.isArray(post.media))) throw new Error("Invalid media object in API response");
		const media = record(post.media);
		const all = list(media.all);
		items = all.length ? all.map((item) => mediaItem(item))
			: [...list(media.photos).map((item) => mediaItem(item, "image")), ...list(media.videos).map((item) => mediaItem(item, "video"))];
	}
	if ((post.text !== undefined && typeof post.text !== "string") || (typeof post.text !== "string" && !items.length)) throw new Error("API response does not contain a valid post");
	if (!items.length && typeof post.text === "string" && !post.text.trim() && !post.quote && !post.qrt && !post.poll && !post.article && !record(post.media).external) {
		throw new Error("API response contains an empty post");
	}
	const returnedId = provider === "fx" ? post.id : post.tweetID;
	if (returnedId !== undefined && returnedId !== reference.statusId) throw new Error("API returned a different post ID");
	const author = record(post.author);
	const rawHandle = provider === "fx" ? author.screen_name : post.user_screen_name;
	const handle = typeof rawHandle === "string" && /^[A-Za-z0-9_]{1,50}$/.test(rawHandle) ? rawHandle : reference.screenName;
	const rawName = provider === "fx" ? author.name : post.user_name;
	return {
		id: reference.statusId, url: `https://x.com/${handle || "i"}/status/${reference.statusId}`,
		authorName: typeof rawName === "string" && rawName.trim() ? rawName : handle || "Unknown",
		authorScreenName: handle, authorUrl: handle ? `https://x.com/${handle}` : "", text: typeof post.text === "string" ? post.text : "",
		media: items.map((item, index) => ({ ...item, index: index + 1 })),
	};
}
export type PostRequest = (url: string) => Promise<{ status: number; json: unknown }>;
function retryDelay(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const cancel = (): void => {
			window.clearTimeout(timer);
			resolve();
		};
		const timer = window.setTimeout(() => {
			signal?.removeEventListener("abort", cancel);
			resolve();
		}, ms);
		signal?.addEventListener("abort", cancel, { once: true });
	});
}
export async function fetchPostData(reference: PostReference, request: PostRequest, delay = retryDelay, signal?: AbortSignal): Promise<PostData> {
	let lastError: unknown = new Error("All API requests failed");
	for (const provider of ["fx", "vx"] as const) {
		const host = provider === "fx" ? "api.fxtwitter.com" : "api.vxtwitter.com";
		const url = `https://${host}/${reference.screenName || "i"}/status/${reference.statusId}`;
		for (let attempt = 0; attempt < 2; attempt++) {
			if (signal?.aborted) throw new Error("Post request cancelled");
			let transient = true;
			try {
				const response = await request(url);
				if (signal?.aborted) throw new Error("Post request cancelled");
				// requestUrl parses JSON lazily, including for non-JSON error pages.
				transient = false;
				const payload: unknown = response.status === 200 ? response.json : undefined;
				const code = record(payload).code;
				const status = response.status === 200 && typeof code === "number" ? code : response.status;
				if (status !== 200) {
					transient = status === 408 || status === 429 || status >= 500;
					throw new Error(`Post API returned ${status}`);
				}
				return normalizePostResponse(payload, provider, reference);
			} catch (error) {
				if (signal?.aborted) throw new Error("Post request cancelled");
				lastError = error;
				if (!transient || attempt === 1) break;
				await delay(2000, signal);
			}
		}
	}
	throw lastError;
}
