#!/usr/bin/env python3
import glob, json, os, re, sqlite3, subprocess, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer

CONV_DIR = os.path.expanduser("~/.gemini/antigravity/conversations")
CACHE = {"weeklyPct": 0, "lastFetch": 0}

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
                break
            pos += length
        else:
            break
    return tokens, max_tokens

def get_latest_tokens():
    dbs = sorted(glob.glob(f"{CONV_DIR}/*.db"), key=os.path.getmtime, reverse=True)
    for db_path in dbs[:3]:
        try:
            con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
            row = con.execute("SELECT data FROM gen_metadata ORDER BY idx DESC LIMIT 1").fetchone()
            con.close()
            if row and row[0]:
                return parse_gen_metadata(row[0])
        except Exception:
            continue
    return 0, 262_144

def refresh_weekly_quota():
    while True:
        try:
            out = subprocess.check_output(["agy", "usage"], text=True, timeout=15)
            # Matches: "Gemini Models          Weekly Limit Remaining     70%"
            m = re.search(r"Gemini Models\s+Weekly Limit Remaining\s+(\d+)%", out)
            if m:
                remaining = int(m.group(1))
                CACHE["weeklyPct"] = 100 - remaining  # Weekly % used (change to `remaining` if preferred)
        except Exception:
            pass
        time.sleep(300)  # Cache for 5 minutes

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/stats":
            self.send_response(404); self.end_headers(); return
        tokens, max_tokens = get_latest_tokens()
        payload = json.dumps({
            "tokens": tokens,
            "maxTokens": max_tokens,
            "weeklyPct": CACHE["weeklyPct"],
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
