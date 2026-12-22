#!/usr/bin/env bash
# Kill-test 1: does virtax run on this host, and can we fork a running machine?
TEST=01-platform
source "$(dirname "$0")/lib.sh"

say "one machine from an image"
net=$(vx network create --name kt1 --json | id)
boot=$(disk_from docker.io/library/busybox:1.37 kt1-boot)
t0=$(now_ms)
machine=$(vx machine create "$boot" --name kt1 --memory 512M --net "eth0=$net" --wait --json -- httpd -f -p 8080 | id)
check "a machine answers exec" kt1 "$(inside "$machine" hostname)"
boot_ms=$(($(now_ms) - t0))

say "a point, and a machine from it"
inside "$machine" 'echo from-the-original > /index.html'
t0=$(now_ms)
point=$(vx machine capture "$machine" --name kt1 --json | id)
vx point wait "$point" >/dev/null
capture_ms=$(($(now_ms) - t0))
t0=$(now_ms)
fork=$(from_point "$point" kt1-fork "$net")
check "the fork has the original's file" from-the-original "$(inside "$fork" 'cat /index.html')"
fork_ms=$(($(now_ms) - t0))
check "the fork's server still runs" from-the-original "$(inside "$fork" 'wget -qO- http://127.0.0.1:8080/')"

finish "$(jq -n --argjson b $boot_ms --argjson c $capture_ms --argjson f $fork_ms '{cold_boot_ms:$b,capture_ready_ms:$c,fork_usable_ms:$f}')"
