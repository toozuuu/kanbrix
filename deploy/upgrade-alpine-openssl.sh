#!/bin/sh
set -eu

# CVE-2026-107493 and CVE-2026-124709 are fixed in Alpine's 3.5.9-r2.
minimum_version=3.5.9-r2
backport_tag=@openssl-backport
backport_repository='@openssl-backport https://dl-cdn.alpinelinux.org/alpine/v3.22/main'

install_openssl() {
    tag=$1
    shift
    for package do
        shift
        set -- "$@" "${package}${tag}>=${minimum_version}"
    done
    if [ -n "$tag" ]; then
        apk add --no-cache --repository "$backport_repository" "$@"
    else
        apk add --no-cache "$@"
    fi
}

apk upgrade --no-cache
set -- libcrypto3 libssl3 "$@"
if apk info --installed openssl >/dev/null; then
    set -- "$@" openssl
fi

if ! install_openssl '' "$@"; then
    # Only the named OpenSSL packages can use the tagged repository. Keep the
    # version floor after removing the temporary selection tag from apk world.
    install_openssl "$backport_tag" "$@"
    sed -i 's/@openssl-backport>=/>=/g' /etc/apk/world
fi
