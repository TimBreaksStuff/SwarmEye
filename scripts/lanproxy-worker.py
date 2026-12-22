#!/usr/bin/env python3
from http.client import HTTPConnection, HTTPSConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
import sys
import time

SKIP = {"host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade"}
ORIGIN = urlparse(sys.argv[1])
PORT = int(sys.argv[2])
# sys.argv[3] is the script version — read by main/upstreams/lanproxy.js off `ps`, not here


class Relay(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        self.relay()

    def do_HEAD(self):
        self.relay()

    def do_POST(self):
        self.relay()

    def do_PUT(self):
        self.relay()

    def do_PATCH(self):
        self.relay()

    def do_DELETE(self):
        self.relay()

    def do_OPTIONS(self):
        self.relay()

    def relay(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in SKIP}
        hdrs["Host"] = ORIGIN.netloc
        try:
            cls = HTTPSConnection if ORIGIN.scheme == "https" else HTTPConnection
            conn = cls(ORIGIN.hostname, ORIGIN.port or (443 if ORIGIN.scheme == "https" else 80), timeout=600)
            conn.request(self.command, self.path, body=body, headers=hdrs)
            resp = conn.getresponse()
        except Exception:
            self.send_response(502)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Connection", "close")
            self.end_headers()
            return
        self.send_response(resp.status, resp.reason)
        for k, v in resp.getheaders():
            if k.lower() in SKIP or k.lower() == "content-length":
                continue
            if v:
                self.send_header(k, v)
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        if self.command != "HEAD":
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        conn.close()


# one thread per request: a streamed completion holds its connection for the
# whole turn, and a single-threaded server queued every other pane behind it
class Server(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def bind():
    # a replaced worker is SIGTERMed just before this one starts — give it a
    # moment to let go of the port
    for _ in range(30):
        try:
            return Server(("127.0.0.1", PORT), Relay)
        except OSError:
            time.sleep(0.1)
    return Server(("127.0.0.1", PORT), Relay)


if __name__ == "__main__":
    bind().serve_forever()
