# Check a local Jig installation

Use the [source checkout and verifier](../../README.md#try-it). This developer preview checks a local installation and a small set of synthetic operating scenarios. All identities and timestamps are local test material. The result always leaves release blocked.

## Collect observations

```sh
lab=$(mktemp -d)
jig=./apps/cli/jig
"$jig" doctor
"$jig" qualify --iq --oq --out "$lab/run" --json > "$lab/receipt.json"
root=$(node -p "require('$lab/receipt.json').root")
digest=$(node -p "require('$lab/receipt.json').digest")
```

Wait for exit 0 before keeping an observation. Choose a new output directory for each attempt. A failed attempt can leave partial files and never constitutes a successful result.

**Installation checks** (`--iq`) record the Node executable and reporter digests, Git, OpenSSH and OpenSSL versions, lockfile digest, deployed image reference, verifier version and file digest. Jig compares direct runtime dependency versions with the manifest, lock and installed packages. It checks the vendored Ink source files and reconciles their revision with the verifier source pin. For this project's GitHub workflow format it requires simple `uses` entries pinned to full commit hashes. Moving references and unsupported reference syntax stop the check. `doctor` inspects the same local setup without writing a qualification.

**Operational checks** (`--oq`) run four signed synthetic changes with the installed Node runner. The fixed candidate must pass, the broken candidate must fail, the pre-existing acceptance pass must block the change and a changed acceptance file must prevent execution. Jig additionally presents the passing file to a foreign root, requests an incorrect commit and flips a byte in the signed review. Ink must give the expected findings in each case. Unavailability and unrelated failures cannot satisfy these checks.

Either section may run alone. `npm run qualify` runs only the operational section in a fresh temporary directory. The restricted container uses this mode because its runtime image omits hosted workflows. Use the source checkout for installation checks.

## Repeat the review offline

Keep the root fingerprint and whole-file digest independently of the submitted file. For a transfer, obtain them from the operator over an independently trusted channel. The following example uses the pins from the same local exercise.

```sh
cp "$lab/run/qualification.ink" "$lab/review.ink"
"$jig" qualify --verify "$lab/review.ink" --trust-root "$root" --expect-digest "$digest"
```

The recipient needs Jig and the matching Ink verifier. The qualification contains a `factory-qualification` record, the report and the trail. Operational evidence also includes all four original product bundles. The recipient checks the envelope, reconstructs the report and checkpoint, verifies the embedded trials at the recorded instant and repeats the three deliberate verification failures. No commands from evidence run. The review needs no original product checkout or adjacent reports. The separate `report.json`, `events.jsonl`, public key and trial directories are useful for inspection.

An installation result of `recorded` means the operator's reported observations match the sealed inventory. Repeat `doctor` at a new site to inspect that installation. An operational result of `reproduced` means the offline verifier reproduced the observations and findings. Re-run `--oq` to exercise the tests on another runner.

These checks do not establish provenance of the installed binary, deployment of the referenced image, independent time, immutable retention, hosted branch protection, required status checks or a human approval ceremony. Address those controls separately before any operational use. The operator controls the synthetic keys and local runner.
