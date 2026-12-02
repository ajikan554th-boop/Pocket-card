#!/bin/bash
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1; then
  python3 server.py
else
  echo "Python 3 tidak ditemukan. Pasang dari https://www.python.org/downloads/"
  read -p "Tekan Enter untuk menutup."
fi
