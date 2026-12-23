'use strict';
const $ = id => document.getElementById(id);
const root = $('root');
const types = {
  film: ['Угадай фильм', 'Задачи из Jira', 'Какой это фильм?'],
  photo: ['Угадай коллегу', 'Фрагменты фото', 'Кто это?'],
  product: ['Угадай продукт', 'Отзывы пользователей', 'Что за ИТ-продукт?'],
  bingo: ['Караоке лото', 'Поле 5 × 5']
};
const questions = kind => kind === 'bingo' ? quiz.songs : quiz.rounds.filter(r => r.kind === kind);
let quiz, sound, timer, screen = 'menu', game;
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const text = (id, content) => { $(id).textContent = content; };
const number = kind => Object.keys(types).indexOf(kind) + 1;

async function request(url, options = {}) {
  const response = await fetch(url, {cache:'no-store', ...options});
  const data = await response.json().catch(() => null);
  if (response.status === 403) throw Object.assign(new Error('Нужна действующая ссылка управления.'), {status:403});
  if (response.status === 404) throw Object.assign(new Error('Не найдено'), {status:404});
  if (!response.ok || !data) throw new Error(response.status === 409
    ? 'Другой организатор уже сохранил изменения. Скопируйте свои правки и обновите страницу.'
    : data?.error || 'Не удалось получить данные. Проверьте подключение к серверу.');
  return data;
}
async function upload(type, file) {
  const result = await request('/api/' + type, {method:'POST', body:file,
    headers:{'Content-Type':type === 'audio' ? 'audio/mpeg' : 'image/jpeg'}});
  return result.url;
}
function edit(tab = 'film') {
  screen = 'editor';
  const draft = structuredClone(quiz);
  openEditor({root,tab,quiz:draft,upload,exit:menu,save:async () => {
    const saved = await request('/api/quiz', {method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});
    quiz = saved;
    draft.revision = saved.revision;
    return saved;
  }});
}
function ask(title, message, options) {
  text('dialogTitle',title);
  text('message',message);
  $('actions').replaceChildren();
  Object.entries(options).forEach(([label,fn],i) => {
    const b = document.createElement('button');
    b.className = i ? 'btn' : 'btn primary';
    b.textContent = label;
    b.onclick = () => { $('dialog').close(); fn?.(); };
    $('actions').append(b);
  });
  $('dialog').showModal();
}
let session;
const sessionKey = 'sd-quiz-host';
const historyKey = code => 'sd-quiz-owner:' + code;
function archiveSession(item) {
  if (!item?.token || !/^\d{6}$/.test(item.code)) return;
  localStorage.setItem(historyKey(item.code), JSON.stringify(item));
}
function mySessions() {
  const list = new Map();
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('sd-quiz-owner:')) continue;
      const item = JSON.parse(localStorage.getItem(key));
      if (item?.token && key === historyKey(item.code)) list.set(item.code,item);
    }
  } catch {}
  if (session) list.set(session.code,session);
  return [...list.values()].sort((a,b)=>(b.used || 0)-(a.used || 0));
}
try {
  archiveSession(JSON.parse(localStorage.getItem(sessionKey)));
  session = JSON.parse(sessionStorage.getItem(sessionKey) || localStorage.getItem(sessionKey));
  if (session) session = JSON.parse(localStorage.getItem(historyKey(session.code))) || session;
  archiveSession(session);
  if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
} catch {}

function saveSession() {
  try {
    if (!localStorage.getItem(sessionKey)) {
      for (const kind of Object.keys(types)) {
        const legacy = localStorage.getItem('sd-quiz-v1:' + kind);
        if (legacy) localStorage.setItem(storageKey(kind), legacy);
      }
    }
    session.used = Date.now();
    archiveSession(session);
    sessionStorage.setItem(sessionKey,JSON.stringify(session));
    localStorage.setItem(sessionKey,JSON.stringify(session));
  } catch {
    alert('Браузер не сохраняет сессию. Не закрывайте вкладку.');
  }
}

