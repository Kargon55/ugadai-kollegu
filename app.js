'use strict';
const $ = id => document.getElementById(id);
const root = $('root');
const types = {
  film: ['Угадай фильм', 'Задачи из Jira', 'Какой это фильм?'],
  photo: ['Угадай коллегу', 'Фрагменты фото', 'Кто это?'],
  product: ['Угадай продукт', 'Отзывы пользователей', 'Что за ИТ-продукт?'],
  bingo: ['Караоке лото', 'Поле 5 × 5']
};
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
  if(live?.started) root.querySelector('.quiz-editor').prepend(
    element('p','Эта игра уже началась. Изменения настроек применятся к новым играм.'));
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
    live=null;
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
  localStorage.removeItem(historyKey(item.code));
  if (JSON.parse(localStorage.getItem(sessionKey))?.code === item.code) localStorage.removeItem(sessionKey);
  if (session?.code === item.code) {
    sessionStorage.removeItem(sessionKey);
    session = null;
    live=null;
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
    const data=await hostRequest(null,{},item);
    live=null;
    accept(data);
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
      if(typeof data.published==='boolean') {
        if(last!==serialized) {
          $('rounds').replaceChildren();
          if(data.published) {
            $('rounds').append(standings(data));
            appendHistory($('rounds'),data);
          }
          last=serialized;
        }
      } else if (last !== serialized) {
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
      text('connection',data.published===false?'Итоги ещё не опубликованы':'Автообновление');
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
  doc.body.prepend(document.querySelector('body > svg').cloneNode(true));
  const view = doc.getElementById('root');
  function fitFragment() {
    const img = view.querySelector('#fragment');
    if (!img?.naturalWidth || !img.naturalHeight) return;
    const target = Math.min(320, hall.innerHeight * 0.38, hall.innerWidth * 0.45);
    const scale = Math.min(2.5, Math.max(1, target / Math.sqrt(img.naturalWidth * img.naturalHeight)));
    img.style.width = img.naturalWidth * scale + 'px';
  }
  view.addEventListener('load', fitFragment, true);
  hall.addEventListener('resize', fitFragment);
  function paint() {
    const source = root.querySelector('.stage,.bingo-play,.registration,.public-final');
    if (!source) {
      view.innerHTML = '<div class="waiting">Угадай всё!</div>';
      return;
    }
    // Удаляем управление и список песен до вставки в окно зрителей.
    const copy = source.cloneNode(true);
    copy.querySelectorAll('.host-only,nav,button:not(.bingo-number,.bingo-board button),dialog:not(.bingo-player),.bingo-controls')
      .forEach(el => el.remove());
    if (copy.matches('.bingo-play')) {
      const claimed = live.awards.total.length ? Object.keys(live.awards) : [];
      const target = copy.querySelector('.bingo-player[open] .bingo-dial') || copy.querySelector('.bingo-board');
      target.before(lotoPrizes(claimed));
    }
    view.replaceChildren(copy);
  }
  const observer = new MutationObserver(changes => {
    const clock = $('clock');
    if (clock && changes.every(change => change.target === clock && change.type === 'childList')) {
      const hallClock = view.querySelector('#clock');
      if (hallClock) {
        hallClock.textContent = clock.textContent;
        return;
      }
    }
    paint();
  });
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
  $('networkError')?.remove();
  board?.destroy();
  board=null;
  screen = 'menu';
  game = null;
  root.innerHTML = `<section class="lobby">
    <header class="bar"><div class="brand">${icon('snow')}<span class="company">Строительный двор <small>Департамент ИТ · Новогодний квиз</small></span></div>
      <div class="tools"><button class="btn" id="session">Сессия</button><button class="btn" id="settings">Настройки</button>
      <button class="btn" id="project" aria-pressed="${!!hall && !hall.closed}" title="Открыть окно для зрителей">Зал</button>
      <button class="btn" id="full" aria-label="Полный экран" title="Полный экран (F)">⛶</button></div>
    </header>
    <div class="welcome"><div class="headline">${icon('star')}<h1>Угадай <em>всё!</em></h1>${icon('star')}</div>
    <div class="team-tools"><button class="btn primary" id="teams">Подключить команды</button><button class="btn" id="scores">Проверка и итоги</button></div></div>
    <div class="deck">${Object.entries(types).map(([kind,[name,sub]])=>`
      <button class="tile ${kind}" data-kind="${kind}">
        <span class="tag">Раунд 0${number(kind)}</span>
        <span class="art">${icon('star')}${icon(kind)}${icon('star')}</span>
        <strong>${name}</strong><span class="sub">${sub}</span>
        <span class="bottom"><span>Начать</span>
        <b aria-hidden="true"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 15 15 3M3 3h12v12"/></svg></b></span>
      </button>`).join('')}</div>
    </section>`;
  $('session').onclick = showSession;
  $('project').onclick = showHall;

  $('settings').onclick = () => edit();
  $('full').onclick = fullscreen;
  root.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => guard(()=>choose(b.dataset.kind)));
  $('teams').onclick=()=>guard(teams);
  $('scores').onclick=()=>guard(showScores);
  refreshMenu();
  window.scrollTo(0,0);
}
function fullscreen() {
  const task = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  task?.catch(()=>alert('Полный экран недоступен в этом браузере.'));
}
let live, board, busy=false, polling=false, received=0;

