"""It asks the warehouse once what is on the shelf, and then counts, twenty times a second, in memory."""
import os
import sys
import threading
import time

from common import ask, serve

count, pause = 0, 0.0
left = ask("GET", f"{os.environ['WAREHOUSE']}/stock")[1]["left"]


def work():
    global count, pause
    last = time.time()
    while True:
        time.sleep(0.05)
        count, now = count + 1, time.time()
        last, pause = now, max(pause, now - last)


threading.Thread(target=work, daemon=True).start()
serve(int(sys.argv[1]), lambda: {"left": left, "count": count, "longest_pause_ms": round(pause * 1000)})
