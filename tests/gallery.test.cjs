const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, plain, post, note } = require('./helpers.cjs');

const folder = 'X_Posts';
const first = 'X_Posts/attachments/post_123456789_image_1.jpg';
const second = 'X_Posts/attachments/post_123456789_image_2.png';
function metadata(h, file) {
	const fm = h.frontmatter(file.content);
	const embeds = [...file.content.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)].map(match => ({
		link: match[1], position: { start: { offset: match.index }, end: { offset: match.index + match[0].length } },
	}));
	const tags = [...file.content.matchAll(/(?:^|\s)(#[\p{L}\d/_-]+)/gu)].map(m => ({ tag: m[1] }));
	return { frontmatter: fm, embeds, tags };
}

async function setup() {
	const h = harness(), plugin = new h.Plugin();
	await plugin.ensureFolderExists(folder + '/attachments', []);
	const cache = h.app.metadataCache;
	cache.getFileCache = file => metadata(h, file);
	cache.getFirstLinkpathDest = (path, from) => h.files.get(path) ?? h.files.get(from.slice(0, from.lastIndexOf('/') + 1) + path) ?? null;
	h.mock.getAllTags = cache => [...(cache.frontmatter?.tags ?? []), ...cache.tags.map(t => t.tag)];
	h.mock.parseLinktext = link => ({ path: link.split('#')[0] });
	h.mock.getFrontMatterInfo = text => ({ contentStart: text.match(/^---\n[\s\S]*?\n---\n/)?.[0].length ?? 0 });
	h.vault.getResourcePath = file => 'app://vault/' + file.path;
	h.filesA = [first, second].map(path => h.insert(new h.TFile(path, new ArrayBuffer(1))));
	const media = [first, second].map((localPath, i) => ({ kind: 'image', sourceUrl: 'https://pbs.twimg.com/' + i + '.jpg', index: i + 1, localPath, status: 'downloaded' }));
	const data = note(post({ media, text: '粒子の流れ particle_flow #VEX' }), { media, manualTags: ['Houdini'], autoTags: ['VEX'] });
	h.a = await h.vault.create(folder + '/Particle studies.md', h.renderNote(data, plugin.settings) + '\n#houdini #art/3d');
	h.b = await h.vault.create(folder + '/City.md', '---\npost_url: https://twitter.com/bob/status/999?x=1\ndate_saved: "2025-01-01"\ntags: [Houdini]\n---\nCity blocks\n![[attachments/missing.jpg|320]]');
	h.operations.length = 0;
	h.catalog = () => h.readGallery(h.app, folder);
	h.search = new h.GallerySearch(h.app);
	h.run = (text, tags = [], match = 'AND') => h.search.run(h.catalog().posts, { text, tags, match }, new AbortController().signal);
	return h;
}

test('catalog reads existing notes without network, body reads, writes or a full vault scan', async () => {
	const h = await setup();
	h.vault.getMarkdownFiles = h.vault.cachedRead = () => assert.fail('unexpected scan or file read');
	const { posts, pending, skipped } = h.catalog();
	assert.deepEqual(plain(posts.map(p => p.id)), ['123456789', '999']);
	assert.equal(pending + skipped, 0);
	assert.equal(posts[0].author, 'Alice');
	assert.deepEqual(plain(posts[0].tags), ['Houdini', 'VEX', 'art/3d']);
	assert.equal(posts[0].media[1].file, h.filesA[1]);
	assert.equal(posts[1].media[0].file, null);
	assert.equal(posts[1].url, 'https://x.com/bob/status/999');
	assert.deepEqual(plain(h.galleryTags(posts)[0]), { name: 'Houdini', count: 2 });
	assert.equal((await h.run('#art')).matches.length, 1);
	assert.deepEqual(h.operations, []);
});

test('root scope, generated names, cold cache, broken notes and exact string IDs', async () => {
	const h = await setup();
	const id = '1890123456789012345';
	await h.vault.create('A - custom (' + id + ') 1.md', 'No properties');
	await h.vault.create('Journal (2026).md', 'unrelated');
	await h.vault.create('Other.md', '---\npost_url: https://example.org/status/123\n---');
	assert.deepEqual(plain(h.readGallery(h.app, '').posts.map(p => p.id)), [id]);
	assert.equal(h.readGallery(h.app, 'absent').posts.length, 0);
	const original = h.app.metadataCache.getFileCache;
	h.app.metadataCache.getFileCache = file => { if (file === h.a) return null; throw Error('cache unavailable'); };
	assert.deepEqual(plain(h.catalog()), { posts: [], pending: 1, skipped: 1 });
	h.app.metadataCache.getFileCache = original;
	assert.equal(h.catalog().posts.length, 2);
});

test('local embeds and image_paths merge per note, including video and ignoring remote embeds', async () => {
	const h = await setup();
	h.a.content = '---\npost_url: https://x.com/i/status/123\nimage_paths: [' + first + ', ' + second + ', 42]\n---\n![[attachments/post_123456789_image_1.jpg|320]] ![[' + first + ']] ![[https://pbs.twimg.com/x.jpg]] ![[clip.mp4]] ![[doc.md]]';
	const images = h.catalog().posts.find(p => p.id === '123').media;
	assert.deepEqual(plain(images.map(i => i.path)), [first, 'clip.mp4', second]);
	h.files.delete(first);
	assert.equal(h.catalog().posts.find(p => p.id === '123').media[0].file, null);
});

test('video_paths and embeds deduplicate and video filename search respects tags', async () => {
	const h = await setup();
	const path = 'X_Posts/attachments/flow.MP4';
	const file = h.insert(new h.TFile(path, new ArrayBuffer(1)));
	h.a.content = '---\npost_url: https://x.com/i/status/123\ntags: [Motion]\nvideo_paths: [' + path + ', absent.webm, test.mov]\n---\n![[attachments/flow.MP4|400]] ![[https://example.com/remote.mp4]]';
	const media = h.catalog().posts.find(p => p.id === '123').media;
	assert.deepEqual(plain(media.map(m => m.path)), [path, 'absent.webm', 'test.mov']);
	assert(media.every(m => m.kind === 'video'));
	assert.equal(media[0].file, file);
	assert.equal(media[1].file, null);
	assert.equal((await h.run('#mot flow.mp4')).matches[0].media.length, 1);
	assert.equal((await h.run('#other flow.mp4')).matches.length, 0);
});

test('mixed gallery sizes muted video tiles, filters by kind and releases the player', async () => {
	const h = await setup();
	const path = 'X_Posts/attachments/particle.webm';
	h.insert(new h.TFile(path, new ArrayBuffer(1)));
	h.a.content += '\n![[' + path + ']]';
	const { view } = openGallery(h, 'Media');
	await tick();
	const click = name => view.controls.querySelectorAll('.xc-gallery-bar')[0].children.find(el => el.text === name).events.click();
	const tiles = view.results.querySelectorAll('.xc-gallery-image');
	assert.equal(tiles.length, 3);
	const video = tiles[2].children[0];
	assert.equal(video.tag, 'video');
	assert(video.muted && !video.autoplay);
	Object.assign(video, { videoWidth: 800, videoHeight: 400 });
	video.events.loadedmetadata();
	assert.equal(parseFloat(tiles[2].style.height), parseFloat(tiles[2].style.width) / 2);
	tiles[2].events.click();
	const player = view.details.querySelectorAll('.xc-gallery-player')[0];
	assert.equal(player.src, 'app://vault/' + path);
	assert(player.controls && player.playsInline && !player.autoplay);
	view.details.querySelectorAll('.xc-gallery-back')[0].events.click();
	assert(player.paused);
	tiles[0].events.click();
	assert(player.reloaded && !player.src);
	click('Images'); await tick();
	assert.match(view.status.text, /Images · 2/);
	click('Videos'); await tick();
	assert.match(view.status.text, /Videos · 1/);
	const active = view.details.querySelectorAll('.xc-gallery-player')[0];
	await view.onClose();
	assert(active.paused && active.reloaded && !active.src);
});

test('mouse hover plays one muted thumbnail, handles late failures and resets on leave or close', async () => {
	const h = await setup();
	const path = 'X_Posts/attachments/demo.mp4';
	h.insert(new h.TFile(path, new ArrayBuffer(1)));
	h.a.content += '\n![[' + path + ']]';
	const { view } = openGallery(h, 'Media');
	await tick();
	const card = view.results.querySelectorAll('.xc-gallery-image')[2];
	const [video, badge] = card.children;
	let reject, calls = 0;
	video.readyState = 1;
	video.play = () => {
		assert(video.muted && video.loop);
		video.paused = false;
		return ++calls === 1 ? new Promise((_, fail) => { reject = fail; }) : Promise.resolve();
	};
	const mouse = { pointerType: 'mouse' };
	view.options = { ...view.options, galleryHover: false };
	card.events.pointerenter(mouse);
	assert.equal(calls, 0);
	view.options.galleryHover = true;
	card.events.pointerenter({ pointerType: 'touch' });
	assert.equal(calls, 0);
	card.events.pointerenter(mouse);
	video.currentTime = 2;
	card.events.pointerleave();
	assert(video.paused && !badge.hidden);
	assert.equal(video.currentTime, 0.1);
	card.events.pointerenter(mouse);
	reject(Error('interrupted'));
	await tick();
	assert(!video.paused && badge.hidden);
	card.events.click();
	assert(video.paused && !badge.hidden);
	const player = view.details.querySelectorAll('.xc-gallery-player')[0];
	video.play = () => Promise.reject(Error('blocked'));
	card.events.pointerenter(mouse);
	await tick();
	assert(video.paused && !badge.hidden);
	const thumb = view.details.querySelectorAll('.xc-gallery-strip')[0].children[2];
	const sibling = thumb.children[0];
	sibling.play = async () => { sibling.paused = false; };
	thumb.events.pointerenter(mouse);
	await tick();
	assert(sibling.muted && !sibling.paused && !player.paused && !player.muted);
	await view.onClose();
	assert(sibling.paused);
});

test('AND/OR combines exact chips and typed tag prefixes independently from all text terms', async () => {
	const h = await setup();
	assert.equal((await h.run('', ['Houdini', 'VEX'])).matches.length, 1);
	assert.equal((await h.run('#vex', ['Houdini'], 'OR')).matches.length, 2);
	assert.equal((await h.run('CITY #vex', ['Houdini'], 'OR')).matches[0].id, '999');
	assert.equal((await h.run('＃ＨＯＵ 粒子 ＡＬＩＣＥ')).matches.length, 1);
	assert.equal((await h.run('particle_flow #art/3')).matches.length, 1);
	assert.equal((await h.run('', ['art'])).matches.length, 0);
	assert.equal((await h.run('city 粒子')).matches.length, 0);
	assert.equal((await h.run('studies.md')).matches.length, 1);
});

test('filename matching is per image, body caching is session-local and invalidated on edits', async () => {
	const h = await setup(), read = h.vault.cachedRead;
	let reads = 0;
	h.vault.cachedRead = async file => { reads++; return read(file); };
	const result = await h.run('#vex 粒子 image_2.png');
	assert.deepEqual(plain(result.matches[0].media.map(i => i.path)), [second]);
	assert.equal((await h.run('#vex image_1.jpg image_2.png')).matches.length, 0);
	assert.equal(reads, 1);
	h.a.content += '\n追加テキスト';
	h.search.invalidate(h.a);
	assert.equal((await h.run('#vex 追加')).matches.length, 1);
	assert.equal(reads, 2);
});

test('failed text reads preserve filename matches and cancellation stops the next read', async () => {
	const h = await setup(), controller = new AbortController();
	h.vault.cachedRead = async () => { throw Error('unavailable'); };
	const result = await h.run('image_1.jpg');
	assert.equal(result.unreadable, 2);
	assert.equal(result.matches[0].media.length, 1);
	let reads = 0;
	h.vault.cachedRead = async () => { reads++; controller.abort(); return 'match'; };
	const aborted = await h.search.run(h.catalog().posts, { text: 'match', tags: [], match: 'AND' }, controller.signal);
	assert.equal(reads, 1);
	assert.equal(aborted.matches.length, 0);
});

function openGallery(h, mode, settings) {
	const handlers = new Map();
	h.app.metadataCache.on = h.vault.on = (event, fn) => { handlers.set(event, fn); return () => handlers.delete(event); };
	const view = new h.GalleryView({ app: h.app }, folder, new AbortController().signal, settings);
	if (mode) view.mode = mode;
	void view.onOpen();
	return { view, handlers };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('All posts shows legacy short links, animated GIFs, photos and video-only covers together', async () => {
	const h = await setup();
	for (const file of ['loop.GIF', 'movie.mp4', 'still.webp']) {
		h.insert(new h.TFile(folder + '/attachments/' + file, new ArrayBuffer(1)));
	}
	await h.vault.create(folder + '/old.md', '---\ntweet_url: https://twitter.com/artist/status/321\n---\n![[loop.GIF|320]]');
	await h.vault.create(folder + '/mixed.md', '---\npost_url: https://x.com/artist/status/322\n---\n![[movie.mp4]] ![[still.webp]]');
	await h.vault.create(folder + '/film.md', '---\ntweet_url: https://x.com/artist/status/323\n---\n![[movie.mp4]]');
	const { view } = openGallery(h);
	await tick();
	assert.match(view.status.text, /All posts · 5/);
	const covers = new Map([...view.cards].map(([row, card]) => [row.post.id, card.children[0]]));
	assert.equal(covers.get('123456789').tag, 'img');
	assert.equal(covers.get('321').src, 'app://vault/X_Posts/attachments/loop.GIF');
	assert.equal(covers.get('322').src, 'app://vault/X_Posts/attachments/still.webp');
	assert.equal(covers.get('323').tag, 'video');
	const mixed = view.rows.find(row => row.post.id === '322');
	view.cards.get(mixed).click();
	assert.equal(view.details.querySelectorAll('.xc-gallery-preview')[0].children[0].src, covers.get('322').src);
	view.details.querySelectorAll('.xc-gallery-strip')[0].children[0].click();
	assert.equal(view.details.querySelectorAll('.xc-gallery-player').length, 1);
	view.tabs.get('Images').click(); await tick();
	assert.match(view.status.text, /Images · 4/);
	assert(view.rows.some(row => row.attachment.path.endsWith('loop.GIF')));
	await view.onClose();
});

test('current URL takes precedence and remote or invalid legacy paths do not become local thumbnails', async () => {
	const h = await setup();
	const note = await h.vault.create(folder + '/legacy.md', '---\npost_url: https://x.com/a/status/345\ntweet_url: https://x.com/a/status/346\nimage_paths: ' + first + '\n---\n![[https://example.org/remote.gif]]');
	const post = h.catalog().posts.find(p => p.note === note);
	assert.equal(post.id, '345');
	assert.equal(post.media.length, 1);
	assert.equal(post.media[0].file, h.filesA[0]);
	note.content = '---\ntweet_url: https://example.com/a/status/123\n---';
	assert(!h.catalog().posts.some(p => p.note === note));
});

test('all posts opens with one tile per note, including missing and text-only posts', async () => {
	const h = await setup();
	await h.vault.create(folder + '/Text.md', '---\npost_url: https://x.com/ki/status/222\ntags: [plain, demo, study, other, example, top, final]\n---\nNo local media');
	const { view } = openGallery(h);
	await tick();
	const click = name => view.controls.querySelectorAll('.xc-gallery-bar').flatMap(el => el.children).find(el => el.text === name).events.click();
	assert.match(view.status.text, /All posts · 3/);
	assert.equal(view.results.querySelectorAll('.xc-gallery-image').length, 3);
	assert.equal(view.results.querySelectorAll('.xc-gallery-text').length, 2);
	assert(view.tagList.children.length > 6);
	const group = view.shell.querySelectorAll('.xc-gallery-group')[0];
	group.events.click();
	assert(view.tagList.children.some(section => section.children[0].text === 'art'));
	group.events.click();
	await view.tagInput.input('#FIN');
	assert.equal(view.tagList.children.length, 1);
	assert.equal(view.tagList.children[0].text, '#final');
	assert.match(view.status.text, /All posts · 3/);
	view.tagList.children[0].events.click(); await tick();
	click('Text'); await tick();
	assert.match(view.status.text, /Text · 1/);
	assert.equal(view.results.querySelectorAll('.xc-gallery-summary')[0].text, 'No local media');
	click('List'); await tick();
	assert.equal(h.observers.size, 2);
	assert.equal(view.results.querySelectorAll('.xc-gallery-item').length, 1);
	assert.equal(view.selected.post.id, '222');
	click('Videos'); await tick();
	assert.match(view.status.text, /Videos · 0/);
	click('Clear all'); await tick();
	assert.match(view.status.text, /All posts · 3/);
	assert.equal(view.results.querySelectorAll('.xc-gallery-item').length, 3);
	click('Thumbnails');
	assert.equal(h.observers.size, 1);
	await view.onClose();
});

test('gallery changes modes, handles metadata and file events, and releases all listeners', async () => {
	const h = await setup();
	let timer;
	h.timers.setTimeout = fn => { timer = fn; return 0; };
	h.timers.clearTimeout = () => { timer = undefined; };
	const { view, handlers } = openGallery(h, 'Media');
	await tick();
	const buttons = () => view.controls.querySelectorAll('.xc-gallery-bar').flatMap(el => el.children);
	const click = name => buttons().find(el => el.text === name).events.click();
	assert.match(view.status.text, /Media · 2/);
	click('Missing'); await tick(); assert.match(view.status.text, /Missing · 1/);
	click('All posts'); await tick(); assert.match(view.status.text, /All posts · 2/);
	view.tagList.children.find(el => el.text === '#VEX').events.click(); await tick(); assert.match(view.status.text, /All posts · 1/);
	h.b.content += '\n#VEX';
	handlers.get('changed')(h.b); timer(); await tick();
	assert.match(view.status.text, /All posts · 2/);
	click('Media'); await tick();
	await h.vault.delete(h.filesA[0]); handlers.get('delete')(h.filesA[0]); timer(); await tick();
	assert.match(view.status.text, /Media · 1/);
	const old = h.a.path;
	h.a.path = 'Moved.md'; h.a.parent.children = h.a.parent.children.filter(f => f !== h.a);
	handlers.get('rename')(h.a, old); timer(); await tick();
	assert.match(view.status.text, /Media · 0/);
	handlers.get('create')(h.a);
	handlers.get('changed')(h.b);
	await view.onClose();
	assert.equal(handlers.size, 0); assert.equal(timer, undefined);
});

test('stale results cannot replace a newer query or update a closed view', async () => {
	const h = await setup(), { view } = openGallery(h, 'Media');
	await tick();
	let resolve;
	h.vault.cachedRead = () => new Promise(done => { resolve = done; });
	view.query.text = 'slow'; const slow = view.refresh();
	await tick();
	assert.equal(typeof resolve, 'function');
	view.query.text = '#VEX'; await view.refresh();
	resolve('none'); await slow;
	assert.match(view.status.text, /Media · 2/);
	resolve = undefined;
	view.query.text = 'late'; const late = view.refresh();
	await tick();
	assert.equal(typeof resolve, 'function');
	await view.onClose(); resolve('late'); await late;
	assert.equal(view.contentEl.children.length, 0);
});

test('masonry packs the shortest column with a six pixel gutter and keeps natural proportions', () => {
	const { masonryLayout } = harness();
	const { tiles, height } = masonryLayout(600, [1, 2, 0.5, 1]);
	assert.deepEqual(plain(tiles[3]), { top: 104, left: 404, width: 196, height: 196 });
	assert.equal(height, 392);
	assert.equal(masonryLayout(0, [1]).tiles.length, 0);
	assert.equal(masonryLayout(200, [NaN, 2]).tiles[1].top, 206);
	assert.equal(masonryLayout(390, [1, 2]).tiles[1].left, 198);
});

test('image loads and pane resizes update placement until the gallery closes', async () => {
	const h = await setup(), { view } = openGallery(h, 'Media');
	await tick();
	const [observer] = h.observers;
	assert.equal(observer.el, view.results);
	const grid = view.results.querySelectorAll('.xc-gallery-grid')[0];
	const [a, b] = grid.children;
	grid.clientWidth = 390;
	observer.callback();
	assert.equal(b.style.left, '198px');
	const image = a.children[0];
	Object.assign(image, { naturalWidth: 400, naturalHeight: 200 });
	image.events.load();
	assert.equal(a.style.height, '96px');
	grid.clientWidth = 200;
	observer.callback();
	assert.equal(b.style.top, '106px');
	await view.onClose();
	assert.equal(h.observers.size, 0);
	grid.clientWidth = 500;
	observer.callback();
	assert.equal(b.style.top, '106px');
});

test('detail navigation synchronizes the selected tile and returns to the gallery', async () => {
	const h = await setup(), { view } = openGallery(h, 'Media');
	await tick();
	const cards = view.results.querySelectorAll('.xc-gallery-image');
	cards[0].events.click();
	assert(view.shell.classes.has('show-details'));
	view.details.querySelectorAll('.xc-gallery-strip')[0].children[1].events.click();
	assert.deepEqual(cards.map(card => card.attributes['aria-pressed']), ['false', 'true']);
	assert.equal(view.details.querySelectorAll('.xc-gallery-preview')[0].children[0].src, 'app://vault/' + second);
	view.details.querySelectorAll('.xc-gallery-back')[0].events.click();
	assert(!view.shell.classes.has('show-details'));
	assert.deepEqual(h.operations, []);
	await view.onClose();
});

test('a delayed first excerpt cannot replace the newly selected post', async () => {
	const h = await setup();
	h.insert(new h.TFile('X_Posts/attachments/missing.jpg', new ArrayBuffer(1)));
	let finish;
	h.vault.cachedRead = file => file === h.a ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(file.content);
	const { view } = openGallery(h, 'Media');
	await tick();
	view.results.querySelectorAll('.xc-gallery-image')[2].events.click();
	await tick();
	finish(h.a.content);
	await tick();
	assert.match(view.details.querySelectorAll('.xc-gallery-excerpt')[0].text, /City blocks/);
	await view.onClose();
});

test('infinite scroll appends remaining thumbnails without replacing selection or reopening details', async () => {
	const h = await setup();
	for (let i = 0; i < 23; i++) {
		const path = folder + '/img' + i + '.webp';
		h.insert(new h.TFile(path, new ArrayBuffer(1)));
		h.a.content += '\n![[' + path + ']]';
	}
	const { view, handlers } = openGallery(h, 'Media');
	await tick();
	assert.match(view.status.text, /Media · 25/);
	assert.equal(view.results.querySelectorAll('.xc-gallery-image').length, 24);
	const [observer] = h.intersections;
	assert.equal(observer.options.root, view.results);
	const firstCard = view.results.querySelectorAll('.xc-gallery-image')[0], firstPreview = view.details.children[0];
	view.results.scrollTop = 320;
	observer.fire(false);
	assert.equal(view.cards.size, 24);
	observer.fire();
	observer.fire();
	assert.equal(h.intersections.size, 0);
	assert.equal(view.details.children[0], firstPreview);
	assert.equal(view.results.scrollTop, 320);
	const previews = view.results.querySelectorAll('.xc-gallery-image');
	assert.equal(previews.length, 25);
	assert.equal(previews[0], firstCard);
	assert.equal(previews[24].children[0].src, 'app://vault/X_Posts/img22.webp');
	previews[24].events.click();
	assert.deepEqual(h.operations, []);
	view.details.querySelectorAll('.xc-gallery-preview')[0].events.click();
	await tick();
	assert.deepEqual(h.operations, [['open', 'X_Posts/img22.webp']]);
	assert(handlers.size > 0);
	await view.onClose();
	assert.equal(handlers.size, 0);
});

async function manyNotes() {
	const h = await setup();
	for (let i = 0; i < 55; i++) {
		await h.vault.create(folder + '/note' + i + '.md', '---\npost_url: https://x.com/a/status/' + (3000+i) + '\n---\nText ' + i);
	}
	return h;
}

test('automatic batches stop at the end and stale callbacks cannot append after filtering or close', async () => {
	const h = await manyNotes(), { view } = openGallery(h);
	await tick();
	const [first] = h.intersections;
	first.fire(); first.fire();
	assert.equal(view.cards.size, 48);
	const [second] = h.intersections;
	second.fire();
	assert.equal(view.cards.size, 57);
	assert.equal(h.intersections.size, 0);
	view.tabs.get('Text').click(); await tick();
	const [old] = h.intersections;
	assert.equal(view.cards.size, 24);
	view.query.text = 'Text 54'; await view.refresh();
	old.fire();
	assert.equal(view.cards.size, 1);
	view.query.text = ''; await view.refresh();
	const [live] = h.intersections;
	await view.onClose();
	live.fire();
	assert.equal(view.cards.size, 0);
	assert.equal(h.intersections.size, 0);
});

test('list batches support manual loading, settings updates and selected rows past the first batch', async () => {
	const h = await manyNotes();
	const options = h.normalizeSettings({ galleryInitialSize:12, galleryBatchSize:24, galleryAutoLoad:false });
	const {view} = openGallery(h, undefined, options); await tick();
	const layout = name => view.controls.querySelectorAll('.xc-gallery-views')[0].children.find(el=>el.text===name).click();
	layout('List');
	assert.equal(h.intersections.size, 0);
	assert.equal(view.cards.size, 12);
	view.results.querySelectorAll('.xc-gallery-footer')[0].children[1].click();
	assert.equal(view.cards.size, 36);
	const row = view.rows[31];
	view.cards.get(row).click();
	options.galleryAutoLoad = true; view.updateOptions();
	assert.equal(h.intersections.size, 1);
	layout('Thumbnails');
	assert.equal(view.selected, row);
	assert(view.cards.has(row));
	await view.onClose();
});

test('remembered default view reopens at its last position without persisting search terms', async () => {
	const h = await manyNotes(), saved = new Map();
	h.app.loadLocalStorage = key => saved.get(key);
	h.app.saveLocalStorage = (key,value) => saved.set(key,value);
	const { view } = openGallery(h); await tick();
	[...h.intersections][0].fire();
	view.results.scrollTop = 1600;
	view.query.text = 'secret'; await view.refresh();
	await view.onClose();
	assert(!JSON.stringify([...saved.values()]).includes('secret'));
	const next = openGallery(h).view; await tick();
	assert.equal(next.results.scrollTop, 1600);
	assert.equal(next.feed.loaded, 48);
	assert(next.cards.size < 48);
	await next.onClose();
});

test('tag chips include counts and list excerpts keep the full post in the details pane', async () => {
	const h = await setup();
	const tail = 'long post '.repeat(40) + 'final words';
	h.a.content += '\n' + tail;
	const { view } = openGallery(h);
	await tick();
	const chip = view.tagList.querySelectorAll('.xc-gallery-chip').find(el => el.text === '#Houdini');
	assert.equal(chip.attributes['aria-label'], '#Houdini, 2 posts');
	chip.events.click(); await tick();
	assert.equal(view.tagList.children.find(el => el.text === '#Houdini').attributes['aria-pressed'], 'true');
	view.controls.querySelectorAll('.xc-gallery-bar').flatMap(el => el.children).find(el => el.text === 'List').events.click();
	await tick();
	const summary = view.results.querySelectorAll('.xc-gallery-summary')[0].text;
	assert.match(summary, /粒子の流れ/);
	assert(summary.endsWith('…'));
	assert(view.details.querySelectorAll('.xc-gallery-excerpt')[0].text.endsWith(tail));
	await view.onClose();
});

test('gallery tabs expose filtered counts and support keyboard navigation', async () => {
	const h = await setup(), { view } = openGallery(h);
	await tick();
	const tabs = () => view.controls.querySelectorAll('.xc-gallery-tabs')[0].children;
	assert.equal(tabs()[0].attributes['aria-selected'], 'true');
	assert.deepEqual(tabs().map(el => el.children[0].text), ['2','2','2','0','0','1']);
	tabs()[0].events.keydown({ key: 'End', preventDefault() {} }); await tick();
	assert.equal(tabs()[5].attributes['aria-selected'], 'true');
	assert.equal(tabs()[5].tabIndex, 0);
	assert.equal(tabs()[5].focused, true);
	assert.match(view.status.text, /Missing · 1/);
	view.query.text = '#vex'; await view.refresh(false);
	assert.equal(tabs()[0].children[0].text, '1');
	assert.equal(tabs()[5].children[0].text, '0');
	await view.onClose();
});

test('both gallery dividers resize in opposite directions, clamp, persist and reset', async () => {
	const h = await setup(), saved = new Map();
	h.app.loadLocalStorage = key => saved.get(key);
	h.app.saveLocalStorage = (key, value) => saved.set(key, value);
	const { view } = openGallery(h);
	await tick();
	const [left,right] = view.shell.querySelectorAll('.xc-gallery-split');
	const [sidebar] = view.shell.querySelectorAll('.xc-gallery-sidebar');
	sidebar.getBoundingClientRect = view.details.getBoundingClientRect = () => ({width:250});
	for (const divider of [left,right]) {
		divider.setPointerCapture = () => {};
		divider.events.pointerdown({ button:0, pointerId:1, clientX:400 });
		divider.events.pointermove({ pointerId:1, clientX:435 });
		divider.events.lostpointercapture();
	}
	assert.equal(view.shell.style['--xc-left-width'], '285px');
	assert.equal(view.shell.style['--xc-right-width'], '215px');
	right.events.keydown({ key:'ArrowRight', preventDefault() {} });
	assert.equal(view.shell.style['--xc-right-width'], '234px');
	left.events.pointerdown({ button:0, pointerId:2, clientX:200 });
	left.events.pointermove({ pointerId:2, clientX:-50 });
	left.events.lostpointercapture();
	await view.onClose();
	const next = openGallery(h).view;
	await tick();
	assert.equal(next.shell.style['--xc-left-width'], '156px');
	assert.equal(next.shell.style['--xc-right-width'], '234px');
	next.shell.querySelectorAll('.xc-gallery-split')[0].events.dblclick();
	assert.equal(saved.get('x-clipper:gallery-left'), null);
	await next.onClose();
});

test('gallery search input combines with chips, respects order and clears both filters', async () => {
	const h = await setup(), { view } = openGallery(h, 'Media');
	await tick();
	const click = name => view.controls.querySelectorAll('.xc-gallery-bar').flatMap(el => el.children).find(el => el.text === name).events.click();
	click('All posts'); await tick();
	click('List');
	const sort = view.shell.querySelectorAll('.xc-gallery-sort')[0];
	sort.selectedIndex = 1; sort.events.change(); await tick();
	assert.equal(view.results.querySelectorAll('.xc-gallery-summary')[0].text, 'City blocks');
	assert.match(view.results.querySelectorAll('.xc-gallery-path')[1].text, /missing.jpg/);
	view.tagList.children.find(el => el.text === '#VEX').events.click(); await tick();
	await view.input.input('city'); await view.refresh();
	assert.match(view.status.text, /All posts · 0/);
	click('Clear all'); await tick();
	assert.equal(view.input.value, '');
	assert.match(view.status.text, /All posts · 2/);
	await view.onClose();
});

test('metadata becoming available and restored files update the gallery without reopening', async () => {
	const h = await setup(), cache = h.app.metadataCache.getFileCache;
	h.app.metadataCache.getFileCache = () => null;
	const { view, handlers } = openGallery(h, 'Media'); await tick();
	assert.match(view.status.text, /2 notes awaiting metadata/);
	h.app.metadataCache.getFileCache = cache;
	handlers.get('resolved')(); await view.refresh();
	assert.match(view.status.text, /Media · 2/);
	const restored = h.insert(new h.TFile('X_Posts/attachments/missing.jpg', new ArrayBuffer(1)));
	handlers.get('create')(restored); await view.refresh();
	assert.match(view.status.text, /Media · 3/);
	await view.onClose();
});

test('gallery ribbon and command share one tab, defer indexing and clean up on unload', async () => {
	const ribbon = new Map();
	const h = await setup(), plugin = new h.Plugin(), commands = new Map(), active = new Set();
	let scanned = 0, factory, leaf, revealed = 0, opened = 0;
	h.app.workspace.getLeavesOfType = type => type === h.GALLERY_VIEW && leaf ? [leaf] : [];
	h.app.workspace.getLeaf = kind => {
		assert.equal(kind, 'tab'); opened++;
		leaf = { app: h.app, async setViewState(state) {
			assert.equal(state.type, h.GALLERY_VIEW);
			this.view = factory(this);
			await this.view.onOpen();
		} };
		return leaf;
	};
	h.app.workspace.revealLeaf = async target => { assert.equal(target, leaf); revealed++; };
	const readCache = h.app.metadataCache.getFileCache;
	h.app.metadataCache.getFileCache = file => { scanned++; return readCache(file); };
	h.app.metadataCache.on = h.vault.on = (event, fn) => { active.add(fn); return () => active.delete(fn); };
	Object.assign(h.app.workspace, { iterateAllLeaves() {}, on() {} });
	Object.assign(plugin, {
		register() {}, registerEvent() {}, registerMarkdownPostProcessor() {}, registerView(type, fn) { if (type === h.GALLERY_VIEW) factory = fn; }, addSettingTab() {},
		addRibbonIcon(icon, title, click) { ribbon.set(title, { icon, click }); },
		addCommand: command => commands.set(command.id, command.callback),
	});
	await plugin.onload();
	assert.equal(scanned, 0); assert.equal(active.size, 0);
	const open = commands.get('open-gallery');
	assert(ribbon.has('Clip post'));
	const gallery = ribbon.get('Open gallery');
	assert.equal(gallery.icon, h.GALLERY_ICON_ID);
	gallery.click(); open(); await tick();
	// Two catalog entries, the missing attachment's text and the selected preview.
	assert.equal(scanned, 4); assert.equal(opened, 1);
	assert.equal(leaf.view.getViewType(), 'x-clipper-gallery');
	assert.equal(leaf.view.getIcon(), gallery.icon);
	gallery.click(); await tick(); assert.equal(revealed, 2); assert.equal(opened, 1);
	plugin.settings.postsFolder = 'Different';
	plugin.updateGallerySettings(); await tick();
	assert.match(leaf.view.status.text, /All posts · 0/);
	await leaf.view.onClose(); leaf = undefined;
	assert.equal(active.size, 0);
	open(); await tick(); assert.equal(opened, 2);
	plugin.onunload(); await tick();
	assert.equal(active.size, 0); assert.equal(h.observers.size, 0);
	assert.deepEqual(h.operations, []);
});

test('column lookup includes tall tiles, with incremental updates matching full layout', () => {
	const { GalleryLayout, masonryLayout } = harness();
	const layout = new GalleryLayout(true);
	const sizes = [8, ...Array(9999).fill(1)];
	layout.update(390, sizes.slice(0, 24), 0);
	layout.update(390, sizes, 24);
	assert.deepEqual(plain(layout.range(900, 920)), [0, 5]);
	sizes[7] = 2;
	layout.update(390, sizes, 7);
	assert.deepEqual(plain(layout.tiles), plain(masonryLayout(390, sizes).tiles));
	assert(layout.range(90000, 91000).length < 15);
});

test('virtual cards stay bounded through 10,000 results, keeping detail, selection and keyboard focus', async () => {
	const h = await setup(), { view } = openGallery(h);
	await tick();
	const results = view.results;
	results.clientHeight = 440;
	const rows = Array.from({length:10000}, () => ({...view.rows[0]}));
	view.drawResults(rows);
	view.feed.extend(rows.length);
	const grid = results.children[0], original = view.cards.get(rows[0]);
	const details = view.details.children[0];
	grid.ownerDocument.activeElement = original;
	results.scrollTop = 200000;
	results.events.scroll();
	assert(view.cards.size < 30);
	assert.equal(view.cards.get(rows[0]), original);
	grid.ownerDocument.activeElement = null;
	grid.events.focusout();
	assert(!view.cards.has(rows[0]));
	assert.equal(view.details.children[0], details);
	assert.equal(view.selected, rows[0]);
	view.virtual.reveal(9999);
	assert(view.cards.has(rows[9999]));
	assert(grid.children.length < 30);
	results.scrollTop = 0;
	results.events.scroll();
	assert.notEqual(view.cards.get(rows[0]), original);
	assert.equal(view.cards.get(rows[0]).attributes['aria-pressed'], 'true');
	await view.onClose();
	assert.equal(results.events.scroll, undefined);
	assert.equal(h.observers.size, 0);
});

test('offscreen hover video releases its decoder and cannot resize a remounted tile', async () => {
	const h = await setup();
	const path = 'X_Posts/attachments/video.mp4';
	h.insert(new h.TFile(path, new ArrayBuffer(1)));
	h.a.content += '\n![[' + path + ']]';
	const { view } = openGallery(h, 'Videos'); await tick();
	view.results.clientHeight = 300;
	view.drawResults(Array.from({length:100}, () => ({ ...view.rows[0] })));
	const card = view.cards.get(view.rows[0]), video = card.children[0];
	video.play = () => Promise.resolve();
	card.events.pointerenter({pointerType:'mouse'});
	const grid = view.results.children[0];
	grid.ownerDocument.activeElement = card;
	const source = video.src;
	view.results.scrollTop = 1200;
	view.results.events.scroll();
	assert.equal(video.src, undefined);
	assert.equal(view.cards.get(view.rows[0]), card);
	view.results.scrollTop = 0;
	view.results.events.scroll();
	assert.equal(video.src, source);
	grid.ownerDocument.activeElement = null;
	view.results.scrollTop = 1200;
	view.results.events.scroll();
	assert(video.paused && video.reloaded);
	assert.equal(video.src, undefined);
	assert.equal(view.stopHover, undefined);
	view.results.scrollTop = 0;
	view.results.events.scroll();
	const fresh = view.cards.get(view.rows[0]), height = fresh.style.height;
	Object.assign(video, {videoWidth:500,videoHeight:10});
	video.events.loadedmetadata();
	assert.equal(fresh.style.height, height);
	await view.onClose();
});

test('list measurements and masonry width changes preserve the reading anchor', async () => {
	const h = await manyNotes(), { view } = openGallery(h); await tick();
	view.results.clientHeight = 360;
	view.results.scrollTop = 670;
	const before = view.virtual.anchor();
	view.results.children[0].clientWidth = 390;
	[...h.observers][0].callback();
	assert.equal(parseFloat(view.cards.get(view.rows[before.index]).style.top) + before.offset, view.results.scrollTop);
	view.layout = 'List';
	view.drawResults(view.rows);
	view.results.scrollTop = 800;
	view.results.events.scroll();
	const anchor = view.virtual.anchor();
	view.cards.get(view.rows[anchor.index-1]).offsetHeight = 199;
	[...h.observers][1].callback();
	assert.equal(view.results.scrollTop, 855);
	assert.deepEqual(plain(view.virtual.anchor()), plain(anchor));
	await view.onClose();
});

test('body cache bounds empty entries and retains recently read notes', async () => {
	const h = await setup(), search = new h.GallerySearch(h.app);
	const notes = Array.from({length:513}, (_,i)=>new h.TFile('n'+i+'.md',''));
	h.vault.cachedRead = async () => '';
	h.app.metadataCache.getFileCache = () => null;
	const signal = new AbortController().signal;
	for (const note of notes.slice(0,512)) await search.body(note, signal);
	await search.body(notes[0], signal);
	await search.body(notes[512], signal);
	assert.equal(search.bodies.size,512);
	assert(search.bodies.has(notes[0]));
	assert(!search.bodies.has(notes[1]));
});

test('list reuses captions without retaining stale author, tags, async text or click handlers', async () => {
	const h = await manyNotes(), {view} = openGallery(h);
	await tick();
	const rows = view.rows.filter(row => !row.post.media.length).map(({post},i) =>
		({post:{...post, author:'author'+i, tags:['tag'+i]}}));
	const pending = [], read = h.vault.cachedRead;
	h.vault.cachedRead = file => rows.slice(0,6).some(r => r.post.note === file)
		? new Promise(resolve => pending.push(resolve)) : read(file);
	for (const {post} of rows) view.search.invalidate(post.note);
	view.layout = 'List';
	view.results.clientHeight = 320;
	view.drawResults(rows);
	view.feed.extend(rows.length);
	const old = new Set(view.results.querySelectorAll('.xc-gallery-caption'));
	assert(pending.length > 0);
	view.results.scrollTop = 4000;
	view.results.events.scroll();
	await tick();
	const reused = [...view.cards].find(([,card]) => old.has(card.querySelectorAll('.xc-gallery-caption')[0]));
	assert(reused);
	const [row,card] = reused;
	const summary = card.querySelectorAll('.xc-gallery-summary')[0];
	assert.match(summary.text, /^Text /);
	for (const resolve of pending) resolve('obsolete');
	await tick();
	assert.match(summary.text, /^Text /);
	assert.equal(card.querySelectorAll('.xc-gallery-byline')[0].children[0].text,row.post.author);
	assert.equal(card.querySelectorAll('.xc-gallery-keywords')[0].text,'#'+row.post.tags[0]);
	card.click();
	assert.equal(view.selected,row);
	await view.onClose();
});

test('short previews follow body invalidation and never replace full note text', async () => {
	const h = await setup(), search = new h.GallerySearch(h.app);
	const signal = new AbortController().signal;
	const text = await search.body(h.a,signal);
	const summary = search.summarize(h.a,text,'a'.repeat(501));
	assert.equal(summary.length,321);
	assert.equal(search.cachedSummary(h.a),summary);
	assert.equal(await search.body(h.a,signal),text);
	search.invalidate(h.a);
	assert.equal(search.cachedSummary(h.a),undefined);
	search.summarize(h.a,text,'stale');
	assert.equal(search.cachedSummary(h.a),undefined);
});

test('variable list heights keep one ordered column after edits, appends and resizes', () => {
	const {GalleryLayout} = harness(), layout = new GalleryLayout(false);
	layout.update(530,[100,200,150],0);
	const second = layout.tiles[1];
	layout.update(530,[100,90,150,40],1);
	assert.equal(layout.tiles[1],second);
	assert.equal(layout.height,404);
	assert.deepEqual(plain(layout.range(198,210)),[2]);
	layout.update(300,[70,180,150,40],2);
	assert.equal(layout.tiles[2].top,266);
	assert.equal(layout.tiles[0].width,300);
	assert.deepEqual(plain(layout.range(0,1000)),[0,1,2,3]);
});

test('an edit or folder change invalidates reads that are still in flight', async () => {
	const h = await setup(), signal = new AbortController().signal;
	const old = h.b.content;
	let finish;
	const read = h.vault.cachedRead;
	for (const clear of [false,true]) {
		const search = new h.GallerySearch(h.app);
		h.vault.cachedRead = () => new Promise(resolve=>{ finish=resolve; });
		const pending = search.body(h.b,signal);
		h.b.content = old.replace('City blocks','Fresh text');
		if (clear) search.clear(); else search.invalidate(h.b);
		h.vault.cachedRead = read;
		finish(old);
		assert.equal(await pending,'');
		assert.match(await search.body(h.b,signal),/Fresh text/);
		assert.doesNotMatch(await search.body(h.b,signal),/City blocks/);
	}
});

test('tab and sort changes reuse large search results until the query or catalog changes', async () => {
	const h = await setup();
	for(let i=0;i<1000;i++) await h.vault.create(folder+'/sample'+i+'.md',
		'---\npost_url: https://x.com/x/status/'+(i+5000)+'\n---\nkeyword');
	let reads=0;
	const read=h.vault.cachedRead;
	h.vault.cachedRead=async file=>{ reads++;return read(file); };
	const {view,handlers}=openGallery(h);
	await tick();
	view.results.clientHeight=400;
	view.search.clear();
	view.query.text='keyword';
	reads=0;await view.refresh();await tick();
	assert.equal(view.rows.length,1000);
	assert(reads>=1000);
	const first=view.rows[0].post.note;
	reads=0;
	view.tabs.get('Text').click();await tick();
	assert.equal(view.rows.length,1000);
	assert(reads<30, 'only visible excerpts and details may be read again');
	reads=0;
	view.oldest=true;await view.refresh();
	assert.notEqual(view.rows[0].post.note,first);
	view.oldest=false;await view.refresh();
	assert.equal(view.rows[0].post.note,first);
	assert(reads<50);
	first.content=first.content.replace('keyword','modified');
	handlers.get('changed')(first);
	await view.refresh();
	assert.equal(view.rows.length,999);
	view.query.text='modified';await view.refresh();
	assert.equal(view.rows.length,1);
	assert.equal(view.rows[0].post.note,first);
	await view.onClose();
});

test('unrelated vault media leave the player, detail selection and filtered scroll position untouched', async () => {
	const h=await setup();
	const path=folder+'/attachments/movie.mp4';
	h.insert(new h.TFile(path,new ArrayBuffer(2)));
	h.a.content+='\n![['+path+']]';
	const {view,handlers}=openGallery(h);
	await tick();
	view.query.text='#vex';await view.refresh();
	const strip=()=>view.details.querySelectorAll('.xc-gallery-strip')[0];
	strip().children[2].click();
	const player=view.player;
	assert(player);
	view.results.scrollTop=81;
	const other=new h.TFile('Other/photo.png',new ArrayBuffer(1));
	handlers.get('create')(other);
	handlers.get('rename')(other,'Other/older.png');
	handlers.get('delete')(other);
	assert.equal(view.timer,undefined);
	assert.equal(view.player,player);
	assert(!player.paused);
	strip().children[1].click();
	handlers.get('changed')(h.b);
	await view.refresh();
	assert.equal(view.results.scrollTop,81);
	assert.equal(view.details.querySelectorAll('.xc-gallery-preview')[0].children[0].src,'app://vault/'+second);
	await view.onClose();
});

test('legacy storage restores scroll and divider widths per vault and tolerates blocked storage', async () => {
	const h=await manyNotes(), store=new Map();
	let root='vaultA';
	h.vault.getName=()=> 'Same name';
	h.vault.adapter={getResourcePath:()=>root};
	h.timers.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
	const view=openGallery(h).view;await tick();
	const [left,right]=view.shell.querySelectorAll('.xc-gallery-split');
	const sidebar=view.shell.querySelectorAll('.xc-gallery-sidebar')[0];
	sidebar.getBoundingClientRect=view.details.getBoundingClientRect=()=>({width:250});
	for(const d of [left,right])d.events.keydown({key:'ArrowRight',preventDefault(){}});
	view.results.scrollTop=370;
	await view.onClose();
	assert.equal(store.size,3);
	root='vaultB';
	const other=openGallery(h).view;await tick();
	assert.equal(other.results.scrollTop,0);
	await other.onClose();
	root='vaultA';
	const restored=openGallery(h).view;await tick();
	assert.equal(restored.results.scrollTop,370);
	assert.equal(restored.shell.style['--xc-left-width'],'266px');
	assert.equal(restored.shell.style['--xc-right-width'],'234px');
	restored.shell.querySelectorAll('.xc-gallery-split')[0].events.dblclick();
	await restored.onClose();
	Object.defineProperty(h.timers,'localStorage',{get(){throw Error('blocked');}});
	const blocked=openGallery(h).view;await tick();
	assert(blocked.cards.size>0);
	await blocked.onClose();
});
