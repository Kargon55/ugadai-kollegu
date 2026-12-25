import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

async function start(t, old) {
  const root = mkdtempSync(join(tmpdir(), 'quiz-test-'));
  const dir = join(root, 'storage');
  for (const file of ['server.mjs','quiz-settings.mjs','live.mjs','colleagues.html']) copyFileSync(new URL('../'+file, import.meta.url), join(root,file));
  writeFileSync(join(root, 'quiz.html'), '<p>Quiz</p>');
  copyFileSync(new URL('../examples.json', import.meta.url), join(root, 'examples.json'));
  const child = spawn(process.execPath, ['server.mjs'], { cwd: root,
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => {
    if (child.exitCode === null && child.kill()) await once(child, 'exit');
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const [line] = await Promise.race([
    once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('Server stopped'); })
  ]);
  const base = line.toString().trim();
  const file = join(dir, 'quiz.json');
  if (old) writeFileSync(file, JSON.stringify(old));
  const get = (path, headers) => fetch(base + path, { headers });
  const quiz = async () => (await get('/api/quiz')).json();
  const put = data => fetch(base + '/api/quiz', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const upload = (path, type, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': type }, body });
  return { base, dir, file, get, quiz, put, upload };
}

test('Угадай коллегу без сессии отдаёт только готовые фотопары и не принимает изменения', async t => {
  const { base, dir, get, quiz, put, upload } = await start(t);
  for (const path of ['/colleagues', '/colleagues/']) {
    const page = await (await get(path)).text();
    assert.match(page, /Угадай коллегу/);
    assert.doesNotMatch(page, /app\.js|editor\.js|\/api\/sessions/);
  }
  const photos = async () => (await get('/api/colleagues')).json();
  assert.deepEqual(await photos(), []);
  const data = await quiz();
  const jpeg = Buffer.from([255, 216, 255, 217]);
  const image = async () => (await (await upload('/api/images', 'image/jpeg', jpeg)).json()).url;
  const first = { name: 'Анна', questionImage: await image(), answerImage: await image() };
  const second = { name: 'Илья', questionImage: await image(), answerImage: await image() };
  data.rounds.push(
    { id:'a', kind:'photo', ...first, prompt:'Черновик' },
    { id:'b', kind:'photo', ...first, name:'  ' },
    { id:'c', kind:'photo', ...first, answerImage:'' },
    { id:'d', kind:'photo', ...first, questionImage:'' },
    { id:'e', kind:'photo', ...second }
  );
  assert.equal((await put(data)).status, 200);
  const saved = await quiz();
  assert.deepEqual(await photos(), [first, second]);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const res = await fetch(base + '/api/colleagues', { method, headers:{'Content-Type':'application/json'}, body:'{}' });
    assert.equal(res.status, 404);
  }
  assert.deepEqual(await quiz(), saved);
  assert.deepEqual(readdirSync(join(dir, 'sessions')), []);
});

test('legacy photos, examples, drafts and concurrent saves', async t => {
  const old = { revision: 3, updatedAt: null, rounds: [{ id: 'photo1', name: 'А' }] };
  const { file, quiz, put, get, upload } = await start(t, old);
  const data = await quiz();
  assert.deepEqual(data.rounds.map(r => r.kind), ['film', 'photo', 'product']);
  assert.equal(data.rounds[1].name, 'А');
  assert.deepEqual(JSON.parse(readFileSync(file)), old);
  assert.equal((await put(old)).status, 400);
  const jpeg = Buffer.from([255, 216, 255, 217]);
  const { url } = await (await upload('/api/images', 'image/jpeg', jpeg)).json();
  assert.deepEqual(Buffer.from(await (await get(url)).arrayBuffer()), jpeg);
  data.rounds[1].answerImage = url;
  data.rounds[0].prompt = 'Описание';
  data.rounds[2].rating = 4;
  const results = await Promise.all([put(data), put(data)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const saved = await quiz();
  assert.equal(saved.revision, 4);
  assert.deepEqual(saved.rounds, data.rounds);
  assert.equal((await put({ ...saved, rounds: [] })).status, 200);
  assert.deepEqual((await quiz()).rounds, []);
});

test('new quiz defaults, validation, static allowlist and HTTPS origin', async t => {
  const { quiz, file, put, get, base } = await start(t);
  const data = await quiz();
  assert.equal(existsSync(file), false);
  assert.deepEqual(data.durations, { film: 20, photo: 20, product: 20, bingo: 15 });
  assert.deepEqual(data.songs, []);
  assert.equal(data.rounds.length, 2);
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/server.mjs')).status, 404);
  assert.equal((await get('/api/quiz', { origin: 'https://example.org' })).status, 403);
  assert.equal((await get('/api/quiz', { origin: base.replace('http:', 'https:') })).status, 200);
  for (const patch of [
    { durations: { ...data.durations, film: 3601 } }, { durations: { ...data.durations, photo: 0 } },
    { rounds: [{ id: 'x', kind: 'product', rating: 6 }] }, { rounds: [{ id: 'x', kind: 'film', answerMode: 'choices' }] },
    { rounds: [data.rounds[0], data.rounds[0]] }, { rounds: [{ id: 'x', kind: 'photo', answerImage: '/data' }] }
  ]) assert.equal((await put({ ...data, ...patch })).status, 400);
});

test('answer timing is optional, independent for each question round and preserved by older clients', async t => {
  const { quiz, put } = await start(t);
  const data = await quiz();
  assert.deepEqual(data.answerTiming, {});
  for (const answerTiming of [null, [], 'round', { bingo: 'question' }, { film: 'auto' }]) {
    assert.equal((await put({ ...data, answerTiming })).status, 400);
  }
  const answerTiming = { film: 'question', photo: 'round', product: 'question' };
  assert.equal((await put({ ...data, answerTiming })).status, 200);
  const saved = await quiz();
  assert.deepEqual(saved.answerTiming, answerTiming);
  delete saved.answerTiming;
  assert.equal((await put(saved)).status, 200);
  assert.deepEqual((await quiz()).answerTiming, answerTiming);
});

test('timer start is optional, per round and preserved by older clients', async t => {
  const { quiz, put } = await start(t);
  const data = await quiz();
  assert.deepEqual(data.timerStart, {});
  for (const timerStart of [null, [], 'manual', { bingo: 'manual' }, { film: 'round' }]) {
    assert.equal((await put({ ...data, timerStart })).status, 400);
  }
  const timerStart = { film: 'manual', photo: 'auto', product: 'manual' };
  assert.equal((await put({ ...data, timerStart })).status, 200);
  const saved = await quiz();
  assert.deepEqual(saved.timerStart, timerStart);
  delete saved.timerStart;
  assert.equal((await put(saved)).status, 200);
  assert.deepEqual((await quiz()).timerStart, timerStart);
});

test('MP3 upload, partial delivery and bingo limits', async t => {
  const { quiz, upload, get, put } = await start(t);
  const mp3 = Buffer.alloc(417);
  mp3.set([0xff, 0xfb, 0x90, 0x00]);
  assert.equal((await upload('/api/audio', 'audio/mpeg', 'not audio')).status, 400);
  assert.equal((await upload('/api/audio', 'text/plain', mp3)).status, 415);
  assert.equal((await upload('/api/audio', 'audio/mpeg', Buffer.alloc(25 * 1024 * 1024 + 1))).status, 413);
  const response = await upload('/api/audio', 'audio/mpeg', mp3);
  assert.equal(response.status, 201);
  const { url } = await response.json();
  assert.match(url, /^\/audio\//);
  const full = await get(url);
  assert.equal(full.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), mp3);
  for (const [range, start, end] of [['0-2', 0, 2], ['3-', 3, 416], ['-4', 413, 416], ['1-500', 1, 416]]) {
    const part = await get(url, { range: 'bytes=' + range });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes ' + start + '-' + end + '/417');
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), mp3.subarray(start, end + 1));
  }
  assert.equal((await get(url, { range: 'bytes=417-' })).status, 416);
  const data = await quiz();
  const songs = Array.from({ length: 26 }, (_, i) => ({ id: String(i), title: 'Тест', start: 1.5, src: url }));
  assert.equal((await put({ ...data, songs })).status, 400);
  assert.equal((await put({ ...data, songs: [{ ...songs[0], start: -1 }] })).status, 400);
  for (const duration of [0, 1.5, 3601, null]) {
    assert.equal((await put({ ...data, songs: [{ ...songs[0], duration }] })).status, 400);
  }
  songs.pop();
  songs[0].duration = 7;
  songs[1].duration = 24;
  assert.equal((await put({ ...data, songs })).status, 200);
  assert.deepEqual((await quiz()).songs, songs);
});

test('results are separate from quiz data and survive completion until the round restarts', async t => {
  const { base, get, quiz, upload } = await start(t);
  const create = async () => (await fetch(base + '/api/sessions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }
  })).json();
  const [first, second] = await Promise.all([create(), create()]);
  assert.match(first.code, /^\d{6}$/);
  assert.notEqual(first.code, second.code);
  const read = async (code = first.code) => (await get('/api/results/' + code)).json();
  const write = (data, token = first.token, code = first.code) => fetch(base + '/api/results/' + code, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify(data)
  });
  const before = await quiz();
  assert.equal((await get('/results')).status, 200);
  assert.equal((await get('/results/' + first.code)).status, 200);
  assert.equal((await get('/api/results/000000')).status, 404);
  assert.equal((await get('/api/results')).status, 404);
  assert.deepEqual(await read(), {});
  const song = { number: 2, title: 'Песня' };
  const round = { run: 'first', kind: 'bingo', entries: [song], total: 3, finished: false };
  assert.equal((await write(round)).status, 200);
  assert.equal((await write(round, second.token)).status, 403);
  assert.equal((await write(round, '')).status, 403);
  assert.deepEqual(await read(second.code), {});
  assert.equal((await write({ ...round, entries: [] }, second.token, second.code)).status, 200);
  assert.deepEqual((await read(second.code)).bingo.entries, []);
  assert.deepEqual((await read()).bingo.entries, [song]);
  assert.equal((await upload('/api/play/'+first.code,'application/json',JSON.stringify({action:'join',name:'А'}))).status,409);
  assert.deepEqual((await read()).bingo.entries, [song]);
  assert.ok(!JSON.stringify(await read()).includes(first.token));
  assert.equal((await write({ ...round, entries: [song, song] })).status, 400);
  assert.equal((await write({ ...round, kind: 'other' })).status, 400);
  await write({ ...round, finished: true });
  await write({ ...round, entries: [] });
  await write({ ...round, kind: 'film', entries: [{number: 1, title: 'Фильм'}] });
  assert.deepEqual((await read()).bingo.entries, [song]);
  assert.equal((await read()).bingo.finished, true);
  await write({ ...round, run: 'second', entries: [] });
  assert.deepEqual((await read()).bingo.entries, []);
  assert.equal((await read()).film.entries[0].title, 'Фильм');
  const { url } = await (await upload('/api/images', 'image/jpeg', Buffer.from([255,216,255,217]))).json();
  const person = { number: 1, title: 'Мария', questionImage: url };
  const photo = { ...round, kind: 'photo', entries: [person] };
  assert.equal((await write({ ...photo, entries: [{ ...person, questionImage: '/api/quiz' }] })).status, 400);
  assert.equal((await write({ ...photo, kind: 'film' })).status, 400);
  assert.equal((await write(photo)).status, 200);
  assert.deepEqual((await read()).photo.entries, [person]);
  assert.equal((await read(second.code)).photo, undefined);
  assert.deepEqual(await quiz(), before);
  const manage = (method, token) => fetch(base + '/api/sessions/' + first.code, {
    method, headers: { 'X-Session-Token':token }
  });
  const progress = {signature:12, state:{order:['a','b','c'],played:[2]}};
  assert.equal((await write({...round,run:'third',progress})).status,200);
  assert.equal((await manage('GET', second.token)).status,403);
  assert.deepEqual((await (await manage('GET', first.token)).json()).progress.bingo,progress);
  assert.ok(!JSON.stringify(await read()).includes('order'));
  assert.equal((await manage('DELETE', '')).status,403);
  assert.equal((await manage('DELETE', second.token)).status,403);
  assert.equal((await manage('DELETE', first.token)).status,200);
  assert.equal((await manage('GET', first.token)).status,404);
  assert.equal((await get('/api/results/' + first.code)).status,404);
  assert.equal((await write(round)).status,404);
  assert.equal((await write(round, second.token, second.code)).status,200);
  assert.deepEqual(await quiz(), before);
});

