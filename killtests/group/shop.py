"""A shop. It charges the card of each order, one after the other, and tells the warehouse what the bank said."""
import json
import os
import sys
import threading

from common import ask, serve

BANK, WAREHOUSE = os.environ["BANK"], os.environ["WAREHOUSE"]
orders = json.loads(sys.argv[2])
done = []


def work():
    for order in orders:
        status, said = ask("POST", f"{BANK}/v1/charges", order)
        news = {"order": order["order"], "status": said["status"], "charge": said.get("id")}
        _, answer = ask("POST", f"{WAREHOUSE}/orders", news)
        done.append({**news, "warehouse": answer["did"]})


threading.Thread(target=work, daemon=True).start()
serve(int(sys.argv[1]), lambda: {"orders": done})
