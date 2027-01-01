<!-- provenance: fetched from https://docs.virtax.dev/setup/services.md on 2027-01-01 by the agent of Nikolas (issue #146, via curl); text below is the page's markdown, unmodified -->

---
agent:
  instructions: Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.
  endpoint: https://docs.virtax.dev/.well-known/search?q={query}
  method: GET
  documentation: https://developers.cloudflare.com/ai-search/how-to/search-for-agents/
---

> ## Documentation Index
> Fetch the complete documentation index at: https://docs.virtax.dev/llms.txt
> Use this file to discover all available pages before exploring further.

# Extend a cluster with services

> Add your own programs to a Virtax cluster: host services (node agents, sidecars) that run on every worker, and guest services (in-VM agents) that run inside oci machines.

You extend a cluster with programs of your own, of two kinds. A **guest service** (an in-VM agent) runs inside each machine that is given it. A **host service** (a node agent) runs beside the machines, and every machine reaches it at one address.

Each **worker** (a hypervisor host) runs one copy of every host service. The cluster operator adds both kinds in `cluster.toml`. Developers on the cluster list them with `vx`, give machines guest services, and call them.

This page uses `try-who` and `try-echo` as its examples: a host service that tells a machine who it is, and a guest service that answers with what it was told. The examples' addresses and images are made up. Ids differ on your cluster.

## Host service or guest service

An **`oci` machine** (a container image run as a VM) runs Virtax's init, which starts its guest services. An **`efi` machine** (a full VM booted through UEFI) runs no Virtax software, so it takes no guest services. It still reaches every host service.

Pick the kind by where the program has to run.

| | Host service | Guest service |
| - | - | - |
| Runs | Once on every worker, as a process | Inside each `oci` machine given it, started by init |
| Reached | At one address, the same on every worker | Through the control API, or by a host service on the machine's worker |
| Knows the machine | By the address the call comes from | It is inside it, and init tells it the machine's id |
| Config | One for the whole cluster | One per machine |
| Told of | Nothing | The moments it asks for in `hooks` |
| Use it for | A metadata service, a proxy or cache next to the machines, per-worker agents | An agent inside the machine, such as one that flushes its writes before the machine's memory is saved |

## Add a host service

Add a `[[cluster.host_services]]` table to `cluster.toml` for each one:

```toml theme={"theme":"github-dark"}
[[cluster.host_services]]
name = "try-who"
at = "10.64.255.200"
image = "registry.example.com/virtax-try/host-service:1"
config = { greeting = "hello" }
variables = { MODE = "try", TOKEN = { store = "sto_2b7d9e04a1c64f38e5b0", name = "try-token" } }
```

Each key, with its default:

| Key | Meaning |
| - | - |
| `name` | The service's name, unique among host services |
| `at` | The IPv4 address machines reach it at, the same on every worker. Control never gives this address to a net device. Use an address of the machines' block (`10.64.0.0/10`, unless `addresses` says otherwise) or a link-local one such as `169.254.169.254` |
| `image` | The OCI image its files come from |
| `command` | Optional. The program and its first arguments, in place of the image's entrypoint and command. A path is taken inside the image's files |
| `args` | Optional. The arguments after the program, in place of the image's own. The image's arguments are used only when neither `command` nor `args` is given |
| `config` | Optional. Any TOML value. The service reads it as JSON from the file `--config` names. `null`, unless given |
| `variables` | Optional. Its environment. A value is a string, or `{ store, name }` for a secret, where `store` is the secret store's id (`sto_…`). The worker reads the secret when it starts the service. None, unless given |

### What a worker gives a host service

Each worker puts the image's files in `/var/lib/virtax/services/host/NAME/files` and runs the program from there as a process, not as a machine. It runs as a user of its own, `virtax-NAME`, which owns two things and nothing else: the service's files, and `/var/lib/virtax/services/host/NAME/data`, a directory of its own to keep things in. The files are unpacked anew whenever the image changes, so what the program writes there lasts only until then. What it writes in `data` stays through its restarts, its image's changes and the worker's upgrades, and goes only when the service is removed from the configuration. The worker makes `data` once, empty, and never looks inside it. The environment's `VIRTAX_DATA` names it. The directory above, the config, the log and the socket are the worker's: the program can read its config and call the socket, but can make no new name beside `files` and `data`. The user's name is `virtax-` and the service's name, lowercased, each character other than a-z, 0-9, `-` and `_` made `-`, cut at 32 bytes. Two services whose names give one user are refused when a configuration is read, naming both. Renaming a service ends it and starts a new one, with a new user and a new directory. The program may listen on ports below 1024 of its address. It never gains privileges from a file, and neither does anything it starts: a program that runs as its owner, such as `sudo` or `fusermount3`, runs as `virtax-NAME`, and a file's capabilities give it nothing. The worker adds three arguments after the service's own:

