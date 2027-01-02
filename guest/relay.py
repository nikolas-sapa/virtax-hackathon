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
import os
import select
import ssl
import socket
import sys
import threading
import time
import uuid
from collections.abc import Callable, Iterator

GROUP = [name for word in sys.argv[1:] if word.startswith("--group=") for name in word[len("--group="):].split(",") if name]
WORDS = [word for word in sys.argv if not word.startswith("--")]  # the named arguments are read where they mean something

def named(prefix: str) -> str | None:
    """The one argument that starts with this prefix, or nothing."""
    return next((word[len(prefix):] for word in sys.argv[1:] if word.startswith(prefix)), None)

ME = named("--as=")  # our name in the group, as the controller said at our start: what we call ourselves to the journal
JOURNAL = named("--journal=")  # where the journal listens, when there is one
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
LARGEST_REPLY = 2**20  # with its headers, as in the gateway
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
        own: dict[str, str] = {}
        for name, value in self.headers.items():
            name = name.lower()
            if name not in PASSED_ON and not name.startswith("x-undo"):
                # The same header more than once means the same as one with all the values.
                own[name] = value if name not in own else own[name] + ("; " if name == "cookie" else ", ") + value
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
            in_group = hosts[0].split(":")[0].strip().lower() in GROUP
            given, came_at = (self.say if in_group else self.ask)(own, key, body, gone)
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
        own = {**own, "idempotency-key": key}
        while True:
            if gone.is_set():
                return None, came_at  # nothing is owed to it, and the request stays held for a person
            try:
                asked = Ask(name, trust)
                asked.request(self.command, self.path, body=body, headers=own)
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
            return (status, PLAIN, text), came_at

    def say(self, own: dict[str, str], key: str, body: bytes, gone: threading.Event) -> tuple[Answer | None, float]:
        """To another machine: the gateway writes it down, and its answer comes to `listen`, with all else that is for this
        machine. So no connection waits for each call: with many of them none would be left for what the others ask us."""
        name = self.headers["Host"].split(":")[0].strip().lower()
        call = Call()
        with known:
            waiting[key] = call
            lacks = polls  # the last question to the gateway that did not name this call
        # A key of the program's own is for the other machine, as it would be without us.
        own = {**own, "X-Undo-Key": key, "X-Undo-Poll": str(lacks), "X-Undo-Method": self.command}
        try:
            while not gone.is_set():
                try:
                    before = time.time()  # when the contact was made, which the journal is told with the word
                    asked = Ask(name, trust)
                    asked.request("POST", self.path, body=body, headers=own)
                    came = asked.getresponse()
                    text, status = came.read(), came.status
                    asked.close()
                except ssl.SSLCertVerificationError as error:
                    return (502, PLAIN, str(error).encode()), 0.0
                except (OSError, http.client.HTTPException):
                    time.sleep(0.2)
                    continue
                if status == 503:
                    time.sleep(0.5)  # its machine is not there yet, or ours was just put back
                    continue
                if status != 202:
                    return (status, PLAIN, text), time.monotonic()
                journal(name, key, round(before * 1000))
                while not gone.is_set():
                    if call.answered.wait(0.5):
                        return call.answer, call.came_at
            return None, 0.0
        finally:
            with known:
                waiting.pop(key, None)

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


def journal(to: str, key: str, said: int) -> None:
    """Tells the journal, a host service outside every machine, that this machine is talking to `to` (docs/19). It is
    told once for a call, after the gateway has taken it: what never reached the gateway is nobody's contact. With the
    word it says when the contact was made, for its own stamp is when the journal heard, and a busy machine may speak
    late. It is told and forgotten, in a thread of its own: a journal that could hold a call up, or change what a
    program hears, would be part of the story it is meant to check. So a call that fails is said here, in this log,
    and nothing more: the line is lost, and the journal's readers are the ones who miss it."""
    if JOURNAL is None:
        return
    host, _, port = JOURNAL.rpartition(":")
    def tell() -> None:
        try:
            connection = http.client.HTTPConnection(host, int(port), timeout=2)
            try:
                connection.request("POST", "/contacts", body=json.dumps({"as": ME, "to": to, "key": key, "said": said}),
                                   headers={"Content-Type": "application/json"})
                came = connection.getresponse()
                came.read()
                if came.status != 202:
                    print(f"the journal refused the word about {to}: {came.status} {came.read()[:200]!r}", file=sys.stderr, flush=True)
            finally:
                connection.close()
        except (OSError, ValueError) as error:
            print(f"the journal at {JOURNAL} could not be told about {to}: {error!r}", file=sys.stderr, flush=True)
    threading.Thread(target=tell, daemon=True).start()


class Call:
    """A program's call to another machine, and what that has answered."""

    def __init__(self) -> None:
        self.answered = threading.Event()
        self.answer: Answer | None = None
        self.came_at = 0.0


# All of this is in memory only, so that a copy of this machine knows its own.
known = threading.Lock()
waiting: dict[str, Call] = {}  # what programs here have said and wait for, by key
working: set[str] = set()  # the messages from others that a program here works on, by id
# The number of our last question to the gateway. Each is higher than all before it, also when this relay is started again.
polls = int(time.time() * 1000)


