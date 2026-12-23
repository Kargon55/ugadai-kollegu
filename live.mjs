import { randomInt, randomUUID } from 'node:crypto';
import { normalize, validSettings } from './quiz-settings.mjs';

const kinds = ['film','photo','product','bingo'];
const awards = ['row','column','total'];
const combinations = {
  row: Array.from({length:4}, (_,i)=>[3*i,3*i+1,3*i+2]),
  column: Array.from({length:3}, (_,i)=>[i,i+3,i+6,i+9]),
};
function check(ok, error, status=409) {
  if (!ok) throw Object.assign(new Error(error), {status});
}
function shuffle(values) {
  const result = values.slice();
  for (let i=result.length-1;i>0;i--) {
    const j=randomInt(i+1);
    [result[i],result[j]]=[result[j],result[i]];
  }
  return result;
}
function createRound(quiz,kind,teams) {
  const round = {kind,phase:'rules',turn:randomUUID(),number:1,answers:{},grades:{},closed:0,shown:0};
  if (kind==='bingo') {
    check(quiz.songs.length>=12,'Для лото нужно минимум 12 песен.');
    round.order=shuffle(quiz.songs.map(s=>s.id));
    round.played=[];
    round.awards={row:[],column:[],total:[]};
    round.cards={};
    for (const team of teams) {
      round.cards[team.id]={songs:shuffle(round.order).slice(0,12),marked:[]};
    }
  } else {
    round.items=quiz.rounds.filter(q=>q.kind===kind).map(q=>{
      if(q.answerMode!=='choices') return q;
      const order=shuffle([0,1,2,3]);
      return {...q,choices:order.map(i=>q.choices[i]),correct:order.indexOf(q.correct)};
    });
    check(round.items.length,'В раунде нет вопросов.');
    for(const q of round.items) {
      check(q.name?.trim() && (kind==='photo' ? q.questionImage && q.answerImage : q.prompt?.trim()) &&
        (kind!=='film'||[q.heading,q.key,q.priority,q.explanation].every(v=>v?.trim())) &&
        (kind!=='product'||(q.author?.trim()&&q.rating)), 'Заполните задания и ответы в настройках.');
    }
  }
  return round;
}

