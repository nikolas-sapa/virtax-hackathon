"""A bookkeeper. It never speaks to the shop or the bank, and writes down what the warehouse tells it."""
import sys

from common import serve

entries = []


def hears(_, said):
    entries.append(said)
    return {"entries": len(entries)}


serve(int(sys.argv[1]), lambda: {"entries": entries, "paid": sum(entry["status"] == "paid" for entry in entries)}, hears)
