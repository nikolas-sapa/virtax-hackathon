"""A warehouse. It takes what was sold from the shelf and asks the courier to come. When it takes the last one, it tells the buyer."""
import json
import os
import sys

from common import ask, serve

COURIER, BUYER = os.environ["COURIER"], os.environ["BUYER"]
orders = {str(order["order"]): order for order in json.loads(sys.argv[2])}
shelf = {"city bicycle": 1, "helmet": 6}
sold = []


def hears(path, said):
    number = path.split("/")[-1]
    what = orders[number]["what"]
    shelf[what] -= 1
    sold.append({"order": int(number), "what": what, "charge": said["charge"]})
    ask("POST", f"{COURIER}/v1/parcels", {"order": int(number), "to": said["customer"], "what": what, "charge": said["charge"]})
    if shelf[what] == 0:
        ask("POST", f"{BUYER}/needed/{number}", {"what": what})
    return {"did": "packed"}


serve(int(sys.argv[1]), lambda: {"shelf": shelf, "sold": sold}, hears)