function settleLoto(r,teams) {
  const song=r.order[r.number-1];
  const scoring=!r.awards.total.length;
  for (const team of teams) {
    const card=r.cards[team.id], index=r.answers[r.number]?.[team.id];
    if (!Number.isInteger(index) || card.songs[index]!==song) continue;
    card.marked.push(index);
    if (!scoring) continue;
    if (card.marked.length===card.songs.length) {
      r.awards.total.push(team.name);
      continue;
    }
    for (const [key,lines] of Object.entries(combinations)) {
      if (lines.some(line=>line.includes(index) && line.every(i=>card.marked.includes(i)))) {
        r.awards[key].push(team.name);
      }
    }
  }
}
function pause(r,now) {
  if(r.phase!=='open') return;
  r.remaining=r.deadline-now;
  r.restartSong=r.kind==='bingo' && now<r.musicEnd;
  r.phase='paused';
}
function open(r,now,duration) {
  r.phase='open';
  r.deadline=now+duration;
  r.beat=now;
}
// Состояние вычисляется по часам сервера, в том числе после перезапуска процесса.
export function advance(g,now) {
  const r=g.rounds[g.kind];
  if(!r) return false;
  const before=r.phase;
  if(r.phase==='open') {
    const lost=r.beat+5000;
    if(lost<r.deadline && now>=lost) pause(r,lost);
    else if(now>=r.deadline) r.phase='grace';
  }
  if(r.phase==='grace' && now>=r.deadline+2000) {
    r.phase='closed';
    if(r.kind==='bingo') settleLoto(r,g.teams);
    else r.closed=Math.max(r.closed,r.number);
  }
  return before!==r.phase;
}
function question(r,quiz,now) {
  r.turn=randomUUID();
  r.revisit=!r.review && r.number<=r.closed;
  if(r.review || r.number<=r.closed) r.phase='closed';
  else if(quiz.timerStart[r.kind]==='manual') r.phase='waiting';
  else open(r,now,quiz.durations[r.kind]*1000);
  if(r.review) r.shown=Math.max(r.shown,r.number);
}
function navigate(r,quiz,now,forward) {
  check(r.kind!=='bingo' && r.phase==='closed','Дождитесь окончания приёма ответов.');
  const each=quiz.answerTiming[r.kind]==='question';
  if(forward && r.review && r.number===r.items.length) {
    r.done=true;
    r.phase='idle';
    r.turn=randomUUID();
    return;
  }
  if(each) {
    if(forward && r.review) r.number++;
    if(!forward && !r.review) r.number--;
    r.review=!r.review;
  } else if(forward && r.number===r.items.length) {
    r.number=1;
    r.review=true;
  } else if(!forward && r.review && r.number===1) {
    r.number=r.items.length;
    r.review=false;
  } else r.number+=forward?1:-1;
  check(r.number>0,'Это первый вопрос.');
  question(r,quiz,now);
}
function groupsFor(g) {
  const groups=[];
  for(const r of Object.values(g.rounds)) {
    if(!r.items) continue;
    for(let i=0;i<r.closed;i++) {
      const q=r.items[i];
      if(q.answerMode==='choices') continue;
      const map=new Map();
      for(const t of g.teams) {
        const answer=r.answers[i+1]?.[t.id];
        if(!answer) continue;
        const key=normalize(answer);
        if(!map.has(key)) map.set(key,{kind:r.kind,number:i+1,key,answer,correct:q.name,teams:[],
          ok:r.grades[i+1]?.[t.id]});
        map.get(key).teams.push(t.name);
      }
      groups.push(...map.values());
    }
  }
  return groups;
}
function report(g,id) {
  const review=[], points=g.quiz.points;
  const ranking=g.teams.map(team=>{
    const row={name:team.name,film:0,photo:0,product:0,bingo:0};
    for(const r of Object.values(g.rounds)) {
      if(r.kind==='bingo') {
        for(const key of awards) row.bingo+=points[key]*r.awards[key].filter(name=>name===team.name).length;
        continue;
      }
      for(let i=0;i<r.closed;i++) {
        const q=r.items[i], v=r.answers[i+1]?.[team.id], choice=q.answerMode==='choices';
        const ok=choice ? v===q.correct : r.grades[i+1]?.[team.id]===true;
        const score=ok?points[r.kind]:0;
        row[r.kind]+=score;
        if(team.id===id) review.push({kind:r.kind,number:i+1,answer:(choice?q.choices[v]:v)??'—',
          correct:q.name,ok,points:score});
      }
    }
    row.total=kinds.reduce((s,k)=>s+row[k],0);
    return row;
  }).sort((a,b)=>b.total-a.total);
  ranking.forEach((v,i)=>{v.rank=i&&ranking[i-1].total===v.total?ranking[i-1].rank:i+1});
  return {ranking,review,awards:g.rounds.bingo?.awards??{row:[],column:[],total:[]}};
}
function history(g) {
  const entries={};
  for(const r of Object.values(g.rounds)) {
    entries[r.kind]=r.kind==='bingo'
      ? r.played.slice().reverse().map(number=>({number,title:g.quiz.songs.find(s=>s.id===r.order[number-1]).title}))
      : r.items.slice(0,r.shown).map((q,i)=>({number:i+1,title:q.name,questionImage:q.questionImage}));
  }
  return entries;
}
export function publicResults(g) {
  return g.published ? {published:true,...report(g),history:history(g)} : {published:false};
}

