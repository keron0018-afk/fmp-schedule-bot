#!/usr/bin/env python3
"""Small Telegram Mini App backend: SQLite, signed Telegram auth, group-scoped edits."""
import hashlib
import hmac
import json
import os
import re
import sqlite3
import time
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get("SCHEDULE_DB", ROOT / "schedule.sqlite3"))
TOKEN = os.environ.get("BOT_TOKEN", "")
OWNER = os.environ.get("OWNER_TELEGRAM_ID", "")
DEV = os.environ.get("DEV_MODE") == "1"
HOST = "127.0.0.1" if DEV else os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))

def connect():
    db = sqlite3.connect(DB)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize():
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS groups (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS admins (
          user_id INTEGER NOT NULL, group_id INTEGER NOT NULL REFERENCES groups(id),
          PRIMARY KEY (user_id, group_id)
        );
        CREATE TABLE IF NOT EXISTS lessons (
          id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id),
          day TEXT NOT NULL, starts TEXT NOT NULL, ends TEXT NOT NULL,
          title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', teacher TEXT NOT NULL DEFAULT '',
          room TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS lessons_group_day ON lessons(group_id, day);
        """)
        # Initial group names are configured once. Additional groups can be added by the owner.
        for name in os.environ.get("GROUPS", "").split(","):
            name = name.strip()
            if name:
                db.execute("INSERT OR IGNORE INTO groups(name) VALUES (?)", (name,))
        for entry in filter(None, os.environ.get("BOOTSTRAP_ADMINS", "").split(",")):
            try:
                user_id, group_name = entry.strip().split(":", 1)
                group = db.execute("SELECT id FROM groups WHERE name=?", (group_name.strip(),)).fetchone()
                if group:
                    db.execute("INSERT OR IGNORE INTO admins VALUES (?,?)", (int(user_id), group["id"]))
            except ValueError:
                raise SystemExit("BOOTSTRAP_ADMINS format: telegram_id:group_name,...")


def verified_user(raw):
    if not raw or len(raw) > 8192:
        return None
    data = parse_qs(raw, keep_blank_values=True, strict_parsing=True)
    if any(len(v) != 1 for v in data.values()) or "hash" not in data:
        return None
    signature = data.pop("hash")[0]
    check = "\n".join(f"{k}={data[k][0]}" for k in sorted(data))
    secret = hmac.new(b"WebAppData", TOKEN.encode(), hashlib.sha256).digest()
    digest = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(digest, signature):
        return None
    try:
        if abs(time.time() - int(data["auth_date"][0])) > 86400:
            return None
        user = json.loads(data["user"][0])
        return int(user["id"])
    except (KeyError, ValueError, TypeError, json.JSONDecodeError):
        return None


def clean_lesson(body):
    required = ("day", "starts", "ends", "title")
    if any(not isinstance(body.get(k), str) for k in required):
        raise ValueError("Укажите дату, время начала и конца, название пары")
    day, starts, ends = (body[k].strip() for k in ("day", "starts", "ends"))
    if date.fromisoformat(day).isoformat() != day or not re.fullmatch(r"\d{2}:\d{2}", starts) or not re.fullmatch(r"\d{2}:\d{2}", ends):
        raise ValueError("Неверная дата или время")
    if not ("00:00" <= starts < ends <= "23:59") or int(starts[3:]) > 59 or int(ends[3:]) > 59:
        raise ValueError("Проверьте время занятия")
    values = [day, starts, ends]
    for key, limit in (("title", 120), ("kind", 40), ("teacher", 120), ("room", 60), ("note", 500)):
        value = body.get(key, "")
        if not isinstance(value, str) or len(value.strip()) > limit:
            raise ValueError(f"Недопустимое поле: {key}")
        if key == "title" and not value.strip():
            raise ValueError("Укажите название пары")
        values.append(value.strip())
    return values


class Handler(BaseHTTPRequestHandler):
    def respond(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def user(self):
        if DEV and self.client_address[0] in ("127.0.0.1", "::1"):
            return 1
        return verified_user(self.headers.get("X-Telegram-Init-Data", ""))

    def owner(self, user):
        return bool(OWNER and str(user) == OWNER) or (DEV and user == 1)

    def can_edit(self, db, user, group_id):
        return self.owner(user) or bool(db.execute(
            "SELECT 1 FROM admins WHERE user_id=? AND group_id=?", (user, group_id)).fetchone())

    def body(self):
        size = int(self.headers.get("Content-Length", "0"))
        if size > 16384 or size < 1:
            raise ValueError("Размер запроса недопустим")
        obj = json.loads(self.rfile.read(size))
        if not isinstance(obj, dict):
            raise ValueError("Ожидается объект JSON")
        return obj

    def do_GET(self):
        path = urlparse(self.path)
        if not path.path.startswith("/api/"):
            if path.path == "/":
                filename, mime = "index.html", "text/html; charset=utf-8"
            elif path.path in ("/app.js", "/style.css"):
                filename, mime = path.path[1:], "text/javascript" if path.path.endswith(".js") else "text/css"
            else:
                self.send_error(404)
                return
            content = (ROOT / filename).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
            return
        user = self.user()
        if user is None:
            return self.respond(401, {"error": "Откройте приложение через Telegram"})
        with connect() as db:
            if path.path == "/api/me":
                groups = [dict(row) for row in db.execute("SELECT * FROM groups ORDER BY name")]
                admins = [r[0] for r in db.execute("SELECT group_id FROM admins WHERE user_id=?", (user,))]
                return self.respond(200, {"id": user, "groups": groups, "adminGroups": admins, "owner": self.owner(user)})
            if path.path == "/api/lessons":
                q = parse_qs(path.query)
                try:
                    group_id = int(q["group"][0])
                    start = date.fromisoformat(q["start"][0])
                    if start.weekday() != 0:
                        raise ValueError()
                except (KeyError, IndexError, ValueError):
                    return self.respond(400, {"error": "Неверная группа или неделя"})
                end = start + timedelta(days=7)
                rows = db.execute("SELECT * FROM lessons WHERE group_id=? AND day>=? AND day<? ORDER BY day, starts, id", (group_id, start.isoformat(), end.isoformat()))
                return self.respond(200, {"lessons": [dict(row) for row in rows]})
            if path.path == "/api/admins" and self.owner(user):
                rows = db.execute("SELECT user_id, group_id FROM admins ORDER BY group_id, user_id")
                return self.respond(200, {"admins": [dict(row) for row in rows]})
        self.respond(404, {"error": "Не найдено"})

    def do_POST(self):
        self.mutate("POST")

    def do_PUT(self):
        self.mutate("PUT")

    def do_DELETE(self):
        self.mutate("DELETE")

    def mutate(self, method):
        user = self.user()
        if user is None:
            return self.respond(401, {"error": "Нет доступа"})
        path = urlparse(self.path).path
        try:
            body = self.body() if method != "DELETE" else {}
            with connect() as db:
                if path == "/api/groups" and method == "POST" and self.owner(user):
                    name = body.get("name", "")
                    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
                        raise ValueError("Укажите название группы")
                    db.execute("INSERT INTO groups(name) VALUES (?)", (name.strip(),))
                    return self.respond(201, {"ok": True})
                if path == "/api/admins" and method == "POST" and self.owner(user):
                    group_id, admin_id = int(body["group_id"]), int(body["user_id"])
                    if admin_id <= 0 or not db.execute("SELECT 1 FROM groups WHERE id=?", (group_id,)).fetchone():
                        raise ValueError("Проверьте ID пользователя и группу")
                    db.execute("INSERT OR IGNORE INTO admins VALUES (?,?)", (admin_id, group_id))
                    return self.respond(200, {"ok": True})
                match = re.fullmatch(r"/api/admins/(\d+)/(\d+)", path)
                if match and method == "DELETE" and self.owner(user):
                    db.execute("DELETE FROM admins WHERE user_id=? AND group_id=?", (int(match[1]), int(match[2])))
                    return self.respond(200, {"ok": True})
                match = re.fullmatch(r"/api/lessons(?:/(\d+))?", path)
                if match:
                    if method == "POST" and not match[1]:
                        group_id = int(body["group_id"])
                    elif match[1] and method in ("PUT", "DELETE"):
                        row = db.execute("SELECT group_id FROM lessons WHERE id=?", (int(match[1]),)).fetchone()
                        if not row:
                            return self.respond(404, {"error": "Пара не найдена"})
                        group_id = row["group_id"]
                    else:
                        return self.respond(404, {"error": "Не найдено"})
                    if not self.can_edit(db, user, group_id):
                        return self.respond(403, {"error": "Редактировать может только староста этой группы"})
                    if method == "DELETE":
                        db.execute("DELETE FROM lessons WHERE id=?", (int(match[1]),))
                    else:
                        values = clean_lesson(body)
                        if method == "POST":
                            db.execute("INSERT INTO lessons(group_id,day,starts,ends,title,kind,teacher,room,note) VALUES (?,?,?,?,?,?,?,?,?)", (group_id, *values))
                        else:
                            db.execute("UPDATE lessons SET day=?,starts=?,ends=?,title=?,kind=?,teacher=?,room=?,note=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (*values, int(match[1])))
                    return self.respond(200, {"ok": True})
        except (ValueError, KeyError, TypeError, json.JSONDecodeError, sqlite3.IntegrityError) as exc:
            return self.respond(400, {"error": str(exc)})
        self.respond(404, {"error": "Не найдено"})


if __name__ == "__main__":
    if DEV and os.environ.get("HOST", "127.0.0.1") not in ("127.0.0.1", "localhost"):
        raise SystemExit("DEV_MODE must only bind to localhost")
    if not DEV and not TOKEN:
        raise SystemExit("Set BOT_TOKEN, or run local preview with DEV_MODE=1")
    initialize()
    print(f"Serving on http://{HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