function element(tag,value,cls) {
  const node=document.createElement(tag);
  if(cls) node.className=cls;
  node.textContent=value;
  return node;
}
function action(label,fn,primary=false) {
  const button=element('button',label,primary?'btn primary':'btn');
  button.onclick=fn;
  return button;
}
async function hostRequest(name,extra={},owner=session) {
  const headers={'X-Session-Token':owner.token};
  const options={headers,signal:AbortSignal.timeout(6000)};
  if(name) {
    headers['Content-Type']='application/json';
    options.method='POST';
    options.body=JSON.stringify({action:name,turn:live?.turn,...extra});
    if(name==='pause') options.keepalive=true;
  }
  const response=await fetch('/api/host/'+owner.code,options);
  const data=await response.json();
  if(!response.ok) throw Object.assign(new Error(data.error),{status:response.status});
  return data;
}
function accept(data) {
  if(live && data.now<live.now) return;
  live=data.items || !data.started || data.songs ? data : {...live,...data};
  received=performance.now();
  $('networkError')?.remove();
}
async function command(name,extra) {
  const owner=session;
  const data=await hostRequest(name,extra);
  if(owner===session) accept(data);
  return data;
}
async function guard(fn) {
  if(busy) return;
  busy=true;
  try { await fn(); }
  catch(e) { alert(e.message); }
  finally { busy=false; }
}
async function teams() {
  if(!await ensureSession()) return;
  await command();
  if(live.legacy) return ask('Архивная сессия','Результаты сохранены. Для подключения команд создайте новую игру.',{'Сессия':showSession,'Закрыть':null});
  screen='teams';
  const url=location.origin+'/join/'+session.code;
  const qr=qrcode(0,'M');
  qr.addData(url);
  qr.make();
  root.innerHTML=`<section class="team-page">
    <header><button class="btn" id="return">← В меню</button><button class="btn" id="project">Зал</button></header>
    <div class="registration"><div><div class="tag">Игра № ${session.code}</div>
    <h1>Соберите команду</h1><p>Капитан, отсканируйте код и введите название команды.</p>
    <p>Один телефон на команду</p><a id="joinUrl" target="_blank" rel="noopener"></a></div>
    <div class="qr">${qr.createSvgTag(6,24)}</div>
    <div class="roster"><h2 id="teamCount"></h2><div id="names"></div></div></div></section>`;
  $('joinUrl').href=url;
  text('joinUrl',url);
  $('project').onclick=showHall;
  $('return').onclick=menu;
  drawTeams();
}
function drawTeams() {
  const label=live.started?'Регистрация закрыта':live.teams.length?'Подключились':'Для старта нужна хотя бы одна команда';
  text('teamCount',live.teams.length?label+' · '+live.teams.length:label);
  $('names').replaceChildren(...live.teams.map(n=>element('span',n)));
  if(live.started) {
    const title=root.querySelector('.registration h1');
    title.textContent='Возврат в игру';
    title.nextElementSibling.textContent='Сканируйте код и введите личный код своей команды.';
  }
}
function standings(data) {
  const view=element('section','','standings');
  const table=element('table','');
  const headings=table.createTHead().insertRow();
  for(const name of ['Место','Команда','Фильм','Коллега','Продукт','Лото','Итого']) headings.append(element('th',name));
  const body=table.createTBody();
  for(const row of data.ranking) {
    const line=body.insertRow();
    for(const key of ['rank','name','film','photo','product','bingo','total']) {
      const cell=line.insertCell();
      cell.textContent=row[key];
      cell.dataset.label=headings.cells[cell.cellIndex].textContent;
    }
  }
  view.append(table);
  const prizes=element('div','','prizes');
  for(const [key,label] of Object.entries(lotoLabels)) {
    const box=element('div','');
    box.append(element('strong',label),element('p',lotoWinners(data.awards[key])||'—'));
    prizes.append(box);
  }
  view.append(element('h2','Караоке лото'),prizes);
  return view;
}
function assessment() {
  screen='assessment';
  const y=window.scrollY;
  root.innerHTML='<section class="team-page"><header><button class="btn" id="return">← В меню</button><button class="btn" id="project">Зал</button></header><main id="scores"></main></section>';
  $('return').onclick=menu;
  $('project').onclick=showHall;
  const scores=$('scores');
  const pending=(live.groups??[]).filter(v=>v.ok===undefined);
  scores.append(element('h1',live.published?'Итоги опубликованы':'Проверка ответов'));
  if(live.started) {
    const final=standings(live);
    if(live.published) final.classList.add('public-final');
    scores.append(final);
  }
  else scores.append(element('p','Сначала проведите раунд.'));
  if(!live.published && live.started) {
    const problem=Object.entries(types).map(([k,[name]])=>{
      const count=pending.filter(v=>v.kind===k).reduce((n,v)=>n+v.teams.length,0);
      return count?name+' — '+count:'';
    }).filter(Boolean);
    if(problem.length) scores.append(element('p','Осталось проверить ответов: '+problem.join(' · '),'ungraded'));
    const publish=action('Завершить игру и опубликовать итоги',()=>guard(async()=>{
      if(pending.length) return scores.querySelector('.ungraded-row')?.scrollIntoView({block:'center'});
      if(!confirm('Показать итоговый рейтинг всем и завершить игру? Оценки можно будет исправить.')) return;
      await command('publish');
      assessment();
    }),true);
    scores.append(publish);
  }
  const review=element('div','','grading');
  let previous='';
  for(const group of live.groups??[]) {
    const key=group.kind+group.number;
    if(previous!==key) {
      review.append(element('h2',types[group.kind][0]+' · № '+group.number),element('p','Ответ: '+group.correct));
      previous=key;
    }
    const row=element('div','','grade-row'+(group.ok===undefined?' ungraded-row':''));
    const label=element('div','');
    label.append(element('strong',group.answer),element('small',group.teams.join(', ')));
    row.append(label);
    for(const ok of [true,false]) {
      const button=action(ok?'Верно':'Неверно',()=>guard(async()=>{
        await command('grade',{kind:group.kind,number:group.number,key:group.key,ok});
        assessment();
      }),group.ok===ok);
      button.setAttribute('aria-pressed',String(group.ok===ok));
      row.append(button);
    }
    review.append(row);
  }
  scores.append(review);
  appendHistory(scores,live);
  window.scrollTo(0,y);
}
function appendHistory(scores,live) {
  for(const [kind,entries] of Object.entries(live.history??{})) {
    const block=element('details','');
    block.append(element('summary',types[kind][0]+' · '+entries.length));
    for(const item of entries) {
      const row=element('p','№'+item.number+' · '+item.title);
      if(item.questionImage) {
        const image=new Image();
        image.src=item.questionImage;
        image.alt='Фрагмент';
        row.prepend(image);
      }
      block.append(row);
    }
    scores.append(block);
  }
}
function refreshMenu() {
  if(screen!=='menu') return;
  text('teams',live?.started?'Команды · '+live.teams.length:'Подключить команды');
  for(const tile of root.querySelectorAll('.tile')) {
    const k=tile.dataset.kind;
    const status=live?.rounds[k];
    tile.querySelector('.bottom span').textContent=status==='done'?'Завершён':status?'Продолжить':'Начать';
  }
}
async function choose(kind) {
  if(!await ensureSession()) return;
  await command();
  if(live.published && live.rounds[kind]) return assessment();
  if(!live.teams.length) return teams();
  if(live.rounds[live.kind]==='active' && live.kind!==kind) {
    return ask('Сначала завершите раунд',types[live.kind][0],{'Продолжить':()=>guard(()=>launch(live.kind,false)),'В меню':null});
  }
  if(live.rounds[kind]) {
    const options={};
    if(live.rounds[kind]!=='done') options['Продолжить']=()=>guard(()=>launch(kind,false));
    else options['Проверить ответы']=()=>guard(showScores);
    options['Начать заново']=()=>ask('Сбросить раунд?', 'Ответы и баллы всех команд только за этот раунд будут удалены.'+
      (kind==='bingo'?' Команды получат новые карточки.':''),{'Сбросить и начать':()=>guard(()=>launch(kind,true)),'Отмена':null});
    options['В меню']=null;
    return ask(types[kind][0],live.rounds[kind]==='done'?'Раунд завершён':'Игра уже начата.',options);
  }
  if(!live.started) {
    quiz=await request('/api/quiz');
    const titles=quiz.songs.map(s=>s.title.trim().toLowerCase().replace(/\s+/gu,' '));
    if(titles.length>=12 && (titles.includes('') || new Set(titles).size!==titles.length)) {
      return ask('Проверьте названия песен','Есть пустые или повторяющиеся названия. На карточке команды их будет трудно отличить.',{
        'Вернуться в настройки':()=>edit('bingo'),
        'Всё равно начать':()=>guard(()=>launch(kind,true))
      });
    }
    if(quiz.songs.length<12) {
      const options={'Вернуться в настройки':()=>edit('bingo')};
      if(kind!=='bingo') options['Начать без лото']=()=>guard(()=>launch(kind,true,true));
      options['Отмена']=null;
      return ask('Загружено песен: '+quiz.songs.length,'Для лото нужно минимум 12. После старта состав игры будет зафиксирован.',options);
    }
  }
  await launch(kind,true);
}
async function showScores() {
  if(!await ensureSession()) return;
  await command();
  assessment();
}
async function launch(kind,start,skipLoto=false) {
  if(start) await command('start',{kind,revision:quiz.revision,skipLoto,continueGame:live.published,restart:!!live.rounds[kind]});
  else await command();
  screen='playing';
  displayRound();
}
function roundRules() {
  const {kind,points,extraSeconds,durations,timing}=live;
  const loto=kind==='bingo';
  const seconds=new Intl.NumberFormat('ru-RU',{style:'unit',unit:'second',unitDisplay:'long'});
  const duration=seconds.format(loto ? extraSeconds : durations[kind]).replaceAll(' ','\u00a0');
  const clue={
    film:'В задаче Jira зашифрован сюжет фильма. Угадайте его название.',
    photo:'Рассмотрите фрагмент фотографии. Кто из коллег на снимке?',
    product:'Прочитайте отзыв пользователя. О каком ИТ-продукте он пишет?'
  };
  const lines=loto ? [
    'Найдите песню на карточке 3 × 4 и нажмите «Отметить».',
    extraSeconds ? 'После фрагмента у вас есть ещё '+duration+', чтобы поставить или изменить отметку.' : 'Поставить или изменить отметку можно только до конца фрагмента.',
    'Кто первым закроет все 12 клеток, получит бонус за полную карточку вместо баллов за две последние линии.'
  ] : [
    clue[kind],
    'Каждый вопрос показываем один раз.',
    'Когда запустится таймер, введите или выберите ответ на телефоне и нажмите «Отправить».',
    'На ответ у вас '+duration+'. Засчитаем последний отправленный ответ.'
  ];
  const scores=loto
    ? [['Каждая строка',points.row],['Каждый столбец',points.column],[lotoLabels.total,points.total]]
    : [['Верный ответ',points[kind]],['Ошибка или пропуск',0]];
  root.innerHTML=`<section class="stage rules">
    <header class="bar"><button class="btn" id="leave">← В меню</button>
      <strong>Раунд 0${number(kind)} · Правила</strong></header>
    <article class="rules-card">
      <div class="${kind}"><div class="art">${icon('star')}${icon(kind)}${icon('star')}</div></div>
      <div><h1>${types[kind][0]}</h1>
        ${lines.map(line=>`<p>${line}</p>`).join('')}
        <div class="rules-scores">${scores.map(([label,n])=>`<span>${label} <b>+${n}</b></span>`).join('')}</div>
      </div>
    </article>
    <nav><span>${loto?'':timing==='question'?'Разбор после каждого вопроса':'Разбор в конце раунда'}</span>
      <button class="btn primary" id="next">${loto?'Открыть поле':'Показать первый вопрос'} →</button></nav>
    </section>`;
  $('leave').onclick=()=>guard(leaveGame);
  $('next').onclick=()=>guard(async()=>{
    await command('begin');
    displayRound();
  });
}
function displayRound() {
  const {kind}=live;
  clearInterval(timer);
  board?.destroy();
  board=null;
  game=null;
  window.scrollTo(0,0);
  if(live.phase==='rules') return roundRules();
  if(kind==='bingo') {
    board=runBingo({root,songs:live.songs,defaultDuration:live.durations.bingo,state:live,command,
      exit:()=>guard(leaveGame),finish:()=>guard(async()=>{await command('finish');menu();})});
  } else {
    if(window.AudioContext) {
      sound??=new AudioContext();
      sound.resume().catch(()=>{});
    }
    renderQuestion();
  }
}
async function leaveGame() {
  if(live.phase==='open') await command('pause');
  menu();
}
window.addEventListener('pagehide',()=>{
  if(screen==='playing' && live?.phase==='open') hostRequest('pause').catch(()=>{});
});
async function poll() {
  if(!session || busy || polling || !['teams','playing','assessment'].includes(screen)) return;
  const owner=session, page=screen, before=live;
  polling=true;
  try {
    const data=await hostRequest(page==='playing' && live.phase==='open'?'beat':null);
    if(session!==owner || screen!==page || busy || before!==live) return;
    accept(data);
    const changed=key=>JSON.stringify(before[key])!==JSON.stringify(live[key]);
    if(page==='teams' && (changed('started') || changed('teams'))) drawTeams();
    if(page==='assessment' && ['published','ranking','groups','awards','history'].some(changed)) assessment();
    if(page==='playing') {
      if(live.done || live.kind!==before.kind) return menu();
      if(live.phase==='rules' || before.phase==='rules') {
        if(before.phase!==live.phase || before.turn!==live.turn) displayRound();
        return;
      }
      if(board) board.update(live);
      else if(before.turn!==live.turn || before.phase!==live.phase) renderQuestion();
      else updateClock();
    }
  } catch(error) {
    if(owner!==session || page!==screen) return;
    if(error.status===404) return forget(owner);
    if(error.status===409) return menu();
    if(!$('networkError')) document.body.appendChild(element('div','Связь прервана. Восстанавливаем…','connection-warning')).id='networkError';
  } finally { polling=false; }
}
setInterval(poll,500);


