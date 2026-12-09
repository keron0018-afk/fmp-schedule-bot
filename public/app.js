const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

const $ = (selector) => document.querySelector(selector);
const WEEKDAYS = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const GROUP_DETAILS = {
  '101':['английский','101'], '102':['английский','101'], '103':['английский','101'],
  '104':['немецкий','102'], '105':['немецкий','102'], '106':['французский','103'], '107':['французский','103'],
  '108':['испанский','104'], '109':['испанский','104'], '110':['испанский','105'], '111':['турецкий','105'],
  '112':['арабский','106'], '113':['японский','107'], '114':['китайский','107'], '115':['китайский','107'],
  '116':['РКИ','108'], '117':['РКИ','108']
};
const WEDNESDAY_ENGLISH = {
  '14:45': [
    ['Тренина Н.Г.', '673'], ['Андреева С.В.', '552'], ['Старикова Е.И.', '551а'],
    ['Чугунов А.А.', '553', 'иностранцы'], ['Булгакова Ю.Н.', '675', 'иностранцы']
  ],
  '16:30': [
    ['Андреева С.В.', '552'], ['Старикова Е.И.', '551а'],
    ['Чугунов А.А.', '553', 'иностранцы'], ['Булгакова Ю.Н.', '675', 'иностранцы']
  ]
};
function readPreference(key) {
  try { return window.localStorage.getItem(key) || ''; } catch { return ''; }
}
function savePreference(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* Storage may be disabled in embedded browsers. */ }
}
function setSnow(enabled) {
  const snow = $('#snow'), button = $('#snow-toggle');
  snow.replaceChildren();
  button.setAttribute('aria-pressed', String(enabled));
  button.setAttribute('aria-label', enabled ? 'Выключить снег' : 'Включить снег');
  if (!enabled) return;
  for (let i = 0; i < 16; i++) {
    const flake = document.createElement('span');
    flake.className = 'snowflake';
    flake.style.setProperty('--x', `${(i * 37 + 7) % 100}%`);
    flake.style.setProperty('--duration', `${11 + (i % 6) * 2}s`);
    flake.style.setProperty('--delay', `${-(i * 3 % 17)}s`);
    flake.style.setProperty('--size', `${3 + (i % 3)}px`);
    snow.append(flake);
  }
}
const prefersStill = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const snowPreference = readPreference('schedule-snow');
let snowEnabled = snowPreference ? snowPreference === 'on' : !prefersStill;
setSnow(snowEnabled);
$('#snow-toggle').addEventListener('click', () => { snowEnabled = !snowEnabled; savePreference('schedule-snow', snowEnabled ? 'on' : 'off'); setSnow(snowEnabled); });
function readScheduleCache(key) {
  try {
    const cached = JSON.parse(window.localStorage.getItem('schedule-cache-v2') || 'null');
    return cached?.key === key && Array.isArray(cached.lessons) ? cached.lessons : null;
  } catch { return null; }
}
function writeScheduleCache(key, lessons) {
  try { window.localStorage.setItem('schedule-cache-v2', JSON.stringify({ key, lessons })); } catch { /* Cache is optional. */ }
}
const state = {
  week: monday(new Date()), selected: localDate(new Date()), group: null, language: readPreference('schedule-language') || null,
  me: null, lessons: [], selectedSourceGroups: [], loading: false, loadError: '',
  english: {
    '14:45': readPreference('schedule-wednesday-english-1445'),
    '16:30': readPreference('schedule-wednesday-english-1630')
  }
};
let loadVersion = 0;

function localDate(date) {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
function parseDate(value) { return new Date(`${value}T12:00:00`); }
function offsetDate(value, days) { const date = parseDate(value); date.setDate(date.getDate() + days); return localDate(date); }
function monday(date) { const d = new Date(date); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return localDate(d); }
function text(tag, className, value) { const el = document.createElement(tag); el.className = className; el.textContent = value; return el; }
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 3000); }

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': tg?.initData || '', ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Ошибка соединения');
  return result;
}

