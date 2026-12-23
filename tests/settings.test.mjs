import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, prepareQuiz, validSettings } from '../quiz-settings.mjs';

test('old quiz gains scoring defaults and a unique normalized answer without changing the displayed options', () => {
  const choices = ['Ёлки новые', 'Брат', 'Чародеи', 'Матрица'];
  const film = { answerMode: 'choices', name: '  ЕЛКИ   новые ', choices: [...choices] };
  const free = { answerMode: 'free', name: '  ЕЛКИ   новые ' };
  const quiz = prepareQuiz({ rounds: [film, free] });
  assert.equal(normalize('  ЕЛКИ\t  новые '), normalize('Ёлки новые'));
  assert.deepEqual(quiz.points, { film: 1, photo: 1, product: 1, row: 1, column: 1, total: 1 });
  assert.equal(quiz.extraSeconds, 5);
  assert.equal(film.correct, 0);
  assert.equal(film.name, choices[0]);
  assert.deepEqual(film.choices, choices);
  assert.equal(free.name, '  ЕЛКИ   новые ');
  assert.equal(validSettings(quiz), true);
});

test('no match or multiple matches require a decision, then the selected index wins', () => {
  for (const name of ['Ёлки', 'Старый фильм']) {
    const film = { answerMode: 'choices', name, choices: ['Елки', 'Брат', ' ЁЛКИ ', 'Матрица'] };
    const quiz = prepareQuiz({ rounds: [film] });
    assert.equal(film.correct, null);
    assert.equal(film.name, name);
    assert.equal(validSettings(quiz), false);
    film.correct = 2;
    prepareQuiz(quiz);
    assert.equal(film.name, ' ЁЛКИ ');
    assert.equal(validSettings(quiz), true);
    film.choices[2] = 'Новая версия';
    prepareQuiz(quiz);
    assert.equal(film.name, 'Новая версия');
    assert.equal(film.correct, 2);
  }
});

test('rejects invalid choices, scores and duration and preserves individual values', () => {
  const q = { answerMode: 'choices', name: 'Б', choices: ['А', 'Б', 'В', 'Г'] };
  const points = { film: 3, photo: 4, product: 0, row: 1, column: 2, total: 10 };
  const quiz = prepareQuiz({ rounds: [q], extraSeconds: 0, points: { ...points } });
  assert.equal(validSettings(quiz), true);
  assert.deepEqual(quiz.points, points);
  assert.equal(quiz.extraSeconds, 0);
  for (const correct of [null, '1', 4, -1, 0.1]) {
    assert.equal(validSettings(prepareQuiz({ rounds: [{ ...q, correct }] })), false);
  }
  for (const extraSeconds of [-1, 1.1, 3601, null]) assert.equal(validSettings({ ...quiz, extraSeconds }), false);
  for (const row of [-1, 0.5, '2', null]) assert.equal(validSettings({ ...quiz, points: { ...points, row } }), false);
  q.choices[0] = '  ';
  assert.equal(validSettings(quiz), false);
});
