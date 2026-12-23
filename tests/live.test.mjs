import test from 'node:test';
import assert from 'node:assert/strict';
import { play, host, advance, publicResults } from '../live.mjs';

function game(count = 10, songCount = 12) {
  const quiz = {
    revision: 1, extraSeconds: 2,
    points: { film: 1, photo: 2, product: 3, row: 4, column: 5, total: 6 },
    durations: { photo: 20, product: 3, bingo: 15 },
    timerStart: { photo: 'manual' }, answerTiming: { photo: 'question' },
    rounds: [
      { kind: 'photo', name: 'Пётр Иванов', questionImage: 'a', answerImage: 'b' },
      { kind: 'product', name: 'Кассы', prompt: 'Отзыв', author: 'Катя', rating: 5,
        answerMode: 'choices', choices: ['Сайт', 'Кассы', 'Склад', 'Бот'], correct: 1 }
    ],
    songs: Array.from({ length: songCount }, (_, i) => ({ id: 'id' + i, title: 'Песня ' + i, duration: 2 }))
  };
  const g = { teams: [], rounds: {} };
  let now = 100000;
  const state = () => host(g, null, now);
  const command = (action, data = {}) => host(g, { action, turn: state().turn, ...data }, now, () => structuredClone(quiz));
  const join = name => play(g, { action: 'join', name }, null, now);
  const teams = Array.from({ length: count }, (_, i) => join('Команда ' + i));
  return {
    quiz, teams, join, state, command,
    start(kind, options) {
      command('start', { kind, revision: quiz.revision, ...options });
      return command('begin');
    },
    results: () => publicResults(g),
    tick(ms) { now += ms; advance(g, now); return state(); },
    transfer: pin => play(g, { action: 'transfer', pin }, null, now),
    view: t => play(g, null, t.token, now),
    submit: (t, value, turn = state().turn) => play(g, { action: 'submit', turn, value }, t.token, now)
  };
}

test('Правила ждут ведущего, скрывают задания и не расходуют время раунда', () => {
  for (const [kind,phase] of Object.entries({photo:'waiting',product:'open',bingo:'idle'})) {
    const {quiz,teams,command,view,tick,submit}=game(1);
    const rules=command('start',{kind,revision:quiz.revision});
    assert.equal(rules.phase,'rules');
    quiz.points.row=100;
    const later=tick(60000);
    assert.equal(later.phase,'rules');
    assert.equal(later.points.row,4);
    assert.equal(later.deadline,undefined);
    const phone=view(teams[0]);
    assert.equal(phone.phase,'rules');
    assert.equal(phone.card,undefined);
    assert.equal(phone.choices,undefined);
    assert.throws(()=>submit(teams[0],0));
    assert.throws(()=>command('timer'));
    assert.throws(()=>command('play',{number:1,duration:2}));
    const first=command('begin');
    assert.equal(first.phase,phase);
    if(kind==='product') assert.equal(first.deadline-first.now,3000);
    if(kind==='bingo') assert.equal(view(teams[0]).card.length,12);
    assert.throws(()=>command('begin'));
    assert.equal(command('start',{kind,restart:true}).phase,'rules');
  }
});

