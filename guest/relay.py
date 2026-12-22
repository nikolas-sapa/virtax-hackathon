# The relay inside the machine: programs call the website on 127.0.0.1, and it asks the gateway over HTTPS.
#
# Every request is held here with a key of its own, kept in memory and in no file, so a copy of the machine
# carries it. After a rewind only the relay's own connection to the gateway is dead: it asks again on a new
# connection with the same key, and hands the true answer to the program on the connection it never closed.
# The gateway marks its replies with `x-undo`: `guess` when the machine was saved and the program is given
# the guess, `answer` when what came is the true answer, `held` when it is still to come. So the company
# behind the website is asked once, and the same process prints the true answer, without an error.
#
#   python3 relay.py GATEWAY [CERT KEY CA PORT]
#
# Runs as root, started by the controller before the first checkpoint, and survives being copied with it.
import http.client
import http.server
import json
import ssl
import socket
import sys
import time
import uuid

GATEWAY = sys.argv[1]  # the gateway's address; it listens on 443 for the websites' names
CERT = sys.argv[2] if len(sys.argv) > 2 else "/etc/undo/site.pem"
KEY = sys.argv[3] if len(sys.argv) > 3 else "/etc/undo/site.key"
CA = sys.argv[4] if len(sys.argv) > 4 else "/etc/undo/ca.pem"
PORT = int(sys.argv[5]) if len(sys.argv) > 5 else 443

# What we trust outside is the gateway alone; what the programs trust is the site's own certificate.
trust = ssl.create_default_context(cafile=CA)
serve = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
serve.load_cert_chain(CERT, KEY)

# What a program sends of its own connection, or what HTTP itself needs: none of it is what will be sent.
PASSED_ON = ("host", "connection", "content-length", "transfer-encoding", "expect", "te", "keep-alive", "proxy-connection")


class Ask(http.client.HTTPSConnection):
    """A connection to the gateway, said under the website's name."""

    def __init__(self, name: str, context: ssl.SSLContext):
        super().__init__(name, context=context)
        self.where = GATEWAY

    def connect(self) -> None:
        self.sock = self._context.wrap_socket(socket.create_connection((self.where, 443)), server_hostname=self.host)


class Relay(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self) -> None:
        self.forward()

    do_PUT = do_PATCH = do_DELETE = do_POST

    def answer(self, status: int, text: bytes) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(text)))
            self.end_headers()
            self.wfile.write(text)
        except OSError:
            pass  # the program is gone; nothing is owed to it

    def log_message(self, format: str, *args: object) -> None:
        pass

    def forward(self) -> None:
        if self.headers.get("Transfer-Encoding"):
            return self.answer(411, b"")
        size = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(size)
        own = {name: value for name, value in self.headers.items() if name.lower() not in PASSED_ON}
        key = uuid.uuid4().hex  # in memory only, so a copy of this machine asks again with the same one
        came_at = 0.0
        while True:
            try:
                asked = Ask(own.get("Host") or "", trust)
                asked.request(self.command, self.path, body=body, headers={**own, "Idempotency-Key": key})
                came = asked.getresponse()
                text, marked, status = came.read(), came.getheader("x-undo"), came.status
                came_at = time.monotonic()
                asked.close()
            except ssl.SSLCertVerificationError as error:
                given = (502, str(error).encode())
                break  # we cannot vouch for the gateway: say so, and never pretend
            except (OSError, http.client.HTTPException):
                continue  # the connection died: after a rewind we ask again with the same key
            if marked == "held" or status == 503:
                time.sleep(0.5)  # the true answer is still to come, or the gateway is starting
                continue
            if marked == "answer":
                told = json.loads(text)
                at = told["answer"].find(" ")
                status, text = int(told["answer"][:at]), told["answer"][at + 1 :].encode()
            break
        self.answer(status, text, came_at)

    def answer(self, status: int, text: bytes, came_at: float) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(text)))
            self.end_headers()
            self.wfile.write(text)
            print(f"the program went on {(time.monotonic() - came_at) * 1000:.1f} ms after the answer arrived",
                  file=sys.stderr, flush=True)
        except OSError:
            pass  # the program is gone; nothing is owed to it

    def log_message(self, format: str, *args: object) -> None:
        pass


http.server.ThreadingHTTPServer.allow_reuse_address = True
gateway = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Relay)
gateway.socket = serve.wrap_socket(gateway.socket, server_side=True)
print(f"the relay listens on 127.0.0.1:{PORT}, asking {GATEWAY} for what the programs send", file=sys.stderr, flush=True)
gateway.serve_forever()