def packed(body: bytes) -> dict[str, object]:
    """A body as JSON can hold it: as text, or in base64 when it is no text or would become much longer."""
    try:
        text = body.decode("utf-8")
        if len(json.dumps(text)) <= 2 * len(body) + 100:
            return {"body": text, "binary": False}
    except UnicodeDecodeError:
        pass
    return {"body": base64.b64encode(body).decode(), "binary": True}


def failed(why: str) -> dict[str, object]:
    return {"status": 502, "headers": PLAIN, **packed(json.dumps({"error": "bad-gateway", "message": why}).encode())}


def unpacked(said: dict[str, object]) -> bytes:
    return base64.b64decode(said["body"]) if said["binary"] else said["body"].encode("utf-8")


def tell_hub(path: str, says: Callable[[], object]) -> tuple[int, bytes]:
    """The gateway's word, however often it dies meanwhile, or this machine is saved and put back. `says` is asked anew at
    each try, for by then it may be something else."""
    while True:
        asked = None
        try:
            # It answers sooner than this. A connection that is dead without a sign is given up.
            asked = Ask(HUB, trust, timeout=60)
            asked.request("POST", path, body=json.dumps(says()).encode(), headers={"Content-Type": "application/json", "X-Undo-Relay": "1"})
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


# The inbox belongs to the guest disk, so a rewind also rewinds its delivery history.
# Commit a claim BEFORE calling the program. A restarted relay can replay a recorded
# answer. A claim alone cannot tell us whether the program ran, so never call it again.
inbox_lock = threading.Lock()
if GROUP:
    import sqlite3  # only here: an image without it can still run the relay of a machine that is in no group

    inbox_path = os.environ.get("UNDO_INBOX", "/etc/undo/inbox.sqlite")
    os.close(os.open(inbox_path, os.O_CREAT | os.O_RDWR, 0o600))
    inbox = sqlite3.connect(inbox_path, check_same_thread=False)
    inbox.execute("PRAGMA synchronous = FULL")
    inbox.execute("CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, answer TEXT)")


def call_once(message: dict) -> dict:
    key = (message["id"],)
    try:
        with inbox_lock, inbox:
            claimed = inbox.execute("INSERT OR IGNORE INTO calls(id) VALUES (?)", key)
            if not claimed.rowcount:
                answer, = inbox.execute("SELECT answer FROM calls WHERE id = ?", key).fetchone()
                return json.loads(answer) if answer else failed("relay restarted: outcome unknown, check before retrying")
    except sqlite3.Error as error:
        # Not called now. Whether a relay before this one called it, only the inbox could have said.
        print(f"cannot record delivery of {message['id']}: {error}", file=sys.stderr, flush=True)
        return failed("inbox unavailable: outcome unknown, check before retrying")
    said = call_program(message)
    if len(json.dumps(said)) > LARGEST_REPLY:
        said = failed("the answer has too many headers")
    try:
        with inbox_lock, inbox:
            inbox.execute("UPDATE calls SET answer = ? WHERE id = ?", (json.dumps(said), *key))
    except sqlite3.Error as error:
        # We still have the answer, and give it. Only a relay that is started again before that will not know it.
        print(f"cannot record the answer to {message['id']}: {error}", file=sys.stderr, flush=True)
    return said


def work_on(message: dict) -> None:
    said = call_once(message)
    status, text = tell_hub(f"/replies/{message['id']}", lambda: said)
    if status in (400, 413, 429):
        # The program did what it was asked, and must not be asked again. The one who waits hears that its answer is lost.
        status, text = tell_hub(f"/replies/{message['id']}", lambda: failed("the gateway does not keep this answer" if status == 400 else "the gateway keeps no more answers of this machine"))
    if status == 200:
        # The gateway now owns the answer. Keep only the claim against stale polls.
        try:
            with inbox_lock, inbox:
                inbox.execute("UPDATE calls SET answer = NULL WHERE id = ?", (message["id"],))
        except sqlite3.Error as error:
            print(f"cannot trim reply {message['id']}: {error}", file=sys.stderr, flush=True)
        with known:
            working.discard(message["id"])
    else:
        # We still say that we have it: else it would be given again, and the program would do it twice.
        print(f"the reply to {message['id']} was refused: {text.decode(errors='replace')}", file=sys.stderr, flush=True)


def what_we_know() -> dict[str, object]:
    global polls
    with known:
        polls += 1
        return {"poll": polls, "has": sorted(working), "waits": sorted(waiting)}


def listen() -> None:
    while True:
        status, text = tell_hub("/messages", what_we_know)
        if status != 200:
            print(f"the gateway gives no messages: {text.decode(errors='replace')}", file=sys.stderr, flush=True)
            time.sleep(1)
            continue
        came = json.loads(text)
        for told in came["replies"]:
            with known:
                call = waiting.pop(told["key"], None)
            if call:
                try:
                    call.answer = (told["status"], told["headers"], unpacked(told))
                except (KeyError, TypeError, ValueError) as error:
                    # The gateway lets no such answer through. All that is for this machine comes here: one must not stop the rest.
                    call.answer = (502, PLAIN, f"an answer that cannot be read: {error!r}".encode())
                call.came_at = time.monotonic()
                call.answered.set()
        for message in came["messages"]:
            with known:
                if message["id"] in working:
                    continue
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