test('Регистрация, ручной таймер, пропажа связи, перенос телефона и оценка группы', () => {
  const { join, start, view, submit, transfer, command, tick, results } = game(0, 11);
  assert.throws(() => start('photo'), /команд/);
  const a = join('А'), b = join('Б'), c = join('В');
  assert.throws(() => start('photo'), /лото/);
  assert.equal(start('photo', { skipLoto: true }).phase, 'waiting');
  assert.throws(() => join('Г'), /Регистрация/);
  assert.throws(() => submit(a, 'Рано'));
  command('timer');
  submit(a, 'Первая попытка');
  const phone = transfer(a.pin);
  assert.throws(() => view(a), { status: 403 });
  assert.equal(view(phone).value, 'Первая попытка');
  assert.equal(tick(7000).phase, 'paused');
  assert.throws(() => submit(phone, 'Во время паузы'));
  const resumed = command('resume');
  assert.equal(resumed.deadline - resumed.now, 15000);
  submit(phone, ' петр   ИВАНОВ ');
  assert.equal(command('close').phase, 'grace');
  tick(1999);
  submit(b, 'Пётр Иванов');
  assert.throws(() => command('next'));
  const closed = tick(1);
  assert.deepEqual(closed.groups[0].teams, [a.name, b.name]);
  assert.throws(() => submit(c, 'Поздно'));
  assert.equal(command('next').review, true);
  assert.equal(command('next').done, true);
  assert.throws(() => command('publish'));
  const grade = { kind: 'photo', number: 1, key: 'петр иванов', ok: true };
  command('grade', grade);
  assert.deepEqual(results(), { published: false });
  assert.equal(view(phone).ranking, undefined);
  command('publish');
  assert.deepEqual(results().ranking.map(t => [t.rank, t.total]), [[1, 2], [1, 2], [3, 0]]);
  assert.equal(view(phone).review[0].ok, true);
  assert.equal(results().history.photo[0].questionImage,'a');
  command('grade', { ...grade, ok: false });
  assert.equal(results().ranking[0].total, 0);
  assert.equal(view(phone).review[0].ok, false);
});

test('После ранней публикации можно продолжить игру без потери ответов и баллов', () => {
  const {start, teams, submit, command, tick, results, view} = game();
  start('photo');
  command('timer');
  submit(teams[0],'Пётр Иванов');
  command('close');
  tick(2000);
  command('next');
  command('next');
  command('grade',{kind:'photo',number:1,key:'петр иванов',ok:true});
  command('publish');
  assert.throws(()=>start('product'));
  assert.throws(()=>start('photo',{restart:true,continueGame:true}));
  assert.throws(()=>start('film',{continueGame:true}));
  assert.equal(results().ranking[0].total,2);
  const second=start('product',{continueGame:true});
  assert.equal(second.phase,'open');
  assert.deepEqual(results(),{published:false});
  assert.equal(view(teams[0]).ranking,undefined);
  submit(teams[0],second.items[0].correct);
  tick(5000);
  command('next');
  command('next');
  start('bingo');
  command('finish');
  command('publish');
  assert.equal(results().ranking[0].total,5);
  assert.equal(view(teams[0]).review[0].answer,'Пётр Иванов');
});

test('Десять команд получают общий порядок вариантов, сервер учитывает последнюю отправку', () => {
  const { start, teams, view, submit, tick, command, quiz } = game();
  const { items: [q], turn } = start('product');
  quiz.points.product = 100;
  assert.equal(q.choices[q.correct], 'Кассы');
  for (const t of teams) {
    assert.deepEqual(view(t).choices, q.choices);
    assert.equal(view(t).correct, undefined);
    submit(t, (q.correct + 1) % 4);
  }
  assert.equal(tick(3000).phase, 'grace');
  tick(1999);
  for (const t of teams) submit(t, q.correct);
  assert.throws(() => command('next'));
  assert.equal(tick(1).phase, 'closed');
  assert.equal(command('next').review, true);
  const back = command('prev');
  assert.equal(back.revisit,true);
  assert.equal(back.phase, 'closed');
  assert.deepEqual(back.items[0].choices, q.choices);
  assert.throws(() => submit(teams[0], 0));
  assert.ok(back.ranking.every(t => t.product === 3));
  const restarted = start('product', { restart: true });
  assert.equal(restarted.count, 0);
  assert.throws(() => submit(teams[0], 0, turn));
});

