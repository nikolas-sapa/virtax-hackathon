"""The shop of the spread benchmark. It charges one card, believes the "paid" it is told at once, and tells the
next machine. Nothing here knows of guesses, saves or us: the same program as in killtests/group, cut to one order."""
import os
import sys
import threading

from common import ask, serve

BANK, NEXT = os.environ["BANK"], os.environ["NEXT"]
orders = []


def work():
    status, said = ask("POST", f"{BANK}/v1/charges", {"order": 2, "card": "4000000000000002"})
    orders.append({"order": 2, "status": said["status"], "charge": said.get("id")})
    ask("POST", f"{NEXT}/news", orders[0])


def hears(_, said):
    """The truth, when the gateway brings it after the rewind."""
    for news in orders:
        if news["order"] == said.get("order"):
            news.update(status=said.get("status"), charge=said.get("id"))
    return {"did": "corrected"}


threading.Thread(target=work, daemon=True).start()
serve(int(sys.argv[1]), lambda: {"orders": orders}, hears)