function beep() {
  if (!sound) return;
  const tone = sound.createOscillator(), gain = sound.createGain(), t = sound.currentTime;
  tone.frequency.value = 740;
  gain.gain.setValueAtTime(.14,t);
  gain.gain.exponentialRampToValueAtTime(.001,t+.45);
  tone.connect(gain).connect(sound.destination);
  tone.start(t); tone.stop(t+.46);
}
let sounded;
function renderQuestion() {
  game={kind:live.kind,index:live.number-1,answer:live.review,items:live.items,timing:live.timing};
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
    if (game.timing === 'round' && (kind === 'film' || kind === 'product')) {
      content.classList.add('recap');
      const clue = document.createElement('div');
      clue.id = 'clue';
      content.prepend(clue);
    }
  } else {
    content.innerHTML = `<h1>${types[kind][2]}</h1><div id="clue"></div><div id="choices"></div>`;
  }
  if ($('clue')) {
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
    if (!answer && q.answerMode === 'choices') q.choices.forEach((value,i)=>{
      const label = document.createElement('div');
      const letter = document.createElement('b');
      letter.textContent = 'АБВГ'[i];
      label.append(letter,value);
      $('choices').append(label);
    });
  }
  $('leave').onclick=()=>guard(leaveGame);
  $('prev').onclick=()=>step('prev');
  $('prev').disabled ||= live.phase!=='closed';
  if(live.phase==='waiting') text('next','Запустить таймер');
  if(live.phase==='paused') text('next','Продолжить');
  if(live.phase==='open') timer=setInterval(updateClock,150);
  updateClock();
  window.scrollTo(0,0);
}
function step(name) {
  guard(async()=>{
    await command(name);
    if(live.done) {
      menu();
      assessment();
    } else renderQuestion();
  });
}
function next() {
  if(live.phase==='open') {
    const turn=live.turn;
    return ask('Завершить досрочно?', 'Останутся только две секунды на доставку ответов.',{
      'Закрыть приём':()=>{if(live.turn===turn && live.phase==='open') step('close')},
      'Отмена':null
    });
  }
  step(({waiting:'timer',paused:'resume'})[live.phase]??'next');
}
function updateClock() {
  const left=Math.max(0,Math.ceil((live.deadline-live.now-performance.now()+received)/1000));
  const grace=live.phase==='grace'||(live.phase==='open' && !left);
  if(!live.review && !live.revisit && (grace||live.phase==='closed')) {
    if(!$('content').querySelector('.expired')) {
      $('content').innerHTML='<h1 class="expired">Время вышло</h1>';
      if(grace && sounded!==live.turn) { beep(); sounded=live.turn; }
    }
    if(grace && !$('next').disabled) {
      text('next','Принимаем ответы…');
      $('next').disabled=true;
    }
  }
  const clock=live.phase==='paused'?'Пауза':live.phase==='open'&&left?left+' с':'';
  if($('clock').textContent!==clock) text('clock',clock);
}
document.addEventListener('keydown',e=>{
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || $('dialog').open || screen==='editor' || e.target.closest('dialog')) return;
  if (e.code==='KeyF') fullscreen();
  if (!game && !(screen==='playing' && live?.phase==='rules')) return;
  if (['ArrowRight','PageDown'].includes(e.key) || ([' ','Enter'].includes(e.key) && !e.target.closest('button'))) {
    e.preventDefault(); $('next').click();
  } else if (['ArrowLeft','PageUp'].includes(e.key)) $('prev')?.click();
  else if (e.key==='Escape') guard(leaveGame);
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
const joinPath = /^\/join\/(\d{6})\/?$/.exec(location.pathname);
if (joinPath) openCaptain(root,joinPath[1]);
else if (!resultPath) load();
else if (resultPath[1]) resultsPage(resultPath[1]);
else enterCode();
