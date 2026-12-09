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
const state = { week: monday(new Date()), selected: localDate(new Date()), group: null, language: null, me: null, lessons: [], selectedSourceGroups: [] };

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

function renderLessons() {
  const date = parseDate(state.selected), list = state.lessons.filter(l => l.day === state.selected);
  $('#day-subtitle').textContent = `${WEEKDAYS[(date.getDay() + 6) % 7]} · ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  $('#day-title').textContent = state.selected === localDate(new Date()) ? 'Сегодня' : 'Занятия';
  const n = list.length;
  $('#count').textContent = `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'пара' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'пары' : 'пар'}`;
  $('#add').classList.toggle('hidden', !canEdit());
  const container = $('#lessons'); container.replaceChildren();
  if (!n) {
    const empty = text('div', 'empty', '');
    empty.append(text('div', 'empty-icon', '✳'), text('strong', '', 'На этот день пар нет'), text('p', '', canEdit() ? 'Добавьте первую пару кнопкой внизу экрана.' : 'Если расписание ещё не заполнено, староста добавит занятия здесь.'));
    container.append(empty); return;
  }
  list.forEach(lesson => {
    const card = text('article', 'lesson', '');
    const time = text('div', 'lesson-time', lesson.starts);
    time.append(text('small', '', `до ${lesson.ends}`));
    const content = text('div', 'lesson-content', '');
    const header = text('div', 'lesson-top', '');
    header.append(text('h3', '', lesson.title));
    if (lesson.kind) header.append(text('span', 'kind', lesson.kind.toUpperCase()));
    content.append(header);
    const meta = text('div', 'meta', '');
    if (lesson.teacher) meta.append(text('span', '', `◌  ${lesson.teacher}`));
    if (lesson.room) meta.append(text('span', '', `▣  ${lesson.room}`));
    content.append(meta);
    if (lesson.note) {
      if (lesson.note.length > 110 || /Второй язык/i.test(lesson.note)) {
        const details = document.createElement('details'); details.className = 'note-details';
        details.append(text('summary', '', /Второй язык/i.test(lesson.note) ? 'Список преподавателей и аудиторий' : 'Примечание к занятию'));
        details.append(text('p', 'note', lesson.note)); content.append(details);
      } else content.append(text('p', 'note', lesson.note));
    }
    card.append(time, content);
    if (canEdit(lesson.group_id)) { const edit = text('button', 'edit', '✎'); edit.setAttribute('aria-label', `Изменить ${lesson.title}`); edit.onclick = () => openEditor(lesson); card.append(edit); }
    container.append(card);
  });
}
function render() { renderWeek(); renderLessons(); }
async function load() {
  if (!state.group) return;
  try {
    const results = await Promise.all(state.selectedSourceGroups.map(g => request(`/api/lessons?group=${g.id}&start=${state.week}`)));
    const unique = new Map();
    for (const lesson of results.flatMap(r => r.lessons)) {
      const key = [lesson.day, lesson.starts, lesson.ends, lesson.title, lesson.kind, lesson.note].join('|');
      if (!unique.has(key)) unique.set(key, lesson);
    }
    state.lessons = [...unique.values()].sort((a,b) => a.day.localeCompare(b.day) || a.starts.localeCompare(b.starts)); render();
  } catch (error) { toast(error.message); }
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
  return { ...values, group_id: state.selectedSourceGroups[0]?.id };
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
$('#prev').onclick = () => { state.week = offsetDate(state.week, -7); state.selected = state.week; load(); };
$('#next').onclick = () => { state.week = offsetDate(state.week, 7); state.selected = state.week; load(); };
$('#today').onclick = () => { state.selected = localDate(new Date()); state.week = monday(new Date()); load(); };
$('#group').onchange = event => { state.group = event.target.value; state.language = null; renderLanguages(); load(); renderAdmins(); };
$('#language').onchange = event => { state.language = event.target.value; updateSourceGroups(); load(); renderAdmins(); };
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
    const saved = localStorage.getItem('schedule-seminar');
    state.group = seminars.includes(saved) ? saved : seminars[0] || null;
    select.value = state.group || '';
    $('#language').value = '';
    renderLanguages();
    $('#group').onchange = event => { state.group = event.target.value; state.language = null; localStorage.setItem('schedule-seminar', state.group); renderLanguages(); load(); renderAdmins(); };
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
