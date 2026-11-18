#!/bin/zsh
cd -- "$(dirname -- "$0")" || exit 1
native_python=/Library/Frameworks/Python.framework/Versions/3.13/bin/python3
if [[ -x "$native_python" ]] && "$native_python" -c 'import serial' 2>/dev/null; then
    exec "$native_python" web/server.py
fi
exec python3 web/server.py
