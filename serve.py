#!/usr/bin/env python3
"""Tiny standard-library server for CoCoin and its public Supabase client config."""

import argparse
import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent


class CoCoinHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/supabase-config.js":
            config = {
                "url": os.environ.get("SUPABASE_URL", ""),
                "publishableKey": os.environ.get("SUPABASE_PUBLISHABLE_KEY", ""),
            }
            source = "window.TALLY_SUPABASE_CONFIG = " + json.dumps(config).replace("<", "\\u003c") + ";\n"
            body = source.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


def main():
    parser = argparse.ArgumentParser(description="Run the CoCoin personal finance prototype.")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--host", "--bind", dest="host", default="0.0.0.0")
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), CoCoinHandler)
    print("CoCoin is serving on http://%s:%s" % (args.host, args.port), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
