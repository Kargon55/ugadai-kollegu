window.runBingo = function runBingo({ root, songs, defaultDuration, progress, save, exit, finish }) {
  const byId = new Map(songs.map(song => [song.id, song]));
  const order = progress?.order?.slice() ?? songs.map(song => song.id);
  if (!progress) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  const played = new Set(progress?.played ?? []);
  const persist = () => save({ order: order.slice(), played: [...played] });
  if (!progress) persist();

  root.innerHTML = `
    <section class="bingo-play">
      <header><button type="button" class="btn" data-menu>← В меню</button>
        <h1>Караоке <span>лото</span></h1>
        <button type="button" class="btn" data-finish>Завершить игру</button></header>
      <div class="bingo-board" aria-label="Выберите номер песни"></div>
      <footer><span data-count></span><button type="button" class="btn" data-check>Сыгранные песни</button></footer>
      <dialog class="bingo-player" aria-label="Воспроизведение фрагмента">
        <div class="bingo-dial">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="48"/>
            <circle cx="50" cy="50" r="48" pathLength="1" stroke-dasharray="1" data-ring/>
          </svg>
          <button type="button" class="bingo-number"></button>
          <span role="timer" data-time></span>
        </div>
        <div class="bingo-controls">
          <button class="btn" type="button" data-back>← Назад</button>
          <button class="btn primary" type="button" data-replay>▶ Проиграть ещё раз</button>
        </div>
      </dialog>
      <dialog><h2>Сыгранные песни</h2><ol></ol>
        <button type="button" class="btn primary" data-close>Вернуться на поле</button></dialog>
    </section>`;
  const find = selector => root.querySelector(selector);
  const board = find('.bingo-board');
  const number = find('.bingo-number');
  const player = find('.bingo-player');
  const ring = find('[data-ring]');
  const time = find('[data-time]');
  const dialog = find('dialog:not(.bingo-player)');
  const check = find('[data-check]');
  let selected, audio, timer;

  function update() {
    for (const cell of board.children) {
      const done = played.has(Number(cell.textContent));
      cell.classList.toggle('played', done);
      cell.setAttribute('aria-label', cell.textContent + (done ? ', сыграно' : ''));
    }
    find('[data-count]').textContent = `Сыграно ${played.size} из ${order.length}`;
    check.disabled = !played.size;
  }

  function stop() {
    clearTimeout(timer);
    if (!audio) return;
    audio.onwaiting = audio.onended = audio.onerror = audio.onplaying = audio.ontimeupdate = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio = null;
  }

  function back() {
    stop();
    player.close();
    board.children[selected - 1]?.focus({ preventScroll: true });
  }

  function play(n) {
    stop();
    selected = n;
    const song = byId.get(order[n - 1]);
    number.textContent = n;
    number.setAttribute('aria-label', `Повторить номер ${n}. Escape — на поле`);
    if (!player.open) player.showModal();
    find('[data-replay]').focus({ preventScroll: true });
    const track = audio = new Audio();
    track.volume = 0;
    const start = Number(song.start) || 0;
    const duration = song.duration ?? defaultDuration;
    const end = start + duration;
    let lastDisplay = Infinity;
    function displayTime(remaining, total) {
      const seconds = Math.ceil(remaining);
      time.textContent = [Math.floor(seconds / 60), seconds % 60].map(v => String(v).padStart(2, '0')).join(':');
      ring.style.strokeDashoffset = 1 - remaining / total;
    }
    displayTime(duration, duration);
    function failed() {
      if (track !== audio) return;
      back();
      alert('Не удалось воспроизвести номер ' + n + '. Проверьте файл и точку начала.');
    }
    track.onerror = failed;
    track.onended = back;
    track.onwaiting = () => clearTimeout(timer);
    function checkEnd() {
      if (track !== audio) return;
      const until = Math.min(end, track.duration);
      const position = Math.max(start, track.currentTime);
      const remaining = until - position;
      if (remaining <= 0) return back();
      const total = until - start;
      const fade = Math.min(1.5, total / 3);
      const edge = Math.min(position - start, remaining);
      track.volume = Math.min(1, edge / fade);
      // Окно зала копирует поле при обновлении кольца. Громкость меняем чаще.
      if (lastDisplay - remaining >= .095 || Math.ceil(lastDisplay) !== Math.ceil(remaining)) {
        displayTime(remaining, total);
        lastDisplay = remaining;
      }
      timer = setTimeout(checkEnd, Math.min(edge < fade ? 25 : 100, remaining * 1000));
    }
    track.onplaying = () => {
      if (track !== audio) return;
      if (start >= track.duration) return failed();
      clearTimeout(timer);
      checkEnd();
      if (!played.has(n)) {
        played.add(n);
        update();
        persist();
      }
    };
    track.ontimeupdate = () => { if (track.currentTime >= end) back(); };
    track.src = song.src;
    track.currentTime = start;
    track.play().catch(failed);
  }

  for (let n = 1; n <= 25; n++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.textContent = n;
    cell.disabled = !byId.get(order[n - 1])?.src;
    cell.onclick = () => play(n);
    board.append(cell);
  }
  update();
  number.onclick = () => play(selected);
  find('[data-replay]').onclick = number.onclick;
  find('[data-back]').onclick = back;
  player.oncancel = event => {
    event.preventDefault();
    back();
  };
  check.onclick = () => {
    if (!confirm('Отключите демонстрацию экрана, чтобы команды не увидели ответы. Показать список?')) return;
    const list = find('ol');
    list.replaceChildren();
    for (const n of played) {
      const item = document.createElement('li');
      item.value = n;
      item.textContent = byId.get(order[n - 1])?.title || 'Без названия';
      list.append(item);
    }
    dialog.showModal();
  };
  dialog.onclose = () => dialog.querySelector('ol').replaceChildren();
  find('[data-close]').onclick = () => dialog.close();

  function leave(callback) {
    stop();
    root.replaceChildren();
    callback();
  }
  find('[data-menu]').onclick = () => leave(exit);
  find('[data-finish]').onclick = () => {
    if (confirm('Завершить игру и сбросить отмеченные номера?')) leave(finish);
  };
};