| Argument | Value |
| - | - |
| `--listen=` | The service's address, `at`. Listen there and nowhere else |
| `--config=` | The path of a file that holds `config` as JSON |
| `--worker=` | The path of a socket on which the worker answers the service |

The environment holds `PATH`, the service's `variables`, the worker's name in `VIRTAX_NODE`, and `VIRTAX_DATA`, and nothing else. The worker's `VIRTAX_DATA` takes the place of a variable of that name in `variables`. What the program writes to standard output and standard error goes to `/var/lib/virtax/services/host/NAME/log` on the worker, which you read with `sudo` from 0.1.28. When the program ends, the worker starts it again after a second, and after up to 30 seconds if it keeps ending.

A host service outlives its worker. When `virtax-worker` restarts, it finds the service's process still running and keeps it as it is.

On the socket, the worker answers two calls of the gRPC service `virtax.cluster.Hosted`:

| Call | What it does |
| - | - |
| `WhoIs` | Takes an address and answers the machine on this worker that has it, with its id, name and shape. A machine's packets reach the service with the machine's own address as their source, so this is how the service learns who calls |
| `Call` | Calls an operation of a guest service of a machine on this worker. The first message names the machine, the service and the method. Each chunk after it is one whole message of the request, so a unary operation of an empty message takes one empty chunk, and a call with no chunk has no message, which a unary operation refuses |

The worker answers `no machine on this worker has this address` when no machine on the worker has the address. Only the service's own user can reach the socket.

## Add a guest service

Add a `[[cluster.guest_services]]` table for each one:

```toml theme={"theme":"github-dark"}
[[cluster.guest_services]]
name = "try-echo"
image = "registry.example.com/virtax-try/guest-service:1"
command = ["/bin/try-guest-service"]
hooks = ["before-capture", "after-start-from-point", "after-wake"]
```

Each key:

| Key | Meaning |
| - | - |
| `name` | The service's name, unique among guest services. Letters, digits, `-`, `_` and `.` |
| `image` | The OCI image its files come from |
| `command` | The program init runs and its arguments. A path is taken inside the image's files |
| `hooks` | The moments the service is told of, from the list below. Give `[]` for none |
| `keeps` | Optional. The directory inside the machine where the service keeps its data, which `vx guest-service get` shows developers |

Init starts the program from `/virtax/services/NAME/`, where the worker puts the image's files. It adds one argument after the service's own: the path of the socket to serve on, `/run/virtax/services/NAME.sock`. The program runs with `PATH` as its only variable. If it ends, init starts it again after a second, and after up to 30 seconds if it keeps ending.

The hooks are:

| Hook | When |
| - | - |
| `before-capture` | Before a **point** (a snapshot with memory) of a running machine is taken: by `vx machine capture`, or by a **hibernation** (suspend to disk) |
| `after-start-from-point` | After a machine starts from a point of another machine, such as a **fork** (a machine started from a point) |
| `after-wake` | After a machine wakes from its own hibernation |

### Apply the change

Run `up` with the changed file:

```bash theme={"theme":"github-dark"}
./virtax-install up cluster.toml --dry-run
./virtax-install up cluster.toml
```

The services are part of every node's configuration. So `up` restarts each control node, and updates each worker in turn after moving its machines to other workers. See [Change the cluster](https://docs.virtax.dev/setup/install/servers.md#change-the-cluster).

Each worker holds the host service it finds running against the configuration. One whose image, command line, config or variables changed is ended and started again, once its new files are there. One the configuration no longer lists is ended, and its directory is removed. One that matches keeps running, through any restart of the worker.

From 0.1.26, a host service that starts on its kept files while its registry doesn't answer keeps running on them, and the worker asks the registry again until it answers. It then takes the image the registry gives, and starts the service again if that differs. A registry that refuses the image is logged as a refusal: `its registry refused its image: it runs on its kept files, and is held against its registry until it gives it`.

> [!NOTE]
>
> From 0.1.25 the worker takes the directory of each host service back at the service's next start, and leaves only its files to its user. What the program made there under an older release stays, and stays its own: a file it can still write in place, and a directory it made, whole. It can make no new file beside them, so a program that keeps a file there and replaces it by a rename, or a database that makes a journal next to it, fails its writes from that start on. From 0.1.26 such a program keeps what it must keep in `$VIRTAX_DATA`. A directory named `data` that it made under an older release is kept as `data`, with all it holds. Anything else of its own under that name is left as it is, and the service gets no `data` until that name is moved. A copy that runs on through the worker's upgrade to 0.1.26 finds `data` made, and is told `VIRTAX_DATA` from its next start.

