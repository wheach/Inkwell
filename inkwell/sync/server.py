"""Inkwell JSON-lines endpoint. Run only through a forced SSH command."""

import base64
import hashlib
import json
import re
import sqlite3
import sys

LIMIT = 16 * 1024 * 1024


def handle(db, req):
    vault = req["vault"]
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", vault):
        raise ValueError("invalid vault")
    if req["op"] == "remark":
        note = req["note"]
        if not isinstance(note, str) or len(note) > 160:
            raise ValueError("备注最多 160 字")
        with db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT note FROM vaults WHERE vault=?", (vault,)
            ).fetchone()
            if (row[0] if row else "") != req["previous"]:
                raise ValueError("备注已在其他设备修改，请刷新后重试")
            db.execute(
                "INSERT OR REPLACE INTO vaults VALUES(?,?)", (vault, note.strip())
            )
    if req["op"] in ("catalog", "remark"):
        rows = db.execute("""
            WITH totals AS (
                SELECT vault, count(*) AS n, sum(length(data)) AS bytes
                FROM files WHERE hash <> '' GROUP BY vault
            )
            SELECT vault, coalesce(note,''), coalesce(n,0), coalesce(bytes,0)
            FROM (SELECT vault FROM totals UNION SELECT vault FROM vaults)
            LEFT JOIN totals USING(vault) LEFT JOIN vaults USING(vault)
            ORDER BY vault COLLATE NOCASE
        """)
        return [{"name": v, "note": m, "count": n, "bytes": b} for v, m, n, b in rows]
    if req["op"] == "list":
        return dict(db.execute("SELECT name,hash FROM files WHERE vault=?", (vault,)))
    name = req["name"]
    if not name or len(name) > 1024:
        raise ValueError("invalid name")
    key = (vault, name)
    if req["op"] == "get":
        row = db.execute(
            "SELECT data FROM files WHERE vault=? AND name=? AND hash<>?", (*key, "")
        ).fetchone()
        if row is None:
            raise ValueError("file changed, retry")
        return base64.b64encode(row[0]).decode()
    if req["op"] != "put":
        raise ValueError("invalid operation")
    data = req["data"]
    if data is not None:
        data = base64.b64decode(data, validate=True)
        if len(data) > LIMIT:
            raise ValueError("file too large")
    digest = hashlib.sha256(data).hexdigest() if data is not None else ""
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT hash FROM files WHERE vault=? AND name=?", key
        ).fetchone()
        if (row[0] if row else None) != req["expected"]:
            raise ValueError("another device updated this file, retry")
        if data is None:
            # Keep the last body for administrator recovery.
            db.execute("UPDATE files SET hash='' WHERE vault=? AND name=?", key)
        else:
            db.execute(
                "INSERT OR REPLACE INTO files VALUES(?,?,?,?)", (*key, digest, data)
            )
    return digest


def serve(path):
    db = sqlite3.connect(path, timeout=15)
    db.execute("PRAGMA max_page_count=262144")  # ~1 GiB with 4 KiB pages
    db.execute(
        "CREATE TABLE IF NOT EXISTS files(vault TEXT,name TEXT,hash TEXT,data BLOB,PRIMARY KEY(vault,name))"
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS vaults(vault TEXT PRIMARY KEY,note TEXT NOT NULL)"
    )
    while True:
        line = sys.stdin.buffer.readline(24 * 1024 * 1024)
        if not line or not line.endswith(b"\n"):
            break
        try:
            response = {"ok": handle(db, json.loads(line))}
        except (KeyError, TypeError, ValueError, sqlite3.Error) as exc:
            response = {"error": str(exc)}
        print(json.dumps(response, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    serve("/var/lib/inkwellsync/files.sqlite3")
