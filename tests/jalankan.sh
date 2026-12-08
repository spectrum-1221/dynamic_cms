#!/bin/bash
# Uji lokal: PostgreSQL uji (5499) + Zahir tiruan (3398) + Zahir CMS (3622) + e2e Playwright
cd "$(dirname "$0")/.."
pkill -f "zahir-cms/server.js"; pkill -f "tests/mock-zahir.js"; sleep 0.5
bash /home/claude/zd-src/zahir-dashboard/tests/mock/run-local.sh >/dev/null 2>&1
MOCK_PORT=3398 node tests/mock-zahir.js > /tmp/cmsmock.log 2>&1 &
DATABASE_URL="postgres://zahir@localhost/cms_ctl?host=/tmp/zd-test&port=5499" PORT=3622 node "$PWD/server.js" > /tmp/cmssrv.log 2>&1 &
sleep 2.5
APP_PORT=3622 timeout 300 node tests/e2e.js
