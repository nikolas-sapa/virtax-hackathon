"""A workshop. It gives each repair the next free day, and writes to the customer when to come."""
import os
import sys

from common import ask, serve

MAIL = os.environ["MAIL"]
free = ["Monday", "Tuesday", "Wednesday"]
booked = []


def hears(path, said):
    number, day = int(path.split("/")[-1]), free.pop(0)
    booked.append({"order": number, "day": day, "charge": said["charge"]})
    ask("POST", f"{MAIL}/v1/mails", {"order": number, "to": said["customer"], "text": f"Your repair is paid. Please bring your bicycle on {day}."})
    return {"did": f"booked for {day}"}


serve(int(sys.argv[1]), lambda: {"free": free, "booked": booked}, hears)
