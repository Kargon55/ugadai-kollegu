window.runBingo = function runBingo({ root, songs, defaultDuration, state, command, exit, finish }) {
  const byId = new Map(songs.map(song => [song.id, song]));

  root.innerHTML = `
    <section class="bingo-play">
      <header><button type="button" class="btn" data-menu>← В меню</button>
        <h1>Караоке <span>лото</span></h1>
        <button type="button" class="btn" data-finish>Завершить лото</button></header>
      <div class="bingo-board" aria-label="Выберите номер песни"></div>
      <footer>
        <span data-count></span>
        <span data-status role="status"></span>
        <button class="btn primary" data-resume hidden>Продолжить</button>
        <button type="button" class="btn" data-check>Сыгранные песни</button>
      </footer>
      <div class="host-only bingo-awards" role="status" hidden></div>
      <dialog class="bingo-player" aria-label="Воспроизведение фрагмента">
        <div class="bingo-dial">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="48"/>
            <circle cx="50" cy="50" r="48" pathLength="1" stroke-dasharray="1" data-ring/>
          </svg>
          <button type="button" class="bingo-number"></button>
          <span role="timer" data-time></span>
        </div>
        <span data-status role="status"></span>
        <div class="bingo-controls">
          <button class="btn" type="button" data-back>← Назад</button>
          <button class="btn primary" type="button" data-replay>▶ Проиграть ещё раз</button>
        </div>
        <div class="bingo-controls" data-confirm hidden>
          <strong>Остановить песню и закрыть приём отметок досрочно?</strong>
          <button class="btn" type="button" data-cancel-close>Отмена</button>
          <button class="btn primary" type="button" data-confirm-close>Закрыть приём</button>
        </div>
        <div class="host-only bingo-awards" role="status" hidden></div>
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
  const resume = find('[data-resume]');
  const replay = find('[data-replay]');
  const back = find('[data-back]');
  const confirmation = find('[data-confirm]');
  const statuses = root.querySelectorAll('.bingo-play [data-status]');
  const awards = root.querySelectorAll('.bingo-awards');
  let selected, audio, timer, destroyed = false, pending = false, firstPlay = false;
  const locked = () => ['open', 'paused', 'grace'].includes(state.phase);
  const songAt = n => byId.get(state.order[n - 1]);

  function render() {
    const played = state.played;
    const paused = state.phase === 'paused';
    const remaining = Math.max(0, Math.ceil((state.deadline - state.now) / 1000));
    const label = paused ? 'Игра на паузе'
      : state.phase === 'grace' || (state.phase === 'open' && !remaining) ? 'Принимаем отметки…'
      : state.phase === 'open' ? `На отметку · ${remaining} с`
      : player.open && played.includes(selected) ? 'Повтор без приёма отметок' : '';
    for (const status of statuses) if (status.textContent !== label) status.textContent = label;
    for (const cell of board.children) {
      const n = Number(cell.textContent);
      const done = played.includes(n);
      cell.classList.toggle('played', done);
      cell.setAttribute('aria-label', n + (done ? ', сыграно' : ''));
      cell.disabled = !songAt(n)?.src || locked() || pending;
    }
    const count = `Сыграно ${played.length} из ${state.order.length}`;
    if (find('[data-count]').textContent !== count) find('[data-count]').textContent = count;
    check.disabled = !played.length;
    find('[data-finish]').disabled = locked() || pending;
    resume.hidden = !paused;
    resume.disabled = back.disabled = find('[data-confirm-close]').disabled = pending;
    replay.disabled = number.disabled = pending || !played.includes(selected) || !confirmation.hidden;
    const winners = [];
    for (const [key, title] of Object.entries({row:'Горизонталь', column:'Вертикаль', total:'Тотал'})) {
      const names = state.awards?.[key];
      if (names?.length) winners.push(title + ' — ' + lotoWinners(names));
    }
    const notice = winners.join('  ·  ');
    for (const el of awards) {
      if (el.textContent !== notice) el.textContent = notice;
      el.hidden = !notice;
    }
  }

  function update(next) {
    if (destroyed || next.now < state.now) return;
    const wasPaused = state.phase === 'paused';
    state = next;
    if (state.phase === 'paused' && player.open) hidePlayer();
    if (wasPaused && state.phase === 'open' && state.musicEnd > state.now) play(state.number, 'resume');
    render();
  }

  async function send(action, extra) {
    pending = true;
    render();
    try {
      update(await command(action, extra));
      return !destroyed;
    } catch (error) {
      if (!destroyed) alert(error.message);
      return false;
    } finally {
      pending = false;
      if (!destroyed) render();
    }
  }

  function stop() {
    clearTimeout(timer);
    if (!audio) return;
    audio.onloadedmetadata = audio.onwaiting = audio.onended = audio.onerror = audio.onplaying = audio.ontimeupdate = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio = null;
  }

  function hidePlayer() {
    stop();
    player.close();
    confirmation.hidden = true;
    back.parentElement.hidden = false;
    board.children[selected - 1]?.focus({ preventScroll: true });
  }

  function goBack() {
    if (pending) return;
    if (firstPlay && state.phase === 'open' && state.number === selected) {
      // Системный confirm остановил бы обмен с сервером и вызвал бы паузу в игре.
      confirmation.hidden = !confirmation.hidden;
      back.parentElement.hidden = !confirmation.hidden;
      render();
      (confirmation.hidden ? back : find('[data-cancel-close]')).focus();
      return;
    }
    hidePlayer();
    render();
  }

  function play(n, mode) {
    stop();
    selected = n;
    firstPlay = mode !== 'repeat';
    const song = songAt(n);
    number.textContent = n;
    number.setAttribute('aria-label', `Повторить номер ${n}. Escape — на поле`);
    if (!player.open) player.showModal();
    render();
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
    async function failed() {
      if (track !== audio) return;
      hidePlayer();
      if (firstPlay && state.phase === 'open') await send('pause');
      if (!destroyed) alert('Не удалось воспроизвести номер ' + n + '. Проверьте файл и точку начала.');
    }
    function ended() {
      if (track !== audio) return;
      hidePlayer();
      render();
    }
    track.onerror = failed;
    track.onended = ended;
    track.onwaiting = () => clearTimeout(timer);
    function checkEnd() {
      if (track !== audio) return;
      const until = Math.min(end, track.duration);
      const position = Math.max(start, track.currentTime);
      const remaining = until - position;
      if (remaining <= 0) return ended();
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
      clearTimeout(timer);
      checkEnd();
    };
    track.ontimeupdate = () => { if (track.currentTime >= end) ended(); };
    track.onloadedmetadata = async () => {
      if (track !== audio) return;
      const length = Math.min(end, track.duration) - start;
      if (!Number.isFinite(length) || length <= 0) return failed();
      if (mode === 'new') {
        const accepted = await send('play', {number:n, duration:length});
        if (track !== audio) return;
        if (!accepted || state.phase !== 'open' || state.number !== n) return ended();
      }
      track.currentTime = start;
      replay.focus({ preventScroll:true });
      track.play().catch(failed);
    };
    track.preload = 'auto';
    track.src = song.src;
  }

  for (let n = 1; n <= 25; n++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.textContent = n;
    cell.onclick = () => play(n, state.played.includes(n) ? 'repeat' : 'new');
    board.append(cell);
  }
  render();
  if (state.phase === 'open' && state.musicEnd > state.now) play(state.number, 'resume');
  resume.onclick = () => send('resume');
  replay.onclick = number.onclick = () => play(selected, 'repeat');
  back.onclick = find('[data-cancel-close]').onclick = goBack;
  find('[data-confirm-close]').onclick = async () => {
    if (state.phase === 'open' && !await send('close')) return;
    hidePlayer();
    render();
  };
  player.oncancel = event => {
    event.preventDefault();
    goBack();
  };
  check.onclick = () => {
    if (!confirm('Отключите демонстрацию экрана, чтобы команды не увидели ответы. Показать список?')) return;
    const list = find('ol');
    list.replaceChildren();
    for (const n of state.played) {
      const item = document.createElement('li');
      item.value = n;
      item.textContent = songAt(n)?.title || 'Без названия';
      list.append(item);
    }
    dialog.showModal();
  };
  dialog.onclose = () => dialog.querySelector('ol').replaceChildren();
  find('[data-close]').onclick = () => dialog.close();
  find('[data-menu]').onclick = () => exit();
  find('[data-finish]').onclick = () => {
    if (confirm('Завершить «Караоке лото»? Итоги раунда сохранятся.')) finish();
  };
  return {
    update,
    destroy() {
      destroyed = true;
      stop();
      player.close();
      dialog.close();
    }
  };
};