let creating;
async function ensureSession() {
  if (session) return true;
  try {
    creating ??= request('/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'}});
    session = await creating;
    saveSession();
    return true;
  } catch {
    alert('Не удалось создать сессию. Проверьте соединение и попробуйте ещё раз.');
    return false;
  } finally {
    creating = null;
  }
}

function forget(item) {
  for (const kind of Object.keys(types)) {
    pendingResults.delete(item.code + ':' + kind);
    localStorage.removeItem(storageKey(kind,item.code));
  }
  localStorage.removeItem(historyKey(item.code));
  if (JSON.parse(localStorage.getItem(sessionKey))?.code === item.code) localStorage.removeItem(sessionKey);
  if (session?.code === item.code) {
    sessionStorage.removeItem(sessionKey);
    session = null;
    menu();
  }
}

function manage(item,method='GET') {
  return request('/api/sessions/'+item.code,{
    method, headers:{'X-Session-Token':item.token}, signal:AbortSignal.timeout(8000)
  });
}

async function deleteSession(item) {
  if (!confirm(`Удалить сессию ${item.code} навсегда? Прогресс и результаты будут удалены, ссылки перестанут работать. Вопросы, фото и музыка сохранятся.`)) return;
  try {
    await manage(item,'DELETE');
  } catch (error) {
    if (error.status !== 404) return alert(error.message);
  }
  forget(item);
  showHistory();
}

async function activate(item) {
  try {
    const {progress} = await manage(item);
    for (const kind of Object.keys(types)) {
      if (!Object.hasOwn(progress,kind) || pendingResults.has(item.code+':'+kind)) continue;
      const key = storageKey(kind,item.code);
      if (progress[kind]) localStorage.setItem(key,JSON.stringify(progress[kind]));
      else localStorage.removeItem(key);
    }
    session = item;
    saveSession();
    $('dialog').close();
    menu();
  } catch (error) {
    if (error.status === 404) {
      if ($('dialog').open) $('dialog').close();
      forget(item);
      alert('Сессия удалена или не найдена.');
    } else alert(error.message);
    menu();
  }
}

function showHistory() {
  if ($('dialog').open) $('dialog').close();
  ask('Мои сессии','Выберите игру или введите её код.',{'В меню':null});
  const list = document.createElement('div');
  list.className = 'sessions';
  list.innerHTML = `<form><input aria-label="Код сессии" inputmode="numeric" placeholder="Код сессии" maxlength="6" pattern="[0-9]{6}" required>
    <button class="btn primary">Открыть</button></form><div class="session-list"></div>`;
  $('message').append(list);
  const items = mySessions();
  const rows = list.querySelector('.session-list');
  const input = list.querySelector('input');

  list.querySelector('form').onsubmit = event=>{
    event.preventDefault();
    const item = items.find(row=>row.code===input.value);
    if (item) activate(item);
    else alert('В этом браузере нет ключа управления этой сессией.');
  };
  for (const item of items) {
    const row = document.createElement('div');
    const label = document.createElement('strong');
    label.textContent = item.code + (item.code===session?.code ? ' · Текущая' : '');
    if (item.used) {
      const stamp = document.createElement('small');
      stamp.textContent = new Date(item.used).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
      label.append(stamp);
    }
    const open = document.createElement('button');
    open.className = 'btn';
    open.textContent = 'Продолжить';
    open.onclick = ()=>activate(item);
    row.append(label, open);
    const remove = document.createElement('button');
    remove.className = 'delete-session';
    remove.textContent = '×';
    remove.title = 'Удалить сессию ' + item.code;
    remove.setAttribute('aria-label',remove.title);
    remove.onclick = ()=>deleteSession(item);
    row.append(remove);
    rows.append(row);
  }
}

