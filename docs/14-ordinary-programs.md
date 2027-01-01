# 14 — Ordinary programs

22 December 2026. A program that knows nothing of us calls `https://api.payments.example/…` as it always does. Its request is
held, shown for review, sent after a commit, and discarded by an undo, like any other effect. Kill-test 5
(`killtests/05-normal-programs.sh`) shows it on a real virtax with curl, wget, Python and Node, none of them changed.

## How

The machine stays as closed as before. `undo start` puts three things in it, before its first checkpoint, so every copy has them:

- `/etc/hosts` gives the websites' names the gateway's address;
- its list of trusted certificate authorities has one of ours, made on this server and trusted by these machines only. Programs
  with a list of their own (Node, Python's `requests`, git, the AWS tools) are told by their own standard settings;
- a small program that is used after an undo, see below.

The gateway answers under the website's name, and virtax's `WhoIs` still says which machine is asking. It keeps the method, path,
headers and body, whatever the body is, and the reviewer sees all of it. Headers that hold a program's own credentials, by their
names (any that ends in `authorization`, `auth`, `cookie`, `key`, `token`, `secret` or `password`), are neither kept nor sent, and the
reviewer is told: the gateway adds the real ones, which the machine never has. A credential under another name is kept and shown.

```sh
ROUTES='{ "api.example.com" = { url = "https://api.example.com" } }' SITES="api.example.com" infra/up.sh
```

## Two hard problems

### Programs send no key

Our own agents ask again with the same key when an answer is lost. Ordinary programs have none. If a checkpoint fell between
the moment we take a request and the moment the program has its answer, the copy would ask again and be held twice. So:

1. While a machine's gate is closed, new requests **wait**. They are not refused, and the ledger knows nothing of them.
2. The gate counts as closed only once every request we took has its answer read. A program shows that by closing the
   connection. Until then nothing is captured, and after two seconds the checkpoint fails and says why.
3. A request whose program gave up while waiting is dropped. It was never written down.

`src/lines.ts` does this. `test/histories.test.ts` has ordinary programs in its random histories, and notices when rule 2 is
taken out.

**A program that tries again says so.** When a program asks for a thing again, it sends the very request again with an
`Idempotency-Key` header, the same one each time it asks. The gateway keeps what a request was born with, and the very
same request again, under the same key, is answered from what we kept: the thing is done once. Without a key, or under
another, a retry is a new ask, and the thing may be done twice. A program that needs what the website would say cannot
have it said twice to the website without a key. The asks that go out at once, such as a question to a model, are kept
in the gateway's memory alone, and a retry of one asks again after the gateway has been killed
([doc 18, hole 6](18-security.md#the-seven-holes-and-which-are-closed)).

### A copy would wait for ever

A copy has another network address than the machine it came from. The Linux kernel leaves the old connections open, though
nothing will ever arrive on them. A program that was waiting for an answer, without a time limit of its own, waits for ever.
Kill-test 5 shows it: `curl` still waits in a plain copy.

So after every undo and fork we run [`guest/cut.c`](../guest/cut.c) in the new machine. It looks for connections whose own address the
machine no longer has, takes each from the process that holds it (`pidfd_getfd`), and shuts it down. The program sees what it
sees when any server breaks off, and if it tries again, that is held once.

A copy runs a moment before it has its new address, and until then none of its connections looks old. Our program used to look at
once. In 296 runs of kill-test 6 on 24 December it was too early once, and closed nothing: the program waited on, and a second
run of ours let it go. It is told the new address now, and waits for that first (`test/cut.test.ts`).

And virtax gives an address again once its machine is gone. With every undo the machine takes turns between two of them, so a copy from an old save could
get the very address that the machine had when it was saved. Then no connection looks old, and a program waits for ever again. Kill-test 12
found this on 24 December. The save knows the address, so now such a copy only keeps it taken until there is another copy, and goes. The job that
found it runs again on every pull request.

## What it does not do

- **An answer is a receipt.** The program gets `202` and "held", never an invented payment id. That is enough for e-mail,
  webhooks and "do this" calls. A program that needs what the website would say cannot go on, unless the route names
  a guess ([doc 15](15-guess-and-rewind.md)): the reviewer sees it as one, and it is taken back if it was wrong.
- **Reading is refused** (`403`). Letting reads through would let data out. It needs a route that says so, which is still to be built.
- **A kill of the gateway can still make a program ask twice.** So can a program that breaks off just after we took its request.
  Nobody can tell that from two real requests. Both are held, and the reviewer sees `SAME AS eff_7`.
- **A call that was waiting at a checkpoint breaks in the copy**, though not in the original. A program that never tries again fails there.
- **A request may have 256 KiB.** A larger one is refused with `413`, which the program can read however much it still sends, up to 32 MiB; and one that breaks off half-way is never held.
- **It does not reach everything:** programs that pin a certificate or have a fixed list; anything but HTTP/1.1; websites whose names we were
  not given, which stay closed; the old connections of containers inside the machine.
- **The machine's own first command starts before the names and the certificate are there.** Programs that call websites are to be started
  once `undo start` has returned.
