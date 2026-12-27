"""내 컴퓨터에서 실행: python3 server.py  (포트 변경: PORT=8080 python3 server.py)"""
import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(ROOT, "api"))
import index as api  # noqa: E402


# 배포했을 때와 같은 보안 헤더를 씁니다. HTTPS 전용 헤더만 뺍니다.
with open(os.path.join(ROOT, "vercel.json"), encoding="utf-8") as f:
    HEADERS = [(h["key"], h["value"]) for h in json.load(f)["headers"][0]["headers"]
               if h["key"] != "Strict-Transport-Security"]


class Site(api.handler, SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        SimpleHTTPRequestHandler.__init__(self, *args, directory=os.path.join(ROOT, "public"), **kwargs)

    # 윈도우에서는 .js 형식이 잘못 등록되어 있을 수 있어 직접 정합니다.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".css": "text/css",
                      ".html": "text/html", ".png": "image/png", ".webp": "image/webp"}

    timeout = 20  # 연결만 잡고 있는 접속을 끊습니다.

    def end_headers(self):
        for key, value in HEADERS:
            self.send_header(key, value)
        if not self.is_api():
            self.send_header("Cache-Control", "no-cache")  # 고친 화면이 바로 보이도록 매번 새 파일인지 확인합니다.
        SimpleHTTPRequestHandler.end_headers(self)

    def list_directory(self, path):
        self.send_error(404)

    def is_api(self):
        return self.path.split("?")[0].rstrip("/") == "/api"

    def do_GET(self):
        if self.is_api():
            return api.handler.do_GET(self)
        if self.path.split("?")[0] == "/admin":
            self.path = "/admin.html"
        SimpleHTTPRequestHandler.do_GET(self)

    def do_POST(self):
        if self.is_api():
            return api.handler.do_POST(self)
        self.send_error(404)

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 4173))
    api.admin_key()
    print("학생용   http://localhost:%d" % port)
    print("관계자용 http://localhost:%d/admin" % port)
    print("관계자 비밀번호는 data/admin-key.txt 에 있습니다.", flush=True)
    # 같은 와이파이의 다른 기기에서도 열려면 HOST=0.0.0.0 으로 실행하세요.
    Server((os.environ.get("HOST", "127.0.0.1"), port), Site).serve_forever()
