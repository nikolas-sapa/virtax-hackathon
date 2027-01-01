"""A warehouse. It takes a paid order from the shelf, asks the courier to fetch it, and tells the bookkeeper about every order."""
import os
import sys

from common import ask, serve

COURIER, BOOKS = os.environ["COURIER"], os.environ["BOOKS"]
shelf = 10
heard = []


def hears(path, said):
    global shelf
    if path == "/stock":
        return {"left": shelf}
    heard.append(said)
    if said["status"] == "paid":
        shelf -= 1
        ask("POST", f"{COURIER}/v1/parcels", {"order": said["order"], "charge": said["charge"]})
    ask("POST", f"{BOOKS}/entries", said)
    return {"did": "packed" if said["status"] == "paid" else "put back"}


serve(int(sys.argv[1]), lambda: {"shelf": shelf, "heard": heard}, hears)
