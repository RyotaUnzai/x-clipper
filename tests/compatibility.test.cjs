const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, plain, post } = require('./helpers.cjs');

test('C0 controls remain invalid in folders and are removed from filenames', () => {
	const h = harness(), plugin = new h.Plugin();
	for (let code = 0; code < 32; code++) {
		const character = String.fromCharCode(code);
		assert.throws(() => h.normalizeFolder(`a${character}b`));
		assert.equal(plugin.fileName(post({ authorName: `A${character}B`, text: `C${character}D` })), 'AB - CD (123456789).md');
	}
	for (const character of ['[', ']', '^', '#', '<', '>', ':', '"', '|', '?', '*']) assert.throws(() => h.normalizeFolder(`a${character}b`));
	for (const tag of ['日本語', 'か\u3099', '❤️', '👩‍💻', 'art/rigging', 'tag-with-dash']) {
		assert(h.isValidTag(tag), tag);
		assert.deepEqual(plain(h.extractTags(`#${tag}`)), [tag]);
	}
});

test('plugin unload preserves an existing moved editor leaf for reuse', async () => {
	const h = harness(), plugin = new h.Plugin(), leaf = { location: 'user sidebar' };
	let detached = false, revealed = 0;
	h.app.workspace.getLeavesOfType = () => [leaf];
	h.app.workspace.revealLeaf = async found => { assert.equal(found, leaf); revealed++; };
	h.app.workspace.detachLeavesOfType = () => { detached = true; leaf.location = 'default'; };
	h.app.workspace.openPopoutLeaf = () => { throw Error('must reuse the moved editor'); };
	await plugin.openTemplateEditor(); plugin.onunload(); await plugin.openTemplateEditor();
	assert.equal(detached, false); assert.equal(leaf.location, 'user sidebar'); assert.equal(revealed, 2);
});

test('settings search indexing creates no controls, writes, or editor windows', () => {
	const h = harness(), plugin = new h.Plugin();
	plugin.openTemplateEditor = () => { throw Error('indexing opened a window'); };
	const tab = new h.XClipperSettingTab(h.app, plugin), definitions = tab.getSettingDefinitions();
	assert.deepEqual(plain(definitions.map(d => d.name)), [
		'Posts folder', 'Copy note link to clipboard', 'Open saved note after saving',
		'Download images', 'Download videos', 'Media when downloading is disabled',
		'Gallery infinite scroll', 'Remember gallery scroll position', 'Gallery video hover previews',
		'Gallery initial items', 'Gallery items per load', 'Note template',
	]);
	assert.equal(h.widgets.length, 0); assert.equal(plugin.savedData, undefined); assert.equal(h.operations.length, 0);
});

test('declarative and legacy settings share values, validation and serialized persistence', async () => {
	for (const modern of [false, true]) {
		const h = harness(), plugin = new h.Plugin();
		plugin.settings.postsFolder = ''; plugin.settings.downloadVideos = false;
		const tab = new h.XClipperSettingTab(h.app, plugin);
		if (modern) {
			for (const definition of tab.getSettingDefinitions()) definition.render(new h.mock.Setting().setName(definition.name));
		} else tab.display();
		const folder = h.widgets.find(w => w.setting === 'Posts folder');
		assert.equal(folder.value, '');
		await folder.input('../outside'); folder.inputEl.events.blur();
		assert.equal(plugin.settings.postsFolder, ''); assert.equal(folder.value, '');
		await folder.input(' Bookmarks\\Posts/ ');
		assert.equal(plugin.settings.postsFolder, '');
		folder.inputEl.events.blur(); await new Promise(resolve => setImmediate(resolve));
		assert.equal(plugin.savedData.postsFolder, 'Bookmarks/Posts');
		const toggle = h.widgets.find(w => w.setting === 'Download videos'); assert.equal(toggle.value, false);
		let release; const snapshots = [], pending = new Promise(resolve => { release = resolve; });
		plugin.saveData = async value => { snapshots.push(value); if (snapshots.length === 1) await pending; };
		const first = toggle.input(true), second = plugin.recordTagHistory(['new-tag'], []);
		await new Promise(resolve => setImmediate(resolve)); assert.equal(snapshots.length, 1);
		assert.deepEqual(plain(snapshots[0].lastManualTags), []);
		release(); await Promise.all([first, second]);
		assert.equal(snapshots.length, 2); assert.deepEqual(plain(snapshots[1].lastManualTags), ['new-tag']);
		plugin.failSettings = true; plugin.saveData = async () => { throw Error('disk full'); };
		await toggle.input(false); assert(h.notices.some(message => message.includes('Could not save settings')));
	}
});

test('closing an editor cancels window timers, including timer ID zero', async () => {
	const h = harness(), plugin = new h.Plugin(), scheduled = new Map(), cleared = [];
	let nextId = 0;
	h.timers.setTimeout = callback => { const id = nextId++; scheduled.set(id, callback); return id; };
	h.timers.clearTimeout = id => { cleared.push(id); scheduled.delete(id); };
	const container = new h.Element(), editor = new h.TemplateEditor(h.app, plugin, container, () => {});
	editor.load(); await editor.refreshPreview();
	const preview = container.querySelectorAll('.x-clipper-template-rendered')[0];
	assert.equal(preview.children[0].ownerDocument, container.ownerDocument);
	const input = h.widgets.find(w => w.setting === 'Markdown body');
	await input.input('first'); await input.input('second');
	assert.deepEqual(cleared, [0]);
	const callback = scheduled.get(1), count = h.renderCalls.length;
	editor.unload(); assert.deepEqual(cleared, [0, 1]); assert.equal(scheduled.size, 0);
	callback(); await new Promise(resolve => setImmediate(resolve)); assert.equal(h.renderCalls.length, count);
});

test('API retry uses the stable window timer without a popout window dependency', async () => {
	const h = harness(), waits = []; let requests = 0;
	h.timers.setTimeout = (callback, ms) => { waits.push(ms); callback(); return 1; };
	const data = await h.fetchPostData({ screenName: 'a', statusId: '123' }, async () => ++requests === 1
		? { status: 503, json: {} } : { status: 200, json: { tweet: { text: 'saved' } } });
	assert.equal(data.text, 'saved'); assert.equal(requests, 2); assert.deepEqual(waits, [2000]);
});
