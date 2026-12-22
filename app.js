'use strict';
const $ = id => document.getElementById(id);
const root = $('root');
const types = {
  film: ['Угадай фильм', 'Задачи из Jira', 'Какой это фильм?'],
  photo: ['Угадай коллегу', 'Фрагменты фото', 'Кто это?'],
  product: ['Угадай продукт', 'Отзывы пользователей', 'Что за ИТ-продукт?'],
  bingo: ['Музыкальное бинго', 'Поле 5 × 5']
};
const questions = kind => kind === 'bingo' ? quiz.songs : quiz.rounds.filter(r => r.kind === kind);
let quiz, sound, timer, screen = 'menu', game;
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const text = (id, content) => { $(id).textContent = content; };
const number = kind => Object.keys(types).indexOf(kind) + 1;

async function request(url, options = {}) {
  const response = await fetch(url, {cache:'no-store', ...options});
  const data = await response.json().catch(() => null);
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
const storageKey = kind => 'sd-quiz-v1:' + kind;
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
      const [kind, body] = pendingResults.entries().next().value;
      await request('/api/results', {
        method:'PUT', headers:{'Content-Type':'application/json'}, body,
        signal:AbortSignal.timeout(8000), keepalive:body.length < 16000
      });
      if (pendingResults.get(kind) === body) pendingResults.delete(kind);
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

function resultsPage() {
  document.title = 'Результаты · Угадай всё!';
  root.innerHTML = `<div class="results"><div class="tag">Новогодний квиз СД ИТ</div>
    <h1>Результаты игры</h1><p id="connection" role="status">Загрузка…</p>
    <div id="rounds"></div></div>`;
  let last;
  async function refresh() {
    try {
      const data = await request('/api/results',{signal:AbortSignal.timeout(7000)});
      const serialized = JSON.stringify(data);
      if (last !== serialized) {
        const sections = ['bingo','film','photo','product'].map(kind=>{
          const result = data[kind];
          const section = document.createElement('section');
          section.innerHTML = `<h2>${kind==='bingo'?'Сыгранные песни':types[kind][0]}</h2><small></small><ol></ol>`;
          section.querySelector('small').textContent = result
            ? `${result.entries.length} из ${result.total} · ${result.finished?'Раунд завершён':'В игре'} · ${new Date(result.updatedAt).toLocaleString('ru-RU')}`
            : 'Раунд ещё не начинался';
          const list = section.querySelector('ol');
          const entries = result?.entries ?? [];
          for (const {number,title} of kind==='bingo' ? entries.slice().reverse() : entries) {
            const row = document.createElement('li');
            const badge = document.createElement('b');
            badge.textContent = '№'+number;
            row.append(badge,title);
            list.append(row);
          }
          return section;
        });
        $('rounds').replaceChildren(...sections);
        last = serialized;
      }
      text('connection','Автообновление · Новые песни сверху');
      $('connection').classList.remove('offline');
    } catch {
      text('connection','Нет связи. Данные могут устареть. Пробуем снова…');
      $('connection').classList.add('offline');
    }
    setTimeout(refresh,2000);
  }
  refresh();
}

function menu() {
  clearInterval(timer);
  screen = 'menu';
  game = null;
  root.innerHTML = `<section class="lobby">
    <header class="bar"><div class="brand">${icon('snow')}Новогодний квиз СД ИТ</div>
      <div class="tools"><button class="btn" id="settings">Настройки</button>
      <button class="btn" id="full" aria-label="Полный экран" title="Полный экран (F)">⛶</button></div>
    </header>
    <div class="welcome"><div class="headline">${icon('star')}<h1>Угадай <em>всё!</em></h1>${icon('star')}</div>
    <p>Выберите раунд</p></div>
    <div class="deck">${Object.entries(types).map(([kind,[name,sub]])=>`
      <button class="tile ${kind}" data-kind="${kind}">
        <span class="tag">Раунд 0${number(kind)}</span>
        <span class="art">${icon('star')}${icon(kind)}${icon('star')}</span>
        <strong>${name}</strong><span class="sub">${sub}</span>
        <span class="bottom"><span>${recall(kind) ? 'Продолжить' : questions(kind).length ? 'Начать' : 'Настроить'}</span><b>↗</b></span>
      </button>`).join('')}</div>
    <footer><span>СД ИТ</span><span>F · Полный экран</span></footer></section>`;
  $('settings').onclick = () => edit();
  $('full').onclick = fullscreen;
  root.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => choose(b.dataset.kind));
  window.scrollTo(0,0);
}
function fullscreen() {
  const task = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  task?.catch(()=>alert('Полный экран недоступен в этом браузере.'));
}
function choose(kind) {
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
  const progress = recall(kind);
  const start = state => {
    window.scrollTo(0,0);
    screen = kind;
    const run = state?.run ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
    let entries = [];
    function publish(finished = false) {
      pendingResults.set(kind,JSON.stringify({ kind,run,entries,total:items.length,finished }));
      syncResults();
    }
    const save = value => {
      remember(kind,{...value,run});
      if (kind === 'bingo') {
        entries = value.played.map(number => ({
          number, title:items.find(song=>song.id===value.order[number-1]).title || 'Без названия'
        }));
        publish();
      } else if (value.review && value.index >= entries.length) {
        entries = items.slice(0,value.index+1).map((q,i)=>({ number:i+1,title:q.name }));
        publish();
      }
    };
    const finish = () => { publish(true); remember(kind,null); menu(); };
    if (kind === 'bingo') {
      if (state) save(state);
      runBingo({root,songs:items,defaultDuration:quiz.durations.bingo,progress:state,save,exit:menu,finish});
      return;
    }
    if (!state?.run) publish();
    if (window.AudioContext) {
      sound ??= new AudioContext();
      sound.resume().catch(()=>{});
    }
    game = {items,kind,save,finish,index:state?.index ?? 0,answer:state?.review ?? false};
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
  const {index,answer,left} = game;
  game.save({index,review:answer,left});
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
  const nextLabel = answer
    ? (last ? 'Завершить раунд' : 'Следующий ответ')
    : (last ? 'Показать ответы' : 'Следующий вопрос');
  root.innerHTML = `<section class="stage">
    <header class="bar"><button class="btn" id="leave">← В меню</button>
    <strong>${types[kind][0]} · ${answer ? 'Ответ' : 'Вопрос'} ${index+1} / ${items.length}</strong><span id="clock"></span></header>
    <article id="content"></article>
    <nav><button class="btn" id="prev" ${!index&&!answer?'disabled':''}>← Назад</button>
    <button class="btn primary" id="next">${nextLabel} →</button></nav>
    </section>`;
  const content = $('content');
  if (answer) {
    content.innerHTML = `<div class="solution">${kind==='photo'?'<img id="portrait" alt="Фото коллеги">':''}
      <div><div class="tag">Правильный ответ</div><h1 id="solution"></h1><p id="why"></p></div></div>`;
    if (kind === 'photo') $('portrait').src = q.answerImage;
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
    countdown(left ?? quiz.durations[kind]);
  }
  $('leave').onclick = menu;
  $('next').onclick = next;
  $('prev').onclick = previous;
  window.scrollTo(0,0);
}
function next() {
  if (game.index + 1 < game.items.length) game.index++;
  else if (game.answer) return game.finish();
  else {
    game.answer = true;
    game.index = 0;
  }
  scene();
}
function previous() {
  if (game.index > 0) game.index--;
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
    e.preventDefault(); next();
  } else if (['ArrowLeft','PageUp'].includes(e.key)) previous();
  else if (e.key==='Escape') menu();
});
async function load() {
  try {
    quiz = await request('/api/quiz');
    menu();
  } catch {
    root.innerHTML = '<p class="loading">Не удалось загрузить игру. Запустите сервер командой <code>node server.mjs</code> и откройте его адрес. <button class="btn" id="retry">Повторить</button></p>';
    $('retry').onclick = load;
  }
}
if (location.pathname === '/results' || location.pathname === '/results/') resultsPage();
else load();
