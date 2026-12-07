#!/bin/sh
# Self-signed certificate for trials on an internal network. Use an organisation-issued certificate in production.
set -eu
cd "$(dirname "$0")/.."
mkdir -p deploy/certs
HOST=${1:-drone-portal.local}
openssl req -x509 -nodes -newkey rsa:2048 -days 365 -subj "/CN=$HOST" \
  -addext "subjectAltName=DNS:$HOST,DNS:localhost,IP:127.0.0.1" \
  -keyout deploy/certs/privkey.pem -out deploy/certs/fullchain.pem
echo "Wrote deploy/certs/fullchain.pem and privkey.pem for $HOST"