function canEdit(groupId = null) { return state.me?.owner || (groupId ? state.me?.adminGroups.includes(Number(groupId)) : state.selectedSourceGroups.some(g => state.me?.adminGroups.includes(g.id))); }
function renderWeek() {
  const first = parseDate(state.week), last = parseDate(offsetDate(state.week, 6));
  $('#week-label').textContent = first.getMonth() === last.getMonth()
    ? `${first.getDate()}–${last.getDate()} ${MONTHS[last.getMonth()]}`
    : `${first.getDate()} ${MONTHS[first.getMonth()]} – ${last.getDate()} ${MONTHS[last.getMonth()]}`;
  const days = $('#days'); days.replaceChildren();
  for (let i = 0; i < 7; i++) {
    const day = offsetDate(state.week, i), date = parseDate(day);
    const button = document.createElement('button');
    button.className = `day${day === state.selected ? ' selected' : ''}${day === localDate(new Date()) ? ' today' : ''}${state.lessons.some(l => l.day === day) ? ' has-lessons' : ''}`;
    button.setAttribute('role', 'tab'); button.setAttribute('aria-selected', day === state.selected);
    button.setAttribute('aria-label', `${date.getDate()} ${MONTHS[date.getMonth()]}`);
    button.append(text('span', 'weekday', WEEKDAYS[i]), text('span', 'number', date.getDate()), text('span', 'dot', ''));
    button.onclick = () => { state.selected = day; render(); };
    days.append(button);
  }
}

function renderDayStatus(list) {
  const status = $('#day-status');
  if (!status) return;
  status.className = 'day-status';
  status.replaceChildren();
  if (state.loading || state.loadError) {
    status.append(text('span', 'day-status-icon', '…'), text('span', 'day-status-copy', state.loading ? 'Загружаем расписание' : 'Расписание недоступно'));
    return;
  }
  const now = new Date();
  const today = state.selected === localDate(now);
  let icon = '✦', message = list.length ? `В расписании ${list.length} ${list.length === 1 ? 'пара' : list.length < 5 ? 'пары' : 'пар'}` : 'На этот день пар нет';
  let tone = list.length ? 'upcoming' : 'quiet';
  if (today && list.length) {
    const current = list.find(lesson => lesson.starts <= `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` && lesson.ends > `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
    const next = list.find(lesson => lesson.starts > `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
    if (current) { icon = '◉'; message = `Сейчас идёт · ${current.title}`; tone = 'live'; }
    else if (next) { icon = '↗'; message = `Следующая пара · ${next.starts}`; tone = 'upcoming'; }
    else if (list.every(lesson => lesson.ends <= `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`)) { icon = '✓'; message = 'Пары закончились'; tone = 'done'; }
  }
  status.classList.add(`day-status--${tone}`);
  status.append(text('span', 'day-status-icon', icon), text('span', 'day-status-copy', message));
}

function renderLanguageList(note) {
  const source = note.replace(/^\s*Второй\s+язык\s*:?\s*/i, '');
  const parts = [...source.matchAll(/(?:Английский|Немецкий|Французский|Итальянский|Испанский|Китайский|Японский|Турецкий|Арабский)(?=\s|$)|[А-ЯЁ][а-яё-]+\s+[А-ЯЁ]\.\s*[А-ЯЁ]\./gu)];
  const wrapper = text('div', 'language-list', '');
  let group = null, count = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i], label = part[0];
    const tail = source.slice(part.index + label.length, parts[i + 1]?.index ?? source.length).trim();
    if (!label.includes('.')) {
      group = text('section', 'language-group', '');
      group.append(text('h4', 'language-heading', label));
      if (tail) group.append(text('p', 'language-context', tail));
      wrapper.append(group);
      continue;
    }
    if (!group) { group = text('section', 'language-group', ''); wrapper.append(group); }
    const roomMatch = tail.match(/(?:^|\s)(\d{3}[а-яА-Яa-zA-Z]?)(?=\s|$)/u);
    const row = text('div', 'teacher-row', '');
    const info = text('div', 'teacher-info', '');
    info.append(text('strong', 'teacher-name', label));
    const extra = (roomMatch ? tail.slice(0, roomMatch.index) + ' ' + tail.slice(roomMatch.index + roomMatch[0].length) : tail).trim();
    if (extra) info.append(text('span', 'teacher-extra', extra));
    row.append(info, text('span', 'teacher-room', roomMatch ? `ауд. ${roomMatch[1]}` : 'Аудитория не указана'));
    group.append(row); count++;
  }
  if (!count || !parts.length || source.slice(0, parts[0].index).trim()) return null;
  const original = document.createElement('details'); original.className = 'original-note';
  original.append(text('summary', '', 'Текст из расписания'), text('p', '', note));
  wrapper.append(original);
  return wrapper;
}

