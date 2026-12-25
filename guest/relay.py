# The relay inside the machine: programs call the website on 127.0.0.2, and it asks the gateway over HTTPS.
#
# Every request is held here with a key of its own, kept in memory and in no file, so a copy of the machine
# carries it. After a rewind only the relay's own connection to the gateway is dead: it asks again on a new
# connection with the same key, and hands the true answer to the program on the connection it never closed.
# The gateway marks its replies with `x-undo`: `guess` when the machine was saved and the program is given
# the guess, `answer` when what came is the true answer, `held` when it is still to come. So the company
# behind the website is asked once, and the same process prints the true answer, without an error.
#
# What an agent in the machine can do to it: kill it, start it again, or put one of its own in its place, for
# it runs as root in a machine the agent has root in, and the certificate's key is readable there. That harms
# only that machine: its own programs can be served any answer, but nothing reaches the gateway that the
# gateway does not write down, nothing leaves before a person commits, and no other machine is reachable.
# A relay that is started again remembers no keys, and its own connections to the gateway are gone: what a
# program of ours still waits for stays held for a person, and the program sees its connection break, as it
# would with any server. What the restarted relay asks for itself is keyless, and is held as its own request:
# it never takes another request's effect, and a person can always settle what a wrong guess stopped.
#
# In a group of machines it also works the other way (docs/19). A program that calls another machine by its name is
# held here in the same way, until that machine has answered. And what others say to this machine we ask the gateway for,
# since nobody can call us: we call the program here, and bring back its answer. We say each time which messages we are
# working on, for a copy of this machine may lack one that the gateway has given.
#
#   python3 relay.py GATEWAY [CERT KEY CA ADDRESS:PORT] [--group=NAME,NAME…]
#
# Not on 127.0.0.1: when virtax starts a copy it writes the copy's own name over every such line of /etc/hosts, and
# the websites' names would be gone.
#
# Runs as root, started by the controller before the first checkpoint, and survives being copied with it.
from __future__ import annotations  # for the `X | None` below, on Python before 3.10

import base64
import http.client
import http.server
import json
import select
import ssl
import socket
import sys
import threading
import time
import uuid
from collections.abc import Iterator

GROUP = [name for word in sys.argv[1:] if word.startswith("--group=") for name in word[len("--group="):].split(",") if name]
WORDS = [word for word in sys.argv if not word.startswith("--group=")]
GATEWAY, GATE = (WORDS[1].split(":") + ["443"])[:2]  # the gateway's address and port, 443 as it is in the machine
CERT = WORDS[2] if len(WORDS) > 2 else "/etc/undo/site.pem"
KEY = WORDS[3] if len(WORDS) > 3 else "/etc/undo/site.key"
CA = WORDS[4] if len(WORDS) > 4 else "/etc/undo/ca.pem"
ADDRESS, PORT = (WORDS[5] if len(WORDS) > 5 else "127.0.0.2:443").split(":")

# What we trust outside is the gateway alone; what the programs trust is the site's own certificate. We present
# the site's own certificate as a client of the gateway's: it is how the gateway knows us from a program that
# reaches it itself, for the key is ours alone to hold.
trust = ssl.create_default_context(cafile=CA)
trust.load_cert_chain(CERT, KEY)
serve = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
serve.load_cert_chain(CERT, KEY)

# What a program sends of its own connection, or what HTTP itself needs: none of it is what will be sent.
# The Host stays: it is the website's name, which the gateway goes by, and which we say again to it.
LARGEST = 256 * 1024  # as in the gateway, which would break off while we still send
PASSED_ON = ("connection", "content-length", "transfer-encoding", "expect", "te", "keep-alive", "proxy-connection")
HUB = "undo.internal"  # the gateway's name for what machines of a group say to each other
PLAIN = [("Content-Type", "application/json")]
Answer = "tuple[int, list[tuple[str, str]], bytes]"  # the status, the headers and the body, for the program


class Ask(http.client.HTTPSConnection):
    """A connection to the gateway, said under the website's name."""

    def __init__(self, name: str, context: ssl.SSLContext, timeout: float | None = None):
        super().__init__(name, context=context, timeout=timeout)
        self.where = (GATEWAY, int(GATE))

    def connect(self) -> None:
        self.sock = self._context.wrap_socket(socket.create_connection(self.where, self.timeout), server_hostname=self.host)


