"""It counts, twenty times a second, in memory, and never speaks to anyone: nothing of the lie can reach it.

That it never stops, and its count never falls, is how the bench knows the machines that were not touched."""
import sys
import threading
import time

from common import serve

count, pause = 0, 0.0


def work():
    global count, pause
    last = time.time()
    while True:
        time.sleep(0.05)
        count, now = count + 1, time.time()
        last, pause = now, max(pause, now - last)


threading.Thread(target=work, daemon=True).start()
serve(int(sys.argv[1]), lambda: {"count": count, "longest_pause_ms": round(pause * 1000)})
