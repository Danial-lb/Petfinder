#!/usr/bin/env python3
"""PetFinder: shared notices and owner-authorized updates. Python 3.10+."""
import argparse
import base64
import binascii
import collections
import contextlib
import datetime as dt
import hashlib
import hmac
import json
import logging
import math
import mimetypes
import os
import re
import secrets
import shutil
import sqlite3
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
MAX_PHOTO = 2 * 1024 * 1024
MAX_BODY = MAX_PHOTO * 4 // 3 + 64 * 1024
TEXT_LIMITS = {"name": 100, "district": 160, "description": 3000, "species": 60,
               "color": 60, "size": 60, "mark": 600, "contact": 220}
INPUTS = set(TEXT_LIMITS) | {"status", "date", "contactPublic", "resolved", "photo", "photoHistogram"}
COLUMNS = "id, info, photo_hash, created_at, updated_at"
ID = r"[a-f0-9]{24}"
SCAN_MARKER = re.compile(rb"\xff[^\xff\x00\xd0-\xd7]")


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def verify_photo(value):
    prefix = "data:image/jpeg;base64,"
    if not isinstance(value, str) or not value.startswith(prefix):
        raise Problem(422, "Поддерживаются фотографии в формате JPEG.")
    try:
        data = base64.b64decode(value[len(prefix):], validate=True)
    except (binascii.Error, ValueError):
        raise Problem(422, "Не удалось прочитать фотографию.") from None
    if len(data) > MAX_PHOTO:
        raise Problem(413, "Фотография должна быть меньше 2 МБ.")
    if not data.startswith(b"\xff\xd8"):
        raise Problem(422, "Фотография не является файлом JPEG.")

    # Check segment boundaries, dimensions and scan data. Remove EXIF, comments
    # and other metadata before storing or exposing the image.
    clean = bytearray(data[:2])
    pos = 2
    shape = saw_scan = False
    while pos < len(data) and data[pos] == 255:
        start = pos
        while pos < len(data) and data[pos] == 255:
            pos += 1
        if pos == len(data):
            break
        kind = data[pos]
        pos += 1
        if kind == 0xD9:
            if shape and saw_scan and pos == len(data):
                return bytes(clean) + b"\xff\xd9"
            break
        if kind in (0, 1, 0xD8) or 0xD0 <= kind <= 0xD7 or pos + 2 > len(data):
            break
        width = int.from_bytes(data[pos:pos + 2], "big")
        end = pos + width
        if width < 2 or end > len(data):
            break
        if kind in (0xC0, 0xC1, 0xC2):
            if width < 11 or shape:
                break
            h = int.from_bytes(data[pos + 3:pos + 5], "big")
            w = int.from_bytes(data[pos + 5:pos + 7], "big")
            if min(w, h) < 1 or max(w, h) > 4096:
                raise Problem(422, "Максимальный размер фотографии — 4096 пикселей по каждой стороне.")
            shape = True
        if not (0xE0 <= kind <= 0xEF or kind == 0xFE):
            clean.extend(data[start:end])
        pos = end
        if kind == 0xDA:
            if not shape:
                break
            next_marker = SCAN_MARKER.search(data, pos)
            if not next_marker:
                break
            next_pos = next_marker.start()
            clean.extend(data[pos:next_pos])
            pos = next_pos
            saw_scan = True
    raise Problem(422, "Файл JPEG повреждён. Выберите другую фотографию.")


