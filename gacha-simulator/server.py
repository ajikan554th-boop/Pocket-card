#!/usr/bin/env python3
"""Photo Pack - server lokal (mendukung banyak folder foto).
Hanya butuh Python 3.8+, tanpa library tambahan."""
import http.server
import json
import mimetypes
import os
import sys
import threading
import time
import urllib.parse
import webbrowser

BASE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(BASE, "web")
CARDS = os.path.join(BASE, "cards")
SAVE = os.path.join(BASE, "save.json")
CONFIG = os.path.join(BASE, "config.json")
IMG_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp", ".svg"}
START_PORT = 8765

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/avif", ".avif")
mimetypes.add_type("text/javascript", ".js")
os.makedirs(CARDS, exist_ok=True)


def get_card_folders():
    folders = []
    try:
        with open(CONFIG, "r", encoding="utf-8") as f:
            cfg = json.load(f)
            # Cek card_folders (list)
            cf = cfg.get("card_folders")
            if isinstance(cf, list):
                folders.extend([os.path.abspath(p) for p in cf if p and os.path.exists(p)])
            # Cek card_folder_path (tunggal)
            single = cfg.get("card_folder_path")
            if single and os.path.exists(single):
                abs_single = os.path.abspath(single)
                if abs_single not in folders:
                    folders.append(abs_single)
    except Exception as e:
        print("Error membaca config.json:", e)

    # Jika tidak ada folder valid yang ditemukan, fallback ke folder cards lokal
    if not folders:
        folders = [os.path.abspath(CARDS)]
    return folders


def scan_cards():
    out, has_meta = [], False
    folders = get_card_folders()

    for idx, base_dir in enumerate(folders):
        if not os.path.exists(base_dir):
            continue
        folder_name = os.path.basename(base_dir) or f"folder_{idx}"
        for root, dirs, files in os.walk(base_dir):
            dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
            for f in files:
                rel = os.path.relpath(os.path.join(root, f), base_dir).replace(os.sep, "/")
                if rel.lower() == "cards.json":
                    has_meta = True
                    continue
                if f.startswith((".", "_")) or os.path.splitext(f)[1].lower() not in IMG_EXT:
                    continue
                try:
                    mt = int(os.path.getmtime(os.path.join(root, f)))
                except OSError:
                    mt = 0

                card_id = f"{folder_name}/{rel}"
                # URL aman melalui endpoint /custom_card/<folder_idx>/<rel>
                url = f"/custom_card/{idx}/{urllib.parse.quote(rel)}"
                out.append({"id": card_id, "url": url, "mtime": mt})

    out.sort(key=lambda c: c["id"].lower())
    return {"dir": ", ".join(folders), "hasMeta": has_meta, "cards": out}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=WEB, **k)

    def log_message(self, *args):
        pass

    def _host_ok(self):
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        return host in ("127.0.0.1", "localhost")

    def translate_path(self, path):
        p = urllib.parse.unquote(urllib.parse.urlsplit(path).path)

        # Tangani file dari folder kustom (/custom_card/<folder_idx>/<rel>)
        if p.startswith("/custom_card/"):
            parts = p.split("/", 3)
            if len(parts) >= 3:
                try:
                    folder_idx = int(parts[2])
                    rel_path = parts[3] if len(parts) > 3 else ""
                    folders = get_card_folders()
                    if 0 <= folder_idx < len(folders):
                        base_dir = folders[folder_idx]
                        full_path = os.path.normpath(os.path.join(base_dir, rel_path))
                        # Pastikan path aman dan berada di dalam base_dir
                        if full_path.startswith(base_dir) and os.path.exists(full_path):
                            return full_path
                except ValueError:
                    pass
            return os.path.join(WEB, "__tidak_ada__")

        # Fallback lama untuk /cards/
        if p.startswith("/cards/"):
            rel = p[len("/cards/"):]
            full_path = os.path.normpath(os.path.join(CARDS, rel))
            if full_path.startswith(os.path.abspath(CARDS)) and os.path.exists(full_path):
                return full_path
            return os.path.join(WEB, "__tidak_ada__")

        if p == "/config.json":
            return CONFIG

        # Default web files
        return super().translate_path(path)

    def list_directory(self, path):
        self.send_error(404)
        return None

    def end_headers(self):
        if self.path.startswith(("/cards/", "/custom_card/")):
            self.send_header("Cache-Control", "max-age=3600")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _json(self, obj, code=200):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self._host_ok():
            return self.send_error(403)
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/cards":
            return self._json(scan_cards())
        if path == "/api/save":
            try:
                with open(SAVE, "rb") as f:
                    data = f.read()
            except OSError:
                data = b"{}"
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()

    def do_POST(self):
        if not self._host_ok():
            return self.send_error(403)
        if urllib.parse.urlsplit(self.path).path != "/api/save":
            return self.send_error(404)
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self.send_error(415)
        n = int(self.headers.get("Content-Length") or 0)
        if n > 8 * 1024 * 1024:
            return self.send_error(413)
        body = self.rfile.read(n)
        try:
            json.loads(body)
        except ValueError:
            return self.send_error(400)
        tmp = SAVE + ".tmp"
        with open(tmp, "wb") as f:
            f.write(body)
        os.replace(tmp, SAVE)
        self._json({"ok": True})


def main():
    port = START_PORT
    httpd = None
    for i in range(20):
        try:
            httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port + i), Handler)
            port += i
            break
        except OSError:
            continue
    if httpd is None:
        print("Tidak bisa membuka port. Tutup program lain yang memakai port 8765-8785.")
        input("Tekan Enter untuk menutup.")
        sys.exit(1)
    addr = "http://127.0.0.1:%d" % port
    print("==========================================")
    print("  Photo Pack - gacha simulator")
    print("  Berjalan di:", addr)
    print("  Folder kartu:", get_card_folders())
    print("  Tutup jendela ini (atau Ctrl+C) untuk menghentikan app.")
    print("==========================================")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.4, lambda: webbrowser.open(addr)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
