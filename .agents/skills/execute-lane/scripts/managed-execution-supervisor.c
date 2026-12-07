#define _GNU_SOURCE
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>

static int record_start(pid_t root) {
    char path[64];
    snprintf(path, sizeof(path), "/proc/%ld/stat", (long)root);
    FILE *stat = fopen(path, "r");
    if (!stat) return 0;
    char *line = NULL;
    size_t size = 0;
    int ok = 0;
    if (getline(&line, &size, stat) >= 0) {
        char *end = strrchr(line, ')');
        char *state = end ? strtok(end + 1, " ") : NULL;
        for (int field = 3; state && field < 22; ++field) state = strtok(NULL, " ");
        if (state && strspn(state, "0123456789") == strlen(state))
            ok = dprintf(3, "start %ld %s\n", (long)root, state) > 0;
    }
    free(line);
    fclose(stat);
    return ok;
}

/* fd 3 is the producer's private event stream, never inherited by exec.
 * Only this process waits. An unreaped root PID cannot be recycled. */
int main(int argc, char **argv) {
    if (argc < 2 || prctl(PR_SET_CHILD_SUBREAPER, 1L, 0L, 0L, 0L) < 0 ||
        signal(SIGCHLD, SIG_DFL) == SIG_ERR) return 1;
    pid_t root = fork();
    if (root < 0) return 1;
    if (root == 0) {
        if (close(3) < 0) _exit(126);
        execv(argv[1], argv + 1);
        perror("execv");
        _exit(127);
    }
    close(STDIN_FILENO);
    close(STDOUT_FILENO);
    close(STDERR_FILENO);
    /* A disconnected observer does not release or kill the workload. */
    if (signal(SIGPIPE, SIG_IGN) == SIG_ERR) return 1;
    int ok = record_start(root);
    int saw_root = 0;
    for (;;) {
        int status;
        pid_t pid = waitpid(-1, &status, __WALL);
        if (pid < 0) {
            if (errno == EINTR) continue;
            if (errno != ECHILD) return 1;
            break;
        }
        if (!saw_root && pid == root) {
            if (WIFEXITED(status))
                ok &= dprintf(3, "exit %d\n", WEXITSTATUS(status)) > 0;
            else if (WIFSIGNALED(status))
                ok &= dprintf(3, "signal %d\n", WTERMSIG(status)) > 0;
            else return 1;
            saw_root = 1;
        }
    }
    return !(ok && saw_root && dprintf(3, "settled\n") > 0);
}