function lessonDetails(lesson) {
  const note = lesson.note || '';
  if (/Второй\s+язык/i.test(note)) return { teacher: lesson.teacher || '', room: lesson.room || '', extracted: false };
  const teachers = [...note.matchAll(/(?:^|\s)([А-ЯЁ][А-ЯЁа-яё-]+\s+[А-ЯЁ]\s*\.\s*[А-ЯЁ]\s*\.)/gu)];
  const rooms = [...note.matchAll(/(?:^|\s)(П\s*-\s*\d+|\d{3}[А-Яа-яA-Za-z]?)(?=\s|$|[),])/gu)];
  const teacher = lesson.teacher || (teachers.length === 1 ? teachers[0][1] : '');
  const room = lesson.room || (rooms.length === 1 ? rooms[0][1] : '');
  return { teacher, room, extracted: !!((!lesson.teacher && teacher) || (!lesson.room && room)) };
}

function renderLessons() {
  const date = parseDate(state.selected), list = state.lessons.filter(l => l.day === state.selected);
  $('#day-subtitle').textContent = `${WEEKDAYS[(date.getDay() + 6) % 7]} · ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  $('#day-title').textContent = state.selected === localDate(new Date()) ? 'Сегодня' : 'Занятия';
  const n = list.length;
  renderDayStatus(list);
  $('#count').textContent = `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'пара' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'пары' : 'пар'}`;
  $('#add').classList.toggle('hidden', !canEdit());
  const container = $('#lessons'); container.replaceChildren();
  container.setAttribute('aria-busy', String(state.loading));
  if (state.loading) {
    $('#count').textContent = 'Загрузка';
    for (let i = 0; i < 3; i++) {
      const skeleton = text('div', 'skeleton', '');
      skeleton.setAttribute('aria-hidden', 'true');
      skeleton.append(text('span', 'skeleton-line', ''), text('span', 'skeleton-line short', ''));
      container.append(skeleton);
    }
    return;
  }
  if (state.loadError) {
    const error = text('div', 'empty', '');
    error.append(text('strong', '', 'Не удалось загрузить расписание'), text('p', '', state.loadError));
    const retry = text('button', 'search-result', 'Попробовать ещё раз');
    retry.type = 'button'; retry.onclick = () => load(); error.append(retry);
    container.append(error); return;
  }
  if (!n) {
    const empty = text('div', 'empty', '');
    const message = parseDate(state.selected).getDay() === 3
      ? 'Если в среду у вас английский, выберите свою подгруппу по преподавателю и аудитории выше.'
      : canEdit() ? 'Добавьте первую пару кнопкой внизу экрана.' : 'Если расписание ещё не заполнено, староста добавит занятия здесь.';
    empty.append(text('div', 'empty-mark', ''), text('strong', '', 'На этот день пар нет'), text('p', '', message));
    container.append(empty); return;
  }
  list.forEach((lesson, index) => {
    const detail = lessonDetails(lesson);
    const card = text('article', 'lesson', '');
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const toMinutes = value => { const [hours, mins] = value.split(':').map(Number); return hours * 60 + mins; };
    const startMinutes = toMinutes(lesson.starts), endMinutes = toMinutes(lesson.ends);
    const active = state.selected === localDate(now) && minutes >= startMinutes && minutes < endMinutes;
    if (active) card.classList.add('lesson-active');
    const time = text('div', 'lesson-time', '');
    time.append(text('strong', '', lesson.starts), text('span', 'time-line', ''), text('small', '', lesson.ends));
    const content = text('div', 'lesson-content', '');
    const header = text('div', 'lesson-top', '');
    const identity = text('span', 'lesson-index', `${index + 1} ПАРА`);
    header.append(identity);
    if (active) header.append(text('span', 'live-badge', `Идёт сейчас · осталось ${endMinutes - minutes} мин`));
    content.append(header);
    content.append(text('h3', '', lesson.title));
    const meta = text('div', 'meta', '');
    if (lesson.kind || detail.teacher) meta.append(text('span', 'meta-item', [lesson.kind, detail.teacher].filter(Boolean).join(' · ')));
    if (meta.childElementCount) content.append(meta);
    if (lesson.note) {
      if (detail.extracted || lesson.note.length > 110 || /Второй язык/i.test(lesson.note)) {
        const details = document.createElement('details'); details.className = 'note-details';
        details.append(text('summary', '', /Второй язык/i.test(lesson.note) ? 'Список преподавателей и аудиторий' : 'Примечание к занятию'));
        const formatted = /Второй язык/i.test(lesson.note) ? renderLanguageList(lesson.note) : null;
        details.append(formatted || text('p', 'note', lesson.note)); content.append(details);
      } else content.append(text('p', 'note', lesson.note));
    }
    const footer = text('div', 'lesson-footer', '');
    if (detail.room) footer.append(text('span', 'room-chip', `ауд. ${detail.room}`));
    if (!lesson.englishChoice && canEdit(lesson.group_id)) { const edit = text('button', 'edit', 'Изменить'); edit.setAttribute('aria-label', `Изменить ${lesson.title}`); edit.onclick = () => openEditor(lesson); footer.append(edit); }
    if (footer.childElementCount) content.append(footer);
    card.append(time, content);
    if (active && endMinutes > startMinutes) {
      const progress = text('div', 'lesson-progress', '');
      const bar = text('span', '', '');
      bar.style.width = `${Math.min(100, Math.max(0, (minutes - startMinutes) / (endMinutes - startMinutes) * 100))}%`;
      progress.append(bar); card.append(progress);
    }
    container.append(card);
    const next = list[index + 1];
    if (next) {
      const gap = Math.round((new Date(`${next.day}T${next.starts}:00`) - new Date(`${lesson.day}T${lesson.ends}:00`)) / 60000);
      if (gap > 0) {
        const breakLabel = gap >= 60 ? `окно · ${Math.floor(gap / 60)} ч${gap % 60 ? ` ${gap % 60} мин` : ''}` : `перемена · ${gap} мин`;
        container.append(text('div', 'lesson-break', breakLabel));
      }
    }
  });
}
function renderEnglishOptions() {
  const section = $('#english-options');
  if (!section) return;
  const isWednesday = parseDate(state.selected).getDay() === 3;
  section.classList.toggle('hidden', !isWednesday);
  if (!isWednesday) return;
  for (const slot of Object.keys(WEDNESDAY_ENGLISH)) {
    const select = $(`#english-${slot.replace(':', '')}`);
    if (!select) continue;
    select.replaceChildren(new Option('Не выбрано', ''));
    WEDNESDAY_ENGLISH[slot].forEach(([teacher, room, note]) => {
      const label = `${teacher}${note ? ` (${note})` : ''}, ауд. ${room}`;
      select.add(new Option(label, `${teacher}|${room}`));
    });
    select.value = state.english[slot];
  }
}
function renderSearch() {
  const input = $('#schedule-search'), results = $('#search-results');
  const query = input.value.trim().toLocaleLowerCase('ru');
  results.replaceChildren();
  if (!query) return;
  if (state.loading || state.loadError) { results.append(text('p', '', state.loading ? 'Загружаем расписание…' : 'Поиск недоступен: расписание не загружено.')); return; }
  const matches = state.lessons.filter(lesson => [lesson.title, lesson.teacher, lesson.room, lesson.kind, lesson.note].some(value => String(value || '').toLocaleLowerCase('ru').includes(query)));
  if (!matches.length) { results.append(text('p', '', 'На этой неделе совпадений нет.')); return; }
  matches.forEach(lesson => {
    const date = parseDate(lesson.day);
    const button = text('button', 'search-result', `${date.getDate()} ${MONTHS[date.getMonth()]} · ${lesson.starts} · ${lesson.title}${lesson.room ? ` · ауд. ${lesson.room}` : ''}`);
    button.type = 'button';
    button.onclick = () => { state.selected = lesson.day; input.value = ''; render(); $('#schedule').scrollIntoView({ behavior: 'smooth' }); };
    results.append(button);
  });
}
function render() { renderWeek(); renderEnglishOptions(); renderLessons(); renderSearch(); }
$('#schedule-search').addEventListener('input', renderSearch);
function isWednesdayEnglish(lesson) {
  return parseDate(lesson.day).getDay() === 3 && ['14:45', '16:30'].includes(lesson.starts)
    && /английский/i.test(lesson.note || '') && /второй\s+язык/i.test(lesson.note || '');
}
function isInterfaculty(lesson) {
  if (/межфакультетск/i.test(`${lesson.title || ''} ${lesson.note || ''}`)) return true;
  const wednesday = parseDate(lesson.day).getDay() === 3;
  return wednesday && ['16:30', '18:00'].includes(lesson.starts)
    && /хорева\s+л\.\s*г\.?\s+727а/i.test(lesson.note || '');
}
function isRemovedFridayOrg(lesson) {
  return parseDate(lesson.day).getDay() === 5 && lesson.starts === '16:30'
    && /основы российской государственности/i.test(lesson.title || '');
}
function lessonKey(lesson) {
  return [lesson.day, lesson.starts, lesson.ends, lesson.title, lesson.kind, lesson.teacher, lesson.room, lesson.note].join('|');
}
async function load() {
  if (!state.group) return;
  const version = ++loadVersion;
  const allGroups = state.me.groups.filter(g => GROUP_DETAILS[g.name]);
  const selectedEnglish = Object.entries(state.english).filter(([, value]) => value);
  const sourceGroups = [...state.selectedSourceGroups];
  const week = state.week;
  const queryGroups = selectedEnglish.length ? allGroups : sourceGroups;
  const groupIds = [...new Set(queryGroups.map(g => Number(g.id)))].sort((a, b) => a - b);
  if (!groupIds.length) { state.lessons = []; state.loading = false; render(); return; }
  const sourceIds = sourceGroups.map(g => Number(g.id)).sort((a, b) => a - b);
  const cacheKey = `${week}|${sourceIds.join(',')}|${groupIds.join(',')}|${selectedEnglish.map(([slot, value]) => `${slot}:${value}`).join(';')}`;
  const cached = readScheduleCache(cacheKey);
  state.loadError = '';
  if (cached) { state.lessons = cached; state.loading = false; render(); }
  else { state.loading = true; render(); }
  try {
    const result = await request(`/api/lessons?groups=${groupIds.join(',')}&start=${week}`);
    if (version !== loadVersion) return;
    const unique = new Map();
    const allLessons = (result.lessons || []).map(lesson => ({ ...lesson, starts: String(lesson.starts).slice(0, 5), ends: String(lesson.ends).slice(0, 5) }));
    const selectedIds = new Set(sourceIds);
    for (const lesson of allLessons) {
      if (!selectedIds.has(Number(lesson.group_id)) && !isWednesdayEnglish(lesson)) continue;
      if (isInterfaculty(lesson) || isWednesdayEnglish(lesson) || isRemovedFridayOrg(lesson)) continue;
      const key = lessonKey(lesson);
      if (!unique.has(key)) unique.set(key, lesson);
    }
    for (const [slot, choice] of selectedEnglish) {
      const [teacher, room] = choice.split('|');
      const match = allLessons.find(lesson => isWednesdayEnglish(lesson) && lesson.starts === slot
        && (lesson.note || '').includes(teacher) && (lesson.note || '').includes(room));
      if (!match) continue;
      const englishLesson = { ...match, title: 'Английский язык', kind: '', teacher, room, note: '', englishChoice: true };
      unique.set(`english|${lessonKey(englishLesson)}|${teacher}|${room}`, englishLesson);
    }
    state.lessons = [...unique.values()].sort((a,b) => a.day.localeCompare(b.day) || a.starts.localeCompare(b.starts));
    writeScheduleCache(cacheKey, state.lessons);
  } catch (error) { if (version === loadVersion) { if (!cached) { state.lessons = []; state.loadError = error.message; } else toast('Показана сохранённая версия: не удалось обновить расписание'); } }
  finally { if (version === loadVersion) { state.loading = false; render(); } }
}

