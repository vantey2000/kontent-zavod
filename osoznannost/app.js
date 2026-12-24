'use strict';

const $ = id => document.getElementById(id);
const phases = [
  {
    id: 'morning', title: 'Утро в точке Б',
    prompt: 'Ты уже живёшь так, как хочешь. Что ты делаешь в первые пять минут после сна?',
    labels: ['Моя сцена', 'Шаг на сегодня'],
    placeholders: ['Я просыпаюсь и вижу…', 'Какую часть этого утра я могу прожить уже сегодня?'],
    next: 'Перейти ко дню'
  },
  {
    id: 'day', title: 'Момент выбора',
    prompt: 'Когда возьмёшь телефон, заметь, что собираешься открыть и зачем. Сделай один спокойный выдох и реши, чего хочешь сейчас',
    labels: ['Первый импульс', 'Мой выбор'],
    placeholders: ['Рука сама потянулась…', 'Что я сделал после паузы?'],
    next: 'Перейти к вечеру'
  },
  {
    id: 'evening', title: 'Как прошёл день',
    prompt: 'Вернись к одному эпизоду. Что получилось так, как ты представлял? Что тебя удивило?',
    labels: ['Что произошло', 'Что я заметил'],
    placeholders: ['Опиши один факт, даже если всё было как обычно…', 'Что зависело от меня? Что попробую завтра?'],
    next: 'Открыть дневник'
  }
];
const prefix = 'osoznannost.v1.';
const records = new Map();
const fields = [$('first'), $('second')];
let phase = 0;
let day = today();
let persisted = true;

// Keep each answer independent across tabs. Preserve edits in memory on storage errors.
function localOnly() {
  persisted = false;
  $('warning').hidden = false;
  $('storageHint').textContent = 'Браузер не смог сохранить изменения. Скачай записи перед закрытием вкладки';
}
function store(key, value) {
  if (!persisted) return;
  try {
    if (value) localStorage.setItem(prefix + key, value);
    else localStorage.removeItem(prefix + key);
  } catch { localOnly(); }
}
function validKey(key) {
  return /^\d{4}-\d{2}-\d{2}\.[0-5]$/.test(key);
}
function read() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix) && validKey(key.slice(prefix.length))) {
        records.set(key.slice(prefix.length), localStorage.getItem(key));
      }
    }
    return localStorage.getItem(prefix + 'theme');
  } catch { localOnly(); return null; }
}
function changeTheme(theme) {
  const night = theme === 'night';
  document.documentElement.dataset.theme = night ? 'night' : 'dawn';
  document.querySelector('meta[name=theme-color]').content = night ? '#131e2d' : '#fcfaf5';
  const label = night ? 'Светлая тема' : 'Тёмная тема';
  $('theme').querySelector('span').textContent = label;
  $('theme').setAttribute('aria-label', label);
  $('theme').title = label;
  $('theme').querySelector('use').setAttribute('href', night ? '#sun' : '#moon');
}
$('theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'night' ? 'dawn' : 'night';
  changeTheme(theme);
  store('theme', theme);
};
function dateKey(d) {
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
}
function today() { return dateKey(new Date()); }
function localDate(key) { return new Date(key + 'T12:00:00'); }
function labelDate(key, full = false) {
  const date = localDate(key);
  const includeYear = full || key.slice(0,4) !== today().slice(0,4);
  return date.toLocaleDateString('ru-RU', {day:'numeric', month:'long', year: includeYear ? 'numeric' : undefined});
}
function showDate() {
  const now = today();
  $('date').textContent = (day === now ? 'Сегодня, ' : '') + labelDate(day);
  $('next').disabled = day >= now;
}
function move(delta) {
  const date = localDate(day);
  date.setDate(date.getDate()+delta);
  day = dateKey(date);
  render();
}
$('prev').onclick = () => move(-1);
$('next').onclick = () => move(1);
$('date').onclick = () => { day = today(); render(); };
window.addEventListener('focus', showDate);
setInterval(showDate, 60000);

