/* Closes the connections that a copy of a machine brought along from the machine it was copied from.
 *
 * The copy has another address, so nothing will ever arrive on them, but the kernel leaves them open: a program that
 * waits for an answer without a time limit of its own would wait for ever. We take each such socket from the process
 * that has it and shut it down. The program then sees what it sees when any server breaks off.
 *
 * Runs as root in the machine, once, right after a copy has started. Prints how many it closed. */
#include <dirent.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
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

int main(void)
{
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