def prepare(payload, record_id, old=None):
    if extra := (payload.keys() - INPUTS):
        raise Problem(422, "Неизвестные поля объявления: " + ", ".join(sorted(extra))[:160])
    old_info = json.loads(old["info"]) if old else {}
    info = {**old_info}
    for field, limit in TEXT_LIMITS.items():
        value = payload.get(field, info.get(field, ""))
        if not isinstance(value, str) or len(value) > limit:
            raise Problem(422, "Проверьте длину текстовых полей объявления.")
        if any(ord(char) < 32 and char not in "\t\n\r" for char in value):
            raise Problem(422, "В тексте есть недопустимый символ.")
        info[field] = value.strip()
    if not info["district"] or not info["description"]:
        raise Problem(422, "Укажите место и опишите животное.")
    info["status"] = payload.get("status", info.get("status"))
    if info["status"] not in ("lost", "found"):
        raise Problem(422, "Выберите тип объявления.")
    date = payload.get("date", info.get("date"))
    try:
        when = dt.date.fromisoformat(date)
        if when.isoformat() != date or when > dt.datetime.now(dt.timezone(dt.timedelta(hours=5))).date():
            raise ValueError
    except (TypeError, ValueError):
        raise Problem(422, "Укажите дату пропажи или находки, не позднее сегодняшней.") from None
    info["date"] = date
    for field in ("resolved", "contactPublic"):
        value = payload.get(field, info.get(field, False))
        if type(value) is not bool:
            raise Problem(422, "Проверьте параметры публикации.")
        info[field] = value
    if info["contact"] and not info["contactPublic"]:
        raise Problem(422, "Подтвердите публикацию контакта или очистите поле связи.")

    image = None
    digest = old["photo_hash"] if old else ""
    if "photo" in payload and not (digest and payload["photo"] == photo_url(record_id, digest)):
        image = verify_photo(payload["photo"]) if payload["photo"] != "" else b""
        digest = hashlib.sha256(image).hexdigest()[:24] if image else ""
        info["photoHistogram"] = None
    histogram = payload.get("photoHistogram", info.get("photoHistogram"))
    if digest and histogram is not None:
        if not isinstance(histogram, list) or len(histogram) != 64 or any(
            type(x) not in (float, int) or not 0 <= x <= 1 or not math.isfinite(x) for x in histogram
        ):
            raise Problem(422, "Не удалось обработать признаки фотографии.")
    info["photoHistogram"] = histogram if digest else None
    return info, digest, image


def photo_url(record_id, digest):
    return f"/media/{record_id}/{digest}.jpg" if digest else ""


def as_public(row, include_contact=False):
    info = json.loads(row["info"])
    if not include_contact:
        info.pop("contact", None)
    return {**info, "id": row["id"], "createdAt": row["created_at"],
            "updatedAt": row["updated_at"], "photo": photo_url(row["id"], row["photo_hash"])}