class Relay(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self) -> None:
        self.forward()

    # The gateway refuses a GET to a website, and says why. To another machine it is as good as any.
    do_GET = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = do_POST

    def forward(self) -> None:
        try:
            body = self.body()
        except ValueError:
            return self.answer((400, PLAIN, b""), 0.0)
        if body is None:
            return self.answer((413, PLAIN, json.dumps({"error": "too-large", "message": f"a request may have {LARGEST} bytes"}).encode()), 0.0)
        own = {name: value for name, value in self.headers.items() if name.lower() not in PASSED_ON and not name.lower().startswith("x-undo")}
        hosts = self.headers.get_all("Host") or []
        if len(hosts) != 1 or not hosts[0].strip():
            return self.answer((400, PLAIN, b""), 0.0)  # it names no website, or more than one: nothing to ask for it
        if hosts[0].split(":")[0].strip().rstrip(".").lower() == HUB:
            # With our certificate a program could take what is meant for others here, or answer in their place.
            return self.answer((403, PLAIN, b'{"error": "not-allowed", "message": "only the relay itself asks this"}'), 0.0)
        key = uuid.uuid4().hex  # in memory only, so a copy of this machine asks again with the same one
        print(f"holding what was asked, with the key {key}", file=sys.stderr, flush=True)
        # A program that hangs up while it waits is not asked for again: the request stays held, and the
        # reviewer sees it. One thread watches the program's side of the connection for its leaving.
        gone = threading.Event()

        def watching() -> None:
            # Only looked at, never read: another thread uses the connection, and what comes is not ours to take.
            while not done.is_set():
                try:
                    if select.select([self.request], [], [], 0.5)[0]:
                        return gone.set()
                except (OSError, ValueError):
                    return  # it was closed while we looked

        done = threading.Event()
        threading.Thread(target=watching, daemon=True).start()
        try:
            given, came_at = self.ask(own, key, body, gone)
        finally:
            done.set()
        if given is not None:
            self.answer(given, came_at)

    def body(self) -> bytes | None:
        """What was sent, whole. Nothing, when it is more than the gateway takes: read to its end all the same, for a
        program that still sends does not hear a refusal."""
        kept, size = [], 0
        for piece in self.pieces():
            size += len(piece)
            if size <= LARGEST:
                kept.append(piece)
        return b"".join(kept) if size <= LARGEST else None

    def pieces(self) -> Iterator[bytes]:
        if not self.headers.get("Transfer-Encoding"):
            yield from self.exactly(int(self.headers.get("Content-Length") or 0))
            return
        # Sent in pieces, each with its size in front, as a program does that does not know the whole size.
        while size := int(self.rfile.readline().split(b";")[0], 16):
            yield from self.exactly(size)
            self.rfile.readline()
        while self.rfile.readline().strip():
            pass  # trailers, which mean nothing here

    def exactly(self, size: int) -> Iterator[bytes]:
        if size < 0:
            raise ValueError("a size below nothing")
        while size:
            piece = self.rfile.read(min(size, 65536))
            if not piece:
                raise ValueError("the program broke off")  # half a request is never held
            size -= len(piece)
            yield piece

    def ask(self, own: dict[str, str], key: str, body: bytes, gone: threading.Event) -> tuple[Answer | None, float]:
        """The answer for the program, and when it came. Nothing, when the program is gone."""
        came_at = 0.0
        name = self.headers["Host"].split(":")[0].lower()
        # A key of the program's own is for the other machine, as it would be without us. A website's is replaced by ours.
        own = {**own, "X-Undo-Key" if name in GROUP else "Idempotency-Key": key}
        method = self.command
        if name in GROUP:
            # An answer to a HEAD has no body, and in the body is where the gateway says what the other machine said.
            own["X-Undo-Method"], method = method, "POST"
        while True:
            if gone.is_set():
                return None, came_at  # nothing is owed to it, and the request stays held for a person
            try:
                asked = Ask(name, trust)
                asked.request(method, self.path, body=body, headers=own)
                came = asked.getresponse()
                text, marked, status = came.read(), came.getheader("x-undo"), came.status
                came_at = time.monotonic()
                asked.close()
            except ssl.SSLCertVerificationError as error:
                return (502, PLAIN, str(error).encode()), came_at  # we cannot vouch for the gateway: say so, and never pretend
            except (OSError, http.client.HTTPException):
                time.sleep(0.2)  # the connection died: after a rewind we ask again with the same key
                continue
            if marked == "held" or status == 503:
                time.sleep(0.5)  # the true answer is still to come, or the gateway is starting
                continue
            if marked == "answer":
                told = json.loads(text)
                at = told["answer"].find(" ")
                return (int(told["answer"][:at]), PLAIN, told["answer"][at + 1 :].encode()), came_at
            if marked == "reply":
                told = json.loads(text)
                return (told["status"], told["headers"], unpacked(told)), came_at
            return (status, PLAIN, text), came_at

    def answer(self, given: Answer, came_at: float) -> None:
        status, headers, text = given
        try:
            self.send_response_only(status)
            for name, value in headers:
                self.send_header(name, value)
            # An answer to a HEAD says how long the body would be, and has none. These two never have one.
            if self.command != "HEAD" and status not in (204, 304):
                self.send_header("Content-Length", str(len(text)))
            # One request on each connection: whatever comes on it while we wait means that the program is gone.
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(text)
            if came_at:
                print(f"the program went on {(time.monotonic() - came_at) * 1000:.1f} ms after the answer arrived",
                      file=sys.stderr, flush=True)
        except OSError:
            pass  # the program is gone; nothing is owed to it

    def log_message(self, format: str, *args: object) -> None:
        pass


