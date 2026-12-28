#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo
  echo "Node.js is needed once: https://nodejs.org/en/download"
  echo "Install the LTS version, then start this again."
  command -v open >/dev/null && open https://nodejs.org/en/download
  exit 1
fi
if [ ! -f node_modules/.evgo-ready ]; then
  echo "Setting up for the first time. This needs the internet and takes a few minutes..."
  if ! npm ci --no-audit --no-fund; then
    echo; echo "Something went wrong. Please send a photo of this window."; exit 1
  fi
  touch node_modules/.evgo-ready
fi
exec node bench.mjs "$@"
