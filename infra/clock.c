// The clock host service: the smallest honest answer to "what does a program see when it asks
// the time on a machine that was forked while mid-request?" (issue #136).
//
// It is a virtax host service (docs.virtax.dev/setup/services.md, copied verbatim in
// sources/virtax-docs-services.md): the worker runs it as a process on every worker, at one
// address the machines reach, and adds --listen=, --config= and --worker= after the command.
// A machine asks http://<at>/now and is answered with the worker's own clocks, so what the
// machine's kernel says and what the host says can be compared across a fork:
//
//   {"unix":1767225600.123456,"mono":98765.432100,"caller":"10.64.3.7"}
//
// /now?wait=N holds the answer for up to 10 seconds first, so a machine can be forked while a
// request is in flight. The worker's word for who calls is not needed here: the machine's
// packets arrive with the machine's own address as their source (services.md, WhoIs), and the
// address is all the measurement asks for. Clocks come straight from the kernel of the worker:
// CLOCK_REALTIME for the wall time, CLOCK_MONOTONIC for a clock a fork cannot set back.
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#define PORT 80
#define WAIT_CAP 10 // a hold longer than this would stall the kill-test's watch for nothing

static double seconds(clockid_t which) {
    struct timespec ts;
    if (clock_gettime(which, &ts) != 0) return -1.0;
    return (double)ts.tv_sec + (double)ts.tv_nsec / 1e9;
}

static void answer(int fd, const char *caller, const char *status) {
    double unix_time = seconds(CLOCK_REALTIME), mono = seconds(CLOCK_MONOTONIC);
    char body[256], head[256];
    int len = snprintf(body, sizeof body,
                       "{\"unix\":%.6f,\"mono\":%.6f,\"caller\":\"%s\"}\n", unix_time, mono, caller);
    if (len < 0) len = 0;
    int hlen = snprintf(head, sizeof head,
                        "HTTP/1.1 %s\r\nContent-Type: application/json\r\n"
                        "Content-Length: %d\r\nConnection: close\r\n\r\n",
                        status, len);
    if (hlen > 0) (void)!write(fd, head, (size_t)hlen);
    (void)!write(fd, body, (size_t)len);
}

static void serve(int fd, const struct sockaddr_in *peer) {
    char caller[INET_ADDRSTRLEN] = "?";
    if (!inet_ntop(AF_INET, &peer->sin_addr, caller, sizeof caller)) caller[0] = '?';
    char request[2048];
    ssize_t got = read(fd, request, sizeof request - 1);
    if (got <= 0) { close(fd); return; }
    request[got] = '\0';
    double asked = seconds(CLOCK_MONOTONIC);

    char path[512] = "";
    if (sscanf(request, "GET %511[^ ]", path) != 1) { close(fd); return; }
    const char *wait = strstr(path, "wait=");
    int holding = 0;
    if (wait) {
        holding = atoi(wait + 5); // no digits at all gives 0, which holds nothing
        if (holding < 0) holding = 0;
        if (holding > WAIT_CAP) holding = WAIT_CAP;
        if (holding > 0) sleep((unsigned)holding);
    }
    printf("%.6f %s %s %s\n", asked, caller, path, holding ? "(held)" : "");
    fflush(stdout);
    if (strncmp(path, "/now", 4) == 0) {
        answer(fd, caller, "200 OK");
    } else {
        answer(fd, caller, "404 Not Found");
    }
    close(fd);
}

int main(int argc, char **argv) {
    const char *listen_at = NULL;
    for (int i = 1; i < argc; i++) {
        if (strncmp(argv[i], "--listen=", 9) == 0) listen_at = argv[i] + 9;
        // --config= and --worker= are the worker's other two arguments; the clock reads neither.
    }
    if (!listen_at) {
        fprintf(stderr, "clock: the worker names no --listen= address\n");
        return 1;
    }

    // A connection that answers slowly must not hold the next one: one process per ask.
    signal(SIGCHLD, SIG_IGN);
    int server = socket(AF_INET, SOCK_STREAM, 0);
    if (server < 0) {
        fprintf(stderr, "clock: no socket: %s\n", strerror(errno));
        return 1;
    }
    int one = 1;
    setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in at = {0};
    at.sin_family = AF_INET;
    at.sin_port = htons(PORT);
    if (inet_pton(AF_INET, listen_at, &at.sin_addr) != 1) {
        fprintf(stderr, "clock: --listen=%s is not an IPv4 address\n", listen_at);
        return 1;
    }
    if (bind(server, (struct sockaddr *)&at, sizeof at) != 0 || listen(server, 64) != 0) {
        fprintf(stderr, "clock: cannot listen on %s:%d: %s\n", listen_at, PORT, strerror(errno));
        return 1;
    }
    printf("clock listens on %s:%d\n", listen_at, PORT);
    fflush(stdout);

    for (;;) {
        struct sockaddr_in peer;
        socklen_t plen = sizeof peer;
        int fd = accept(server, (struct sockaddr *)&peer, &plen);
        if (fd < 0) {
            if (errno == EINTR) continue;
            fprintf(stderr, "clock: accept: %s\n", strerror(errno));
            continue;
        }
        pid_t child = fork();
        if (child == 0) {
            close(server);
            serve(fd, &peer);
            _exit(0);
        }
        close(fd); // in the parent as well: the child has its own
    }
}
