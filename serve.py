"""Dev server for Neon Blob Slop: static files with caching disabled, so phones and the
browser always load the latest version of every module (no mixed old/new code).

    python serve.py [port]      # default 47813, listens on all interfaces (LAN)
"""
import http.server
import sys
from functools import partial
from pathlib import Path


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.send_header('Expires', '0')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 47813
    handler = partial(NoCacheHandler, directory=str(Path(__file__).parent))
    with http.server.ThreadingHTTPServer(('0.0.0.0', port), handler) as httpd:
        print(f'Neon Blob Slop on http://localhost:{port}', flush=True)
        httpd.serve_forever()
