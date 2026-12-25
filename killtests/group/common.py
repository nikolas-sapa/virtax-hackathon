"""What the four programs of kill-test 13 share: plain HTTP with Python's own library. Nothing here knows of guesses, saves or us."""
import http.server
import json
import os
import urllib.error
import urllib.request

BORN = os.urandom(8).hex()  # drawn when the program starts, and in no file: a program that was started again has another


def ask(method, url, said=None):
    """What a server answers: the status, and the JSON in it."""
    body = None if said is None else json.dumps(said).encode()
    call = urllib.request.Request(url, body, {"Content-Type": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(call) as answer:
            return answer.status, json.load(answer)
    except urllib.error.HTTPError as error:
        with error:
            return error.code, json.load(error)


def serve(port, state, hears=None):
    """GET /state shows what this program has in memory. Any other request is for `hears`."""

    class Door(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            size = int(self.headers.get("Content-Length") or 0)
            said = json.loads(self.rfile.read(size)) if size else None
            if self.path == "/state":
                answer = {"born": BORN, **state()}
            else:
                answer = hears(self.path, said)
            text = json.dumps(answer).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(text)))
            self.end_headers()
            self.wfile.write(text)

        do_POST = do_GET

        def log_message(self, *_):
            pass

    http.server.ThreadingHTTPServer(("0.0.0.0", port), Door).serve_forever()
