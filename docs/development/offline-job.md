# Run Jig's offline release checks

Use a reviewed snapshot and synthetic data only. This one-shot job runs the repository checks, the six-assessment challenge and the four-scenario rehearsal. It accepts no repository URL, command, upload, signer, credential or release decision. A passing job still reports release blocked in every scenario.

## Prepare the image

Use a Linux x86-64 build host with Git, Docker, the Rust toolchain pinned in Ink and a Debian 12 compatible build environment for the verifier. Build dependencies need network access during image preparation. Select the reviewed Jig commit independently and start from that checkout. The verifier revision in [deploy/ink-revision](../../deploy/ink-revision) is a public Ink commit. The matching TypeScript packages are already included in `vendor/ink`.

```sh
set -eu
jig=$(git rev-parse --verify HEAD)
work=$(mktemp -d)
mkdir "$work/jig"
git archive "$jig" | tar -xf - -C "$work/jig"
ink=$(cat "$work/jig/deploy/ink-revision")
git clone --no-checkout https://github.com/opengxp-initiative/ink.git "$work/ink"
git -C "$work/ink" checkout --detach "$ink"
test "$(git -C "$work/ink" rev-parse HEAD)" = "$ink"
(cd "$work/ink/rust" && cargo build --locked --release --target-dir target -p gxp-ink)
binary="$work/ink/rust/target/release/gxp-ink"
digest=$(sha256sum "$binary" | cut -d ' ' -f1)
install -m 755 "$binary" "$work/jig/deploy/gxp-ink"
cd "$work/jig"
docker build -f deploy/Dockerfile --build-arg INK_SHA256="$digest" \
  --build-arg INK_REVISION="$ink" --build-arg JIG_REVISION="$jig" \
  -t "jig-job:$jig" .
image=$(docker image inspect -f '{{.Id}}' "jig-job:$jig")
```

For a separately built verifier, obtain its digest and source revision from the trusted builder. Confirm the revision matches the pin and set `digest` to that expected value before the image build. Compare the image ID and inputs with the build record. Build arguments document the builder's choice of source. They cannot establish its provenance by themselves.

## Run and inspect

Keep the image, command and report together. The wrapper accepts only one local image reference. It never pulls an image or forwards Docker credentials. Run with a fresh report filename and discard incomplete output on error.

```sh
./deploy/run-job.sh "$image" > "$work/report.json"
test -s "$work/report.json"
printf 'Retained report in %s\n' "$work/report.json"
```

The job generates a production-only CycloneDX inventory from the full installation and compares its resolved production dependency tree with the independent runtime installation. A mismatch fails the job. The exit code must be zero. Diagnostics and test results go to stderr. On success stdout contains one JSON object with `jig`, `ink`, `qualification` and the runtime CycloneDX `sbom`. Check the two revisions and `qualification.verifierDigest` against the retained inputs. Expect a single Ink pass for the fixed change, and the specified refusals for broken, already-passing and altered tests, a wrong root, a wrong commit and modified bytes. Check the restricted fixture profile and blocked release on each scenario.

The wrapper sets a read-only filesystem, a 512 MiB non-executable temporary filesystem, no network, an unprivileged user, no Linux capabilities, no privilege escalation, two CPUs, 2 GiB of memory and a 384-process limit. The job has a 15-minute timeout. It checks its launch conditions and binary digest before running. The full and runtime-only installs are baked into the image with lifecycle scripts disabled.

Fixture tests run in separate Node processes. The test driver needs permission to start its child. A preload drops that grant before the child imports test code. File reads are limited to the fixture and trusted runner files. Writes, subprocesses, native addons and workers are disabled. Linked fixtures are refused. Node permissions are a supplementary restriction for these known fixtures. The controller and tests still share a container and kernel. Keep arbitrary submissions and real approval keys outside this job.

## Exercise a refusal

Run `./deploy/run-job.sh "$image" sh` and expect exit 2 before Docker starts. Run `docker run --rm --pull=never --network=none "$image"` without the protected filesystem and expect a nonzero exit before the gates. The automated tests also exercise denied file access, blocked child execution, linked files and the wrapper arguments.