function openEditor(lesson = null) {
  const form = $('#lesson-form'); form.reset(); $('#form-error').classList.add('hidden');
  form.elements.id.value = lesson?.id || '';
  form.elements.day.value = lesson?.day || state.selected;
  form.elements.starts.value = lesson?.starts || '09:00';
  form.elements.ends.value = lesson?.ends || '10:30';
  for (const key of ['title', 'kind', 'room', 'teacher', 'note']) form.elements[key].value = lesson?.[key] || '';
  $('#modal-title').textContent = lesson ? 'Изменить пару' : 'Новая пара';
  $('#remove').classList.toggle('hidden', !lesson);
  $('#editor').showModal();
}
function formPayload(form) {
  const values = Object.fromEntries(new FormData(form));
  delete values.id;
  const group = state.selectedSourceGroups.find(g => canEdit(g.id));
  return { ...values, group_id: group?.id };
}
$('#lesson-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget, id = form.elements.id.value;
  const button = form.querySelector('.save'); button.disabled = true;
  try {
    await request(id ? `/api/lessons/${id}` : '/api/lessons', { method: id ? 'PUT' : 'POST', body: JSON.stringify(formPayload(form)) });
    $('#editor').close();
    const selected = form.elements.day.value;
    if (monday(parseDate(selected)) !== state.week) state.week = monday(parseDate(selected));
    state.selected = selected;
    await load(); toast('Расписание обновлено');
  } catch (error) { $('#form-error').textContent = error.message; $('#form-error').classList.remove('hidden'); }
  finally { button.disabled = false; }
};
$('#remove').onclick = async () => {
  const id = $('#lesson-form').elements.id.value;
  if (!confirm('Удалить эту пару из расписания?')) return;
  try { await request(`/api/lessons/${id}`, { method: 'DELETE' }); $('#editor').close(); await load(); toast('Пара удалена'); }
  catch (error) { toast(error.message); }
};
$('#close').onclick = () => $('#editor').close();
$('#add').onclick = () => openEditor();
$('#prev').onclick = () => { state.week = offsetDate(state.week, -7); state.selected = state.week; state.lessons = []; load(); };
$('#next').onclick = () => { state.week = offsetDate(state.week, 7); state.selected = state.week; state.lessons = []; load(); };
$('#today').onclick = () => { state.selected = localDate(new Date()); state.week = monday(new Date()); state.lessons = []; load(); };
let swipeStart = null;
$('#lessons').addEventListener('touchstart', event => {
  if (event.touches.length !== 1 || event.target.closest('button, a, details, input, select, textarea')) return;
  swipeStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
}, { passive: true });
$('#lessons').addEventListener('touchend', event => {
  if (!swipeStart || !event.changedTouches.length) return;
  const dx = event.changedTouches[0].clientX - swipeStart.x;
  const dy = event.changedTouches[0].clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const day = offsetDate(state.selected, dx < 0 ? 1 : -1);
  const week = monday(parseDate(day));
  state.selected = day;
  if (week !== state.week) { state.week = week; state.lessons = []; load(); }
  else render();
}, { passive: true });
$('#group').onchange = event => { state.group = event.target.value; state.language = null; state.lessons = []; savePreference('schedule-seminar', state.group); renderLanguages(); load(); renderAdmins(); };
$('#language').onchange = event => { state.language = event.target.value; savePreference('schedule-language', state.language); state.lessons = []; updateSourceGroups(); load(); renderAdmins(); };
for (const slot of Object.keys(WEDNESDAY_ENGLISH)) {
  const select = $(`#english-${slot.replace(':', '')}`);
  select.onchange = event => {
    state.english[slot] = event.target.value;
    savePreference(`schedule-wednesday-english-${slot.replace(':', '')}`, event.target.value);
    state.lessons = [];
    load();
  };
}
function updateSourceGroups() { const members = state.me.groups.filter(g => GROUP_DETAILS[g.name]?.[1] === state.group && (!state.language || GROUP_DETAILS[g.name]?.[0] === state.language)); state.selectedSourceGroups = members; }
function renderLanguages() { const label = $('#language-field'), select = $('#language'); const langs = [...new Set(state.me.groups.filter(g => GROUP_DETAILS[g.name]?.[1] === state.group).map(g => GROUP_DETAILS[g.name]?.[0]).filter(Boolean))]; label.classList.toggle('hidden', langs.length < 2); select.replaceChildren(); langs.forEach(lang => select.add(new Option(lang[0].toUpperCase()+lang.slice(1),lang))); state.language = langs.includes(state.language) ? state.language : langs[0] || null; select.value = state.language || ''; updateSourceGroups(); }