function hostCommand(g,d,now,snapshot) {
  const r=g.rounds[g.kind];
  if(d.action==='grade') {
    const group=groupsFor(g).find(v=>v.kind===d.kind&&v.number===d.number&&v.key===d.key);
    check(group && typeof d.ok==='boolean','Группа не найдена.');
    const grades=g.rounds[d.kind].grades[d.number]??={};
    for(const t of g.teams) if(group.teams.includes(t.name)) grades[t.id]=d.ok;
    return;
  }
  if(d.action==='publish') {
    check(g.quiz && Object.values(g.rounds).every(v=>v.done),'Завершите начатые раунды.');
    check(groupsFor(g).every(v=>v.ok!==undefined),'Сначала проверьте свободные ответы.');
    g.published=true;
    return;
  }
  if(g.published) {
    check(d.action==='start' && d.continueGame===true && d.turn===r.turn && !g.rounds[d.kind],
      'Итоги уже опубликованы.');
  }
  if(d.action==='start') {
    check(kinds.includes(d.kind),'Неизвестный раунд.');
    check(g.teams.length,'Сначала зарегистрируйте хотя бы одну команду.');
    check(!r || r.done || g.kind===d.kind,'Сначала завершите текущий раунд.');
    check(!g.rounds[d.kind] || d.restart,'Раунд уже начат.');
    if(!g.quiz) {
      const quiz=snapshot();
      check(quiz.revision===d.revision,'Настройки изменились. Обновите страницу.');
      check(validSettings(quiz),'Проверьте правильные варианты ответов в настройках.');
      check(quiz.songs.length>=12 || d.skipLoto,'Подтвердите начало без лото.');
      g.quiz=quiz;
    }
    const round=createRound(g.quiz,d.kind,g.teams);
    g.published=false;
    g.kind=d.kind;
    g.rounds[g.kind]=round;
    return;
  }
  check(r && !r.done && d.turn===r.turn,'Состояние игры изменилось. Обновите экран.');
  switch(d.action) {
    case 'begin':
      check(r.phase==='rules','Раунд уже запущен.');
      if(r.kind==='bingo') {
        r.phase='idle';
        r.turn=randomUUID();
      } else question(r,g.quiz,now);
      break;
    case 'beat': if(r.phase==='open') r.beat=now; break;
    case 'pause': pause(r,now); break;
    case 'resume':
      check(r.phase==='paused','Игра не на паузе.');
      if(r.kind==='bingo') r.musicEnd=r.restartSong?now+r.duration:0;
      open(r,now,r.restartSong?r.duration+g.quiz.extraSeconds*1000:r.remaining);
      break;
    case 'timer':
      check(r.phase==='waiting','Таймер уже запущен.');
      open(r,now,g.quiz.durations[g.kind]*1000);
      break;
    case 'close':
      check(r.phase==='open','Приём уже закрыт.');
      r.deadline=now;
      r.phase='grace';
      break;
    case 'next': case 'prev': navigate(r,g.quiz,now,d.action==='next'); break;
    case 'play': {
      check(g.kind==='bingo' && ['idle','closed'].includes(r.phase),'Дождитесь окончания приёма отметок.');
      const song=g.quiz.songs.find(s=>s.id===r.order[d.number-1]);
      check(song && Number.isInteger(d.number) && !r.played.includes(d.number),'Номер недоступен.');
      check(Number.isFinite(d.duration) && d.duration>0,'Неизвестная длительность.');
      r.number=d.number;
      r.played.push(d.number);
      r.turn=randomUUID();
      r.duration=Math.min(d.duration,song.duration??g.quiz.durations.bingo)*1000;
      r.musicEnd=now+r.duration;
      open(r,now,r.duration+g.quiz.extraSeconds*1000);
      break;
    }
    case 'finish':
      check(g.kind==='bingo' && ['idle','closed'].includes(r.phase),'Дождитесь окончания приёма отметок.');
      r.done=true;
      r.phase='idle';
      break;
    default: check(false,'Неизвестное действие.',400);
  }
}

