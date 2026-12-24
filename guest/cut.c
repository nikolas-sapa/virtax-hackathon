/* Closes the connections that a copy of a machine brought along from the machine it was copied from.
 *
 * The copy has another address, so nothing will ever arrive on them, but the kernel leaves them open: a program that
 * waits for an answer without a time limit of its own would wait for ever. We take each such socket from the process
 * that has it and shut it down. The program then sees what it sees when any server breaks off.
 *
 *     cut [ADDRESS...]    the addresses of this copy
 *
 * Runs as root in the machine, once, right after a copy has started. The copy may still have the old address then, and
 * no connection would look like an old one. So it waits for the new ones first. Prints how many it closed. */
#include <arpa/inet.h>
#include <dirent.h>
#include <errno.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

/* The machine no longer has the address of our side of this connection. */
static int stale(int fd)
{
    struct sockaddr_storage at;
    socklen_t length = sizeof at;
    int type, listens;
    socklen_t size = sizeof type;

    if (getsockopt(fd, SOL_SOCKET, SO_TYPE, &type, &size) || type != SOCK_STREAM) return 0;
    size = sizeof listens;
    if (getsockopt(fd, SOL_SOCKET, SO_ACCEPTCONN, &listens, &size) || listens) return 0;
    if (getsockname(fd, (struct sockaddr *)&at, &length)) return 0;
    if (at.ss_family == AF_INET) ((struct sockaddr_in *)&at)->sin_port = 0;
    else if (at.ss_family == AF_INET6) ((struct sockaddr_in6 *)&at)->sin6_port = 0;
    else return 0;

    int probe = socket(at.ss_family, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (probe < 0) return 0;
    int gone = bind(probe, (struct sockaddr *)&at, length) && errno == EADDRNOTAVAIL;
    close(probe);
    return gone;
}

/* The process is on the machine's own network, not on that of a container inside the machine: a container has
 * addresses that the machine does not have, and its connections to other containers are alive. */
static int ours(int pid)
{
    char path[64];
    struct stat here, there;
    snprintf(path, sizeof path, "/proc/%d/ns/net", pid);
    return !stat("/proc/self/ns/net", &here) && !stat(path, &there) && here.st_ino == there.st_ino;
}

/* Whether a network card has `address`, and whether it has others besides: the old one goes after the new one came. */
static void look(const char *address, int *here, int *others)
{
    struct ifaddrs *all, *each;
    struct in_addr wanted;
    char card[IF_NAMESIZE] = "";

    *here = *others = 0;
    if (inet_pton(AF_INET, address, &wanted) != 1 || getifaddrs(&all)) return;
    for (each = all; each; each = each->ifa_next)
        if (each->ifa_addr && each->ifa_addr->sa_family == AF_INET &&
            ((struct sockaddr_in *)each->ifa_addr)->sin_addr.s_addr == wanted.s_addr) {
            *here = 1;
            snprintf(card, sizeof card, "%s", each->ifa_name);
        }
    for (each = all; each && *here; each = each->ifa_next)
        if (each->ifa_addr && each->ifa_addr->sa_family == AF_INET && !strcmp(each->ifa_name, card) &&
            ((struct sockaddr_in *)each->ifa_addr)->sin_addr.s_addr != wanted.s_addr)
            *others = 1;
    freeifaddrs(all);
}

/* Waits until the card has the new address and no other, for up to 4 seconds: who runs us gives us 5. A machine may have been
 * given a second address on purpose, so another one is waited for 1 second only. */
static int moved(const char *address)
{
    for (int look_again = 400, beside = 100; look_again > 0; look_again--) {
        int here, others;
        look(address, &here, &others);
        if (here && (!others || beside-- == 0)) return 1;
        usleep(10000);
    }
    return 0;
}

int main(int count, char **addresses)
{
    for (int i = 1; i < count; i++)
        if (!moved(addresses[i])) return fprintf(stderr, "%s has not come\n", addresses[i]), 1;
    int closed = 0;
    DIR *processes = opendir("/proc");
    if (!processes) return perror("/proc"), 1;
    for (struct dirent *process; (process = readdir(processes));) {
        int pid = atoi(process->d_name);
        if (pid <= 0 || pid == getpid() || !ours(pid)) continue;
        int handle = (int)syscall(SYS_pidfd_open, pid, 0);
        if (handle < 0) continue; /* it has ended */
        char path[64];
        snprintf(path, sizeof path, "/proc/%d/fd", pid);
        DIR *files = opendir(path);
        for (struct dirent *file; files && (file = readdir(files));) {
            if (file->d_name[0] == '.') continue;
            int fd = (int)syscall(SYS_pidfd_getfd, handle, atoi(file->d_name), 0);
            if (fd < 0) continue;
            /* Shutting down a socket that several processes share does it for all, and a second time does nothing. */
            if (stale(fd) && shutdown(fd, SHUT_RDWR) == 0) closed++;
            close(fd);
        }
        if (files) closedir(files);
        close(handle);
    }
    closedir(processes);
    printf("%d\n", closed);
    return 0;
}
