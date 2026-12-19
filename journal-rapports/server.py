#!/usr/bin/env python3
"""Serveur optionnel pour Mes Rapports.

- Sert l'application aux appareils du réseau local (iPhone compris).
- Stocke une copie des rapports dans rapports.json via /api/data (GET / PUT).

Utilisation :  python3 server.py   puis ouvrir http://<ip-de-l-ordinateur>:8787
Aucune dépendance : bibliothèque standard uniquement.
"""
import json
import os
import socket
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "rapports.json"
PORT = int(os.environ.get("PORT", "8787"))
MAX_BODY = 20 * 1024 * 1024  # 20 Mo


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/data"):
            data = json.loads(DATA.read_text("utf-8")) if DATA.exists() else {"reports": [], "tags": []}
            return self._json(200, data)
        if self.path.startswith("/rapports.json"):  # ne pas exposer le fichier brut
            return self._json(404, {"error": "introuvable"})
        return super().do_GET()

    def do_PUT(self):
        if not self.path.startswith("/api/data"):
            return self._json(404, {"error": "introuvable"})
        length = int(self.headers.get("Content-Length", 0))
        if length <= 0 or length > MAX_BODY:
            return self._json(413, {"error": "taille invalide"})
        try:
            data = json.loads(self.rfile.read(length))
            if not isinstance(data.get("reports"), list):
                raise ValueError
        except (ValueError, AttributeError):
            return self._json(400, {"error": "JSON invalide"})
        tmp = DATA.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
        tmp.replace(DATA)
        return self._json(200, {"ok": True, "count": len(data["reports"])})


def local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


if __name__ == "__main__":
    print(f"Mes Rapports → http://{local_ip()}:{PORT}  (Ctrl+C pour arrêter)")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
