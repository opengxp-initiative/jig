#!/bin/sh
set -eu
umask 077
if [ "$#" -ne 0 ]; then echo 'This job accepts no commands or paths' >&2; exit 2; fi

# Fail closed if started outside the restricted job profile.
test "$(id -u)" = 1000
test "${JIG_OFFLINE_JOB:-}" = 1
test "${GXP_INK_BIN:-}" = /usr/local/bin/gxp-ink
test ! -e /run/docker.sock && test ! -e /var/run/docker.sock || exit 1
test "$(ls -A /sys/class/net)" = lo
grep -Eq '^CapEff:[[:space:]]+0+$' /proc/self/status
grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status
awk '$5=="/" && $6~/^ro,/ {root=1} $5=="/tmp" && $6~/noexec/ && $6~/nosuid/ && $6~/nodev/ {tmp=1}
     END {exit !(root && tmp)}' /proc/self/mountinfo
mkdir -m 700 /tmp/home

# Reserve stdout for one complete report. A failed gate emits no successful report.
{
  cd /opt/jig
  sha256sum --check /opt/verifier.sha256
  "$GXP_INK_BIN" --version
  npm run ink:check
  npm run typecheck
  npm run format:check
  npm run schemas:check
  npm run licences
  npm run traceability:check
  npm test
  # npm sbom validates declared dev dependencies even when omitting them from the report.
  # Generate it from the full install, then compare both resolved production trees.
  npm sbom --omit=dev --sbom-format=cyclonedx > /tmp/runtime.cdx.json
  npm ls --omit=dev --all --json > /tmp/production-tree.json
  cd /opt/runtime
  ./node_modules/.bin/jig --help
  npm run qualify
  npm ls --omit=dev --all --json > /tmp/runtime-tree.json
} >&2
node --input-type=module - /tmp/jig-qualification-*/report.json <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(path, 'utf8').trim();
assert.equal(process.argv.length, 3);
const qualification = JSON.parse(read(process.argv[2]));
assert.equal(qualification.verifierDigest, 'sha256:' + read('/opt/verifier.sha256').split(' ')[0]);
assert.deepEqual(JSON.parse(read('/tmp/runtime-tree.json')), JSON.parse(read('/tmp/production-tree.json')));
const sbom = JSON.parse(read('/tmp/runtime.cdx.json'));
assert.equal(sbom.bomFormat, 'CycloneDX');
assert(sbom.components.some(component => component.name === 'tsx'));
assert(!sbom.components.some(component => ['fast-check', 'prettier'].includes(component.name)));
const jig = read('/opt/jig-revision');
const ink = read('/opt/jig/deploy/ink-revision');
console.log(JSON.stringify({ jig, ink, qualification, sbom }));
JS
