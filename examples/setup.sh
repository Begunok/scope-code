#!/bin/sh
# This script is executed inside the Alpine guest, once, during provisioning.
set -eu
mkdir -p /home/scope/workspace
printf 'Scope setup ran in Alpine\n' > /home/scope/workspace/setup-note.txt
chown scope:scope /home/scope/workspace/setup-note.txt
# Only official Alpine main/community packages are reachable during setup.
# Uncomment an extra package you need inside the disposable guest:
# apk add tree