async function renderAdmins() {
  if (!state.me?.owner) return;
  try {
    const result = await request('/api/admins');
    const container = $('#admin-list'); container.replaceChildren();
    const groupIds = state.selectedSourceGroups.map(g => g.id);
    for (const entry of result.admins.filter(a => groupIds.includes(a.group_id))) {
      const row = text('div', 'admin-row', `Telegram ID: ${entry.user_id}`);
      const remove = text('button', '', 'Снять права');
      remove.onclick = async () => {
        if (!confirm(`Снять права старосты у ${entry.user_id}?`)) return;
        try { await Promise.all(groupIds.map(id => request(`/api/admins/${entry.user_id}/${id}`, { method: 'DELETE' }))); await renderAdmins(); }
        catch (error) { toast(error.message); }
      };
      row.append(remove); container.append(row);
    }
  } catch (error) { toast(error.message); }
}
$('#group-form').onsubmit = async event => {
  event.preventDefault();
  try { await request('/api/groups', { method: 'POST', body: JSON.stringify({ name: event.target.elements.name.value }) }); event.target.reset(); await initialize(); toast('Группа добавлена'); }
  catch (error) { toast(error.message); }
};
$('#admin-form').onsubmit = async event => {
  event.preventDefault();
  try { await Promise.all(state.selectedSourceGroups.map(g => request('/api/admins', { method: 'POST', body: JSON.stringify({ user_id: event.target.elements.user_id.value, group_id: g.id }) }))); event.target.reset(); await renderAdmins(); toast('Староста назначен'); }
  catch (error) { toast(error.message); }
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me) load(); });
setInterval(() => { if (!document.hidden && state.me) load(); }, 60000);

async function initialize() {
  try {
    state.me = await request('/api/me');
    const select = $('#group');
    const seminars = [...new Set(state.me.groups.map(g => GROUP_DETAILS[g.name]?.[1]).filter(Boolean))].sort((a,b) => Number(a)-Number(b));
    select.replaceChildren();
    seminars.forEach(sem => select.add(new Option(`Семинарская группа ${sem}`, sem)));
    const saved = readPreference('schedule-seminar');
    state.group = seminars.includes(saved) ? saved : seminars[0] || null;
    select.value = state.group || '';
    $('#language').value = '';
    renderLanguages();
    $('#group').onchange = event => { state.group = event.target.value; state.language = null; state.lessons = []; savePreference('schedule-seminar', state.group); renderLanguages(); load(); renderAdmins(); };
    $('#owner-panel').classList.toggle('hidden', !state.me.owner);
    $('#profile').textContent = `Мой Telegram ID: ${state.me.id}`;
    if (state.me.owner) await renderAdmins();
    if (state.group) await load(); else render();
  } catch (error) {
    $('#lessons').replaceChildren(text('div', 'empty', error.message));
    $('#profile').textContent = 'Откройте через Telegram';
  }
}
initialize();
