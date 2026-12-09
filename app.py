"""Vercel Flask API backed by Supabase PostgREST (server-side secret only)."""
import hashlib
import hmac
import json
import os
import re
import time
from datetime import date, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from flask import Flask, jsonify, request, send_from_directory

from server import clean_lesson, verified_user

ROOT = Path(__file__).parent
app = Flask(__name__)
URL = os.environ.get('SUPABASE_URL', '').rstrip('/')
KEY = os.environ.get('SUPABASE_SECRET_KEY', '')
OWNER = os.environ.get('OWNER_TELEGRAM_ID', '')
BOT_TOKEN = os.environ.get('BOT_TOKEN', '')
WEBHOOK_SECRET = os.environ.get('WEBHOOK_SECRET', '')
APP_URL = os.environ.get('WEB_APP_URL', '')


def store(table, method='GET', query='', payload=None, prefer=None):
    if not URL or not KEY:
        raise RuntimeError('База данных не настроена')
    endpoint = f'{URL}/rest/v1/{table}{query}'
    body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
    headers = {'apikey': KEY, 'Content-Type': 'application/json'}
    if prefer:
        headers['Prefer'] = prefer
    req = Request(endpoint, data=body, method=method, headers=headers)
    try:
        with urlopen(req, timeout=12) as response:
            raw = response.read()
            return json.loads(raw) if raw else []
    except HTTPError as exc:
        # Avoid printing credential-bearing request URLs or database details to clients.
        if exc.code == 409:
            raise ValueError('Такая запись уже есть')
        raise RuntimeError(f'Ошибка базы данных ({exc.code})')
    except URLError:
        raise RuntimeError('База данных временно недоступна')


def eq(field, value):
    return f'{field}=eq.{quote(str(value), safe="")}'


def current_user():
    return verified_user(request.headers.get('X-Telegram-Init-Data', ''))


def is_owner(user):
    return bool(OWNER and str(user) == OWNER)


def is_admin(user, group_id):
    if is_owner(user):
        return True
    return bool(store('admins', query=f'?select=user_id&{eq("user_id",user)}&{eq("group_id",group_id)}&limit=1'))


def api_error(exc):
    if isinstance(exc, (ValueError, KeyError, TypeError)):
        return jsonify(error=str(exc)), 400
    return jsonify(error=str(exc)), 503


@app.route('/')
def home():
    return send_from_directory(ROOT, 'index.html')


@app.route('/app.js')
@app.route('/style.css')
def assets():
    return send_from_directory(ROOT, request.path.lstrip('/'))


@app.route('/api/me')
def me():
    user = current_user()
    if user is None:
        return jsonify(error='Откройте приложение через Telegram'), 401
    try:
        groups = store('groups', query='?select=id,name&order=name.asc')
        admins = store('admins', query=f'?select=group_id&{eq("user_id",user)}')
        return jsonify(id=user, groups=groups, adminGroups=[a['group_id'] for a in admins], owner=is_owner(user))
    except Exception as exc:
        return api_error(exc)


@app.route('/api/lessons', methods=['GET', 'POST'])
def lessons():
    user = current_user()
    if user is None:
        return jsonify(error='Нет доступа'), 401
    try:
        if request.method == 'GET':
            raw_groups = request.args.get('groups')
            if raw_groups:
                group_ids = sorted({int(value) for value in raw_groups.split(',') if value})
                if not group_ids or len(group_ids) > 30 or any(group_id < 1 for group_id in group_ids):
                    raise ValueError('Неверный список групп')
                group_filter = f'group_id=in.({",".join(str(group_id) for group_id in group_ids)})'
            else:
                group_id = int(request.args['group'])
                group_filter = eq('group_id', group_id)
            start = date.fromisoformat(request.args['start'])
            if start.weekday() != 0:
                raise ValueError('Неверная неделя')
            end = start + timedelta(days=7)
            q = f'?select=*&{group_filter}&day=gte.{start}&day=lt.{end}&order=day.asc,starts.asc,id.asc'
            return jsonify(lessons=store('lessons', query=q))
        body = request.get_json(force=True)
        group_id = int(body['group_id'])
        if not is_admin(user, group_id):
            return jsonify(error='Редактировать может только староста этой группы'), 403
        values = clean_lesson(body)
        data = dict(zip(('day','starts','ends','title','kind','teacher','room','note'), values))
        data['group_id'] = group_id
        store('lessons', 'POST', payload=data)
        return jsonify(ok=True)
    except Exception as exc:
        return api_error(exc)


