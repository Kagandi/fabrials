#!/bin/bash
# Verifier entry point (Harbor runs this after the agent phase, from the
# agent's workdir). The checks live in verify.mjs (Node stdlib only, so the
# verifier needs no installs and no network) and inspect /app/output.
set -u

mkdir -p /logs/verifier

if node /tests/verify.mjs /app/output /logs/verifier/reward.txt; then
  echo 1 > /logs/verifier/reward.txt
else
  echo 0 > /logs/verifier/reward.txt
fi
