const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, plain, post, note } = require('./helpers.cjs');
const sourceMedia = [
	{ kind: 'image', sourceUrl: 'https://pbs.twimg.com/media/a.jpg', index: 1 },
	{ kind: 'video', sourceUrl: 'https://video.twimg.com/a.mp4', index: 2 },
];
const response = type => ({ status: 200, headers: { 'Content-Type': type }, arrayBuffer: new ArrayBuffer(4) });

for (const images of [true, false]) for (const videos of [true, false]) for (const mode of ['omit', 'links', 'remote']) {
	test(`media policy images=${images} videos=${videos} mode=${mode}`, async () => {
		const h = harness(), plugin = new h.Plugin();
		const settings = h.normalizeSettings({ downloadImages: images, downloadVideos: videos, skippedMediaMode: mode });
		const calls = [], folders = [];
		const result = await h.downloadMedia(post({ media: sourceMedia }), settings, h.vault, path => plugin.ensureFolderExists(path, folders), async url => { calls.push(url); return response(url.includes('.mp4') ? 'video/mp4' : 'image/jpeg'); });
		assert.equal(calls.length, Number(images) + Number(videos));
		assert.equal(result.createdFiles.length, calls.length);
		assert.equal(folders.length, calls.length ? 2 : 0);
		const output = h.renderNote(note(post({ media: sourceMedia }), { media: result.items }), settings);
		assert.equal(output.includes('![[X_Posts/attachments/post_'), images || videos);
		if (!images) { assert.equal(output.includes('https://pbs.twimg.com'), mode !== 'omit'); assert.equal(output.includes('![Image'), mode === 'remote'); }
		if (!videos) { assert.equal(output.includes('https://video.twimg.com'), mode !== 'omit'); assert(!output.includes('![Video')); }
		for (const item of result.items) if (item.status === 'skipped') assert.equal(item.localPath, undefined);
	});
}

test('HTML, empty media and untrusted URLs never create an attachments directory', async () => {
	for (const kind of ['html', 'empty', 'host']) {
		const h = harness(), plugin = new h.Plugin(), folders = [];
		let calls = 0;
		const media = [{ ...sourceMedia[0], sourceUrl: kind === 'host' ? 'https://evil.test/a.jpg' : sourceMedia[0].sourceUrl }];
		const result = await h.downloadMedia(post({ media }), h.normalizeSettings(), h.vault, path => plugin.ensureFolderExists(path, folders), async () => { calls++; return kind === 'html' ? response('text/html') : { ...response('image/jpeg'), arrayBuffer: new ArrayBuffer(0) }; });
		assert.equal(result.items[0].status, 'failed'); assert.equal(result.createdFiles.length, 0); assert.equal(folders.length, 0);
		if (kind === 'host') assert.equal(calls, 0);
	}
});

function api(h, payload) {
	h.setRequest(async ({ url }) => {
		if (url.includes('api.fxtwitter')) return { status: 200, json: { tweet: { id: payload.id, text: payload.text, author: { name: payload.authorName, screen_name: payload.authorScreenName }, media: { all: payload.media.map(item => ({ type: item.kind === 'image' ? 'photo' : 'video', url: item.sourceUrl })) } } } };
		return response(url.includes('.mp4') ? 'video/mp4' : 'image/jpeg');
	});
}
function notes(h) { return h.vault.getMarkdownFiles(); }

test('different posts sharing the same author and preview never overwrite; repeated saves keep edits', async () => {
	const h = harness(), plugin = new h.Plugin(); plugin.settings.copyPathToClipboard = false;
	const first = post({ text: 'abcdefghijklmnopqrst first', media: sourceMedia }); api(h, first);
	await plugin.clipPost(first.url, false, '#one');
	const file = notes(h)[0]; file.content += '\nMY EDIT';
	const binaries = h.operations.filter(op => op[0] === 'binary').length;
	await plugin.clipPost(first.url, false, '#two');
	assert(file.content.endsWith('MY EDIT')); assert.equal(notes(h).length, 1); assert.equal(h.operations.filter(op => op[0] === 'binary').length, binaries);
	const second = post({ id: '999', url: 'https://x.com/alice/status/999', text: 'abcdefghijklmnopqrst second' }); api(h, second);
	await plugin.clipPost(second.url, false, '');
	assert.equal(notes(h).length, 2); assert(file.content.endsWith('MY EDIT'));
});