test('Лото раздаёт карточки 3×4, считает линии и награждает 10 команд за полную карточку', () => {
  const { start, teams, view, submit, command, tick, results } = game();
  const { songs, order } = start('bingo');
  const cards = teams.map(t => view(t).card);
  for (const card of cards) assert.equal(new Set(card).size, 12);
  const expected = { row: [], column: [], total: [] };
  const played = new Set();
  for (let number = 1; number <= 12; number++) {
    command('play', { number, duration: 2 });
    const title = songs.find(s => s.id === order[number - 1]).title;
    played.add(title);
    tick(3999);
    teams.forEach((t, i) => submit(t, cards[i].indexOf(title)));
    assert.throws(() => command('finish'));
    assert.equal(tick(1).phase, 'grace');
    assert.throws(() => command('play', { number: number + 1, duration: 2 }));
    assert.equal(view(teams[0]).marked.length, number - 1);
    assert.deepEqual(view(teams[0]).claimed, expected.total.length ? ['row','column','total'] : []);
    const closed = tick(2000);
    if (number === 12) expected.total = teams.map(t => t.name);
    else {
      for (const [i,card] of cards.entries()) {
        const pos = card.indexOf(title);
        const row = Math.floor(pos/3)*3;
        if (card.slice(row,row+3).every(v=>played.has(v))) expected.row.push(teams[i].name);
        if (card.filter((_,j)=>j%3===pos%3).every(v=>played.has(v))) expected.column.push(teams[i].name);
      }
    }
    assert.deepEqual(closed.awards, expected);
    for (const team of teams) {
      const state = view(team);
      assert.deepEqual(state.claimed, expected.total.length ? ['row','column','total'] : []);
      assert.equal(state.awards, undefined);
      assert.equal(state.ranking, undefined);
    }
  }
  command('finish');
  assert.equal(view(teams[0]).lotoDone,true);
  command('publish');
  assert.deepEqual(results().awards, expected);
  assert.equal(results().history.bingo[0].number,12);
  for (const t of results().ranking) {
    assert.equal(t.bingo, 6 + 3*4 + 2*5);
  }
});

test('На последней песне победитель получает только бонус за полную карточку, остальные — баллы за линии', () => {
  const {start, teams:[a,b], view, submit, command, tick} = game(2);
  const {songs,order} = start('bingo');
  const card = view(b).card;
  for (const pos of [1,2,3,6,9,4,5,7,8,10,11,0]) {
    const title = card[pos];
    const number = order.indexOf(songs.find(s=>s.title===title).id)+1;
    command('play',{number,duration:2});
    submit(a,view(a).card.indexOf(title));
    if ([1,2,3,6,9,0].includes(pos)) submit(b,pos);
    tick(6000);
  }
  const end = command('finish');
  assert.deepEqual(end.awards.total,[a.name]);
  assert.deepEqual(end.ranking.map(t=>t.bingo),[3*4+2*5+6,4+5]);
});

test('Без полной карточки учитываются все линии до конца, без бонуса за максимум', () => {
  const {start,teams:[a],view,submit,command,tick} = game(2);
  const {songs,order} = start('bingo');
  for (const [pos,title] of view(a).card.slice(0,11).entries()) {
    const number = order.indexOf(songs.find(s=>s.title===title).id)+1;
    command('play',{number,duration:2});
    submit(a,pos);
    tick(6000);
  }
  const end = command('finish');
  assert.deepEqual(end.awards.total,[]);
  assert.deepEqual(end.ranking.map(t=>t.bingo),[3*4+2*5,0]);
  assert.deepEqual(start('bingo',{restart:true}).ranking.map(t=>t.bingo),[0,0]);
});
test('Пауза во время трека и после, снятие и ошибка отметки, запрет повторного зачёта', () => {
  const { start, teams: [a, b], view, submit, command, tick } = game(2);
  const { songs, order } = start('bingo');
  const title = songs.find(s => s.id === order[0]).title;
  command('play', { number: 1, duration: 2 });
  const mark = view(a).card.indexOf(title);
  submit(a, mark);
  tick(1000);
  command('pause');
  tick(9000);
  const restart = command('resume');
  assert.equal(restart.musicEnd - restart.now, 2000);
  assert.equal(restart.deadline - restart.now, 4000);
  assert.equal(view(a).value, mark);
  tick(3000);
  command('pause');
  tick(8000);
  const extra = command('resume');
  assert.ok(extra.musicEnd <= extra.now);
  assert.equal(extra.deadline - extra.now, 1000);
  submit(a, null);
  submit(b, (view(b).card.indexOf(title) + 1) % 12);
  tick(3000);
  for (const t of [a, b]) {
    assert.equal(view(t).value, null);
    assert.deepEqual(view(t).marked, []);
  }
  assert.throws(() => command('play', { number: 1, duration: 2 }));
  assert.deepEqual(command('finish').awards.total, []);
});
