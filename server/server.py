"""Run the shared scoreboard: python server.py (Python 3.10+)."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import random
import re
import secrets
import sqlite3
import time

BASE = Path(__file__).resolve().parent
CARDS = json.loads((BASE / "albums.json").read_text(encoding="utf-8"))
ID = re.compile(r"[0-9a-f-]{36}", re.ASCII)
SCHEMA = """
CREATE TABLE IF NOT EXISTS rounds (
    id TEXT PRIMARY KEY, player TEXT NOT NULL, nickname TEXT NOT NULL,
    cards TEXT NOT NULL, expires INTEGER NOT NULL, result TEXT
);
CREATE INDEX IF NOT EXISTS expiry ON rounds(expires);
CREATE TABLE IF NOT EXISTS leaders (
    player TEXT PRIMARY KEY, nickname TEXT NOT NULL,
    score INTEGER NOT NULL, reached INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ranking ON leaders(score DESC, reached ASC, player);
"""


def dispatch(db, action, data):
    player = data.get("playerId")
    if not isinstance(player, str) or not ID.fullmatch(player):
        raise ValueError("浏览器玩家标识无效，请刷新页面。")
    if action == "start":
        nickname = data.get("nickname")
        if not isinstance(nickname, str) or not 1 <= len(nickname.strip()) <= 18:
            raise ValueError("请输入 1–18 个字符的昵称。")
        now = int(time.time())
        cards = random.SystemRandom().sample(range(len(CARDS)), 10)
        round_id = secrets.token_urlsafe(24)
        db.execute("DELETE FROM rounds WHERE expires < ?", (now,))
        db.execute("INSERT INTO rounds VALUES (?, ?, ?, ?, ?, NULL)",
                   (round_id, player, nickname.strip(), json.dumps(cards), now + 86400))
        return {"roundId": round_id, "cards": cards, "nickname": nickname.strip()}
    if action == "finish":
        round_id, choices = data.get("roundId"), data.get("choices")
        if not isinstance(round_id, str) or not isinstance(choices, list) or len(choices) != 10:
            raise ValueError("请完整回答本局的 10 道题目。")
        if any(type(n) is not int or not 0 <= n <= 2 for n in choices):
            raise ValueError("答案格式有误。")
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT nickname, cards, result FROM rounds WHERE id=? AND player=? AND expires>=?",
                         (round_id, player, int(time.time()))).fetchone()
        if not row:
            raise ValueError("本局已过期，请重新开局。")
        if row[2]:
            return json.loads(row[2])
        score = 10 * sum(CARDS[i]["correct"] == choice for i, choice in zip(json.loads(row[1]), choices))
        result = {"score": score}
        db.execute("UPDATE rounds SET result=? WHERE id=?", (json.dumps(result), round_id))
        db.execute("""INSERT INTO leaders VALUES (?, ?, ?, ?)
                   ON CONFLICT(player) DO UPDATE SET nickname=excluded.nickname,
                   score=excluded.score, reached=excluded.reached WHERE excluded.score > leaders.score""",
                   (player, row[0], score, time.time_ns()))
        return result
    if action == "leaderboard":
        rows = db.execute("""WITH ranks AS (
            SELECT player,nickname,score,ROW_NUMBER() OVER (ORDER BY score DESC,reached,player) AS place,
                   COUNT(*) OVER () AS total FROM leaders)
            SELECT * FROM ranks WHERE place<=5 OR player=? ORDER BY place""", (player,)).fetchall()
        ranked = [{"nickname": r[1], "score": r[2], "place": r[3], "mine": r[0] == player} for r in rows]
        return {"leaders": [r for r in ranked if r["place"] <= 5],
                "mine": next((r for r in ranked if r["mine"]), None), "total": rows[0][4] if rows else 0}
    raise ValueError("不支持的请求。")


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data=None):
        payload = b"" if data is None else json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if payload:
            self.wfile.write(payload)

    def do_OPTIONS(self):
        self.respond(204)

    def do_GET(self):
        if self.path == "/health":
            self.respond(200, {"ok": True})
        else:
            self.respond(404, {"error": "没有这个页面。"})

    def do_POST(self):
        if self.headers.get("Origin") and self.headers["Origin"] not in self.server.origins:
            return self.respond(403, {"error": "不支持这个网页来源。"})
        if self.path not in ("/start", "/finish", "/leaderboard"):
            return self.respond(404, {"error": "请求地址无效。"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                return self.respond(413, {"error": "请检查请求长度。"})
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("数据格式有误。")
            db = sqlite3.connect(self.server.db_path, timeout=10)
            try:
                with db:
                    result = dispatch(db, self.path[1:], data)
            finally:
                db.close()
            self.respond(200, result)
        except (ValueError, UnicodeDecodeError) as exc:
            self.respond(400, {"error": str(exc)})
        except sqlite3.Error:
            self.respond(503, {"error": "排行榜暂时繁忙，请稍后重试。"})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--db", default=str(BASE / "scores.sqlite3"))
    parser.add_argument("--origin", action="append", default=["https://xiaoxiaojuaner.github.io"])
    args = parser.parse_args()
    with sqlite3.connect(args.db) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.db_path = args.db
    server.origins = set(args.origin)
    print(f"Scoreboard ready on http://127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
