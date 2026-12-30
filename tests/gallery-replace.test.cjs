const test = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('./helpers.cjs');

function setup() {
	const h = harness();
	h.mock.getFrontMatterInfo = text => {
		const m = /^(---\r?\n)([\s\S]*?)\r?\n---\r?\n/.exec(text);
		return m ? { exists: true, from: m[1].length, to: m[1].length + m[2].length, contentStart: m[0].length } : { exists: false, contentStart: 0 };
	};
	h.vault.read = h.vault.cachedRead;
	h.vault.process = async (note, fn) => { note.content = fn(note.content); h.operations.push(note.path); };
	return h;
}

function inline(text, tag) {
	const offset = text.indexOf(tag);
	return { tag, position: { start: { offset }, end: { offset: offset + tag.length } } };
}

test('replace updates only tagged ranges and the exact tags property, preserves comments, CRLF and nested tags', () => {
	const h = setup();
	const s = '---\r\ntitle: "old" # keep\r\ntags:\r\n  - OLD\r\n  - old/child\r\n  - new\r\n---\r\n#Old #old/child #oldish old https://x.com/#old ' + String.fromCharCode(96) + '#old' + String.fromCharCode(96);
	const cache = { tags: [inline(s,'#Old'), inline(s,'#old/child'), inline(s,'#oldish')] };
	const result = h.replaceGalleryTag(s, cache, 'old', 'new');
	assert.equal(result, s.replace('  - OLD\r\n  - old/child\r\n  - new', '  - "new"\r\n  - "old/child"').replace('#Old', '#new'));
	assert.throws(() => h.replaceGalleryTag(s, cache, 'old', 'bad tag'));
	assert.throws(() => h.replaceGalleryTag(s, cache, 'old', 'old'));
	assert.throws(() => h.replaceGalleryTag('extra' + s, cache, 'old', 'new'));
});

test('preview covers the supplied gallery only and skips stale content and unavailable notes', async () => {
	const h = setup(), { signal } = new AbortController();
	const source = '---\ntags: [old, news]\n---\n#old';
	const notes = ['a','b','c','outside'].map(name => h.insert(new h.TFile(name + '.md', source)));
	h.app.metadataCache.getFileCache = () => ({tags:[inline(source,'#old')]});
	const posts = notes.slice(0,3).map(note => ({ note, tags:['old'] }));
	const { changes } = await h.planReplacement(h.app, posts, 'old', '制作/資料', signal);
	assert.equal(changes.length, 3);
	assert.deepEqual(h.operations, []);
	notes[1].content += ' edit';
	h.files.delete('c.md');
	const failed = await h.applyReplacement(h.app, changes, signal);
	assert.deepEqual([...failed], ['b.md','c.md']);
	assert.equal(notes[0].content, '---\ntags: ["制作/資料","news"]\n---\n#制作/資料');
	assert.equal(notes[1].content, source + ' edit');
	assert.equal(notes[3].content, source);
	assert.deepEqual(h.operations, ['a.md']);
});

function ui(h, texts, names = ['old','missing']) {
	const posts = texts.map((content, i) => ({note:h.insert(new h.TFile('note' + i + '.md',content)), tags:['old']}));
	const calls = [];
	const modal = new h.GalleryReplaceModal(h.app, posts, names, 'old', (...args) => calls.push(args));
	h.app.metadataCache.getFileCache = note => ({
		frontmatter: h.frontmatter(note.content),
		tags: note.content.includes('#old') ? [inline(note.content, '#old')] : [],
	});
	modal.open();
	const elements = cls => modal.contentEl.querySelectorAll('.xc-replace-' + cls);
	const actions = () => modal.contentEl.querySelectorAll('.modal-button-container')[0].children;
	const target = value => {
		const input = elements('input')[0];
		input.value = value;
		input.oninput();
	};
	const choose = (cls, index, checked) => {
		const el = elements(cls)[index];
		el.checked = checked;
		el.onchange();
	};
	return { modal, posts, calls, actions, elements, target, choose };
}
const both = '---\ntags: old\n---\n#old';

test('New tag suggests existing tags on focus, ranks prefixes first and accepts a click', async () => {
	const h = setup();
	const {elements, actions, posts, target} = ui(h, [both], ['old', 'MyGame', 'GameDev', 'ゲーム開発']);
	const input = elements('input')[0];
	const labels = () => elements('option').map(el => el.text);
	assert.equal(elements('prefix')[0].text, '#');
	input.onfocus();
	assert.deepEqual(labels(), ['#MyGame','#GameDev','#ゲーム開発']);
	target('＃ＧＡＭＥ');
	assert.deepEqual(labels(), ['#GameDev','#MyGame']);
	elements('option')[0].click();
	assert.equal(input.value, 'GameDev');
	assert.equal(input.attributes['aria-expanded'], 'false');
	assert.deepEqual(h.operations, []);
	await actions()[1].onclick();
	await actions()[1].onclick();
	assert.equal(posts[0].note.content, '---\ntags: "GameDev"\n---\n#GameDev');
});