test('Командная игра по HTTP сохраняет 10 одновременных ответов и изолирует сессии', async t => {
  const { base, get, quiz, put } = await start(t);
  const post = (url, body, headers) => fetch(base+url, {
    method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body)
  });
  const create = async () => (await post('/api/sessions', {})).json();
  const {code, token} = await create();
  const other = await create();
  const host = '/api/host/'+code, play = '/api/play/'+code;
  const owner = {'X-Session-Token':token};
  const data = await quiz();
  data.points.film=7;
  data.extraSeconds=8;
  assert.ok((await put(data)).ok);
  const old = await quiz();
  delete old.points;
  delete old.extraSeconds;
  assert.ok((await put(old)).ok);
  const current = await quiz();
  assert.equal(current.points.film,7);
  assert.equal(current.extraSeconds,8);
  assert.equal((await get(host, {'X-Session-Token':other.token})).status,403);
  const teams=await Promise.all(Array.from({length:10},async (_,i)=>
    (await post(play,{action:'join',name:'Тест '+i})).json()));
  const intro=await (await post(host,{action:'start',kind:'film',revision:current.revision,skipLoto:true},owner)).json();
  assert.equal(intro.phase,'rules');
  assert.equal((await get(host,owner)).status,200);
  const begin={action:'begin',turn:intro.turn};
  assert.equal((await post(host,begin,{'X-Team-Token':teams[0].token})).status,403);
  const first=await (await post(host,begin,owner)).json();
  assert.equal(first.phase,'open');
  assert.equal((await post(host,begin,owner)).status,409);
  assert.equal(first.teams.length,10);
  const transfers=await Promise.all(teams.map(async (team,i)=>{
    const headers={'X-Team-Token':team.token};
    const res=await post(play,{action:'submit',turn:first.turn,value:'Ответ '+i},headers);
    assert.ok(res.ok);
    const state=await res.json();
    assert.equal(state.value,'Ответ '+i);
    for(const key of ['items','groups','ranking','teams','awards','correct']) assert.equal(key in state,false);
    return headers;
  }));
  assert.equal((await (await get(host,owner)).json()).count,10);
  assert.equal((await get('/api/play/'+other.code,transfers[0])).status,403);
  assert.deepEqual(await (await get('/api/results/'+code)).json(),{published:false});
  assert.equal((await fetch(base+'/api/sessions/'+code,{method:'DELETE',headers:owner})).status,200);
  assert.equal((await get(play,transfers[0])).status,404);
});
