import { createServer } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { prepareQuiz, validSettings } from './quiz-settings.mjs';
import { advance, host as hostAction, play, publicResults } from './live.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const root = import.meta.dirname;
const dataDir = resolve(process.env.DATA_DIR || join(root, 'data'));
const file = join(dataDir, 'quiz.json');
const media = /^\/media\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const audio = /^\/audio\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const imagePath = url => join(dataDir, url + '.jpg');
const audioPath = url => join(dataDir, url + '.mp3');
for (const dir of ['media', 'audio', 'sessions']) mkdirSync(join(dataDir, dir), { recursive: true });

const assets = new Map([
  ['/colleagues.html', 'text/html'],
  ['/captain.js','text/javascript'], ['/captain.css','text/css'], ['/teams.css','text/css'], ['/qr.js','text/javascript'],
  ['/quiz.html', 'text/html'], ['/style.css', 'text/css'], ['/bingo.css', 'text/css'], ['/snow.css', 'text/css'],
  ['/editor.css', 'text/css'], ['/app.js', 'text/javascript'], ['/editor.js', 'text/javascript'],
  ['/bingo.js', 'text/javascript'], ['/examples.json', 'application/json'], ['/favicon.svg', 'image/svg+xml']
]);
const defaults = { film: 20, photo: 20, product: 20, bingo: 15 };

function createSession() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = String(randomInt(100000, 1000000));
    const file = join(dataDir, 'sessions', code + '.json');
    if (existsSync(file)) continue;
    const token = randomUUID();
    writeFileSync(file, JSON.stringify({ token, results: {} }), { flag: 'wx' });
    return { code, token };
  }
  throw new Error('Не удалось выделить код игры.');
}

function storeSession(file, session) {
  writeFileSync(file + '.tmp', JSON.stringify(session));
  renameSync(file + '.tmp', file);
  return true;
}

function recordResult(data, session, file) {
  const { kind, entries, total, finished, run } = data ?? {};
  if (typeof kind !== 'string' || !Object.hasOwn(defaults, kind) || typeof run !== 'string' ||
      !run || !Number.isInteger(total) || total < 1 || (kind === 'bingo' && total > 25) ||
      typeof finished !== 'boolean' || !Array.isArray(entries) || entries.length > total) return false;
  const seen = new Set();
  for (const item of entries) {
    if (!Number.isInteger(item?.number) || item.number < 1 || item.number > total ||
        seen.has(item.number) || typeof item.title !== 'string') return false;
    if (item.questionImage !== undefined && (kind !== 'photo' || typeof item.questionImage !== 'string' ||
        !media.test(item.questionImage) || !existsSync(imagePath(item.questionImage)))) return false;
    seen.add(item.number);
  }
  if (data.progress && typeof data.progress !== 'object') return false;
  const all = session.results;
  const previous = all[kind];
  // Возврат к предыдущему ответу не должен убирать уже показанные ответы.
  if (previous?.run === run && previous.finished) return true;
  session.progress ??= {};
  session.progress[kind] = finished ? null : data.progress ?? null;
  if (previous?.run === run && previous.entries.length > entries.length) return storeSession(file, session);
  all[kind] = { run, total, finished, updatedAt: new Date().toISOString(),
    entries: entries.map(({number, title, questionImage}) => ({number, title, questionImage})) };
  return storeSession(file, session);
}

function snapshot() {
  const quiz = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { revision: 0, updatedAt: null, rounds: [] };
  // Удалённые в новой версии примеры не должны возвращаться при пустом списке.
  if (!quiz.durations && !quiz.songs) {
    const examples = JSON.parse(readFileSync(join(root, 'examples.json'), 'utf8'));
    quiz.rounds = [
      ...examples.filter(r => r.kind === 'film'),
      ...quiz.rounds.map(r => ({ kind: 'photo', ...r })),
      ...examples.filter(r => r.kind === 'product')
    ];
    quiz.durations = defaults;
    quiz.songs = [];
  }
  quiz.answerTiming ??= {};
  quiz.timerStart ??= {};
  return prepareQuiz(quiz);
}

