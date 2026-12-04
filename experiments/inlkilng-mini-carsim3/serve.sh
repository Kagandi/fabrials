#!/bin/sh
# Offline static server for the car sim (no network needed)
cd "$(dirname "$0")" && exec python3 -m http.server 8765