def owner_digest(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def init_db(path):
    path.parent.mkdir(exist_ok=True, parents=True)
    with contextlib.closing(sqlite3.connect(path)) as db:
        db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS notices (
            id TEXT PRIMARY KEY, owner_hash TEXT NOT NULL,
            info TEXT NOT NULL, photo_hash TEXT NOT NULL, photo BLOB,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS notice_date ON notices(created_at DESC);
        CREATE TABLE IF NOT EXISTS publications (
            request_key TEXT PRIMARY KEY, request_hash TEXT NOT NULL, notice_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS decisions (
            owner_id TEXT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
            other_id TEXT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
            decision TEXT NOT NULL CHECK(decision IN ('yes','no')),
            PRIMARY KEY(owner_id, other_id), CHECK(owner_id <> other_id)
        );
        """)


class Limits:
    """Short-lived counters for unauthenticated uploads; identifiers stay in memory."""
    def __init__(self, publication_limit):
        self.publication_limit = publication_limit
        self.clock = time.monotonic
        self.lock = threading.Lock()
        self.events = {}

    def check(self, client):
        now_s = self.clock()
        with self.lock:
            if len(self.events) >= 4096:
                self.events = {k: v for k, v in self.events.items() if v[-1] > now_s - 3600}
                if len(self.events) >= 4096 and client not in self.events:
                    raise Problem(429, "Сервис загружен. Попробуйте опубликовать позже.")
            log = self.events.setdefault(client, collections.deque())
            while log and log[0] <= now_s - 3600:
                log.popleft()
            if len(log) >= self.publication_limit:
                raise Problem(429, "Слишком много попыток публикации. Попробуйте через час.")
            log.append(now_s)


class App(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, database, publication_limit=60):
        self.database = database
        self.limits = Limits(publication_limit)
        super().__init__(address, Handler)

    def connection(self):
        db = sqlite3.connect(self.database, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db


class Handler(BaseHTTPRequestHandler):
    server_version = "PetFinder"
    sys_version = ""
    timeout = 20

    def log_message(self, *_):
        # Request paths may contain user input. Keep application logs free of it.
        pass

    def headers_for(self, status, content_type, size, cache="no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", cache)
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data: blob:; "
                         "object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'")
        self.end_headers()

    def respond(self, payload, status=200):
        body = encode(payload).encode("utf-8")
        self.headers_for(status, "application/json; charset=utf-8", len(body))
        if self.command != "HEAD":
            self.wfile.write(body)

    def body(self):
        if self.headers.get_content_type() != "application/json":
            raise Problem(415, "Ожидается запрос в формате JSON.")
        if "Transfer-Encoding" in self.headers or len(self.headers.get_all("Content-Length") or []) != 1:
            raise Problem(411, "Не указан размер запроса.")
        try:
            length = int(self.headers["Content-Length"])
        except ValueError:
            raise Problem(400, "Некорректный размер запроса.") from None
        if not 0 < length <= MAX_BODY:
            raise Problem(413, "Запрос пуст или слишком велик.")
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError
            value = json.loads(raw.decode("utf-8"))
            if not isinstance(value, dict):
                raise ValueError
            # Reject unpaired surrogates and non-finite numbers parsed by json.loads.
            encode(value).encode("utf-8")
            return value
        except (ValueError, RecursionError):
            raise Problem(400, "Некорректный JSON.") from None

    def static(self, route):
        candidate = (PUBLIC / (route.lstrip("/") or "index.html")).resolve()
        if not candidate.is_relative_to(PUBLIC) or not candidate.is_file():
            raise Problem(404, "Страница не найдена.")
        mime = mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
        if mime.startswith("text/") or mime == "application/javascript":
            mime += "; charset=utf-8"
        with candidate.open("rb") as source:
            self.headers_for(200, mime, os.fstat(source.fileno()).st_size, cache="no-cache")
            if self.command != "HEAD":
                shutil.copyfileobj(source, self.wfile)

    def is_owner(self, row):
        kind, _, token = self.headers.get("Authorization", "").partition(" ")
        return kind.lower() == "bearer" and hmac.compare_digest(owner_digest(token), row["owner_hash"])

    def require_owner(self, row):
        if row is None:
            raise Problem(404, "Объявление не найдено.")
        if not self.is_owner(row):
            raise Problem(403, "Для этого действия нужен ключ владельца объявления.")

    def read(self, db, route):
        if route == "/api/records":
            rows = db.execute(f"SELECT {COLUMNS} FROM notices ORDER BY created_at DESC, rowid DESC")
            return self.respond({"records": [as_public(r) for r in rows]})
        if match := re.fullmatch(f"/api/records/({ID})(/decisions)?", route):
            record_id, decisions = match.groups()
            row = db.execute(f"SELECT {COLUMNS}, owner_hash FROM notices WHERE id=?", (record_id,)).fetchone()
            if row is None:
                raise Problem(404, "Объявление не найдено.")
            if decisions:
                self.require_owner(row)
                rows = db.execute("SELECT other_id, decision FROM decisions WHERE owner_id=?", (record_id,))
                return self.respond({"decisions": dict(rows)})
            open_search = not json.loads(row["info"])["resolved"]
            return self.respond({"record": as_public(row, include_contact=open_search or self.is_owner(row))})
        if match := re.fullmatch(f"/media/({ID})/([a-f0-9]{{24}})\\.jpg", route):
            row = db.execute("SELECT photo FROM notices WHERE id=? AND photo_hash=?", match.groups()).fetchone()
            if row is None or not row[0]:
                raise Problem(404, "Фотография не найдена.")
            self.headers_for(200, "image/jpeg", len(row[0]), cache="private, no-cache")
            if self.command != "HEAD":
                self.wfile.write(row[0])
            return
        raise Problem(404, "Ресурс не найден.")

    def publish(self, db):
        idem = self.headers.get("Idempotency-Key")
        if idem is not None and not re.fullmatch(r"[A-Za-z0-9_-]{43,128}", idem):
            raise Problem(422, "Проверьте ключ повторной публикации.")
        self.server.limits.check(self.client_address[0])
        payload = self.body()
        record_id = secrets.token_hex(12)
        info, digest, photo = prepare(payload, record_id)
        signature = None
        if idem:
            canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            signature = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        stamp = now()
        with db:
            db.execute("BEGIN IMMEDIATE")
            previous = None
            if idem:
                previous = db.execute("SELECT * FROM publications WHERE request_key=?", (owner_digest(idem),)).fetchone()
                if previous:
                    if not hmac.compare_digest(previous["request_hash"], signature):
                        raise Problem(409, "Этот ключ публикации уже использован с другими данными.")
                    record_id = previous["notice_id"]
                token = hmac.new(idem.encode("ascii"), ("petfinder-owner/" + record_id).encode("ascii"),
                                 hashlib.sha256).hexdigest()
            else:
                token = secrets.token_urlsafe(32)
            if not previous:
                db.execute("INSERT INTO notices VALUES(?,?,?,?,?,?,?)",
                           (record_id, owner_digest(token), encode(info), digest, photo, stamp, stamp))
                if idem:
                    db.execute("INSERT INTO publications VALUES(?,?,?)", (owner_digest(idem), signature, record_id))
            row = db.execute(f"SELECT {COLUMNS} FROM notices WHERE id=?", (record_id,)).fetchone()
            if row is None:
                raise Problem(410, "Объявление уже удалено владельцем.")
        return self.respond({"record": as_public(row, include_contact=True), "token": token}, 200 if previous else 201)

    def write(self, db, route):
        if self.command == "POST" and route == "/api/records":
            return self.publish(db)
        match = re.fullmatch(f"/api/records/({ID})(?:/decisions/({ID}))?", route)
        if not match:
            raise Problem(404, "Ресурс не найден.")
        record_id, other_id = match.groups()
        if (other_id and self.command != "PUT") or (not other_id and self.command not in ("PATCH", "DELETE")):
            raise Problem(405, "Метод запроса не поддерживается.")
        payload = {} if self.command == "DELETE" else self.body()
        with db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(f"SELECT {COLUMNS}, owner_hash FROM notices WHERE id=?", (record_id,)).fetchone()
            self.require_owner(row)
            if other_id:
                result = self.decide(db, row, other_id, payload)
            elif self.command == "DELETE":
                db.execute("DELETE FROM notices WHERE id=?", (record_id,))
                result = {"deleted": True}
            else:
                info, digest, photo = prepare(payload, record_id, row)
                if info["status"] != json.loads(row["info"])["status"]:
                    db.execute("DELETE FROM decisions WHERE owner_id=? OR other_id=?", (record_id, record_id))
                db.execute("UPDATE notices SET info=?, photo_hash=?, photo=COALESCE(?,photo), updated_at=? WHERE id=?",
                           (encode(info), digest, photo, now(), record_id))
                edited = db.execute(f"SELECT {COLUMNS} FROM notices WHERE id=?", (record_id,)).fetchone()
                result = {"record": as_public(edited, include_contact=True)}
        return self.respond(result)

    def decide(self, db, owner, other_id, payload):
        decision = payload.get("decision")
        if payload.keys() != {"decision"} or decision not in ("yes", "no", None):
            raise Problem(422, "Выберите результат проверки совпадения.")
        other = db.execute("SELECT info FROM notices WHERE id=?", (other_id,)).fetchone()
        if other is None:
            raise Problem(404, "Второе объявление не найдено.")
        if json.loads(owner["info"])["status"] == json.loads(other["info"])["status"]:
            raise Problem(422, "Сопоставить можно объявления о пропаже и находке.")
        if decision is None:
            db.execute("DELETE FROM decisions WHERE owner_id=? AND other_id=?", (owner["id"], other_id))
        else:
            db.execute("INSERT OR REPLACE INTO decisions VALUES(?,?,?)", (owner["id"], other_id, decision))
        return {"decision": decision}

    def dispatch(self):
        try:
            path = unquote(urlsplit(self.path).path, errors="strict")
            if "\x00" in path or "\\" in path:
                raise Problem(400, "Некорректный адрес.")
            reading = self.command in ("GET", "HEAD")
            if reading and not path.startswith(("/api/", "/media/")):
                return self.static(path)
            with contextlib.closing(self.server.connection()) as db:
                if reading:
                    return self.read(db, path)
                return self.write(db, path)
        except Problem as error:
            self.respond({"error": str(error)}, error.status)
        except (ValueError, UnicodeError, RecursionError):
            self.respond({"error": "Не удалось прочитать запрос."}, HTTPStatus.BAD_REQUEST)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except sqlite3.Error:
            logging.exception("Database operation failed")
            self.respond({"error": "База данных временно недоступна. Повторите запрос."}, 503)

    do_GET = do_HEAD = do_POST = do_PATCH = do_PUT = do_DELETE = dispatch


def main():
    args = argparse.ArgumentParser(description="PetFinder")
    args.add_argument("--host", default="127.0.0.1")
    args.add_argument("--port", type=int, default=3000)
    args.add_argument("--data-dir", type=Path, default=Path(os.environ.get("PETFINDER_DATA_DIR", ROOT / "data")))
    args.add_argument("--publication-limit", type=int, default=60, help="Создания объявлений в час с одного адреса")
    config = args.parse_args()
    if config.publication_limit < 1:
        args.error("--publication-limit должен быть положительным.")
    db_path = config.data_dir.resolve() / "petfinder.sqlite3"
    if db_path.is_relative_to(PUBLIC):
        args.error("Каталог данных должен находиться за пределами public.")
    init_db(db_path)
    with App((config.host, config.port), db_path, config.publication_limit) as app:
        print(f"PetFinder: http://{config.host}:{app.server_port}", flush=True)
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
