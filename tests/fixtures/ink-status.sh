#!/bin/sh
# Keep the test stub in the read-only checkout. The offline job cannot execute files from /tmp.
case "$4" in
  */status-0.pem) echo '{"result":"FAIL"}'; exit 0 ;;
  */status-1.pem) echo '{"result":"PASS"}'; exit 1 ;;
  *) exit 2 ;;
esac
