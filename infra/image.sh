#!/usr/bin/env bash
# Prints the name under which this server has a copy of an image from Docker Hub, and copies it the first time.
#
#   undo start NAME "$(infra/image.sh library/python:3.13)"
#   infra/image.sh --build library/node:24-slim      # its name for `docker build` on this server
#   AGAIN=yes infra/image.sh library/python:3.13     # copies it once more: Docker Hub may have a newer one of that name
#
# virtax asks an image's registry again at each start, whether it has the image or not, and Docker Hub answers a server without
# an account only so many times in some hours. Then a start waits and waits. After infra/up.sh, which made our registry.
set -euo pipefail
host=
if [ "${1:-}" = --build ]; then host=127.0.0.1; shift; fi
image=${1:?infra/image.sh [--build] library/NAME:TAG}
name=${image%:*} tag=${image##*:}
digest() { # of our copy, by the registry itself: what it was pushed as can differ from what Docker Hub calls it
    curl -sfI -m 10 -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
        "http://127.0.0.1:5000/v2/copies/$name/manifests/$tag" | tr -d '\r' | sed -n 's/^docker-content-digest: //Ip'
}
have=$(digest || true)
if [ -z "$have" ] || [ -n "${AGAIN:-}" ]; then
    docker pull -q --platform linux/amd64 "docker.io/$image" >/dev/null
    docker tag "docker.io/$image" "127.0.0.1:5000/copies/$image"
    docker push -q "127.0.0.1:5000/copies/$image" >/dev/null
    have=$(digest) || { echo "image.sh: $image was pushed to our registry, which does not have it" >&2; exit 1; }
fi
[ -n "$host" ] || host=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
echo "$host:5000/copies/$name@$have"