async function showSession() {
  if (!session && mySessions().length) return showHistory();
  if (!await ensureSession()) return;
  const url = location.origin + '/results/' + session.code;
  ask('Сессия ' + session.code, 'Откройте на телефоне /results и введите код или скопируйте ссылку.', {
    'Скопировать ссылку на результаты': async () => {
      try { await navigator.clipboard.writeText(url); }
      catch { prompt('Скопируйте ссылку на результаты',url); }
    },
    'Скопировать ссылку управления': async () => {
      const link = location.origin + '/#host=' + session.code + '.' + session.token;
      try {
        await navigator.clipboard.writeText(link);
        alert('Ссылка управления скопирована. По ней можно продолжить или удалить игру. Передавайте её только ведущему.');
      } catch {
        if (confirm('Показать ссылку управления? Сначала отключите демонстрацию экрана.')) prompt('Только для ведущего',link);
      }
    },
    'Мои сессии':showHistory,
    'Новая игра': () => ask('Начать новую игру?', 'Вы получите новый код. Результаты предыдущей игры останутся по старой ссылке.', {
      'Создать сессию': async () => {
        const old = session;
        session = null;
        if (!await ensureSession()) { session = old; return; }
        menu();
        showSession();
      },
      'Отмена':null
    }),
    'Готово':null
  });
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Открыть результаты ↗';
  $('message').append(document.createElement('br'),link);
}

function enterCode(message = '') {
  document.title = 'Результаты · Угадай всё!';
  root.innerHTML = `<div class="results"><div class="tag">Новогодний квиз СД ИТ</div>
    <h1>Результаты игры</h1>
    <form id="join"><label>Введите код сессии ведущего
      <input required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000" id="code" autofocus>
    </label><button class="btn primary">Показать результаты</button></form>
    <p id="notice" role="status"></p></div>`;
  text('notice',message);
  $('join').onsubmit = event => {
    event.preventDefault();
    location.assign('/results/' + $('code').value);
  };
}
const storageKey = (kind,code = session?.code) => 'sd-quiz-v1:' + (code ? code + ':' : '') + kind;
function signature(kind) {
  // Не храним тексты ответов и названия песен в прогрессе ведущего.
  let hash = 2166136261;
  for (const char of JSON.stringify([quiz.durations[kind],questions(kind)])) {
    hash = Math.imul(hash ^ char.codePointAt(0),16777619);
  }
  return hash;
}
function remember(kind, state) {
  try {
    if (!state) localStorage.removeItem(storageKey(kind));
    else localStorage.setItem(storageKey(kind),JSON.stringify({signature:signature(kind),state}));
  } catch {
    if (!$('storageWarning')) {
      const warning = document.createElement('div');
      warning.id = 'storageWarning';
      warning.textContent = 'Браузер не сохраняет прогресс. Не закрывайте вкладку.';
      document.body.append(warning);
    }
  }
}
function recall(kind) {
  try {
    const item = JSON.parse(localStorage.getItem(storageKey(kind)));
    if (item?.signature === signature(kind)) return item.state;
  } catch {}
  return null;
}
const pendingResults = new Map();
let syncing = false;

async function syncResults() {
  if (syncing) return;
  syncing = true;
  try {
    while (pendingResults.size) {
      const [key, pending] = pendingResults.entries().next().value;
      const {code,token,body} = pending;
      await request('/api/results/' + code, {
        method:'PUT', headers:{'Content-Type':'application/json','X-Session-Token':token}, body,
        signal:AbortSignal.timeout(8000), keepalive:body.length < 16000
      }).catch(error => {
        if (![403,404].includes(error.status)) throw error;
        const active = session?.code === code;
        forget(pending);
        if (active) alert('Сессия удалена или доступ отозван.');
      });
      if (pendingResults.get(key) === pending) pendingResults.delete(key);
    }
    $('syncWarning')?.remove();
  } catch {
    if (!$('syncWarning')) {
      const warning = document.createElement('div');
      warning.id = 'syncWarning';
      warning.textContent = 'Результаты не переданы. Повторяем отправку…';
      document.body.append(warning);
    }
    setTimeout(syncResults,3000);
  } finally {
    syncing = false;
  }
}