test('legacy notes are found by canonical ID without downloads or replacement', async () => {
	const h = harness(), plugin = new h.Plugin();
	await plugin.ensureFolderExists('X_Posts', []);
	const old = await h.vault.create('X_Posts/Old custom filename.md', '---\npost_url: "https://twitter.com/alice/status/123456789"\n---\nMy content');
	api(h, post({ media: sourceMedia }));
	await plugin.clipPost(post().url, false, '');
	assert.equal(notes(h).length, 1); assert(old.content.endsWith('My content')); assert(!h.operations.some(op => op[0] === 'binary'));
});

test('root folder saving, empty tag history and post-processing failures remain successful', async () => {
	const h = harness(), plugin = new h.Plugin();
	plugin.settings.postsFolder = ''; plugin.settings.lastManualTags = ['old'];
	h.clipboard.writeText = async () => { throw Error('denied'); }; h.app.failOpen = true; plugin.failSettings = true;
	api(h, post({ text: 'No hashtag' }));
	await plugin.clipPost(post().url, true, '');
	assert.equal(notes(h).length, 1); assert.equal(notes(h)[0].parent.path, '/'); assert.deepEqual(plain(plugin.settings.lastManualTags), []);
	assert(h.notices.some(n => n.includes('could not be copied'))); assert(h.notices.some(n => n.includes('could not be opened'))); assert(h.notices.some(n => n.includes('history could not')));
});

test('fully disabled media saves a note without media requests, binaries or attachments', async () => {
	const h = harness(), plugin = new h.Plugin();
	plugin.settings = h.normalizeSettings({ downloadImages: false, downloadVideos: false });
	let mediaCalls = 0;
	h.setRequest(async ({ url }) => { if (!url.includes('api.fxtwitter')) { mediaCalls++; throw Error('should not download'); } return { status: 200, json: { tweet: { text: 'hello', media: { photos: [{ url: sourceMedia[0].sourceUrl }], videos: [{ url: sourceMedia[1].sourceUrl }] } } } }; });
	await plugin.clipPost(post().url, false, '#tag');
	assert.equal(mediaCalls, 0); assert.equal(notes(h).length, 1); assert(!h.files.has('X_Posts/attachments')); assert(!notes(h)[0].content.includes('![['));
});

test('failed note writes clean up only newly created media and folders', async () => {
	const h = harness(), plugin = new h.Plugin();
	await plugin.ensureFolderExists('X_Posts/attachments', []);
	const existing = await h.vault.createBinary('X_Posts/attachments/keep.jpg', new ArrayBuffer(1));
	api(h, post({ media: sourceMedia })); h.vault.failNote = true;
	await assert.rejects(plugin.clipPost(post().url, false, ''), /disk full/);
	assert.equal(h.files.get(existing.path), existing); assert.equal(h.files.size, 4); assert.equal(notes(h).length, 0);
	h.vault.failNote = false; await plugin.clipPost(post().url, false, ''); assert.equal(notes(h).length, 1);
});

test('all failed binary writes leave text note and remove newly created empty attachments', async () => {
	const h = harness(), plugin = new h.Plugin(); api(h, post({ media: sourceMedia })); h.vault.failBinary = true;
	await plugin.clipPost(post().url, false, '');
	assert.equal(notes(h).length, 1); assert(!h.files.has('X_Posts/attachments')); assert(!notes(h)[0].content.includes('![[')); assert(notes(h)[0].content.includes('download failed'));
});

test('a file occupying the posts folder fails before media requests', async () => {
	const h = harness(), plugin = new h.Plugin(); const blocker = h.insert(new h.TFile('X_Posts', 'do not delete'));
	api(h, post({ media: sourceMedia }));
	await assert.rejects(plugin.clipPost(post().url, false, ''), /file already occupies/);
	assert.equal(h.files.get('X_Posts'), blocker); assert(!h.operations.some(op => op[0] === 'binary'));
});

test('invalid saved templates fall back without overwriting their source', async () => {
	const h = harness(), plugin = new h.Plugin();
	plugin.settings = h.normalizeSettings({ templateMode: 'custom', noteTemplate: '{{unknown}}' }); api(h, post());
	await plugin.clipPost(post().url, false, '');
	assert.equal(plugin.settings.noteTemplate, '{{unknown}}'); assert(notes(h)[0].content.includes('Original Tweet')); assert(h.notices.some(n => n.includes('using the default')));
});

test('a settings snapshot keeps media policy stable while the request is pending', async () => {
	const h = harness(), plugin = new h.Plugin(); plugin.settings.downloadImages = false;
	let release; const pending = new Promise(resolve => { release = resolve; }); let calls = 0;
	h.setRequest(async () => { calls++; await pending; return { status: 200, json: { tweet: { text: 'hello', media: { photos: [{ url: sourceMedia[0].sourceUrl }] } } } }; });
	const save = plugin.clipPost(post().url, false, '');
	await assert.rejects(plugin.clipPost(post().url, false, ''), /already/);
	plugin.settings.downloadImages = true; release(); await save;
	assert.equal(calls, 1); assert(!h.files.has('X_Posts/attachments'));
});

