let demoLocal, demoSession, temporary = false;
try {
  if (!['file:', 'http:', 'https:'].includes(location.protocol) || window.origin === 'null' && location.protocol !== 'file:') throw new Error();
  demoLocal = window.localStorage;
  demoSession = window.sessionStorage;
  demoLocal.setItem('sd-concept-probe', '1');
  demoLocal.removeItem('sd-concept-probe');
} catch {
  temporary = true;
  const memory = () => ({
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = String(value); },
    removeItem(key) { delete this[key]; }
  });
  demoLocal = memory();
  demoSession = memory();
}
(() => {
  'use strict';
  const prefix = 'sd-concept-v1:' + (window.demoKey ? window.demoKey + ':' : '');
  const load = key => JSON.parse(demoLocal.getItem(prefix + key));
  const store = (key, value) => demoLocal.setItem(prefix + key, JSON.stringify(value));
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' }
  });
  const fail = (status, error) => reply({ error }, status);
  const now = () => new Date().toISOString();
  const kinds = ['film', 'photo', 'product', 'bingo'];
  const read = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  // Стабильный WAV вместо временного blob: URL сохраняет подпись прогресса после перезагрузки.
  async function melody(index) {
    const rate = 8000, length = 4 * rate, bytes = new Uint8Array(44 + length);
    const view = new DataView(bytes.buffer);
    const label = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
    label(0, 'RIFF');
    view.setUint32(4, 36 + length, true);
    label(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    label(36, 'data');
    view.setUint32(40, length, true);
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    for (let n = 0; n < 10; n++) {
      const note = scale[(index + n * (1 + index % 4) + (n % 3) ** 2) % scale.length];
      const frequency = 220 * 2 ** ((note + Math.floor(index / 8)) / 12);
      for (let j = 0; j < 3200; j++) {
        const t = j / rate, phase = 2 * Math.PI * frequency * t;
        const gain = Math.min(1, t * 100, (0.4 - t) * 24) * Math.exp(-5 * t);
        bytes[44 + n * 3200 + j] = Math.round(128 + gain * (54 * Math.sin(phase) + 9 * Math.sin(phase * 2)));
      }
    }
    const names = ['Север', 'Фонари', 'Снег', 'Искры', 'Праздник'];
    return { id: 'demo-track-' + index, title: names[index % 5] + ' · ' + (1 + Math.floor(index / 5)),
      start: 0, duration: 4, src: await read(new Blob([bytes], { type: 'audio/wav' })) };
  }

  let seed;
  async function initial() {
    if (!seed) seed = Promise.all(Array.from({ length: 25 }, (_, i) => melody(i)))
      .then(songs => ({ ...window.sampleQuiz, songs }));
    return seed;
  }
  // Встроенные снимки и звуки не расходуют квоту demoLocal.
  function mediaFields(quiz, originals, restore) {
    for (const list of ['rounds', 'songs']) {
      const source = new Map(originals[list].map(item => [item.id, item]));
      for (const item of quiz[list]) {
        const original = source.get(item.id);
        if (!original) continue;
        for (const key of list === 'songs' ? ['src'] : ['answerImage', 'questionImage']) {
          if (!original[key]) continue;
          if (restore && item[key] === '@sample') item[key] = original[key];
          if (!restore && item[key] === original[key]) item[key] = '@sample';
        }
      }
    }
    return quiz;
  }

  function record(session, value) {
    const { kind, entries, run, finished, total, progress } = value;
    if (!kinds.includes(kind) || typeof run !== 'string' || !run || typeof finished !== 'boolean' ||
        !Number.isInteger(total) || total < 1 || (kind === 'bingo' && total > 25) ||
        !Array.isArray(entries) || entries.length > total || (progress && typeof progress !== 'object')) return false;
    const seen = new Set();
    for (const e of entries) {
      if (!Number.isInteger(e?.number) || e.number < 1 || e.number > total ||
          seen.has(e.number) || typeof e.title !== 'string') return false;
      seen.add(e.number);
    }
    const previous = session.results[kind];
    if (previous?.run === run && previous.finished) return true;
    session.progress[kind] = finished ? null : progress ?? null;
    if (previous?.run !== run || entries.length >= previous.entries.length) {
      session.results[kind] = { run, total, finished, updatedAt: now(),
        entries: entries.map(({ number, title }) => ({ number, title })) };
    }
    return true;
  }

  window.fetch = async (input, options = {}) => {
    const path = new URL(input, 'https://demo.invalid/').pathname.replace(/^\/[A-Za-z]:\//, '/');
    const method = options.method || 'GET';
    const headers = new Headers(options.headers);
    options.signal?.throwIfAborted();
    try {
      if (path === '/api/quiz') {
        const originals = await initial();
        const saved = load('quiz');
        if (method === 'GET') return reply(saved ? mediaFields(saved, originals, true) : originals);
        if (method === 'PUT') {
          const data = JSON.parse(options.body);
          if (data.revision !== (saved || originals).revision) return fail(409, 'Презентация уже изменена.');
          if (!Array.isArray(data.rounds) || !Array.isArray(data.songs) || data.songs.length > 25 ||
              kinds.some(k => !Number.isInteger(data.durations?.[k]) || data.durations[k] < 1 || data.durations[k] > 3600))
            return fail(400, 'Проверьте задания, таймеры и песни.');
          data.revision++;
          data.updatedAt = now();
          store('quiz', mediaFields(structuredClone(data), originals, false));
          return reply(data);
        }
      }
      if (method === 'POST' && ['/api/images', '/api/audio'].includes(path)) {
        const audio = path === '/api/audio';
        if (headers.get('content-type') !== (audio ? 'audio/mpeg' : 'image/jpeg')) return fail(415, 'Неверный формат данных.');
        if (options.body.size > (audio ? 25 : 8) * 1024 * 1024) return fail(413, 'Слишком большой файл.');
        return reply({ url: await read(options.body) }, 201);
      }
      if (path === '/api/sessions' && method === 'POST') {
        let code;
        do { code = String(100000 + Math.floor(Math.random() * 900000)); } while (load('session:' + code));
        const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
        store('session:' + code, { token, progress: {}, results: {} });
        return reply({ code, token }, 201);
      }
      const match = /^\/api\/(sessions|results)\/(\d{6})$/.exec(path);
      if (!match) return fail(404, 'Не найдено.');
      const key = 'session:' + match[2], session = load(key);
      if (!session) return fail(404, 'Сессия не найдена.');
      if (match[1] === 'results' && method === 'GET') return reply(session.results);
      if (headers.get('x-session-token') !== session.token) return fail(403, 'Нужна ссылка управления.');
      if (match[1] === 'sessions') {
        if (method === 'GET') return reply({ progress: session.progress });
        if (method === 'DELETE') {
          demoLocal.removeItem(prefix + key);
          return reply({ deleted: true });
        }
      } else if (method === 'PUT') {
        if (!record(session, JSON.parse(options.body))) return fail(400, 'Некорректные результаты раунда.');
        store(key, session);
        return reply({ saved: true });
      }
      return fail(405, 'Метод не поддерживается.');
    } catch (error) {
      if (error.name === 'QuotaExceededError') return fail(507, 'В макете не хватает места. Выберите файлы меньшего размера.');
      return fail(400, 'Не удалось обработать локальные данные. Проверьте доступ к хранилищу браузера.');
    }
  };
})();
