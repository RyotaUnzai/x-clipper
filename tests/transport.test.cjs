const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, post } = require('./helpers.cjs');

const ref = { screenName: 'a', statusId: '123' };
const image = { kind: 'image', index: 1, sourceUrl: 'https://pbs.twimg.com/example.jpg' };
const binary = status => ({ status, headers: { 'Content-Type': 'image/jpeg' }, arrayBuffer: new ArrayBuffer(4) });

test('HTTP errors take precedence over JSON parsing and permanent failures skip retries', async () => {
	const h = harness(), calls = [], waits = [];
	let reads = 0;
	const result = await h.fetchPostData(ref, async url => {
		calls.push(url);
		if (url.includes('fxtwitter')) return { status: 404, get json() { throw Error('not JSON'); } };
		return { status: 200, get json() { reads++; return { text: 'fallback' }; } };
	}, async ms => { waits.push(ms); });
	assert.equal(result.text, 'fallback');
	assert.equal(reads, 1);
	assert.equal(calls.length, 2);
	assert.deepEqual(waits, []);
});

test('malformed media and blank posts fall back without losing valid media-only or quoted posts', async () => {
	const h = harness();
	for (const tweet of [{ text: ' ' }, { text: 'bad', media: [] }, { text: 'bad', media: { all: {} } }]) {
		const result = await h.fetchPostData(ref, async url => ({
			status: 200, json: url.includes('fxtwitter') ? { tweet } : { text: '', media_extended: [{ type: 'image', url: image.sourceUrl }] },
		}));
		assert.equal(result.media[0].sourceUrl, image.sourceUrl);
	}
	assert.equal(h.normalizePostResponse({ tweet: { text: '', quote: { text: 'quoted' } } }, 'fx', ref).id, ref.statusId);
});

test('abort clears a pending rate-limit timer and stops provider fallback', async () => {
	const h = harness(), controller = new AbortController(), cleared = [];
	let calls = 0;
	h.timers.setTimeout = (_, ms) => { assert.equal(ms, 2000); return 0; };
	h.timers.clearTimeout = id => cleared.push(id);
	const request = h.fetchPostData(ref, async () => {
		calls++;
		return { status: 200, json: { code: 429 } };
	}, undefined, controller.signal);
	await new Promise(resolve => setImmediate(resolve));
	controller.abort();
	await assert.rejects(request, /cancelled/);
	assert.deepEqual(cleared, [0]);
	assert.equal(calls, 1);
});

test('partial and redirect media responses never produce local attachments', async () => {
	const h = harness();
	for (const status of [206, 302]) {
		let folders = 0;
		const result = await h.downloadMedia(post({ media: [image] }), h.normalizeSettings(), h.vault, async () => { folders++; }, async () => binary(status));
		assert.equal(result.items[0].status, 'failed');
		assert.equal(folders, 0);
	}
});

test('abort during media fetch returns the original creation snapshot and stops further writes', async () => {
	const h = harness(), plugin = new h.Plugin(), controller = new AbortController();
	const media = [1, 2, 3].map(index => ({ ...image, index }));
	let calls = 0;
	const result = await h.downloadMedia(post({ media }), plugin.settings, h.vault, path => plugin.ensureFolderExists(path, []), async () => {
		if (++calls === 2) {
			const saved = [...h.files.values()].find(file => file instanceof h.TFile);
			saved.stat.size = 12;
			controller.abort();
		}
		return binary(200);
	}, controller.signal);
	assert.equal(calls, 2);
	assert.equal(result.createdFiles.length, 1);
	assert.equal(result.createdFiles[0].size, 4);
	assert.equal(result.createdFiles[0].file.stat.size, 12);
	assert.equal(h.operations.filter(([op]) => op === 'binary').length, 1);
});
