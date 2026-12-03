#!/bin/sh
# Render each diagram HTML file to a PNG in docs/images. Needs Google Chrome.
cd "$(dirname "$0")"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
render() { "$CHROME" --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
  --window-size="$2" --screenshot="../images/$1.png" "file://$PWD/$1.html"; }
render how-it-works 1440,334
render history 1200,350
render checkpoints 1200,880