function el(tag, text, cls) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function answer(date, i) { return records.get(date + '.' + i) || ''; }
function updateStatus() {
  const hasText = fields.some(field => field.value.trim());
  $('saveState').textContent = !persisted ? 'Только в этой вкладке' :
    hasText ? 'Сохранено в браузере' : 'Записи сохраняются автоматически';
}
function recap() {
  const box = $('recap');
  box.replaceChildren();
  const ids = phase === 1 ? [1] : phase === 2 ? [1,3] : [];
  for (const id of ids) {
    const value = answer(day, id).trim();
    if (!value) continue;
    const line = el('p', '');
    line.append(el('strong', id === 1 ? 'Утренний шаг' : 'Днём'), el('span', value));
    box.append(line);
  }
  if (phase === 2 && !answer(day,1).trim() && answer(day,0).trim()) {
    const line = el('p', '');
    line.append(el('strong','Утренняя сцена'), el('span',answer(day,0)));
    box.prepend(line);
  }
  box.hidden = !box.childElementCount;
}
function render() {
  showDate();
  const data = phases[phase];
  phases.forEach((v,i) => $(v.id).setAttribute('aria-pressed', String(i === phase)));
  $('heading').textContent = data.title;
  $('prompt').textContent = data.prompt;
  $('forward').querySelector('span').textContent = data.next;
  fields.forEach((field, i) => {
    $(field.id + 'Label').textContent = data.labels[i];
    field.placeholder = data.placeholders[i];
    field.value = answer(day, phase*2+i);
  });
  recap();
  updateStatus();
}
function select(i) {
  phase = i;
  render();
  if (document.querySelector('nav').getBoundingClientRect().top < 0) {
    document.querySelector('nav').scrollIntoView({block:'start'});
  }
}
fields.forEach((field,i) => {
  field.oninput = () => {
    const key = day + '.' + (2*phase+i);
    const value = field.value;
    if (value) records.set(key, value);
    else records.delete(key);
    store(key, value);
    updateStatus();
  };
});
phases.forEach((data,i) => { $(data.id).onclick = () => select(i); });
$('forward').onclick = () => phase < 2 ? select(phase+1) : openHistory();
$('about').onclick = () => $('sources').showModal();
document.querySelectorAll('.close').forEach(button => {
  button.onclick = () => button.closest('dialog').close();
});

function dates() {
  return [...new Set([...records].filter(([,v]) => v.trim()).map(([k]) => k.slice(0,10)))].sort().reverse();
}
function entries(date) {
  return phases.flatMap((p,i) => p.labels.map((label,j) => [label, answer(date,i*2+j)]))
    .filter(([,text]) => text.trim());
}
function drawHistory() {
  const list = $('entries');
  const days = dates();
  list.replaceChildren();
  $('export').disabled = !days.length;
  if (!days.length) list.append(el('p','Здесь появится первая запись, как только ты начнёшь писать'));
  for (const key of days) {
    const row = el('article','');
    row.append(el('h3',labelDate(key,true)));
    for (const [label,text] of entries(key)) {
      row.append(el('strong',label), el('p', text));
    }
    const buttons = el('div','');
    const visit = el('button','Открыть день','visit');
    visit.onclick = () => {
      day = key;
      $('notes').close();
      const last = phases.findIndex((_,i) => answer(key,i*2).trim() || answer(key,i*2+1).trim());
      select(Math.max(0,last));
    };
    const remove = el('button','Удалить','remove');
    remove.onclick = () => {
      if (!confirm('Удалить все записи за ' + labelDate(key,true) + '? Вернуть их из дневника не получится')) return;
      $('removeError').hidden = true;
      try {
        for (let i=0; i<6; i++) localStorage.removeItem(prefix + key + '.' + i);
      } catch {
        $('removeError').hidden = false;
        $('removeError').scrollIntoView({block:'nearest'});
        return;
      }
      for (let i=0; i<6; i++) records.delete(key + '.' + i);
      drawHistory();
      if (day === key) render();
    };
    buttons.append(visit,remove);
    row.append(buttons);
    list.append(row);
  }
}
function openHistory() {
  $('removeError').hidden = true;
  drawHistory();
  $('notes').showModal();
  $('notes').scrollTop = 0;
}
$('history').onclick = openHistory;
$('export').onclick = () => {
  const text = ['# Дневник осознанности'];
  for (const key of dates()) {
    text.push('## ' + labelDate(key,true));
    for (const [label,value] of entries(key)) text.push('### ' + label, value);
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text.join('\n\n')+'\n'], {type:'text/markdown;charset=utf-8'}));
  link.download = 'Дневник-' + today() + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
};
window.addEventListener('storage', e => {
  if (!persisted) return;
  if (e.key === null) {
    records.clear();
    read();
    render();
  } else {
    if (!e.key.startsWith(prefix)) return;
    const key = e.key.slice(prefix.length);
    if (!validKey(key)) return;
    let value;
    try { value = localStorage.getItem(e.key); }
    catch { localOnly(); return; }
    if (value) records.set(key,value);
    else records.delete(key);
    fields.forEach((field,i) => {
      if (key === day+'.'+(2*phase+i) && field.value !== (value || '')) field.value = value || '';
    });
    recap();
    updateStatus();
  }
  if ($('notes').open) drawHistory();
});

