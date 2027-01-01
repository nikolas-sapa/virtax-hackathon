"""One machine of the chain: it hears the news and passes it on to the next. The last has no NEXT, and keeps what
it heard. Nothing here knows of guesses, saves or us."""
import os
import sys

from common import ask, serve

NEXT = os.environ.get("NEXT")
heard = []


def hears(_, said):
    heard.append(said)
    if NEXT:
        ask("POST", f"{NEXT}/news", said)
        return {"did": "passed on"}
    return {"did": "kept"}


serve(int(sys.argv[1]), lambda: {"heard": heard}, hears)
