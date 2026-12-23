const lotoLabels = { row: 'Горизонталь', column: 'Вертикаль', total: 'Полная карточка' };

function lotoWinners(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
  return Array.from(counts, ([name,n]) => n > 1 ? name+' ×'+n : name).join(', ');
}

function lotoPrizes(claimed, done=false) {
  const prizes = document.createElement('div');
  prizes.className = 'cap-prizes';
  prizes.setAttribute('aria-label', 'Номинации лото');
  prizes.role = 'status';
  for (const [key,label] of Object.entries(lotoLabels)) {
    const taken = claimed.includes(key);
    const prize = document.createElement('div');
    if (taken || done) prize.className = 'cap-closed';
    const status = document.createElement('strong');
    status.textContent = taken || done ? 'Завершено' : 'В игре';
    prize.append(label,status);
    prizes.append(prize);
  }
  return prizes;
}

window.openCaptain = function openCaptain(root, code) {
  const endpoint = '/api/play/' + code;
  const storageKey = 'quiz-team:' + code;
  const titles = { film: 'Угадай фильм', photo: 'Угадай коллегу', product: 'Угадай продукт', bingo: 'Караоке лото' };
  let token, state, screen, draft, pending = false, deadline, pollTimer, serial = 0;
  try { token = localStorage.getItem(storageKey); } catch {}
  document.title = 'Капитан · Угадай всё!';
  root.innerHTML = `<section class="captain">
    <header><span id="capTeam">Игра № ${code}</span>
      <details hidden><summary>Код команды</summary><div>Личный код <b></b>
      <p>Чтобы сменить телефон, откройте ссылку игры и введите этот код. Старый телефон отключится.</p></div></details>
    </header>
    <div id="capNetwork" role="status"></div>
    <div id="capView"></div>
  </section>`;
  const find = selector => root.querySelector(selector);
  const view = find('#capView');
  const network = find('#capNetwork');
  function add(parent, tag, text, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = text;
    parent.append(node);
    return node;
  }

  async function request(body) {
    const headers = {};
    if (token) headers['X-Team-Token'] = token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(endpoint, { method: body ? 'POST' : 'GET', headers,
      cache: 'no-store', signal: AbortSignal.timeout(6000), body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
  }

  function login(transfer = false) {
    find('details').hidden = true;
    find('#capTeam').textContent = 'Игра № ' + code;
    view.innerHTML = `<h1>Угадай <em>всё!</em></h1>
      <form><label>${transfer ? 'Личный код команды' : 'Название команды'}
      <input required autocomplete="off" ${transfer ? 'inputmode="numeric" pattern="[0-9]{8}" maxlength="8"' : 'maxlength="60"'} placeholder="${transfer ? '8 цифр с прежнего телефона' : 'Как вас объявить?'}"></label>
      <p class="cap-message" role="alert"></p>
      <button class="cap-primary">${transfer ? 'Перенести команду' : 'Подключиться'}</button>
      <button class="cap-link" type="button">${transfer ? 'Создать новую команду' : 'У меня есть код команды'}</button></form>`;
    if (transfer) add(view, 'p', 'После переноса старый телефон отключится от игры.');
    find('.cap-link').onclick = () => login(!transfer);
    find('form').onsubmit = async event => {
      event.preventDefault();
      const value = find('input').value.trim();
      if (!value) {
        find('.cap-message').textContent = 'Введите название команды';
        return;
      }
      const buttons = view.querySelectorAll('button');
      buttons.forEach(button => button.disabled = true);
      try {
        const team = await request(transfer ? {action:'transfer',pin:value} : {action:'join',name:value});
        token = team.token;
        try { localStorage.setItem(storageKey, token); } catch {}
        network.textContent = '';
        view.textContent = 'Подключаемся…';
        poll();
      } catch (error) {
        find('.cap-message').textContent = error.status ? error.message : 'Нет связи. Попробуйте ещё раз.';
        buttons.forEach(button => button.disabled = false);
      }
    };
  }

  function finals(data) {
    const labels = lotoLabels;
    add(view, 'h1', 'Итоги игры');
    const table = add(view, 'table', '');
    const head = table.createTHead().insertRow();
    for (const title of ['№', 'Команда', '1', '2', '3', '4', 'Σ']) add(head, 'th', title);
    const body = table.createTBody();
    for (const row of data.ranking) {
      const tr = body.insertRow();
      if (row.name === data.name) tr.className = 'cap-own';
      for (const key of ['rank','name','film','photo','product','bingo','total']) add(tr, 'td', row[key]);
    }
    add(view, 'p', '1 — фильмы · 2 — коллеги · 3 — продукты · 4 — лото');
    add(view, 'h2', 'Караоке лото');
    for (const [key,label] of Object.entries(labels)) {
      const line = add(view, 'p', label + ' — ');
      add(line, 'strong', lotoWinners(data.awards[key]) || 'Нет победителей');
    }
    if (data.review.length) add(view, 'h2', 'Ответы вашей команды');
    for (const item of data.review) {
      const box = add(view, 'article', '');
      add(box, 'strong', titles[item.kind] + ' · № ' + item.number);
      const missed = !item.answer || item.answer === '—';
      add(box, 'p', 'Ваш ответ — ' + (missed ? 'нет ответа' : item.answer));
      add(box, 'p', 'Правильный ответ — ' + item.correct);
      add(box, 'b', (item.ok ? 'Верно' : missed ? 'Пропуск' : 'Неверно') + ' · Баллы: ' + item.points);
    }
  }

  function draw(data) {
    const bingo = data.kind === 'bingo';
    const playing = ['open','paused','grace'].includes(data.phase);
    const value = data.value ?? null;
    // Опрос и смена фаз не должны сбрасывать ввод или закрывать клавиатуру.
    const key = data.published ? JSON.stringify([data.ranking,data.awards,data.review]) :
      JSON.stringify([data.started,data.kind,data.turn,data.phase === 'rules',data.phase === 'waiting',playing,bingo && data.card,data.claimed,data.lotoDone]);
    const sameTurn = state && state.turn === data.turn && state.kind === data.kind;
    if (!sameTurn || draft === state.value) draft = value;
    state = data;
    find('#capTeam').textContent = data.name;
    find('details').hidden = false;
    find('details b').textContent = data.pin;
    if (key !== screen) {
      screen = key;
      view.replaceChildren();
      if (data.published) return finals(data);
      if (data.phase === 'rules') {
        add(view, 'h1', titles[data.kind]);
        add(view, 'p', 'Правила на общем экране. Ждём старта раунда.');
        return;
      }
      if (!data.started) {
        add(view, 'h1', 'Вы в игре!');
        add(view, 'p', 'Ждём начала первого раунда.');
        const note = add(view, 'article', 'Личный код команды');
        add(note, 'strong', data.pin, 'cap-pin');
        add(note, 'p', 'Сохраните код на случай смены телефона. Не передавайте его другим командам.');
        return;
      }
      if (!data.kind) {
        add(view, 'h1', 'Ждём ведущего');
        return;
      }
      const top = add(view, 'div', '', 'cap-top');
      const heading = add(top, 'div', '');
      add(heading, 'small', titles[data.kind]);
      add(heading, 'h1', bingo ? (playing ? 'Песня № ' + data.number : 'Карточка') : 'Вопрос ' + data.number + ' из ' + data.total);
      add(top, 'time', '');
      add(view, 'p', '', 'cap-phase').role = 'status';
      if (bingo && data.claimed) view.append(lotoPrizes(data.claimed,data.lotoDone));
      if (bingo || (playing && data.choices?.length)) {
        const grid = add(view, 'div', '', bingo ? 'cap-grid' : 'cap-options');
        (bingo ? data.card ?? [] : data.choices).forEach((title,i) => {
          const button = add(grid, 'button', title);
          if (!bingo) button.prepend('АБВГ'[i] + '. ');
          button.onclick = () => { draft = i; update(); };
        });
      } else if (playing) {
        const input = add(view, 'textarea', '');
        input.placeholder = 'Введите ответ';
        input.setAttribute('aria-label', 'Ответ команды');
        input.maxLength = 1000;
        input.value = draft ?? '';
        input.oninput = () => { draft = input.value; update(); };
      }
      if (playing) {
        const actions = add(view, 'div', '', 'cap-actions');
        add(actions, 'button', bingo ? 'Отметить' : 'Отправить', 'cap-primary').onclick = () => submit(draft);
        if (bingo) add(actions, 'button', 'Снять отметку', 'cap-link').onclick = () => submit(null);
      }
    }
    update();
  }

  function update() {
    const phase = find('.cap-phase');
    if (!phase) return;
    const bingo = state.kind === 'bingo';
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    const active = state.phase === 'open' && seconds > 0;
    const saved = state.value != null;
    const ready = draft != null && String(draft).trim() !== '';
    const clock = active ? Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0') : '';
    if (find('time').textContent !== clock) find('time').textContent = clock;
    let message = 'Ждём ведущего';
    if (state.lotoDone) message = 'Лото завершено';
    else if (state.phase === 'waiting') message = 'Ждём старта';
    else if (state.phase === 'paused') message = 'Пауза · Ждём ведущего';
    else if (active) {
      if (pending) message = 'Сохраняем…';
      else if (saved && state.value === submittedValue()) message = bingo ? 'Отметка принята' : 'Ответ принят';
      else if (saved) message = bingo ? 'Нажмите «Отметить», чтобы изменить выбор' : 'Изменения не отправлены. Предыдущий ответ принят.';
      else message = bingo ? 'Выберите песню и нажмите «Отметить»' : 'Смотрим на общий экран';
    } else if (state.phase === 'grace' || state.phase === 'open') message = 'Принимаем ответы…';
    else if (!bingo && state.phase === 'closed') message = saved ? 'Ответ принят' : 'Время вышло';
    if (phase.textContent !== message) phase.textContent = message;
    const input = find('textarea');
    if (input) input.disabled = !active;
    view.querySelectorAll('.cap-grid button, .cap-options button').forEach((button,i) => {
      const marked = bingo && state.marked?.includes(i);
      button.disabled = !active || marked;
      button.classList.toggle('cap-marked', !!marked);
      const selected = !!marked || ((active || state.phase === 'paused') && draft === i);
      if (button.ariaPressed !== String(selected)) button.ariaPressed = String(selected);
    });
    const send = find('.cap-primary');
    if (send) send.disabled = !active || pending || !ready || submittedValue() === state.value;
    const remove = find('.cap-link');
    if (remove) remove.hidden = !saved || !active;
    if (remove) remove.disabled = pending;
  }

  function submittedValue() {
    return typeof draft === 'string' ? draft.trim() : draft;
  }
  async function submit(value) {
    if (pending || state.phase !== 'open' || Date.now() >= deadline) return;
    pending = true;
    update();
    await sync({action:'submit',turn:state.turn,value});
    pending = false;
    update();
  }

  async function sync(body) {
    const id = ++serial;
    const sent = Date.now();
    try {
      const data = await request(body);
      if (id !== serial) return;
      network.textContent = '';
      deadline = sent + (data.deadline - data.now);
      if (body && body.value === null && state.turn === data.turn) draft = null;
      draw(data);
    } catch (error) {
      if (id !== serial) return;
      if ([401,403,404].includes(error.status)) {
        try { if (localStorage.getItem(storageKey) === token) localStorage.removeItem(storageKey); } catch {}
        token = state = screen = null;
        login(true);
      }
      network.textContent = error.status ? error.message : 'Связь прервалась. Переподключаемся…';
    }
  }
  async function poll() {
    clearTimeout(pollTimer);
    if (!pending) await sync();
    if (token) pollTimer = setTimeout(poll, 600);
  }
  if (token) { view.textContent = 'Подключаемся…'; poll(); }
  else login();
  setInterval(update, 100);
};