test('existing media filenames are never overwritten', async () => {
	const h = harness(), plugin = new h.Plugin(); await plugin.ensureFolderExists('X_Posts/attachments', []);
	const old = await h.vault.createBinary('X_Posts/attachments/post_123456789_image_1.jpg', new ArrayBuffer(99));
	api(h, post({ media: [sourceMedia[0]] })); await plugin.clipPost(post().url, false, '');
	assert.equal(old.content.byteLength, 99); assert.equal(h.files.get(old.path), old);
	assert(notes(h)[0].content.includes('post_123456789_image_1_1.jpg'));
});

test('rollback removes newly created folders but keeps newly referenced attachments', async () => {
	const h = harness(), plugin = new h.Plugin(); api(h, post({ media: sourceMedia })); h.vault.failNote = true;
	await assert.rejects(plugin.clipPost(post().url, false, ''), /disk full/); assert.equal(h.files.size, 1);
	const create = h.vault.create;
	h.vault.create = async (...args) => {
		const binary = [...h.files.values()].find(file => file instanceof h.TFile && file.extension === 'jpg');
		h.app.metadataCache.resolvedLinks = { 'other.md': { [binary.path]: 1 } };
		return create(...args);
	};
	await assert.rejects(plugin.clipPost(post().url, false, ''), /disk full/);
	assert([...h.files.values()].some(file => file instanceof h.TFile && file.extension === 'jpg'));
	assert(![...h.files.values()].some(file => file instanceof h.TFile && file.extension === 'mp4'));
});

test('special MIME names cannot use inherited object properties as extensions', async () => {
	const h = harness(), plugin = new h.Plugin(), folders = [];
	const result = await h.downloadMedia(post({ media: [sourceMedia[0]] }), h.normalizeSettings(), h.vault, path => plugin.ensureFolderExists(path, folders), async () => response('__proto__'));
	assert.equal(result.items[0].status, 'failed'); assert.equal(folders.length, 0);
});

test('rollback honors trash preferences without permanently deleting files', async () => {
	const h = harness(), plugin = new h.Plugin(); api(h, post({ media: sourceMedia }));
	h.vault.failNote = true;
	await assert.rejects(plugin.clipPost(post().url, false, ''), /disk full/);
	assert.equal(h.operations.filter(operation => operation[0] === 'trash').length, 4);
	assert(!h.operations.some(operation => operation[0] === 'delete')); assert.equal(h.files.size, 1);
});

test('failed trash cleanup retains files and reports a warning without a permanent-delete fallback', async () => {
	const h = harness(), plugin = new h.Plugin(); api(h, post({ media: sourceMedia }));
	h.vault.failNote = true; h.app.failTrash = true;
	await assert.rejects(plugin.clipPost(post().url, false, ''), /disk full/);
	assert(h.notices.some(message => message.includes('could not be cleaned up')));
	assert(!h.operations.some(operation => operation[0] === 'delete'));
	assert.equal([...h.files.values()].filter(file => file instanceof h.TFile).length, 2);
});

test('cleanup skips replacement objects, referenced files and non-empty folders', async () => {
	const h = harness(), plugin = new h.Plugin(), folders = [];
	await plugin.ensureFolderExists('a/b', folders);
	const original = await h.vault.createBinary('a/b/replaced.jpg', new ArrayBuffer(1));
	const replacement = new h.TFile(original.path, new ArrayBuffer(2)); h.files.set(original.path, replacement);
	const referenced = await h.vault.createBinary('a/b/referenced.jpg', new ArrayBuffer(1));
	h.app.metadataCache.resolvedLinks = { 'other.md': { [referenced.path]: 1 } };
	const snapshots = [original, referenced].map(file => ({ file, path: file.path, mtime: file.stat.mtime, size: file.stat.size }));
	assert.equal(await h.cleanup(h.app, snapshots, folders), 0);
	assert.equal(h.files.get(original.path), replacement); assert.equal(h.files.get(referenced.path), referenced);
	assert(h.files.has('a/b')); assert(!h.operations.some(operation => operation[0] === 'trash'));
});