@app.route('/api/lessons/<int:lesson_id>', methods=['PUT', 'DELETE'])
def lesson(lesson_id):
    user = current_user()
    if user is None:
        return jsonify(error='Нет доступа'), 401
    try:
        rows = store('lessons', query=f'?select=id,group_id&{eq("id",lesson_id)}&limit=1')
        if not rows:
            return jsonify(error='Пара не найдена'), 404
        group_id = rows[0]['group_id']
        if not is_admin(user, group_id):
            return jsonify(error='Редактировать может только староста этой группы'), 403
        if request.method == 'DELETE':
            store('lessons', 'DELETE', query=f'?{eq("id",lesson_id)}')
        else:
            values = clean_lesson(request.get_json(force=True))
            data = dict(zip(('day','starts','ends','title','kind','teacher','room','note'), values))
            store('lessons', 'PATCH', query=f'?{eq("id",lesson_id)}', payload=data)
        return jsonify(ok=True)
    except Exception as exc:
        return api_error(exc)


@app.route('/api/groups', methods=['POST'])
def groups():
    user = current_user()
    if not is_owner(user):
        return jsonify(error='Нет доступа'), 403
    try:
        name = request.get_json(force=True)['name']
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
            raise ValueError('Укажите название группы')
        store('groups', 'POST', payload={'name': name.strip()})
        return jsonify(ok=True)
    except Exception as exc:
        return api_error(exc)


@app.route('/api/admins', methods=['GET', 'POST'])
def admins():
    user = current_user()
    if not is_owner(user):
        return jsonify(error='Нет доступа'), 403
    try:
        if request.method == 'GET':
            return jsonify(admins=store('admins', query='?select=user_id,group_id&order=group_id.asc,user_id.asc'))
        body = request.get_json(force=True)
        group_id, admin_id = int(body['group_id']), int(body['user_id'])
        if admin_id <= 0 or not store('groups', query=f'?select=id&{eq("id",group_id)}&limit=1'):
            raise ValueError('Проверьте ID пользователя и группу')
        store('admins', 'POST', payload={'user_id': admin_id, 'group_id': group_id}, prefer='resolution=ignore-duplicates')
        return jsonify(ok=True)
    except Exception as exc:
        return api_error(exc)


@app.route('/api/admins/<int:admin_id>/<int:group_id>', methods=['DELETE'])
def remove_admin(admin_id, group_id):
    user = current_user()
    if not is_owner(user):
        return jsonify(error='Нет доступа'), 403
    try:
        store('admins', 'DELETE', query=f'?{eq("user_id",admin_id)}&{eq("group_id",group_id)}')
        return jsonify(ok=True)
    except Exception as exc:
        return api_error(exc)


def telegram(method, payload):
    data = json.dumps(payload, ensure_ascii=False).encode()
    req = Request(f'https://api.telegram.org/bot{BOT_TOKEN}/{method}', data=data,
                  headers={'Content-Type': 'application/json'})
    with urlopen(req, timeout=10) as response:
        return json.load(response)


@app.route('/telegram/webhook', methods=['POST'])
def webhook():
    if not WEBHOOK_SECRET or not BOT_TOKEN or not hmac.compare_digest(
            request.headers.get('X-Telegram-Bot-Api-Secret-Token', ''), WEBHOOK_SECRET):
        return jsonify(error='Нет доступа'), 403
    update = request.get_json(silent=True) or {}
    message = update.get('message') or {}
    chat, sender = message.get('chat') or {}, message.get('from') or {}
    if chat.get('type') == 'private':
        words = (message.get('text') or '').split()
        command = words[0].split('@')[0] if words else ''
        if command == '/id':
            telegram('sendMessage', {'chat_id': chat['id'], 'text': f"Твой Telegram ID: {sender['id']}"})
        elif command == '/start' and APP_URL.startswith('https://'):
            telegram('sendMessage', {'chat_id': chat['id'],
                      'text': 'Расписание первого курса ФМП МГУ. Выбери группу и смотри занятия на неделю.',
                      'reply_markup': {'inline_keyboard': [[{'text': 'Открыть расписание', 'web_app': {'url': APP_URL}}]]}})
    return jsonify(ok=True)
