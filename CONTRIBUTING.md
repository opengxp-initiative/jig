# Contributing to Jig

For suspected vulnerabilities use [private reporting](SECURITY.md). For an ordinary bug include the revision, operating system, exact command, expected result and observed result. Reproduce with invented data and remove secrets, personal details and private paths from logs.

## What to test

Follow the [quick start](README.md#try-it) to build Ink alongside Jig. Use Git with SSH signing support and OpenSSL 3. Check that the demonstration succeeds for the expected revision and fails when the subject changes or two required roles collapse into one. Keep synthetic signing keys out of deployment profiles.

Tag regression tests with the matching requirement. For a gate change include the result for missing evidence. A check that could not run must remain distinguishable from a successful check. Update vendored Ink only through the snapshot script.

## Local checks

GitHub Actions is disabled for this preview. Maintainers run reviewed revisions on private CI. Include your local test results with your pull request.

Use Node.js 24.22.1 and the committed lockfile. The six-assessment challenge in `npm test` requires `gxp-ink`. Build it from [the public verifier revision](deploy/ink-revision). The [vendored package manifest](vendor/ink/pin.json) binds the TypeScript packages to that same revision. Run from the repository root.

```sh
set -e
npm ci --ignore-scripts
npm run typecheck && npm run format:check && npm run schemas:check
npm run ink:check
npm run licences && npm run traceability:check && npm test
npm run qualify
```

Open a focused pull request with the reason for the change, how to reproduce it and which checks passed, failed or were skipped. Include any new dependency and its licence. A passing example alone does not establish suitability for a regulated workflow.
