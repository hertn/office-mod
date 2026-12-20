#!/bin/sh
# Renders each shot-*.html to ../screenshots/*.png at 2x (old headless mode: new headless hangs on macOS 12).
CH=$(ls -d ~/.cache/puppeteer/chrome-headless-shell/*/*/chrome-headless-shell | tail -1)
cd "$(dirname "$0")" && python3 make.py
for f in shot-*.html; do n=${f#shot-}; n=${n%.html}
  perl -e 'alarm 60; exec @ARGV' "$CH" --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=1280,800 --screenshot="../screenshots/$n.png" "file://$PWD/$f" >/dev/null 2>&1
done
ls -la ../screenshots