function resultsPage(code) {
  document.title = 'Результаты · Угадай всё!';
  root.innerHTML = `<div class="results"><div class="tag">Новогодний квиз СД ИТ</div>
    <h1>Результаты игры</h1><a href="/results">Сессия ${code} · Сменить код</a><p id="connection" role="status">Загрузка…</p>
    <div id="rounds"></div></div>`;
  let last;
  async function refresh() {
    try {
      const data = await request('/api/results/' + code,{signal:AbortSignal.timeout(7000)});
      const serialized = JSON.stringify(data);
      if (last !== serialized) {
        const sections = ['bingo','film','photo','product'].map(kind=>{
          const result = data[kind];
          const section = document.createElement('section');
          section.innerHTML = `<h2>${kind==='bingo'?'Караоке лото · Сыгранные песни':types[kind][0]}</h2><small></small><ol></ol>`;
          section.querySelector('small').textContent = result
            ? `${result.entries.length} из ${result.total} · ${result.finished?'Раунд завершён':'В игре'} · ${new Date(result.updatedAt).toLocaleString('ru-RU')}`
            : 'Раунд ещё не начинался';
          const list = section.querySelector('ol');
          const entries = result?.entries ?? [];
          for (const {number,title,questionImage} of kind==='bingo' ? entries.slice().reverse() : entries) {
            const row = document.createElement('li');
            const badge = document.createElement('b');
            badge.textContent = '№'+number;
            row.append(badge);
            if (kind === 'photo' && questionImage) {
              const fragment = new Image();
              fragment.alt = 'Фрагмент из вопроса №' + number;
              fragment.src = questionImage;
              row.append(fragment);
            }
            row.append(title);
            list.append(row);
          }
          return section;
        });
        $('rounds').replaceChildren(...sections);
        last = serialized;
      }
      text('connection','Автообновление · Новые песни сверху');
      $('connection').classList.remove('offline');
    } catch (error) {
      if (error.status === 404) return enterCode('Сессия не найдена. Проверьте код.');
      text('connection','Нет связи. Данные могут устареть. Пробуем снова…');
      $('connection').classList.add('offline');
    }
    setTimeout(refresh,2000);
  }
  refresh();
}

let hall;
function showHall() {
  if (hall && !hall.closed) return hall.focus();
  hall = window.open('', '_blank', 'popup,width=1280,height=720');
  if (!hall) return alert('Разрешите всплывающие окна для показа в зале.');
  const doc = hall.document;
  doc.title = 'Зал · Угадай всё!';
  doc.documentElement.lang = 'ru';
  document.querySelectorAll('link[rel=stylesheet],link[rel=icon]').forEach(link => doc.head.append(link.cloneNode()));
  doc.body.className = 'audience';
  doc.body.innerHTML = '<main id="root" inert></main>';
  const view = doc.getElementById('root');
  function paint() {
    const source = root.querySelector('.stage,.bingo-play');
    if (!source) {
      view.innerHTML = '<div class="waiting">Угадай всё!</div>';
      return;
    }
    // Удаляем управление и список песен до вставки в окно зрителей.
    const copy = source.cloneNode(true);
    copy.querySelectorAll('nav,button:not(.bingo-number,.bingo-board button),dialog:not(.bingo-player),.bingo-controls')
      .forEach(el => el.remove());
    view.replaceChildren(copy);
  }
  const observer = new MutationObserver(paint);
  observer.observe(root, { subtree:true, childList:true, attributes:true, attributeFilter:['open','style','class'] });
  hall.addEventListener('pagehide', () => {
    observer.disconnect();
    $('project')?.setAttribute('aria-pressed','false');
  }, { once:true });
  $('project').setAttribute('aria-pressed','true');
  paint();
}
window.addEventListener('pagehide', () => hall?.close());