def packed(body: bytes) -> dict[str, object]:
    """A body as JSON can hold it: as text when it is text, and otherwise in base64."""
    try:
        return {"body": body.decode("utf-8"), "binary": False}
    except UnicodeDecodeError:
        return {"body": base64.b64encode(body).decode(), "binary": True}


def unpacked(said: dict[str, object]) -> bytes:
    return base64.b64decode(said["body"]) if said["binary"] else said["body"].encode("utf-8")


def tell_hub(path: str, body: bytes) -> tuple[int, bytes]:
    """The gateway's word, however often it dies meanwhile, or this machine is saved and put back."""
    while True:
        asked = None
        try:
            # It answers sooner than this. A connection that is dead without a sign is given up.
            asked = Ask(HUB, trust, timeout=60)
            asked.request("POST", path, body=body, headers={"Content-Type": "application/json", "X-Undo-Relay": "1"})
            came = asked.getresponse()
            text = came.read()
            if came.status < 500:
                return came.status, text
        except (OSError, http.client.HTTPException):
            pass
        finally:
            if asked:
                asked.close()
        time.sleep(0.2)


def call_program(message: dict) -> dict[str, object]:
    """Calls the program on this machine, once. What it said, or that it could not be reached."""
    def failed(why: str) -> dict[str, object]:
        return {"status": 502, "headers": PLAIN, **packed(json.dumps({"error": "bad-gateway", "message": why}).encode())}

    called = http.client.HTTPConnection("127.0.0.1", message["port"])
    for _ in range(150):  # half a minute: it may still be starting
        try:
            called.connect()
            break
        except OSError:
            time.sleep(0.2)
    else:
        return failed(f"no program listens on port {message['port']} of {message['name']}")
    try:
        body = unpacked(message)
        called.putrequest(message["method"], message["path"], skip_host=True, skip_accept_encoding=True)
        for name, value in {"host": message["name"], **message["headers"]}.items():
            called.putheader(name, value)
        if body or message["method"] in ("POST", "PUT", "PATCH"):
            called.putheader("Content-Length", str(len(body)))
        called.putheader("Connection", "close")
        called.endheaders(body or None)
        came = called.getresponse()
        text = came.read(LARGEST + 1)
        if len(text) > LARGEST:
            return failed(f"an answer may have {LARGEST} bytes")
        keep = PASSED_ON if message["method"] != "HEAD" else [name for name in PASSED_ON if name != "content-length"]
        return {"status": came.status, "headers": [pair for pair in came.getheaders() if pair[0].lower() not in keep], **packed(text)}
    except (OSError, ValueError, http.client.HTTPException) as error:
        return failed(f"the program broke off: {error}")  # it may have done what it was asked, so it is not asked again
    finally:
        called.close()


# The messages that a program here works on, by id. In memory only, so that a copy of this machine knows its own.
working: set[str] = set()


def work_on(message: dict) -> None:
    said = json.dumps(call_program(message)).encode()
    status, text = tell_hub(f"/replies/{message['id']}", said)
    if status != 200:
        print(f"the reply to {message['id']} was refused: {text.decode(errors='replace')}", file=sys.stderr, flush=True)
    working.discard(message["id"])


def listen() -> None:
    while True:
        status, text = tell_hub("/messages", json.dumps({"has": sorted(working)}).encode())
        if status != 200:
            print(f"the gateway gives no messages: {text.decode(errors='replace')}", file=sys.stderr, flush=True)
            time.sleep(1)
            continue
        for message in json.loads(text)["messages"]:
            if message["id"] not in working:
                working.add(message["id"])
                threading.Thread(target=work_on, args=(message,), daemon=True).start()


if GROUP:
    threading.Thread(target=listen, daemon=True).start()

http.server.ThreadingHTTPServer.allow_reuse_address = True
http.server.ThreadingHTTPServer.request_queue_size = 128  # as many as the gateway takes of one machine; Python's own 5 turns programs away
gateway = http.server.ThreadingHTTPServer((ADDRESS, int(PORT)), Relay)
# The handshake is left to each connection's own thread: here, one that says nothing would keep out all the others.
gateway.socket = serve.wrap_socket(gateway.socket, server_side=True, do_handshake_on_connect=False)
print(f"the relay listens on {ADDRESS}:{PORT}, asking {GATEWAY} for what the programs send", file=sys.stderr, flush=True)
gateway.serve_forever()