// A deadline keeps the timer accurate after the browser throttles background tabs.
const minute = 60000;
let duration = minute;
const quietPrompt = $('breath').textContent;
let remaining = minute;
let deadline = 0;
let interval;

// The practice is usually done with eyes closed, so a soft bell marks its end.
// The bell is scheduled on the audio clock and stays on time in a throttled tab.
let audio;
let ringing = [];
function silence() {
  for (const node of ringing) node.disconnect();
  ringing = [];
}
function scheduleBell(ms) {
  silence();
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const at = audio.currentTime + ms/1000;
    for (const [pitch, level] of [[528,.2], [1056,.06], [1584,.025]]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(.0001, at);
      volume.gain.exponentialRampToValueAtTime(level, at+.03);
      volume.gain.exponentialRampToValueAtTime(.0001, at+4.5);
      tone.connect(volume);
      volume.connect(audio.destination);
      tone.start(at);
      tone.stop(at+4.6);
      ringing.push(volume);
    }
  } catch { /* No sound support: the label still reports the end. */ }
}
function tick() {
  if (deadline) remaining = Math.min(duration, Math.max(0, deadline-Date.now()));
  const secs = Math.ceil(remaining/1000);
  $('digits').textContent = '0' + Math.floor(secs/60) + ':' + String(secs%60).padStart(2,'0');
  $('progress').setAttribute('stroke-dasharray', (1-remaining/duration)*60 + ' 60');
  if (remaining === 0 && deadline) {
    clearInterval(interval);
    deadline = 0;
    timerButtons();
  }
}
function timerButtons() {
  $('toggle').querySelector('span').textContent = deadline ? 'Пауза' : remaining === 0 ? 'Повторить' : remaining === duration ? 'Начать' : 'Продолжить';
  $('toggle').querySelector('use').setAttribute('href',deadline ? '#pause' : '#play');
  $('timerLabel').textContent = remaining === 0 ? 'Время вышло' : duration === minute ? 'Минута тишины' : 'Образ по Кехо';
  $('reset').hidden = !deadline && remaining === duration;
  $('quiet').disabled = $('visualize').disabled = Boolean(deadline);
  document.querySelector('.view').classList.toggle('running',Boolean(deadline));
}
$('toggle').onclick = () => {
  if (deadline) {
    tick();
    clearInterval(interval);
    deadline = 0;
    silence();
  } else {
    $('track').pause();
    if (!remaining) remaining = duration;
    deadline = Date.now()+remaining;
    interval = setInterval(tick, 200);
    scheduleBell(remaining);
  }
  tick();
  timerButtons();
};
function resetTimer() {
  clearInterval(interval);
  silence();
  deadline = 0;
  remaining = duration;
  tick();
  timerButtons();
}
$('reset').onclick = resetTimer;
function practice(visual) {
  const nextDuration = visual ? 5*minute : minute;
  if (nextDuration === duration) return;
  duration = nextDuration;
  $('quiet').setAttribute('aria-pressed', String(!visual));
  $('visualize').setAttribute('aria-pressed', String(visual));
  $('breath').textContent = visual ? 'Представь своё утро изнутри. Оглянись вокруг. Что ты видишь и слышишь?' : quietPrompt;
  resetTimer();
}
$('quiet').onclick = () => practice(false);
$('visualize').onclick = () => practice(true);
document.addEventListener('visibilitychange', () => { tick(); showDate(); });
changeTheme(read());
render();
tick();

