#!/usr/bin/env bash
# Makes what the gateway needs to answer HTTPS in the place of websites:
#
#   infra/certificates.sh DIR NAME…
#
# DIR/ca.pem is an authority of our own, which only the agents' machines trust; it is kept, for machines keep it too.
# DIR/site.pem and DIR/site.key are for all of NAME…, and are made anew when the names change or a week is left.
set -euo pipefail
dir=$1; shift
umask 077
mkdir -p "$dir"
cd "$dir"
quietly() { local said; said=$("$@" 2>&1) || { echo "$said" >&2; return 1; }; }
new() { quietly openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes "$@"; }
[ -s ca.pem ] ||
    new -x509 -days 3650 -subj "/CN=Undo for agents, on this server only" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout ca.key -out ca.pem
if [ "$(cat names 2>/dev/null)" != "$*" ] || ! openssl x509 -checkend 604800 -noout -in site.pem >/dev/null 2>&1; then
    new -subj "/CN=Undo for agents" -keyout site.key -out site.csr
    printf 'subjectAltName=%s\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nauthorityKeyIdentifier=keyid\nsubjectKeyIdentifier=hash\n' \
        "$(printf 'DNS:%s\n' "$@" | paste -sd, -)" >site.ext
    quietly openssl x509 -req -in site.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 365 -extfile site.ext -out site.pem
    rm site.csr site.ext
    echo "$*" >names
fi
