const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, post, note } = require('./helpers.cjs');

test('a failed clip keeps new shared folders until concurrent clips finish', async () => {
	const h = harness(), plugin = new h.Plugin(), pending = new Map();
	h.setRequest(async ({ url }) => {
		const id = url.split('/').pop();
		if (url.includes('fxtwitter')) return { status: 200, json: { tweet: {
			text: 'post', media: { photos: [{ url: 'https://pbs.twimg.com/' + id }] },
		} } };
		return new Promise(resolve => pending.set(id, () => resolve({ status: 404 })));
	});
	const first = plugin.clipPost('https://x.com/a/status/1', false, '');
	const second = plugin.clipPost('https://x.com/a/status/2', false, '');
	await new Promise(resolve => setImmediate(resolve));
	h.vault.failNote = true;
	pending.get('1')();
	await assert.rejects(first, /disk full/);
	assert(h.files.has('X_Posts'));
	h.vault.failNote = false;
	pending.get('2')();
	await second;
	assert.equal(h.vault.getMarkdownFiles().length, 1);
	assert.equal(plugin.pendingFolders.length, 0);
});

test('custom YAML excludes unsafe media URLs even when downloads are disabled', () => {
	const h = harness();
	const settings = h.normalizeSettings({
		templateMode: 'custom', frontmatterTemplate: 'images: "[image_urls]"\nvideos: "[video_urls]"',
		downloadImages: false, downloadVideos: false, skippedMediaMode: ['omit'],
	});
	assert.equal(settings.skippedMediaMode, 'links');
	const media = ['https://pbs.twimg.com/a.\njpg', 'https://twimg.com.invalid/b.jpg', 'http://video.twimg.com/b.mp4']
		.map((sourceUrl, i) => ({ sourceUrl, kind: i === 2 ? 'video' : 'image', index: i + 1 }));
	const output = h.renderNote(note(post({ media }), { media: media.map(item => ({ ...item, status: 'skipped' })) }), settings);
	assert.deepEqual(h.frontmatter(output), { images: ['https://pbs.twimg.com/a.jpg'] });
	assert(!output.includes('invalid') && !output.includes('b.mp4'));
});

test('folder blur keeps the validated input and displayed value in sync', async () => {
	const h = harness(), plugin = new h.Plugin();
	new h.XClipperSettingTab(h.app, plugin).display();
	const field = h.widgets.find(w => w.setting === 'Posts folder');
	await field.input('../blocked');
	field.inputEl.events.blur();
	field.inputEl.events.blur();
	assert.equal(h.notices.length, 1);
	assert.equal(field.value, plugin.settings.postsFolder);
	await field.input(' Nested/Posts/ ');
	field.inputEl.events.blur();
	assert.equal(field.value, 'Nested/Posts');
});

test('long Unicode filenames fit the byte limit and retain the post ID on collision', async () => {
	const h = harness(), plugin = new h.Plugin();
	const name = plugin.fileName(post({ authorName: '作'.repeat(60), text: '🌱'.repeat(20), id: '1234567890123456789' }));
	for (const suffix of ['', ' 1']) {
		const file = await h.savePostAsNote(h.vault, name, '', 'note', new AbortController().signal);
		assert(file.name.endsWith(` (1234567890123456789)${suffix}.md`));
		assert(Buffer.byteLength(file.name) <= 255);
		assert(file.name.isWellFormed());
	}
});

test('disabling during a later download closes dialogs and rolls back uncommitted media', async () => {
	const h = harness(), plugin = new h.Plugin();
	plugin.openClipPostModal();
	const [modal] = plugin.clipModals;
	let calls = 0;
	h.setRequest(async () => {
		if (++calls === 1) return { status: 200, json: { tweet: { text: 'test', media: {
			photos: [1, 2, 3].map(i => ({ url: `https://pbs.twimg.com/${i}.jpg` })),
		} } } };
		if (calls === 3) plugin.onunload();
		return { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(4) };
	});
	await assert.rejects(plugin.clipPost(post().url, true, ''), /disabled/);
	assert.equal(calls, 3);
	assert.equal(modal.closed, true);
	assert.equal(plugin.clipModals.size, 0);
	assert.equal(h.files.size, 1);
	assert.equal(h.operations.filter(([op]) => op === 'binary').length, 1);
	assert(!h.operations.some(([op]) => ['note', 'open', 'clipboard'].includes(op)));
});

test('disabling while the note is committed preserves it and skips post-save actions', async () => {
	const h = harness(), plugin = new h.Plugin(), create = h.vault.create;
	h.setRequest(async ({ url }) => url.includes('fxtwitter')
		? { status: 200, json: { tweet: { media: { photos: [{ url: 'https://pbs.twimg.com/a.jpg' }] } } } }
		: { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(4) });
	h.vault.create = async (...args) => { const file = await create(...args); plugin.onunload(); return file; };
	await plugin.clipPost(post().url, true, 'tag');
	assert.equal(h.vault.getMarkdownFiles().length, 1);
	assert.equal(h.files.size, 5);
	assert.equal(plugin.savedData, undefined);
	assert(!h.operations.some(([op]) => ['trash', 'clipboard', 'open'].includes(op)));
});

test('a stale settings read cannot overwrite a later load or start migration after unload', async () => {
	const h = harness(), plugin = new h.Plugin();
	let release;
	plugin.loadData = () => new Promise(resolve => { release = resolve; });
	const pending = plugin.onload();
	plugin.onunload();
	release({ postsFolder: 'stale' });
	await pending;
	assert.equal(plugin.settings.postsFolder, 'X_Posts');
	assert.equal(plugin.savedData, undefined);
});

test('load and re-enable register the same commands and release the icon on unload', async () => {
	const h = harness(), plugin = new h.Plugin(), disposers = [], commands = [], icons = new Set();
	h.mock.addIcon = id => icons.add(id);
	h.mock.removeIcon = id => icons.delete(id);
	Object.assign(h.app.workspace, { iterateAllLeaves() {}, on() {} });
	Object.assign(plugin, {
		register: fn => disposers.push(fn), addCommand: command => commands.push(command.id),
		registerEvent() {}, registerMarkdownPostProcessor() {}, registerView() {}, addSettingTab() {},
		addRibbonIcon(id) { assert(icons.has(id)); },
	});
	for (let i = 0; i < 2; i++) {
		await plugin.onload();
		assert.deepEqual(commands.splice(0), ['clip-post', 'open-gallery', 'edit-note-template']);
		assert(icons.has(h.X_ICON_ID));
		assert(icons.has(h.GALLERY_ICON_ID));
		assert.equal(icons.size, 2);
		assert.equal(plugin.lifecycle.signal.aborted, false);
		plugin.onunload();
		for (const dispose of disposers.splice(0)) dispose();
		assert.equal(icons.size, 0);
	}
});
