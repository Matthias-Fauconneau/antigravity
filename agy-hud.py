#!/usr/bin/env python3
from datetime import datetime, timezone
import glob, json, os, sqlite3, subprocess, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer

CONV_DIR = os.path.expanduser("~/.gemini/antigravity-cli/conversations")
AGY_BIN = os.path.expanduser("~/.local/bin/agy")
CACHE = {"weeklyPct": 0, "weekRemPct": 100}
SEVEN_DAYS_SEC = 7 * 24 * 3600

def read_varint(buf, pos):
    val = shift = 0
    while pos < len(buf):
        b = buf[pos]; pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
    return val, pos

def parse_gen_metadata(blob):
    tokens, max_tokens = 0, 262_144
    pos = 0
    while pos < len(blob):
        tag, pos = read_varint(blob, pos)
        field, wire = tag >> 3, tag & 7
        if wire == 0:
            _, pos = read_varint(blob, pos)
        elif wire == 2:
            length, pos = read_varint(blob, pos)
            if field == 3:
                end = pos + length
                while pos < end:
                    itag, pos = read_varint(blob, pos)
                    ifield, iwire = itag >> 3, itag & 7
                    if iwire == 0:
                        val, pos = read_varint(blob, pos)
                        if ifield == 1:
                            tokens = val
                        elif ifield == 6 and val > 0:
                            max_tokens = val
                    elif iwire == 2:
                        ilen, pos = read_varint(blob, pos)
                        pos += ilen
                    else:
                        break
            pos += length
        else:
            break
    return tokens, max_tokens

def parse_step_tokens(blob):
    uncached = cached = 0
    pos = 0
    while pos < len(blob):
        tag, pos = read_varint(blob, pos)
        field, wire = tag >> 3, tag & 7
        if wire == 0:
            _, pos = read_varint(blob, pos)
        elif wire == 2:
            length, pos = read_varint(blob, pos)
            if field == 9:
                end = pos + length
                while pos < end:
                    itag, pos = read_varint(blob, pos)
                    ifield, iwire = itag >> 3, itag & 7
                    if iwire == 0:
                        val, pos = read_varint(blob, pos)
                        if ifield == 1:
                            uncached = val
                        elif ifield == 5:
                            cached = val
                    elif iwire == 2:
                        ilen, pos = read_varint(blob, pos)
                        pos += ilen
                    else:
                        break
                break
            pos += length
        else:
            break
    return uncached + cached

def db_latest_mtime(db_path):
    wal = db_path + "-wal"
    t = os.path.getmtime(db_path)
    if os.path.exists(wal):
        t = max(t, os.path.getmtime(wal))
    return t

def get_latest_tokens():
    dbs = sorted(glob.glob(f"{CONV_DIR}/*.db"), key=db_latest_mtime, reverse=True)
    for db_path in dbs[:3]:
        try:
            con = sqlite3.connect(db_path, timeout=1.0)
            con.execute("PRAGMA query_only = ON")
            gen_row = con.execute("SELECT data FROM gen_metadata ORDER BY idx DESC LIMIT 1").fetchone()
            step_rows = con.execute("SELECT metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx DESC LIMIT 15").fetchall()
            compacts = con.execute("SELECT count(*) FROM steps WHERE step_type = 101").fetchone()[0]
            con.close()
            tokens, max_tokens = parse_gen_metadata(gen_row[0]) if (gen_row and gen_row[0]) else (0, 262_144)
            for (meta,) in step_rows:
                step_tokens = parse_step_tokens(meta)
                if step_tokens > 0:
                    tokens = step_tokens
                    break
            return tokens, max_tokens, compacts
        except Exception:
            continue
    return 0, 262_144, 0

def refresh_weekly_quota():
    while True:
        try:
            out = subprocess.check_output([AGY_BIN, "usage"], text=True, timeout=15)
            for line in out.splitlines():
                parts = line.split("\t")
                if len(parts) >= 4 and parts[0] == "Gemini Models" and parts[1] == "Weekly Limit Remaining":
                    remaining_quota = int(parts[2].rstrip("%"))
                    reset_dt = datetime.fromisoformat(parts[3].replace("Z", "+00:00"))
                    rem_sec = max(0.0, (reset_dt - datetime.now(timezone.utc)).total_seconds())
                    CACHE["weeklyPct"] = 100 - remaining_quota
                    CACHE["weekRemPct"] = min(100, round((rem_sec / SEVEN_DAYS_SEC) * 100))
        except Exception:
            pass
        time.sleep(300)

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/stats":
            self.send_response(404); self.end_headers(); return
        tokens, max_tokens, compacts = get_latest_tokens()
        payload = json.dumps({
            "tokens": tokens,
            "maxTokens": max_tokens,
            "compacts": compacts,
            "weeklyPct": CACHE["weeklyPct"],
            "weekRemPct": CACHE["weekRemPct"],
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass

if __name__ == "__main__":
    threading.Thread(target=refresh_weekly_quota, daemon=True).start()
    HTTPServer(("127.0.0.1", 8787), Handler).serve_forever()

