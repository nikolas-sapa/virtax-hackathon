# 18 — The security audit

23 December 2026, for [#56](https://github.com/nikolas-sapa/virtax-hackathon/issues/56). What we claim, how we checked it, and what we found.

| Claim | How we checked | Result |
|---|---|---|
| No secret was ever committed | Every commit message and every version of every file, on all branches and pull requests, searched for the keys of nine services, private keys, JSON web tokens and long random strings. A fake one of each kind was planted first, and all were found. | None. No `.env`, certificate, cluster file or `.virtax-state/` either |
| No workflow prints a key | Each workflow read, and the whole public log of two runs searched for long random strings | None. `bench` did not mask the key, though it never printed it. It masks it now |
| The key to virtax is seen by root and its owner only | Every place that handles it read | **It was not, see below.** Repaired |
| A fresh clone holds no real credential | The demo and its tests run with `ANTHROPIC_API_KEY=none` and a stand-in for the model | Holds. On 24 December the repository had no secrets. `real-ai.yml`, which only a person starts, can use one: `ANTHROPIC_API_KEY`. It looks for that key in the server's log and in the results before it keeps them. Everyone who may push here can use the key, so it needs a low spending limit |
| No key in the cluster file or the docs | The same search, and `infra/virtax-up.sh` read | Holds. The cluster file is made on the server, for its owner's eyes only |
| Nothing leaves until a person commits | Kill-tests 3, 4, 5, 6 and 9 on a real virtax 0.1.19, on GitHub's servers, with the gateway and the undo killed on the way | Holds |
| An agent's machine reaches the gateway and nothing else | Kill-test 3 asks from inside for an address outside, a name outside, the cloud's metadata and virtax's own API | Holds |
| Nothing leaves until a person commits — except to the sites that a person named to be asked at once | [The gateway's tests](../test/gateway.test.ts): a site that is not named is still held, and so is every method that was not named; a named site's requests leave at once, and an answer that comes in pieces reaches the program in pieces; the key goes out from the gateway alone; a gateway killed after a request was written down and before it left sends nothing, and everything else stays held; what `undo review` counts is what the site received; the undo of a branch names what had already left | Holds, with the named exception — see below |
| No known hole in what we install | `npm audit` | 0 |

## What we found and repaired

- **The key was on the command line.** `sudo env VIRTAX_API_KEY=… node src/cli.ts` shows the key to everyone on the server who runs `ps`, and
  `sudo` writes it to the server's log. It is now passed with `sudo --preserve-env`, which names the variable and not its value. The `virtax`
  workflow looks for the key in the whole log of the server after every kill-test. With the old way,
  [that check fails](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51429882912): the key was there.
- **A program that sent more than 256 KiB could miss the reason.** The gateway refused it with `413` and hung up while the program still sent,
  so some saw a broken connection and no answer. Nothing was held or sent by it. A test that failed now and then showed it. Now the answer
  is given at once, and the gateway hangs up when the program is done, after 32 MiB, or after 10 seconds.

## The sites that are asked at once

24 December 2026, for [#78](https://github.com/nikolas-sapa/virtax-hackathon/issues/78). This is the one exception to "nothing leaves until
a person commits", and a person digs it themselves: in the gateway's set-up they name a site, and the methods of it, whose requests are
**asked at once** — `SITES="api.anthropic.com:POST"` in `infra/up.sh`. What a program in the machine sends to such a site leaves the moment
it is asked, and its true answer comes back, in pieces if the site answers in pieces.

**The honest cost, plainly:** what an agent writes to its model leaves before anyone has reviewed it, and an undo of the branch does not
take it back — the model has already read it. The gateway writes every such request down before the first byte leaves, so `undo review`
says how many went out and to where, and an undo names what had already left; but saying so is all it can do.

**The model's key stays in the gateway.** The route names a variable, as every route's credential does, and the gateway reads it there and
puts it in the request itself. A machine is never given it. What a program brings of its own — an `authorization` header, a cookie — is
left out, named in the audit, and never reaches the site. A machine that lies about where it is going gets nowhere: only a site that was
named is asked at once, and every other request is held exactly as before.

## If the key to virtax leaks

It is the key in `.virtax/.virtax-state/api-key`. Virtax has no smaller keys: its documentation says that
["every API key, can call every operation"](https://docs.virtax.dev/setup/configure.md). We found one that it cannot, below.

**Whoever has it, and can reach port 7400 of the server, can:**

- run commands in every machine, and read its files and memory;
- stop and remove machines, saves and disks, so that an undo has nothing to go back to;
- start machines of their own that may reach the internet;
- give such a machine a secret of the cluster's store, and read it there. **So a credential that a route uses is lost as well**, and
  its owner can be charged without our gateway.

**They cannot make themselves another key.** We tried, and virtax refused: "only a person who is signed in can do this, not an API key"
([the run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51430928427)). Nobody signs in to the virtax that our scripts install.

**They cannot commit.** Committing goes through a socket that only root on the server may open, and this key does not open it. What an agent asked
for stays held.

**What to do, on the server:**

```sh
control() { sudo virtax-control --config /etc/virtax/control.toml "$@"; }
control key --name new        # says the new key's id, then the key
control keys                  # the ids of all of them
control revoke OLD_ID         # each one but the new
```

We tried this once, on 23 December, on a GitHub server with virtax 0.1.19 and one control node: `revoke` took 25 ms, and the very next call
with the old key was refused. The installer's own key can be revoked like any other, and a new one made on the server without having any.
([The run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51430161240).)

Then:

1. Put the new key in `.virtax/.virtax-state/api-key`, and run `source .virtax/env && infra/watcher.sh`, for the watcher keeps a copy.
2. Look through `vx machine list`, and stop what is not yours: a machine they started goes on without the key.
3. Replace every credential that the cluster's store holds, where it was issued.

## What the server's owner must see to

- **Close port 7400 to the internet.** The API listens on the server's own address, without TLS, and virtax's installer
  [changes no firewall](https://docs.virtax.dev/setup/install/servers.md). On Google Cloud, no rule of the network may let it in.
- Whoever is root on the server, or in its `docker` group, can commit. That is the person we mean, and there is no second lock.

## What we did not check

- virtax itself, and the wall between a machine and the server. We trust it.
- The team's own cluster on Google Cloud: its firewall, its keys and its Terraform are not in this repository.
- GitHub's own search for secrets, and its refusal of a push that holds one. Only the repository's owner can see whether they are on.
