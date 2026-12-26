"""A buyer. It never speaks to the shop or the bank. When the warehouse has run out of something, it orders a new one from the factory."""
import os
import sys

from common import ask, serve

FACTORY = os.environ["FACTORY"]
ordered = []


def hears(path, said):
    number = int(path.split("/")[-1])
    ordered.append({"order": number, "what": said["what"]})
    ask("POST", f"{FACTORY}/v1/orders", {"order": number, "what": said["what"]})
    return {"did": "ordered"}


serve(int(sys.argv[1]), lambda: {"ordered": ordered}, hears)
