#!/usr/bin/env bash
# Pairs one client with its own soak host: waits for the client's public key, opens one pairing offer and uploads
# nothing itself; it writes the link sealed to that key to $RUNNER_TEMP/soak-link-<client>.json for the workflow to
# upload. The link and the typed code stay in this shell; neither reaches the log.
#
#   bash apps/web/soak/host-pair.sh <client>
set -euo pipefail
client=$1
bun apps/web/soak/artifact.ts "soak-pubkey-$client" "$RUNNER_TEMP/pubkey-$client" 2400
# The host writes the link into a file of its own and names it: "link        in <file>, for one use".
offer=$(bun apps/host/src/cli.ts pair --auto --web-origin "$WEB_ORIGIN" --relay "$RELAY_URL" --state-dir "$RUNNER_TEMP/host-$client" |
  sed -n 's/^link  *in \(.*\), for one use$/\1/p')
link=$(grep "^$WEB_ORIGIN/pair#" "$offer")
rm "$offer"
printf '%s' "$link" > "$RUNNER_TEMP/link-$client.txt"
bun apps/web/soak/seal.ts seal "$(cat "$RUNNER_TEMP/pubkey-$client/pubkey.txt")" "$RUNNER_TEMP/link-$client.txt" \
  > "$RUNNER_TEMP/soak-link-$client.json"
rm "$RUNNER_TEMP/link-$client.txt"
echo "sealed a pairing link for the $client client"