test('IME composition, escape and keyboard selection do not submit a replacement', () => {
	const h = setup();
	const {elements, target} = ui(h, [both], ['old','制作/資料','制作/動画']);
	const input = elements('input')[0];
	const key = key => input.onkeydown({key, preventDefault(){}, stopPropagation(){}});
	input.events.compositionstart();
	target('＃制作');
	key('Enter');
	assert.equal(input.value, '＃制作');
	assert.equal(elements('option').length, 0);
	input.events.compositionend();
	assert.equal(input.value, '制作');
	key('ArrowDown'); key('Escape');
	assert.equal(elements('option').length, 0);
	key('ArrowUp'); key('Enter');
	assert.equal(input.value, '制作/動画');
	assert.deepEqual(h.operations, []);
});

test('free text supports pasted hashes and never auto-selects an unrelated tag', async () => {
	const h = setup();
	const {elements, actions, posts, target} = ui(h, [both]);
	target(' #＃新規');
	assert.equal(elements('input')[0].value, '新規');
	assert.equal(elements('option').length, 0);
	await actions()[1].onclick();
	await actions()[1].onclick();
	assert.equal(posts[0].note.content, '---\ntags: "新規"\n---\n#新規');
});

test('review is required, Back retains selection and invalidates old confirm, close cancels', async () => {
	const h = setup();
	const {modal, actions, elements, target, choose} = ui(h, [both,both]);
	assert(actions()[1].disabled);
	assert.equal(elements('diff').length, 2);
	target('#Next');
	choose('note', 0, false);
	await actions()[1].onclick();
	const [back, apply] = actions();
	assert.equal(apply.text, 'Replace in 1 note');
	assert.deepEqual(h.operations, []);
	back.onclick();
	assert.equal(elements('input')[0].value, 'Next');
	assert.equal(elements('note')[0].checked, false);
	target('#Other');
	await apply.onclick();
	assert.deepEqual(h.operations, []);
	await actions()[1].onclick();
	const current = actions()[1];
	modal.close();
	await current.onclick();
	assert.deepEqual(h.operations, []);
});

test('empty or invalid input, zero matches, and completion have no empty warning button', async () => {
	const h = setup();
	const {modal, actions, elements, target, calls} = ui(h, [both]);
	const from = elements('field')[0].children[0];
	for (const value of ['', 'old', 'bad tag']) {
		target(value);
		assert(actions()[1].disabled);
		assert.equal(actions().length, 2);
	}
	target('Next');
	from.value = 'missing'; from.onchange();
	assert(actions()[1].disabled);
	from.value = 'old'; from.onchange();
	await actions()[1].onclick();
	await actions()[1].onclick();
	assert.deepEqual(actions().map(el => el.text), ['Close']);
	assert.deepEqual(calls, [['old','Next',true]]);
	assert.equal(h.files.get('note0.md').content, '---\ntags: "Next"\n---\n#Next');
	modal.close();
});

test('location changes preserve exclusions and only selected properties are updated', async () => {
	const h = setup();
	const {actions, elements, target, choose, posts, calls} = ui(h, [both,'#old',both]);
	target('制作/資料');
	elements('toggle')[0].onclick();
	assert(actions()[1].disabled);
	elements('toggle')[0].onclick();
	choose('note', 0, false);
	choose('body', 0, false);
	assert.equal(elements('note').length, 2);
	assert.equal(elements('diff').length, 1);
	choose('property', 0, false);
	assert(actions()[1].disabled);
	choose('property', 0, true);
	assert.equal(elements('note')[0].checked, false);
	await actions()[1].onclick();
	assert.equal(elements('files')[0].children[0].text, 'note2.md · Property');
	await actions()[1].onclick();
	assert.deepEqual(h.operations, ['note2.md']);
	assert.equal(posts[2].note.content, '---\ntags: "制作/資料"\n---\n#old');
	assert.deepEqual(calls, [['old','制作/資料',false]]);
});

test('body-only review skips changed notes, preserves YAML and prevents double submission', async () => {
	const h = setup();
	const {actions, elements, target, choose, posts} = ui(h, [both,both,'---\ntags: old\n---\nHello']);
	target('Next');
	choose('property', 0, false);
	assert.equal(elements('note').length, 2);
	await actions()[1].onclick();
	posts[1].note.content += ' edited';
	const apply = actions()[1];
	await Promise.all([apply.onclick(),apply.onclick()]);
	assert.deepEqual(h.operations, ['note0.md']);
	assert.equal(posts[0].note.content, '---\ntags: old\n---\n#Next');
	assert.equal(elements('files')[0].children[0].text, 'note1.md');
});

