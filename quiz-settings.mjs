const awards = ['film', 'photo', 'product', 'row', 'column', 'total'];

export function normalize(text) {
  return typeof text === 'string' ? text.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ') : '';
}

export function prepareQuiz(quiz) {
  if (!quiz || typeof quiz !== 'object') return quiz;
  if (quiz.points === undefined) quiz.points = Object.fromEntries(awards.map(key => [key, 1]));
  if (quiz.extraSeconds === undefined) quiz.extraSeconds = 5;
  if (!Array.isArray(quiz.rounds)) return quiz;
  for (const q of quiz.rounds) {
    if (q?.answerMode !== 'choices' || !Array.isArray(q.choices)) continue;
    // У старых вопросов было только имя ответа. Не угадываем между похожими вариантами.
    if (!Object.hasOwn(q, 'correct')) {
      const answer = normalize(q.name);
      const values = q.choices.map(normalize);
      const index = values.indexOf(answer);
      q.correct = answer && index >= 0 && index === values.lastIndexOf(answer) ? index : null;
    }
    if (Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4) q.name = q.choices[q.correct];
  }
  return quiz;
}

export function validSettings(quiz) {
  return Array.isArray(quiz?.rounds)
    && Number.isInteger(quiz.extraSeconds) && quiz.extraSeconds >= 0 && quiz.extraSeconds <= 3600
    && awards.every(key => Number.isSafeInteger(quiz.points?.[key]) && quiz.points[key] >= 0)
    && quiz.rounds.every(q => q && (q.answerMode !== 'choices' || (
      Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4
      && Array.isArray(q.choices) && q.choices.length === 4
      && q.choices.every(choice => typeof choice === 'string' && choice.trim())
      && q.name === q.choices[q.correct]
    )));
}
