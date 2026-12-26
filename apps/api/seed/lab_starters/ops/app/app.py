"""A small web service that counts its visits in Redis."""
import os
import socket
from http.server import BaseHTTPRequestHandler, HTTPServer


def visits():
    try:
        with socket.create_connection((os.environ.get("REDIS", "localhost"), 6379), 2) as redis:
            redis.sendall(b"INCR visits\r\n")
            return redis.recv(64).decode().strip(":\r\n")
    except OSError:
        return "unknown (no Redis here)"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(f"Hello from {socket.gethostname()}. Visits: {visits()}\n".encode())


HTTPServer(("", 8000), Handler).serve_forever()