function base(g,now) {
  const r=g.rounds[g.kind];
  return {now,started:!!g.quiz,published:!!g.published,kind:g.kind,
    phase:r?.phase??'lobby',turn:r?.turn,deadline:r?.deadline,musicEnd:r?.musicEnd,
    number:r?.number,total:r?.items?.length??r?.order?.length};
}
export function host(g,d,now,snapshot) {
  if(d) hostCommand(g,d,now,snapshot);
  const r=g.rounds[g.kind];
  const state={...base(g,now),teams:g.teams.map(t=>t.name),done:r?.done,
    rounds:Object.fromEntries(Object.entries(g.rounds).map(([k,v])=>[k,v.done?'done':'active'])),
    review:!!r?.review,revisit:r?.revisit,order:r?.order,played:r?.played,
    count:Object.keys(r?.answers[r.number]??{}).length,
    awards:g.rounds.bingo?.awards??{row:[],column:[],total:[]}};
  if(d?.action==='beat') return state;
  if(g.quiz){
    state.history=history(g);
    state.groups=groupsFor(g);
    state.ranking=report(g).ranking;
    state.items=r?.items;
    state.songs=g.quiz.songs;
    state.durations=g.quiz.durations;
    if(r.phase==='rules') {
      state.points=g.quiz.points;
      state.extraSeconds=g.quiz.extraSeconds;
    }
    state.timing=g.quiz.answerTiming[g.kind]??'round';
  }
  return state;
}
export function play(g,d,token,now) {
  if(d?.action==='join'||d?.action==='transfer') {
    let team;
    if(d.action==='join') {
      check(!g.quiz,'Регистрация завершена. Введите личный код.');
      const name=typeof d.name==='string'?d.name.trim().replace(/\s+/gu,' '):'';
      check(name && name.length<=60,'Введите название команды до 60 символов.',400);
      check(!g.teams.some(t=>normalize(t.name)===normalize(name)),'Такое название уже занято.');
      let pin;
      do { pin=String(randomInt(10000000,100000000)); } while(g.teams.some(t=>t.pin===pin));
      team={name,id:randomUUID(),pin};
      g.teams.push(team);
    } else {
      team=g.teams.find(t=>t.pin===d.pin);
      check(team,'Неверный личный код.',400);
    }
    team.token=randomUUID();
    return {name:team.name,pin:team.pin,token:team.token};
  }
  const t=g.teams.find(t=>t.token===token);
  check(t,'Устройство отключено. Войдите по личному коду.',403);
  const r=g.rounds[g.kind], card=r?.cards?.[t.id], q=r?.items?.[r.number-1];
  if(d) {
    check(d.action==='submit' && r && d.turn===r.turn && ['open','grace'].includes(r.phase),'Приём закрыт.');
    let value=d.value;
    if(card) check(value===null || (Number.isInteger(value)&&card.songs[value]&&!card.marked.includes(value)),'Неверная клетка.',400);
    else if(q.answerMode==='choices') check(Number.isInteger(value)&&value>=0&&value<4,'Выберите ответ.',400);
    else {
      check(typeof value==='string' && value.trim() && value.length<=1000,'Введите ответ до 1000 символов.',400);
      value=value.trim();
    }
    const answers=r.answers[r.number]??={};
    if(value===null) delete answers[t.id];
    else answers[t.id]=value;
  }
  const state={...base(g,now),name:t.name,pin:t.pin,value:r?.answers[r.number]?.[t.id]??null};
  if(g.published) return {...state,...report(g,t.id)};
  if(r?.phase==='rules') return state;
  if(card) {
    state.claimed=r.awards.total.length ? awards : [];
    state.lotoDone=!!r.done;
    state.card=card.songs.map(id=>g.quiz.songs.find(s=>s.id===id).title);
    state.marked=card.marked;
    if(r.phase==='closed'||r.done) state.value=null;
  } else if(q?.answerMode==='choices' && ['open','paused','grace'].includes(r.phase)) state.choices=q.choices;
  return state;
}
