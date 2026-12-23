const fs = require('node:fs');
process.chdir(__dirname);
const read = file => fs.readFileSync(file, 'utf8');

const photos = JSON.parse(read('../../index.html').match(/<script id="embedded-data"[^>]*>(.*?)<\/script>/s)[1]);
const rounds = JSON.parse(read('../../examples.json'));
rounds.splice(1, 0, ...photos.slice(0, 2).map((photo, i) => ({
  id: 'photo' + i, kind: 'photo', name: i ? 'Александр Константинопольский' : 'Мария',
  questionImage: photo.questionImage, answerImage: photo.answerImage,
  choices: ['', '', '', ''], answerMode: 'free'
})));
const sample = { rounds, durations: { film: 20, photo: 20, product: 20, bingo: 4 }, revision: 1, updatedAt: null, songs: [] };
const source = read('../../quiz.html').replace(/  <link rel="stylesheet"[\s\S]*?<\/head>/, '</head>');

// В режиме file:// нет маршрутов сервера. Меняем только копию в автономном HTML.
const app = read('../../app.js')
  .replace('setTimeout(refresh,2000);', 'if (!temporary) setTimeout(refresh,2000);')
  .replaceAll('localStorage', 'demoLocal').replaceAll('sessionStorage', 'demoSession')
  .replace("if (!confirm(`Удалить", "if (!await demoConfirm(`Удалить")
  .replace('link.textContent = url;', "link.textContent = 'Открыть результаты ↗';")
  .replace('Откройте на телефоне /results и введите код или скопируйте ссылку.',
    'Демо работает только в этом браузере. Ссылку управления оставьте у ведущего.')
  .replaceAll("location.origin + '/results/'", "location.href.split(/[?#]/)[0] + '?results='")
  .replace("location.origin + '/#host='", "location.href.split(/[?#]/)[0] + '#host='")
  .replace("location.assign('/results/'", "location.assign('?results='")
  .replace('href="/results"', 'href="?results="')
  .replace(/const resultPath = .*?;/, "const resultPath = new URLSearchParams(location.search).has('results') ? [0,new URLSearchParams(location.search).get('results').match(/^\\d{6}$/)?.[0]] : null;");

fs.mkdirSync('out', { recursive: true });
for (const key of ['night', 'snow', 'peak']) {
  const css = ['../../style', '../../editor', '../../bingo', 'common', key].map(f => read(f + '.css')).join('\n');
  const scripts = [
    'window.sampleQuiz=' + JSON.stringify(sample).replaceAll('<', '\\u003c') + ';window.demoKey="' + key + '";',
    read('demo.js'), read('../../editor.js'), read('../../bingo.js'),
    app.replaceAll('sd-quiz-', key + '-sd-quiz-'), read('hall.js'), read('panel.js')
  ];
  const html = source.replace('</head>', () => '<style>' + css + '</style></head>')
    .replace('</body>', () => scripts.map(s => '<script>' + s + '</script>').join('\n') + '</body>');
  fs.writeFileSync('out/' + key + '.html', html);
}