// The recording is played by the native media element, directly from a tap.
(() => {
  const local = location.origin === 'http://127.0.0.1:48723';
  const track = $('track');
  const seek = $('seek');
  const listen = $('listen');
  const message = $('elapsed');
  const durationLabel = seconds => Math.floor(seconds/60) + ':' +
    String(Math.floor(seconds%60)).padStart(2,'0');
  const encryptedFile = 'practice-v1.bin';
  const fragment = new URLSearchParams(location.hash.slice(1));
  const supplied = fragment.get('k');
  const pairing = location.hash === '#phone';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);

  function status() {
    const playing = !track.paused;
    listen.querySelector('use').setAttribute('href',playing ? '#pause' : '#play');
    listen.querySelector('span').textContent = playing ? 'Пауза' : 'Дыхание';
    listen.setAttribute('aria-label', playing ? 'Пауза дыхания' : 'Слушать дыхание');
    $('player').classList.toggle('playing', playing);
  }
  function showTime() {
    const seconds = Number.isFinite(track.duration) ? track.duration : 617;
    seek.max = seconds;
    seek.value = track.ended ? 0 : track.currentTime;
    message.textContent = durationLabel(track.ended ? seconds : Math.max(0, seconds - track.currentTime));
    seek.setAttribute('aria-valuetext', durationLabel(Number(seek.value))+' из '+durationLabel(seconds));
  }
  function pauseTimer() {
    if (deadline) $('toggle').click();
    silence();
  }
  track.addEventListener('play', () => { pauseTimer(); status(); });
  track.addEventListener('pause',status);
  track.addEventListener('timeupdate',showTime);
  track.addEventListener('loadedmetadata', () => { seek.disabled = false; showTime(); });
  track.addEventListener('ended', () => {
    status();
    showTime();
    practice(false);
    resetTimer();
    $('breath').textContent = 'Дыхание завершено. Когда будешь готов, нажми «Начать» для минуты тишины';
  });
  seek.oninput = () => { track.currentTime = Number(seek.value); };
  listen.onclick = () => {
    if (!track.paused) { track.pause(); return; }
    pauseTimer();
    if (track.ended) track.currentTime = 0;
    track.play().catch(e => {
      if (e.name !== 'AbortError') {
        message.textContent = 'Ещё раз';
        $('breath').textContent = 'Не удалось включить аудио. Нажми «Дыхание» ещё раз или обнови страницу';
      }
      status();
    });
  };
  function ready(src) {
    track.src = src;
    message.textContent = '10:17';
    $('locked').hidden = true;
    seek.hidden = false;
    listen.disabled = false;
  }
  function openPair() {
    if (local) {
      $('qr').src = 'mobile.svg';
      $('qr').hidden = false;
    } else {
      $('pairText').textContent = 'На Маке открой дневник и нажми «На телефон». Наведи камеру телефона на личный QR-код и открой ссылку в обычной вкладке браузера';
      $('pairHint').textContent = 'После первого входа доступ к записи сохранится в этом браузере. В новой вкладке приватного режима или после очистки данных потребуется снова отсканировать код';
    }
    $('pair').showModal();
  }
  if (local) {
    $('phone').hidden = false;
    $('phone').onclick = openPair;
    ready('breath.mp3');
    if (pairing) openPair();
    return;
  }

  // Save only a non-exportable decryption key, after successful authentication.
  function keyStore(key) {
    return new Promise((resolve,reject) => {
      const open = indexedDB.open('osoznannost-audio-v1',1);
      open.onupgradeneeded = () => open.result.createObjectStore('device');
      open.onerror = open.onblocked = () => reject(new Error('storage'));
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction('device',key ? 'readwrite':'readonly');
          const store = tx.objectStore('device');
          const result = key ? store.put(key,'audio') : store.get('audio');
          tx.oncomplete = () => { db.close(); resolve(result.result); };
          tx.onerror = tx.onabort = () => { db.close(); reject(new Error('storage')); };
        } catch (e) { db.close(); reject(e); }
      };
    });
  }
  function locked() {
    listen.disabled = true;
    seek.hidden = true;
    message.textContent = '10:17';
    $('locked').hidden = false;
    $('locked').textContent = 'Как открыть?';
    $('locked').onclick = openPair;
  }
  async function loadRecording() {
    $('locked').hidden = true;
    message.textContent = 'Загрузка…';
    let key;
    try {
      if (supplied) {
        if (!/^[\w-]{43}$/.test(supplied)) return locked();
        const raw = atob(supplied.replace(/-/g,'+').replace(/_/g,'/')+'=');
        key = await crypto.subtle.importKey('raw',Uint8Array.from(raw,c=>c.charCodeAt(0)), 'AES-GCM',false,['decrypt']);
      } else {
        key = await keyStore();
      }
    } catch { return locked(); }
    if (!key) return locked();
    let data;
    try {
      const response = await fetch(encryptedFile, {cache:'force-cache',credentials:'omit'});
      if (!response.ok) throw new Error('network');
      data = await response.arrayBuffer();
    } catch {
      message.textContent = '';
      seek.hidden = true;
      $('locked').hidden = false;
      $('locked').textContent = 'Повторить загрузку';
      $('locked').onclick = loadRecording;
      return;
    }
    try {
      const decoded = await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},key,data.slice(12));
      ready(URL.createObjectURL(new Blob([decoded],{type:'audio/mpeg'})));
      if (supplied) keyStore(key).catch(() => {
        $('breath').textContent = 'Аудио доступно. При следующем входе может понадобиться QR-код';
      });
    } catch { locked(); }
  }
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#k=')) location.reload();
  });
  loadRecording();
})();