test('rollback keeps renamed attachments and files modified in place during the save', async () => {
	for (const change of ['rename', 'mtime', 'size']) {
		const h = harness(), plugin = new h.Plugin(); api(h, post({ media: sourceMedia }));
		const image = 'X_Posts/attachments/post_123456789_image_1.jpg';
		h.vault.create = async () => {
			const file = h.files.get(image);
			if (change === 'rename') {
				h.files.delete(image);
				file.path = 'X_Posts/attachments/renamed.jpg';
				h.files.set(file.path, file);
			} else file.stat[change]++;
			throw Error('disk full');
		};
		await assert.rejects(plugin.clipPost(post().url, false, ''), /disk full/);
		assert(h.files.has(change === 'rename' ? 'X_Posts/attachments/renamed.jpg' : image));
		assert.deepEqual(h.operations.filter(op => op[0] === 'trash'), [['trash', 'X_Posts/attachments/post_123456789_video_2.mp4']]);
	}
});

test('moving an attachment during a later download prevents a broken note', async () => {
	const h = harness(), plugin = new h.Plugin(); api(h, post({ media: sourceMedia }));
	const createBinary = h.vault.createBinary;
	const original = 'X_Posts/attachments/post_123456789_image_1.jpg';
	const moved = 'X_Posts/attachments/moved.jpg';
	h.vault.createBinary = async (path, buffer) => {
		if (path.endsWith('.mp4')) {
			const file = h.files.get(original);
			h.files.delete(original); file.path = moved; h.files.set(moved, file);
		}
		return createBinary(path, buffer);
	};
	await assert.rejects(plugin.clipPost(post().url, false, ''), /attachment changed/i);
	assert.equal(notes(h).length, 0);
	assert(h.files.has(moved));
	assert(!h.files.has('X_Posts/attachments/post_123456789_video_2.mp4'));
});

test('rollback keeps an empty folder renamed by the user', async () => {
	const h = harness(), plugin = new h.Plugin(), folders = [];
	await plugin.ensureFolderExists('original', folders);
	const folder = h.files.get('original');
	h.files.delete('original'); folder.path = 'renamed'; h.files.set(folder.path, folder);
	assert.equal(await h.cleanup(h.app, [], folders), 0);
	assert.equal(h.files.get('renamed'), folder);
});

test('duplicate lookup only inspects Markdown files directly in the selected folder', async () => {
	const h = harness(), plugin = new h.Plugin();
	await plugin.ensureFolderExists('X_Posts/sub', []);
	const content = '---\npost_url: "' + post().url + '"\n---\n';
	const root = await h.vault.create('root.md', content);
	await h.vault.create('X_Posts/sub/nested.md', content);
	await h.vault.createBinary('X_Posts/image.jpg', new ArrayBuffer(1));
	const old = await h.vault.create('X_Posts/legacy.md', content);
	h.vault.getMarkdownFiles = () => assert.fail('unexpected vault scan');
	const checked = [], cache = h.app.metadataCache.getFileCache;
	h.app.metadataCache.getFileCache = file => { checked.push(file.path); return cache(file); };
	assert.equal(await h.findExisting(h.app, post(), 'missing'), undefined);
	assert.equal(await h.findExisting(h.app, post(), 'X_Posts'), old);
	assert.equal(await h.findExisting(h.app, post(), ''), root);
	assert.deepEqual(checked, [old.path, root.path]);
});

test('cold cache uses legacy frontmatter and respects conflicting IDs before choosing a suffix', async () => {
	const h = harness(), name = 'Alice - post (123456789).md';
	h.app.metadataCache.getFileCache = () => null;
	const other = await h.vault.create(name, '---\npost_url: https://x.com/alice/status/999\n---\n');
	assert.equal(await h.findExisting(h.app, post(), ''), undefined);
	const saved = await h.savePostAsNote(h.vault, name, '', 'content', new AbortController().signal);
	assert.equal(saved.path, 'Alice - post (123456789) 1.md');
	assert.equal(h.files.get(name), other);
	assert.equal(await h.findExisting(h.app, post(), ''), saved);
	const legacy = await h.vault.create('Alice - Old title....md', '---\npost_url: https://twitter.com/alice/status/456\n---\n');
	assert.equal(await h.findExisting(h.app, post({ id: '456', text: 'Old title' }), ''), legacy);
});

test('a cancellation during a filename collision prevents further writes', async () => {
	const h = harness(), controller = new AbortController(), create = h.vault.create;
	h.vault.create = async path => {
		await create(path, 'other note');
		controller.abort();
		throw Error('exists');
	};
	await assert.rejects(h.savePostAsNote(h.vault, 'note.md', '', 'new note', controller.signal), /cancel/i);
	assert.deepEqual(h.operations, [['note', 'note.md']]);
	assert.equal(h.files.get('note.md').content, 'other note');
});
