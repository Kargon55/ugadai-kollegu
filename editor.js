window.openEditor = function openEditor({ root, quiz, save, exit, upload, tab = 'film' }) {
  const tabs = { film: 'Фильмы', photo: 'Коллеги', product: 'ИТ-продукты', bingo: 'Караоке лото' };
  let dirty = false, busy = false;
  let activeAudio, previewTimer;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(text, onClick, className = 'btn') {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }
  function id() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  }
  const wrapper = element('section', 'quiz-editor');
  const panel = element('fieldset');
  const header = element('div', 'qe-row');
  const status = element('div', 'qe-status');
  status.setAttribute('role', 'status');
  const navigation = element('div', 'qe-row qe-tabs');
  const tools = element('div', 'qe-row qe-tools');
  const list = element('div', 'qe-list');
  const saveButton = button('Сохранить', () => {
    const invalid = quiz.rounds.find(q => q.answerMode === 'choices' &&
      (!Number.isInteger(q.correct) || q.choices.some(value => !value.trim())));
    if (invalid) {
      tab = invalid.kind;
      render();
      const index = quiz.rounds.filter(q => q.kind === tab).indexOf(invalid);
      const empty = invalid.choices.findIndex(value => !value.trim());
      const prompt = empty >= 0 ? 'Заполните все четыре варианта.' : 'Отметьте правильный вариант.';
      message(tabs[tab] + ' · Вопрос ' + (index + 1) + '. ' + prompt, true);
      const group = list.children[index].querySelector('.qe-choices');
      group.querySelector('.qe-notice').prepend(prompt + ' ');
      const fields = group.querySelectorAll('.qe-field input');
      (fields[empty] || group.querySelector('input[type=radio]')).focus();
      return;
    }
    return run('Сохраняем…', async () => {
      await save();
      dirty = false;
      saveButton.disabled = true;
      message('Изменения сохранены');
    });
  }, 'btn primary');
  saveButton.disabled = true;

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('qe-error', error);
  }
  function changed() {
    dirty = true;
    saveButton.disabled = false;
    message('Есть несохранённые изменения');
  }
  async function run(label, action) {
    if (busy) return;
    busy = panel.disabled = true;
    message(label);
    try { await action(); }
    catch (error) {
      message(error.message || 'Не удалось выполнить действие', true);
      status.scrollIntoView({ block: 'nearest' });
    } finally { busy = panel.disabled = false; }
  }
  function beforeUnload(event) {
    if (dirty || busy) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  function stopAudio() {
    clearTimeout(previewTimer);
    activeAudio?.pause();
    activeAudio = null;
  }
  function cleanup() {
    stopAudio();
    window.removeEventListener('beforeunload', beforeUnload);
  }
  window.addEventListener('beforeunload', beforeUnload);
  header.append(button('← В меню', () => {
    if (busy || (dirty && !confirm('Выйти без сохранения изменений?'))) return;
    cleanup();
    exit();
  }), element('h1', '', 'Настройка игры'), saveButton);
  for (const [key, title] of Object.entries(tabs)) {
    const item = button(title, () => { tab = key; render(); });
    item.dataset.tab = key;
    navigation.append(item);
  }
  panel.append(header, status, navigation, tools, list);
  wrapper.append(panel);
  root.replaceChildren(wrapper);

  function field(label, input) {
    const host = element('label', 'qe-field', label);
    host.append(input);
    return host;
  }
  function textField(item, key, label, rows = 0, max = 0) {
    const input = element(rows ? 'textarea' : 'input');
    if (rows) input.rows = rows;
    if (max) input.maxLength = max;
    input.value = item[key] ?? '';
    input.addEventListener('input', () => { item[key] = input.value; changed(); });
    return field(label, input);
  }
  function numberField(label, value, min, max, apply) {
    const input = element('input');
    Object.assign(input, { type: 'number', min, max, value, required: true });
    input.addEventListener('change', () => {
      if (!input.checkValidity()) {
        input.value = value;
        message('Введите целое число от ' + min + ' до ' + max, true);
        return;
      }
      if (apply(Number(input.value)) === false) {
        input.value = value;
        return;
      }
      value = Number(input.value);
      changed();
    });
    return field(label, input);
  }
  function selectField(label, value, options, apply) {
    const select = element('select');
    for (const [key, text] of Object.entries(options)) select.add(new Option(text, key));
    select.value = value;
    select.addEventListener('change', () => { apply(select.value); changed(); });
    return field(label, select);
  }
  function filePicker(text, accept, action, multiple = false) {
    const input = element('input');
    Object.assign(input, { type: 'file', accept, hidden: true, multiple });
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.value = '';
      if (files.length) run('Загрузка…', () => action(files));
    });
    const picker = element('div');
    picker.append(button(text, () => input.click()), input);
    return picker;
  }
  function photoSlot(item, key, label) {
    const slot = element('div', 'qe-photo');
    const image = element('img');
    image.alt = label;
    image.hidden = !item[key];
    if (item[key]) image.src = item[key];
    slot.append(image, filePicker(label, 'image/jpeg,image/png,image/webp,image/avif', async ([file]) => {
      const bitmap = await createImageBitmap(file);
      const canvas = element('canvas');
      try {
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#11100f';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } finally { bitmap.close(); }
      const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!jpeg) throw new Error('Не удалось подготовить фото');
      item[key] = await upload('images', jpeg);
      image.src = item[key];
      image.hidden = false;
      changed();
    }));
    return slot;
  }
  function questionFields(card, item) {
    const pair = element('div', 'qe-pair');
    const answer = textField(item, 'name', { film: 'Фильм', photo: 'Имя коллеги', product: 'Название ИТ-продукта' }[tab]);
    if (tab === 'film') {
      pair.append(textField(item, 'key', 'Ключ Jira'), textField(item, 'priority', 'Приоритет'));
      card.append(pair, textField(item, 'heading', 'Заголовок'), textField(item, 'prompt', 'Описание задачи', 5),
        textField(item, 'criteria', 'Критерии приёмки (необязательно)', 2), answer,
        textField(item, 'explanation', 'Разбор подсказок', 3));
    } else if (tab === 'photo') {
      pair.append(photoSlot(item, 'questionImage', 'Фрагмент'), photoSlot(item, 'answerImage', 'Полное фото'));
      card.append(pair, answer);
    } else {
      pair.append(textField(item, 'author', 'Имя пользователя'), selectField('Оценка', item.rating,
        { 1: '★', 2: '★★', 3: '★★★', 4: '★★★★', 5: '★★★★★' }, v => item.rating = Number(v)));
      card.append(pair, textField(item, 'prompt', 'Отзыв', 5), answer);
    }
    item.choices ??= ['', '', '', ''];
    const choices = element('fieldset', 'qe-choices');
    choices.append(element('legend', '', 'Отметьте правильный вариант'));
    const notice = element('div', 'qe-notice');
    notice.setAttribute('role', 'status');
    function syncChoices() {
      answer.hidden = item.answerMode === 'choices';
      choices.hidden = !answer.hidden;
      if (choices.hidden) return;
      const values = item.choices.map(value => value.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' '));
      const duplicates = [];
      choices.querySelectorAll('.qe-field').forEach((label, i) => {
        const duplicate = !!values[i] && values.indexOf(values[i]) !== values.lastIndexOf(values[i]);
        label.classList.toggle('qe-duplicate', duplicate);
        if (duplicate) duplicates.push('АБВГ'[i]);
      });
      if (Number.isInteger(item.correct)) {
        item.name = item.choices[item.correct];
        answer.querySelector('input').value = item.name;
      }
      const notes = [];
      if (!Number.isInteger(item.correct) && item.name) notes.push('Прежний ответ — ' + item.name + '. Выберите вариант.');
      if (duplicates.length) notes.push('Похожие варианты (' + duplicates.join(', ') + '). Засчитается только отмеченный.');
      notice.textContent = notes.join(' ');
    }
    item.choices.forEach((_, i) => {
      const row = element('div', 'qe-option');
      const radio = element('input');
      Object.assign(radio, { type: 'radio', name: 'correct-' + item.id, checked: item.correct === i });
      radio.setAttribute('aria-label', 'Правильный вариант ' + 'АБВГ'[i]);
      radio.onchange = () => { item.correct = i; syncChoices(); changed(); };
      row.append(radio, textField(item.choices, i, 'Вариант ' + 'АБВГ'[i], 0, 120));
      choices.append(row);
    });
    choices.append(notice);
    choices.addEventListener('input', syncChoices);
    syncChoices();
    card.append(selectField('Формат ответа', item.answerMode, { free: 'Свободный ответ', choices: '4 варианта' }, v => {
      item.answerMode = v;
      syncChoices();
    }), choices);
  }

  function songFields(card, song) {
    const audio = element('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = song.src;
    audio.onloadedmetadata = () => {
      if (song.start >= audio.duration) message('Укажите начало до конца песни «' + song.title + '»', true);
    };
    audio.onplay = () => {
      if (activeAudio !== audio) stopAudio();
      activeAudio = audio;
    };
    audio.onerror = () => message('Не удалось открыть аудиофайл. Проверьте формат MP3.', true);
    const time = element('div', 'qe-pair');
    function updateStart(start, fromPlayer = false) {
      if (!Number.isFinite(audio.duration)) {
        message('Дождитесь загрузки песни и попробуйте ещё раз', true);
        return false;
      }
      if (start > 86400 || start >= audio.duration) {
        message('Начало фрагмента должно быть раньше конца песни', true);
        return false;
      }
      stopAudio();
      song.start = start;
      audio.currentTime = start;
      changed();
      if (fromPlayer) renderTime();
    }
    function renderTime() {
      const start = Math.floor(song.start);
      time.replaceChildren(
        numberField('Начало · минуты', Math.floor(start / 60), 0, 1440, m => updateStart(m * 60 + Math.floor(song.start) % 60)),
        numberField('Начало · секунды', start % 60, 0, 59, s => updateStart(Math.floor(song.start / 60) * 60 + s)));
    }
    renderTime();
    const duration = numberField('Длительность фрагмента, сек.', song.duration ?? quiz.durations.bingo, 1, 3600,
      value => { stopAudio(); song.duration = value; });
    const actions = element('div', 'qe-row');
    actions.append(button('Начать отсюда', () => updateStart(Math.floor(audio.currentTime), true)),
      button('▶ Прослушать фрагмент', async () => {
        stopAudio();
        if (song.start >= audio.duration) return message('Начало фрагмента выходит за длину песни', true);
        audio.currentTime = song.start;
        activeAudio = audio;
        try {
          await audio.play();
          if (activeAudio === audio) {
            const end = song.start + (song.duration ?? quiz.durations.bingo);
            function checkEnd() {
              if (activeAudio !== audio || audio.paused) return;
              if (audio.currentTime >= end) stopAudio();
              else previewTimer = setTimeout(checkEnd, 50);
            }
            checkEnd();
          }
        } catch (error) {
          if (error.name !== 'AbortError') message('Не удалось воспроизвести фрагмент', true);
        }
      }));
    card.append(textField(song, 'title', 'Исполнитель и название'), audio, time, duration, actions);
  }

  async function addSongs(files) {
    if (files.length + quiz.songs.length > 25) throw new Error('На поле помещается до 25 песен.');
    for (const file of files) {
      if (!/\.mp3$/i.test(file.name) || file.size > 25 * 1024 * 1024) {
        throw new Error('Загрузите MP3 до 25 МБ на песню.');
      }
    }
    stopAudio();
    try {
      for (const file of files) {
        message('Загрузка · ' + file.name);
        const src = await upload('audio', file.slice(0, file.size, 'audio/mpeg'));
        quiz.songs.push({ id: id(), title: file.name.replace(/\.mp3$/i, ''), src, start: 0, duration: 15 });
        changed();
      }
    } finally {
      render();
    }
  }

  function render() {
    stopAudio();
    for (const item of navigation.children) item.setAttribute('aria-pressed', item.dataset.tab === tab);
    const music = tab === 'bingo';
    const items = music ? quiz.songs : quiz.rounds.filter(q => q.kind === tab);
    tools.replaceChildren();
    if (music) {
      for (const [key, label] of [['row', 'За каждую горизонталь'], ['column', 'За каждую вертикаль'], ['total', 'За полную карточку']]) {
        tools.append(numberField(label + ', баллы', quiz.points[key], 0, Number.MAX_SAFE_INTEGER,
          value => { quiz.points[key] = value; }));
      }
      tools.append(numberField('После песни, сек.', quiz.extraSeconds, 0, 3600,
        value => { quiz.extraSeconds = value; }));
      tools.append(element('span', '', items.length + ' / 25 песен'));
      if (items.length < 25) tools.append(filePicker('＋ Загрузить MP3', '.mp3,audio/mpeg', addSongs, true));
    } else {
      tools.append(numberField('Таймер, сек.', quiz.durations[tab], 1, 3600,
        value => { quiz.durations[tab] = value; }));
      tools.append(numberField('Баллы за верный ответ', quiz.points[tab], 0, Number.MAX_SAFE_INTEGER,
        value => { quiz.points[tab] = value; }));
      tools.append(selectField('Запуск таймера', quiz.timerStart?.[tab] ?? 'auto',
        { auto: 'Автоматически', manual: 'По кнопке ведущего' },
        value => { (quiz.timerStart ??= {})[tab] = value; }));
      tools.append(selectField('Когда показывать ответы', quiz.answerTiming?.[tab] ?? 'round',
        { round: 'В конце раунда', question: 'После каждого вопроса' },
        value => { (quiz.answerTiming ??= {})[tab] = value; }));
      tools.append(button('＋ Добавить вопрос', () => {
        quiz.rounds.push({ id: id(), kind: tab, name: '', answerMode: 'free', choices: ['', '', '', ''],
          questionImage: '', answerImage: '', prompt: '', key: '', priority: '', heading: '', criteria: '',
          explanation: '', author: '', rating: 5 });
        changed();
        render();
        list.lastElementChild.scrollIntoView({ block: 'center' });
      }));
      if (items.length > 1) tools.append(button('Перемешать', () => {
        const order = items.slice();
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        if (order.every((v, i) => items[i] === v)) order.push(order.shift());
        let index = 0;
        quiz.rounds = quiz.rounds.map(q => q.kind === tab ? order[index++] : q);
        changed();
        render();
      }));
      if (tab === 'photo') {
        const link = element('a', 'btn', 'Играть без сессии ↗');
        link.href = '/colleagues';
        link.target = '_blank';
        link.rel = 'noopener';
        tools.append(link);
      }
    }
    list.replaceChildren();
    if (!items.length) list.append(element('p', '', music ? 'Добавьте песни в формате MP3, до 25 МБ каждая.' : 'Добавьте первый вопрос.'));
    items.forEach((item, index) => {
      const card = element('article', 'qe-card');
      const top = element('div', 'qe-row');
      top.append(element('strong', '', (music ? 'Песня ' : 'Вопрос ') + (index + 1)));
      if (!music) {
        for (const step of [-1, 1]) {
          const neighbor = items[index + step];
          const move = button(step < 0 ? '↑' : '↓', () => {
            const a = quiz.rounds.indexOf(item), b = quiz.rounds.indexOf(neighbor);
            [quiz.rounds[a], quiz.rounds[b]] = [neighbor, item];
            changed();
            render();
            list.children[index + step].scrollIntoView({ block: 'nearest' });
          });
          move.disabled = !neighbor;
          move.setAttribute('aria-label', step < 0 ? 'Переместить вверх' : 'Переместить вниз');
          top.append(move);
        }
      }
      top.append(button('Удалить', () => {
        if (!confirm(music ? 'Удалить песню из «Караоке лото»?' : 'Удалить вопрос?')) return;
        const target = music ? quiz.songs : quiz.rounds;
        target.splice(target.indexOf(item), 1);
        changed();
        render();
      }, 'btn qe-remove'));
      card.append(top);
      if (music) songFields(card, item);
      else questionFields(card, item);
      list.append(card);
    });
  }
  render();
  return cleanup;
};