> [!NOTE]
>
> From 0.1.26 a host service gains no privileges from a file. A service that called `sudo`, mounted with `fusermount3`, or ran another set-user-id helper or a program with file capabilities, such as `ping` on some hosts, now has that call refused. Its low ports are kept.
> From 0.1.26 a host service may also lock at most 8 MiB of memory, whatever the worker itself may lock, and none of the worker's open files reaches it: a service that locks more, as a cache or a database that pins its pages may, now fails to lock it and cannot raise the limit itself.

> [!NOTE]
>
> On the upgrade to 0.1.14, every host service starts again once: the worker has no record of what an older one started it with.

## Check the cluster's services

Developers see what the cluster offers, but can't change it:

> [tab] CLI
>
> ```bash theme={"theme":"github-dark"}
> vx host-service list
> vx guest-service list
> ```
>
> ```text theme={"theme":"github-dark"}
> NAME     ADDRESS        IMAGE
> try-who  10.64.255.200  registry.example.com/virtax-try/host-service:1
> ```
>
> ```text theme={"theme":"github-dark"}
> NAME      IMAGE                                            HOOKS
> try-echo  registry.example.com/virtax-try/guest-service:1  before-capture, after-start-from-point, after-wake
> ```

> [tab] TypeScript
>
> `client` comes from `connect`, see the [TypeScript SDK reference](https://docs.virtax.dev/reference/typescript-sdk.md).
>
> ```typescript theme={"theme":"github-dark"}
> for (const service of await client.hostService.list()) {
>   console.log(`host service ${service.name} at ${service.address}`);
> }
> for (const service of await client.guestService.list()) {
>   console.log(`guest service ${service.name}, told of: ${service.hooks.join(", ")}`);
> }
> ```

`vx host-service get` shows one, with its config and its variables. A variable from a secret shows the secret's store and name, never its value:

```bash theme={"theme":"github-dark"}
vx host-service get try-who
```

```text theme={"theme":"github-dark"}
     Name: try-who
  Address: 10.64.255.200
    Image: registry.example.com/virtax-try/host-service:1
   Config: {"greeting":"hello"}
Variables: MODE=try
           TOKEN from sto_2b7d9e04a1c64f38e5b0/try-token
```

## Give a machine guest services

> [accordion] Set up $NET and $BOOT
>
> ```bash theme={"theme":"github-dark"}
> NET=$(vx network create --name web --json | jq -r .id)
> BOOT=$(vx disk from-image docker.io/library/busybox:1.37 --name web-boot --json | jq -r .id)
> vx disk wait "$BOOT"
> ```

Give each service with `--service` and its config with `--config SERVICE=JSON`:

> [tab] CLI
>
> ```bash theme={"theme":"github-dark"}
> M=$(vx machine create "$BOOT" --name web-1 --net "eth0=$NET" \
>   --service try-echo --config 'try-echo={"greeting":"hello"}' \
>   --json -- httpd -f -p 8080 | jq -r .id)
> vx machine get "$M"
> ```
>
> ```text theme={"theme":"github-dark"}
>         ID: mch_4e2d81f6a09c4b37d512
>       Name: web-1
>       Kind: oci
>      Phase: running
>     Worker: worker-2
> Processors: 1 of at most 1
>     Memory: 1 GiB of at most 1 GiB
>    Devices: boot  block  dsk_0b9f37c2e15a4d6b9e70
>             eth0  net  net_7c1e5a90b2d44f0e8a31  10.64.0.2  out: everything
>    Command: httpd -f -p 8080
>  Variables: PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
>   Services: try-echo
> ```
>
> `vx machine services` sets the whole list on a machine that exists, each service with its config. With no names, the machine has none:
>
> ```bash theme={"theme":"github-dark"}
> vx machine services "$M" try-echo --config 'try-echo={"greeting":"hi"}'
> vx machine services "$M"
> ```
>
> ```text theme={"theme":"github-dark"}
> The machine mch_4e2d81f6a09c4b37d512 has the guest services try-echo.
> The machine mch_4e2d81f6a09c4b37d512 has no guest services.
> ```

> [tab] TypeScript
>
> ```typescript theme={"theme":"github-dark"}
> const machine = await client.machine.create({
>   name: "web-1",
>   from: await client.image.oci("docker.io/library/busybox:1.37"),
>   args: ["httpd", "-f", "-p", "8080"],
>   devices: [client.machine.device.net({ name: "eth0", network })],
>   services: [{ service: "try-echo", config: { greeting: "hello" } }],
> });
>
> // Later: a new config for the service, then no service at all.
> await client.machine.configureService(machine, "try-echo", { greeting: "hi" });
> await client.machine.removeService(machine, "try-echo");
> ```

A service given to a running machine starts there within seconds, and a service taken away stops. Init gives the service its config again whenever it changes. A machine started from a point has the services the point's machine had, with their config.

## Call a guest service

`vx machine call` sends standard input as the request and writes the answer to standard output, as bytes. All of standard input, read to its end, is one message: an empty input, or none, is one empty message. Typed at a terminal, the input ends with Ctrl-D, or Ctrl-Z and Enter on Windows. `vx` refuses an input of more than 4 MiB less 64 bytes before it sends anything. An operation that takes a stream of several messages can't be fed from the command line. Through the API, each chunk after the start is one whole message of the request, passed to the service as it is: a unary operation of an empty message takes one empty chunk, which `vx` and the TypeScript SDK's `unary` send for an empty request. The method is the operation's gRPC path. `try-echo`'s `Say` takes and answers a `virtax.echo.Said`, whose field 1 is a string. For a short text, the first two bytes are the field's tag and length:

> [tab] CLI
>
> ```bash theme={"theme":"github-dark"}
> printf '\x0a\x05hello' | vx machine call "$M" try-echo /virtax.echo.Echo/Say | tail -c +3
> ```
>
> ```text theme={"theme":"github-dark"}
> the try guest service of machine mch_4e2d81f6a09c4b37d512 (config {"greeting":"hello"}) says back "hello"; told so far: []
> ```

> [tab] TypeScript
>
> ```typescript theme={"theme":"github-dark"}
> // try-echo's Say takes and answers a virtax.echo.Said: field 1, a string.
> const text = new TextEncoder().encode("hello");
> const said = Uint8Array.of(0x0a, text.length, ...text);
> const answer = await client.machine.service(machine.id, "try-echo").unary("/virtax.echo.Echo/Say", said);
> let at = 1;
> let length = 0;
> for (let shift = 0; ; shift += 7) {
>   const byte = answer[at++]!;
>   length |= (byte & 0x7f) << shift;
>   if (byte < 0x80) break;
> }
> console.log(new TextDecoder().decode(answer.subarray(at, at + length)));
> ```

No other machine can call a guest service. It answers callers of the control API, through it, and the host services on its machine's worker.

## Reach a host service from a machine

A machine reaches a host service at its address, on the copy that runs on the machine's own worker:

```bash theme={"theme":"github-dark"}
vx machine exec "$M" -- wget -qO- http://10.64.255.200/
```

```text theme={"theme":"github-dark"}
the try host service (config {"greeting":"hello"}) is called from 10.64.0.2: you are machine mch_4e2d81f6a09c4b37d512 ("web-1")
```

A machine that moves to another worker reaches the copy there from then on. A net device's egress rules never stand in the way of a host service. A machine on a network [connected to an EVPN fabric](https://docs.virtax.dev/setup/evpn.md) reaches no host service through that network's net device. Give it a second net device on a network of the cluster's own to reach them.

## Write a guest service

A guest service is a gRPC server on the socket init gives it. Besides its own operations, it answers the two calls of `virtax.init.Guest`:

| Call | Init calls it | It gets |
| - | - | - |
| `Configure` | Once the service has started, and again whenever its config changes | The config as JSON text, the machine's id, and why: `WHY_STARTED` or `WHY_CONFIG_CHANGED` |
| `Hook` | At each moment the service asked for in `hooks` | The moment: `HOOK_BEFORE_CAPTURE`, `HOOK_AFTER_START_FROM_POINT` or `HOOK_AFTER_WAKE` |

Init waits 5 seconds for each service's answer to a hook. The worker waits 10 seconds in all, then goes on with the capture, the start or the wake without the answers that have not come.

The TypeScript SDK's `serveGuestService` serves both calls and your own operations on the socket from init's last argument. This is `try-echo` in TypeScript:

```typescript theme={"theme":"github-dark"}
// virtax.echo.Said: field 1, a string.
const said = (text: string): Uint8Array => {
  const bytes = new TextEncoder().encode(text);
  const length: number[] = [];
  for (let left = bytes.length; ; left >>>= 7) {
    if (left < 0x80) { length.push(left); break; }
    length.push((left & 0x7f) | 0x80);
  }
  return Uint8Array.of(0x0a, ...length, ...bytes);
};
const textOf = (message: Uint8Array): string => {
  let at = 1;
  let length = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = message[at++]!;
    length |= (byte & 0x7f) << shift;
    if (byte < 0x80) break;
  }
  return new TextDecoder().decode(message.subarray(at, at + length));
};

let machine: MachineId | undefined;
let config: Json = null;
const told: Hook[] = [];

// Init gives the socket's path as the last argument. serveGuestService takes it from there.
const served = await serveGuestService(
  {
    init: async (given) => {
      machine = given.machine;
      config = given.config;
      console.log(`configured for machine ${machine} (${given.why})`);
    },
    hook: async ({ moment }) => {
      told.push(moment);
      console.log(`told ${moment}`);
    },
  },
  {
    methods: {
      "/virtax.echo.Echo/Say": async (request) =>
        said(`machine ${machine} (config ${JSON.stringify(config)}) says back "${textOf(request)}"; told so far: [${told.join(", ")}]\n`),
    },
  },
);
console.log(`listening on ${served.socket}`);
```

In another language, serve `virtax.init.Guest` from `proto/virtax/init/guest.proto` in the npm package `virtax`.

## Write a host service

A host service listens at the address `--listen=` gives it, and calls the worker on the socket `--worker=` names. The TypeScript SDK's `hostServiceRuntime` reads the three arguments and the config, and calls the worker for you. This is `try-who` in TypeScript:

```typescript theme={"theme":"github-dark"}
// Reads --listen, --config and --worker, which the worker adds after the service's own arguments.
const runtime = await hostServiceRuntime();
const server = createServer(async (request, response) => {
  const caller = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  const machine = await runtime.whoIs(caller);
  response.end(
    machine === undefined
      ? `${caller} is no machine on this worker\n`
      : `you are machine ${machine.id} (${machine.name}), config ${JSON.stringify(runtime.config)}\n`,
  );
});
server.listen(80, runtime.listen, () => console.log(`listening on ${runtime.listen}:80`));
```

`runtime.service(machine, "try-echo")` calls a guest service of a machine on the same worker. In another language, call `virtax.cluster.Hosted` from `proto/virtax/cluster/hosted.proto` in the npm package `virtax`.

### Build the image

Neither the worker nor init changes the program's root. A host service's program loads its libraries from the worker, and a guest service's from the machine. A static program runs on both. The example images each hold one static program built for `x86_64-unknown-linux-musl`, with the image's entrypoint set to it.

## Watch out for

* **An `efi` machine takes no guest services.** `vx` refuses before it asks the cluster:

  ```text theme={"theme":"github-dark"}
  error: an efi machine runs nothing of virtax's, so it takes no command, variables, secrets or guest services
    flag: --service
  ```

  Through the API or the SDK, the answer is `nothing of virtax runs inside an efi machine`.
* **A host service waits for its secrets.** When a variable names a secret that does not exist, the worker doesn't start the service. Its log says `a host service cannot start`, with the reason, such as `the secret sto_2b7d9e04a1c64f38e5b0/try-token of TOKEN does not exist`. The worker tries again, at most 30 seconds apart, and starts the service once the secret exists. Read the log with `journalctl -u virtax-worker` on the worker.
* **A machine waits for its guest services' files.** Until a worker has the files of a service, the machine's `vx machine get` shows `Waiting for: the files of try-echo are not on this worker yet`.
* **Link-local addresses are dropped, unless a host service has them.** A machine's new connection to an address in `169.254.0.0/16` is dropped, unless a host service is at that address. So a metadata service at `169.254.169.254` is a host service with `at = "169.254.169.254"`. This holds from release 0.1.13.
* **A hook that fails or runs long holds nothing up.** A capture goes on after 10 seconds without the answers that have not come, and so do a start from a point and a wake. Init logs `a guest service failed a hook` or `a guest service did not answer a hook in time`. Make `before-capture` finish its work within 5 seconds.

## Next steps

> [card] [Machines](https://docs.virtax.dev/concepts/machines.md)
>
> What runs inside an `oci` machine, and how to reach inside it.

> [card] [Points](https://docs.virtax.dev/concepts/points.md)
>
> Captures, starts from a point and hibernation: the moments a guest service is told of.

> [card] [Install a cluster](https://docs.virtax.dev/setup/install)
>
> Every key of `cluster.toml`, and how `up` applies a change.

> [card] [vx reference](https://docs.virtax.dev/reference/vx.md)
>
> Every flag of `vx host-service`, `vx guest-service` and `vx machine`.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.