const textFields = ['name', 'prompt', 'key', 'priority', 'heading', 'criteria', 'explanation', 'author'];
function validQuiz(data) {
  if (!Array.isArray(data?.rounds) || !Array.isArray(data.songs) || data.songs.length > 25) return false;
  for (const [setting, modes] of [[data.answerTiming, ['round', 'question']], [data.timerStart, ['auto', 'manual']]]) {
    if (setting === undefined) continue;
    if (!setting || typeof setting !== 'object' || Array.isArray(setting) ||
        Object.entries(setting).some(([kind, mode]) =>
          !['film', 'photo', 'product'].includes(kind) || !modes.includes(mode))) return false;
  }
  for (const kind of Object.keys(defaults)) {
    const value = data.durations?.[kind];
    if (!Number.isInteger(value) || value < 1 || value > 3600) return false;
  }
  const ids = new Set();
  for (const item of [...data.rounds, ...data.songs]) {
    if (typeof item?.id !== 'string' || !item.id.trim() || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  return data.rounds.every(r =>
    ['film', 'photo', 'product'].includes(r.kind)
    && textFields.every(key => r[key] === undefined || typeof r[key] === 'string')
    && (r.rating === undefined || (Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5))
    && (r.answerMode === undefined || ['free', 'choices'].includes(r.answerMode))
    && (r.choices === undefined ? r.answerMode !== 'choices' : Array.isArray(r.choices) && r.choices.length === 4
      && r.choices.every(s => typeof s === 'string' && s.length <= 120))
    && [r.questionImage, r.answerImage].every(url => url === undefined || url === '' ||
      (typeof url === 'string' && media.test(url) && existsSync(imagePath(url))))
  ) && data.songs.every(s =>
    typeof s.title === 'string' && Number.isFinite(s.start) && s.start >= 0 && s.start <= 86400
    && (s.duration === undefined || (Number.isInteger(s.duration) && s.duration >= 1 && s.duration <= 3600))
    && typeof s.src === 'string' && audio.test(s.src) && existsSync(audioPath(s.src))
  );
}

function streamAudio(res, filename, range) {
  const { size } = statSync(filename);
  let start = 0, end = size - 1;
  res.setHeader('Accept-Ranges', 'bytes');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) start = Math.max(0, size - Number(match[2]));
    else start = size;
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size });
      return res.end();
    }
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  }
  res.writeHead(range ? 206 : 200, { 'Content-Type': 'audio/mpeg', 'Content-Length': end - start + 1 });
  pipeline(createReadStream(filename, { start, end }), res, error => {
    if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error.message);
  });
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  function send(status, body, type = 'application/json') {
    res.writeHead(status, { 'Content-Type': type });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  }
  const fail = (status, error) => send(status, { error });
  const { method, headers } = req;
  const url = req.url.split('?')[0];
  try {
    const authority = headers.host;
    if (!authority || (headers.origin && !['https://' + authority, 'http://' + authority].includes(headers.origin))) {
      return fail(403, 'Доступ запрещён.');
    }
    if (method === 'POST' && url === '/api/sessions' && headers['content-type'] === 'application/json') {
      return send(201, createSession());
    }
    const route = /^\/api\/(results|sessions|play|host)\/(\d{6})$/.exec(url);
    const code = route?.[2];
    const sessionFile = code && join(dataDir, 'sessions', code + '.json');
    if (sessionFile && !existsSync(sessionFile)) return fail(404, 'Сессия не найдена.');
    if (route?.[1] === 'host' || route?.[1] === 'play') {
      let action = null;
      if (method === 'POST') {
        if (headers['content-type']?.split(';')[0] !== 'application/json') return fail(415,'Нужен JSON.');
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 16384) return fail(413,'Слишком большой запрос.');
        }
        try { action = JSON.parse(body); } catch { return fail(400,'Некорректный запрос.'); }
        if (typeof action?.action !== 'string') return fail(400,'Укажите действие.');
      } else if (method !== 'GET') return fail(405,'Метод не поддерживается.');
      // Читаем после получения всего запроса. До атомарной записи нет await.
      if (!existsSync(sessionFile)) return fail(404,'Сессия удалена.');
      const session = JSON.parse(readFileSync(sessionFile,'utf8'));
      const isHost = route[1] === 'host';
      if (isHost && headers['x-session-token'] !== session.token) return fail(403,'Нужна ссылка управления.');
      const legacy = !session.live && Object.keys(session.results).length>0;
      if (legacy && action) return fail(409,'Архивная сессия. Создайте новую игру.');
      const g = session.live ??= {teams:[],rounds:{}};
      const now = Date.now();
      const changed = advance(g,now);
      const result = isHost ? hostAction(g,action,now,snapshot) : play(g,action,headers['x-team-token'],now);
      if (action || changed) storeSession(sessionFile,session);
      return send(200,legacy ? {...result,legacy} : result);
    }
    if (route?.[1] === 'sessions') {
      const session = JSON.parse(readFileSync(sessionFile, 'utf8'));
      if (headers['x-session-token'] !== session.token) return fail(403, 'Нужна ссылка управления.');
      if (method === 'GET') return send(200, { progress: session.progress ?? {} });
      if (method === 'DELETE') {
        unlinkSync(sessionFile);
        return send(200, { deleted: true });
      }
      return fail(405, 'Метод не поддерживается.');
    }
    if (method === 'GET') {
      if (url === '/api/colleagues') {
        const photos = snapshot().rounds
          .filter(q => q.kind === 'photo' && q.name?.trim() && q.questionImage && q.answerImage)
          .map(({ name, questionImage, answerImage }) => ({ name, questionImage, answerImage }));
        return send(200, photos);
      }
      let asset = url;
      if (/^\/colleagues\/?$/.test(url)) asset = '/colleagues.html';
      else if (url === '/' || url === '/index.html' || /^\/(?:results|join\/\d{6}|results\/\d{6})\/?$/.test(url)) asset = '/quiz.html';
      if (assets.has(asset) && existsSync(join(root, asset))) {
        return send(200, readFileSync(join(root, asset)), assets.get(asset) + '; charset=utf-8');
      }
      if (sessionFile) {
        const session = JSON.parse(readFileSync(sessionFile, 'utf8'));
        return send(200,session.live ? publicResults(session.live) : session.results);
      }
      if (url === '/api/quiz') return send(200, snapshot());
      if (media.test(url) && existsSync(imagePath(url))) return send(200, readFileSync(imagePath(url)), 'image/jpeg');
      if (audio.test(url) && existsSync(audioPath(url))) return streamAudio(res, audioPath(url), headers.range);
    }
    const upload = method === 'POST' && url === '/api/images';
    const song = method === 'POST' && url === '/api/audio';
    if (!upload && !song && !(method === 'PUT' && (url === '/api/quiz' || sessionFile))) return fail(404, 'Не найдено.');
    const type = song ? 'audio/mpeg' : upload ? 'image/jpeg' : 'application/json';
    if (headers['content-type']?.split(';')[0] !== type) return fail(415, 'Неверный формат данных.');
    const limit = song ? 25 : 8;
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit * 1024 * 1024) return fail(413, 'Размер данных превышает ' + limit + ' МБ.');
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    if (song) {
      if (body.length < 4 || !(body.toString('latin1', 0, 3) === 'ID3' || (body[0] === 0xff && (body[1] & 0xe6) === 0xe2))) {
        return fail(400, 'Ожидается аудиофайл MP3.');
      }
      const url = '/audio/' + randomUUID();
      writeFileSync(audioPath(url), body, { flag: 'wx' });
      return send(201, { url });
    }
    if (upload) {
      if (body.length < 4 || body.readUInt16BE(0) !== 0xffd8 || body.readUInt16BE(body.length - 2) !== 0xffd9) {
        return fail(400, 'Ожидается изображение JPEG.');
      }
      const url = '/media/' + randomUUID();
      writeFileSync(imagePath(url), body, { flag: 'wx' });
      return send(201, { url });
    }
    let data;
    try { data = JSON.parse(body); } catch { return fail(400, 'Ошибка чтения JSON.'); }
    if (sessionFile) {
      const session = JSON.parse(readFileSync(sessionFile, 'utf8'));
      if (headers['x-session-token'] !== session.token) return fail(403, 'Эта сессия открыта только для просмотра.');
      if (session.live) return fail(409,'Откройте актуальную версию игры.');
      if (!recordResult(data, session, sessionFile)) return fail(400, 'Некорректные результаты раунда.');
      return send(200, { saved: true });
    }
    // Проверка версии и замена файла выполняются без переключения на другой запрос.
    const current = snapshot();
    if (data && typeof data==='object') {
      if (data.points===undefined) data.points=current.points;
      if (data.extraSeconds===undefined) data.extraSeconds=current.extraSeconds;
    }
    if (!validQuiz(data) || !validSettings(prepareQuiz(data))) return fail(400, 'Проверьте задания, варианты, баллы и таймеры.');
    if (data.revision !== current.revision) return fail(409, 'Презентация уже изменена.');
    const next = { revision: data.revision + 1, updatedAt: new Date().toISOString(),
      rounds: data.rounds, songs: data.songs, durations: data.durations, points:data.points, extraSeconds:data.extraSeconds,
      answerTiming: data.answerTiming ?? current.answerTiming,
      timerStart: data.timerStart ?? current.timerStart };
    writeFileSync(file + '.tmp', JSON.stringify(next, null, 2));
    renameSync(file + '.tmp', file);
    send(200, next);
  } catch (error) {
    if (error.status) return fail(error.status,error.message);
    console.error(error.message);
    fail(500, 'Ошибка локального хранилища. Проверьте папку данных.');
  }
});
server.listen(port, host, () => console.log('http://' + host + ':' + server.address().port));