test('a late review cannot overwrite a newer selection', async () => {
	const h = setup();
	const {actions, target} = ui(h, [both]);
	let finish;
	h.vault.read = () => new Promise(resolve => { finish = resolve; });
	target('Next');
	const pending = actions()[1].onclick();
	target('Other');
	finish(both);
	await pending;
	assert.equal(actions()[1].text, 'Review 1 note');
	assert.deepEqual(h.operations, []);
});

test('unsupported YAML comments are skipped without partially editing the body', async () => {
	const h = setup();
	const note = h.insert(new h.TFile('a.md', '---\ntags:\n  - old # retain\n---\n#old'));
	h.app.metadataCache.getFileCache = () => ({tags:[inline(note.content,'#old')]});
	const result = await h.planReplacement(h.app, [{note, tags:['old']}], 'old', 'next', new AbortController().signal);
	assert.equal(result.changes.length, 0);
	assert.deepEqual([...result.skipped], ['a.md']);
});

test('stale metadata cannot replace part of a longer tag or a URL, including property edits', async () => {
	const h = setup(), signal = new AbortController().signal;
	const note = h.insert(new h.TFile('a.md',both));
	h.app.metadataCache.getFileCache = () => ({tags:[inline(both,'#old')]});
	for (const suffix of ['/child','ish','-next','_2','制作','／child','😀']) {
		note.content = both + suffix;
		const plan = await h.planReplacement(h.app,[{note,tags:['old']}],'old','next',signal);
		assert.equal(plan.changes.length,0,suffix);
		assert.deepEqual([...plan.skipped],['a.md']);
	}
	assert.throws(()=>h.replaceGalleryTag('url/#old',{tags:[inline('abc #old','#old')]},'old','next'));
	assert.equal(h.replaceGalleryTag('#old。',{tags:[inline('#old','#old')]},'old','next'),'#next。');
});

test('filename-only matches require an individual opt-in, even after bulk selection and Back', async () => {
	const h = setup();
	const ordinary = await h.vault.create('Project - Budget (2026).md','#old');
	const verified = await h.vault.create('clip.md','---\npost_url: https://x.com/a/status/123\n---\n#old');
	h.operations.length = 0;
	h.mock.getAllTags = () => ['#old'];
	h.app.metadataCache.getFileCache = file => ({frontmatter:h.frontmatter(file.content),tags:[inline(file.content,'#old')]});
	const {posts} = h.readGallery(h.app,'');
	assert.equal(posts.find(p=>p.note===ordinary).inferred,true);
	assert.equal(posts.find(p=>p.note===verified).inferred,false);
	const plan = await h.planReplacement(h.app,posts,'old','new',new AbortController().signal);
	assert.deepEqual([...plan.changes].map(change=>change.path),['clip.md']);
	const modal = new h.GalleryReplaceModal(h.app,posts,['old'],'old',()=>{});
	modal.open();
	const elements = c => modal.contentEl.querySelectorAll('.xc-replace-'+c);
	const actions = () => modal.contentEl.querySelectorAll('.modal-button-container')[0].children;
	const index = posts.findIndex(p=>p.note===ordinary);
	const inferred = () => elements('note')[index];
	const input = elements('input')[0]; input.value='new'; input.oninput();
	assert.equal(inferred().checked,false);
	elements('toggle')[0].click(); elements('toggle')[0].click();
	assert.equal(inferred().checked,false);
	await actions()[1].onclick();
	assert.equal(actions()[1].text,'Replace in 1 note');
	actions()[0].click();
	assert.equal(inferred().checked,false);
	inferred().checked=true; inferred().onchange();
	await actions()[1].onclick();
	assert.equal(actions()[1].text,'Replace in 2 notes');
	await actions()[1].onclick();
	assert.equal(ordinary.content,'#new');
	assert(verified.content.endsWith('#new'));
	modal.close();
});

test('moving a later note during review cannot retarget the write outside the original folder', async () => {
	const h = setup(), {posts,actions,target} = ui(h,[both,both]);
	const moved = posts[1].note;
	const read = h.vault.read;
	h.vault.read = async note => {
		assert.notEqual(note, moved);
		h.files.delete(moved.path);
		moved.path='Outside/note1.md'; h.files.set(moved.path,moved);
		return read(note);
	};
	target('new');
	await actions()[1].onclick();
	assert.equal(actions()[1].text,'Replace in 1 note');
	await actions()[1].onclick();
	assert.deepEqual(h.operations,['note0.md']);
	assert.equal(moved.content,both);
});