function menu() {
  clearInterval(timer);
  screen = 'menu';
  game = null;
  root.innerHTML = `<section class="lobby">
    <header class="bar"><div class="brand">${icon('snow')}<span class="company">Строительный двор <small>Департамент ИТ · Новогодний квиз</small></span></div>
      <div class="tools"><button class="btn" id="session">Сессия</button><button class="btn" id="settings">Настройки</button>
      <button class="btn" id="project" aria-pressed="${!!hall && !hall.closed}" title="Открыть окно для зрителей">Зал</button>
      <button class="btn" id="full" aria-label="Полный экран" title="Полный экран (F)">⛶</button></div>
    </header>
    <div class="welcome"><div class="headline">${icon('star')}<h1>Угадай <em>всё!</em></h1>${icon('star')}</div>
    <p>Выберите раунд</p></div>
    <div class="deck">${Object.entries(types).map(([kind,[name,sub]])=>`
      <button class="tile ${kind}" data-kind="${kind}">
        <span class="tag">Раунд 0${number(kind)}</span>
        <span class="art">${icon('star')}${icon(kind)}${icon('star')}</span>
        <strong>${name}</strong><span class="sub">${sub}</span>
        <span class="bottom"><span>${recall(kind) ? 'Продолжить' : questions(kind).length ? 'Начать' : 'Настроить'}</span>
        <b aria-hidden="true"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 15 15 3M3 3h12v12"/></svg></b></span>
      </button>`).join('')}</div>
    </section>`;
  $('session').onclick = showSession;
  $('project').onclick = showHall;

  $('settings').onclick = () => edit();
  $('full').onclick = fullscreen;
  root.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => choose(b.dataset.kind));
  window.scrollTo(0,0);
}
function fullscreen() {
  const task = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  task?.catch(()=>alert('Полный экран недоступен в этом браузере.'));
}
async function choose(kind) {
  const items = questions(kind);
  const empty = s => !s?.trim();
  const bad = kind === 'bingo' ? -1 : items.findIndex(q=>empty(q.name) ||
    (kind === 'photo' ? !q.questionImage || !q.answerImage : empty(q.prompt)) ||
    (kind === 'film' && [q.heading,q.key,q.priority,q.explanation].some(empty)) ||
    (kind === 'product' && (empty(q.author) || !q.rating)) ||
    (q.answerMode === 'choices' && q.choices.some(empty)));
  if (!items.length || bad >= 0) {
    ask(types[kind][0], bad >= 0 ? `Заполните вопрос № ${bad+1} и ответ в настройках.` :
      kind === 'bingo' ? 'Загрузите хотя бы одну песню.' : 'Добавьте хотя бы один вопрос.',{'Настройки':()=>edit(kind),'В меню':null});
    return;
  }
  if (!await ensureSession() || screen !== 'menu') return;
  const progress = recall(kind);
  const start = state => {
    window.scrollTo(0,0);
    screen = kind;
    const run = state?.run ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
    let entries = [];
    function publish(value) {
      const finished = !value;
      const progress = value ? { signature:signature(kind), state:{...value,run} } : null;
      const body = JSON.stringify({ kind,run,entries,total:items.length,finished,progress });
      pendingResults.set(session.code + ':' + kind,{...session,body});
      syncResults();
    }
    const save = value => {
      remember(kind,{...value,run});
      if (kind === 'bingo') {
        entries = value.played.map(number => ({
          number, title:items.find(song=>song.id===value.order[number-1]).title || 'Без названия'
        }));
      } else if (value.review && value.index >= entries.length) {
        entries = items.slice(0,value.index+1).map((q,i)=>({
          number:i+1, title:q.name, questionImage:kind === 'photo' ? q.questionImage : undefined
        }));
      }
      publish(value);
    };
    const finish = () => { publish(null); remember(kind,null); menu(); };
    if (kind === 'bingo') {
      if (state) save(state);
      runBingo({root,songs:items,defaultDuration:quiz.durations.bingo,progress:state,save,exit:menu,finish});
      return;
    }
    if (window.AudioContext) {
      sound ??= new AudioContext();
      sound.resume().catch(()=>{});
    }
    // Начатый раунд сохраняет режимы таймера и показа ответов.
    const timing = (state ? state.timing : quiz.answerTiming?.[kind]) ?? 'round';
    const timerStart = (state ? state.timerStart : quiz.timerStart?.[kind]) ?? 'auto';
    game = {items,kind,save,finish,timing,timerStart,index:state?.index ?? 0,answer:state?.review ?? false};
    scene(state?.left);
  };
  if (progress) ask(types[kind][0],kind === 'bingo' ? `Сыграно ${progress.played.length} из ${items.length}` :
    `${progress.review ? 'Ответ' : 'Вопрос'} ${progress.index+1} из ${items.length}`,{'Продолжить':()=>start(progress),'Начать заново':()=>start(null),'В меню':null});
  else start(null);
}
function beep() {
  if (!sound) return;
  const tone = sound.createOscillator(), gain = sound.createGain(), t = sound.currentTime;
  tone.frequency.value = 740;
  gain.gain.setValueAtTime(.14,t);
  gain.gain.exponentialRampToValueAtTime(.001,t+.45);
  tone.connect(gain).connect(sound.destination);
  tone.start(t); tone.stop(t+.46);
}
function persist() {
  const {index,answer,left,timing,timerStart} = game;
  game.save({index,review:answer,left,timing,timerStart});
}
function countdown(left) {
  const end = Date.now()+left*1000;
  game.left = left;
  function tick() {
    const seconds = Math.max(0,Math.ceil((end-Date.now())/1000));
    if (!seconds) {
      clearInterval(timer);
      $('content').innerHTML = '<h1 role="status">Время вышло</h1>';
      if (game.left > 0) beep();
    }
    if (seconds !== game.left || !$('clock').textContent) {
      game.left = seconds;
      text('clock',[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':'));
      $('clock').classList.toggle('urgent',seconds<=5);
      persist();
    }
  }
  timer = setInterval(tick,100);
  tick();
}
function scene(left) {
  clearInterval(timer);
  const {kind,index,answer,items} = game;
  const q = items[index];
  const last = index + 1 === items.length;
  let nextLabel;
  if (answer && last) nextLabel = 'Завершить раунд';
  else if (game.timing === 'question') nextLabel = answer ? 'Следующий вопрос' : 'Показать ответ';
  else if (answer) nextLabel = 'Следующий ответ';
  else nextLabel = last ? 'Показать ответы' : 'Следующий вопрос';
  root.innerHTML = `<section class="stage">
    <header class="bar"><button class="btn" id="leave">← В меню</button>
    <strong>${types[kind][0]} · ${answer ? 'Ответ' : 'Вопрос'} ${index+1} / ${items.length}</strong><span id="clock"></span></header>
    <article id="content"></article>
    <nav><button class="btn" id="prev" ${!index&&!answer?'disabled':''}>← Назад</button>
    <button class="btn primary" id="next">${nextLabel} →</button></nav>
    </section>`;
  const content = $('content');
  $('next').onclick = next;
  if (answer) {
    content.innerHTML = `<div class="solution">${kind==='photo'?'<img id="portrait" alt="Фото коллеги">':''}
      <div><div class="tag">Правильный ответ</div><h1 id="solution"></h1><p id="why"></p></div></div>`;
    if (kind === 'photo') {
      $('portrait').src = q.answerImage;
      const fragment = new Image();
      fragment.alt = 'Фрагмент из вопроса';
      fragment.src = q.questionImage;
      $('solution').after(fragment);
    }
    text('solution',q.name);
    if (kind === 'film') text('why',q.explanation);
    persist();
  } else {
    content.innerHTML = `<h1>${types[kind][2]}</h1><div id="clue"></div><div id="choices"></div>`;
    if (kind === 'film') {
      $('clue').innerHTML = `<div class="ticket"><div class="issue"><span id="key"></span><span id="priority"></span></div>
        <h2 id="heading"></h2><strong>Описание</strong><p id="prompt"></p>
        <div id="criteria"><strong>Критерии приёмки</strong><p id="requirements"></p></div></div>`;
      for (const field of ['key','priority','heading','prompt']) text(field,q[field]);
      $('criteria').hidden = !q.criteria?.trim();
      text('requirements',q.criteria);
    } else if (kind === 'photo') {
      $('clue').innerHTML = '<img id="fragment" alt="Фрагмент фотографии">';
      $('fragment').src = q.questionImage;
    } else {
      $('clue').innerHTML = `<div class="review"><div><strong id="author"></strong><span id="stars"></span></div><p id="prompt"></p></div>`;
      text('author',q.author);
      text('stars','★'.repeat(q.rating)+'☆'.repeat(5-q.rating));
      text('prompt',q.prompt);
    }
    if (q.answerMode === 'choices') q.choices.forEach((value,i)=>{
      const label = document.createElement('div');
      const letter = document.createElement('b');
      letter.textContent = 'АБВГ'[i];
      label.append(letter,value);
      $('choices').append(label);
    });
    // Ноль означает, что время уже вышло. До запуска остаток не задан.
    if (game.timerStart === 'manual' && left == null) {
      game.left = null;
      text('next','Запустить таймер');
      $('next').onclick = () => {
        $('next').onclick = next;
        text('next',nextLabel + ' →');
        countdown(quiz.durations[kind]);
      };
      persist();
    } else countdown(left ?? quiz.durations[kind]);
  }
  $('leave').onclick = menu;
  $('prev').onclick = previous;
  window.scrollTo(0,0);
}
function next() {
  if (game.timing === 'question') {
    if (game.answer && game.index + 1 === game.items.length) return game.finish();
    if (game.answer) game.index++;
    game.answer = !game.answer;
  } else if (game.index + 1 < game.items.length) game.index++;
  else if (game.answer) return game.finish();
  else {
    game.answer = true;
    game.index = 0;
  }
  scene();
}
function previous() {
  if (game.timing === 'question') {
    if (!game.answer && !game.index) return;
    if (!game.answer) game.index--;
    game.answer = !game.answer;
  } else if (game.index > 0) game.index--;
  else if (game.answer) {
    game.answer = false;
    game.index = game.items.length - 1;
  } else return;
  scene();
}
document.addEventListener('keydown',e=>{
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || $('dialog').open || screen==='editor' || e.target.closest('dialog')) return;
  if (e.code==='KeyF') fullscreen();
  if (!game) return;
  if (['ArrowRight','PageDown'].includes(e.key) || ([' ','Enter'].includes(e.key) && !e.target.closest('button'))) {
    e.preventDefault(); $('next').click();
  } else if (['ArrowLeft','PageUp'].includes(e.key)) previous();
  else if (e.key==='Escape') menu();
});
async function load() {
  try {
    const host = /^#host=(\d{6})\.([a-f0-9-]{36})$/.exec(location.hash);
    if (host) history.replaceState(null,'',location.pathname);
    quiz = await request('/api/quiz');
    if (host) await activate({code:host[1],token:host[2]});
    else if (session) await activate(session);
    else menu();
  } catch {
    root.innerHTML = '<p class="loading">Не удалось загрузить игру. Запустите сервер командой <code>node server.mjs</code> и откройте его адрес. <button class="btn" id="retry">Повторить</button></p>';
    $('retry').onclick = load;
  }
}
const resultPath = /^\/results(?:\/(\d{6}))?\/?$/.exec(location.pathname);
if (!resultPath) load();
else if (resultPath[1]) resultsPage(resultPath[1]);
else enterCode();
