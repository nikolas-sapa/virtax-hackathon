# Calls a website COUNT times, one after another, and says how long each took.
#
#   python3 load-client.py URL COUNT [OUT]
#
# With OUT it writes the JSON there (as NAME.new first, then renames it), else it prints it.
# The times are of whole calls: connect (and the TLS handshake, when the URL is https), request, answer.
# With UNVERIFIED=1 the certificate is not checked: for the stand-in website's own, on the server itself.
# With KEEP=1 one connection is kept for all the calls, instead of a fresh one each time: the two baselines
# of what a connection costs. Plain Python, for it runs in the machine too, on the image that runs the relay.
import http.client, json, os, ssl, sys, time
import urllib.request
from urllib.parse import urlsplit

url, count, out = (sys.argv + [None] * 4)[1:4]
if not url or not count or not count.isdigit():
    print("usage: python3 load-client.py URL COUNT [OUT]")
    sys.exit(2)
count = int(count)
took, failed = [], 0
kept = None
if os.environ.get("KEEP") == "1":
    parts = urlsplit(url)
    context = None
    if os.environ.get("UNVERIFIED") == "1":
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    connect = http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection
    kept = connect(parts.netloc, context=context)
for step in range(count):
    began = time.monotonic()
    try:
        if kept is not None:
            kept.request("POST", parts.path or "/", body=json.dumps({"step": step}), headers={"Content-Type": "application/json"})
            answer = kept.getresponse()
            answer.read()
            if answer.status != 200:
                failed += 1
        else:
            call = urllib.request.Request(url, json.dumps({"step": step}).encode(), {"Content-Type": "application/json"})
            context = None
            if os.environ.get("UNVERIFIED") == "1":
                context = ssl.create_default_context()
                context.check_hostname = False
                context.verify_mode = ssl.CERT_NONE
            with urllib.request.urlopen(call, context=context) as answer:
                answer.read()
                if answer.status != 200:
                    failed += 1
    except Exception:
        failed += 1
    took.append((time.monotonic() - began) * 1000)
if kept is not None:
    kept.close()
took.sort()
wall_ms = sum(took)
result = {
    "url": url,
    "requests": count,
    "failed": failed,
    "req_per_s": round(count / wall_ms * 1000, 2),
    "median_ms": round(took[count // 2], 2),
    "p95_ms": round(took[min(count - 1, int(count * 0.95))], 2),
    "slowest_ms": round(took[-1], 2),
}
if out is None:
    print(json.dumps(result))
else:
    with open(f"{out}.new", "w") as f:
        json.dump(result, f)
    os.rename(f"{out}.new", out)
