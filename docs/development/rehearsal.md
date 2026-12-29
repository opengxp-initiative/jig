# Review one change with Jig

Use a **trusted synthetic repository**. The controller reads Git objects, creates detached checkouts and invokes tools locally. The container profile limits product test execution. It does not isolate the controller, Git, Docker daemon or timestamping operator. Use an independently managed runner before handling a real product.

## Follow one requirement

From the Jig checkout, after the [initial build](../../README.md#try-it), run these commands with an empty destination. They generate a two-commit change on top of a signed synthetic registry. Only public verification material is kept in the example.

```sh
lab=$(mktemp -d)
jig=./apps/cli/jig
"$jig" example --out "$lab/example"
repo="$lab/example/product"
config="$lab/example/trust.json"
head=$(git -C "$repo" rev-parse HEAD)
base=$(git -C "$repo" rev-parse HEAD^)
"$jig" query req REQ-0001 --repo "$repo" --config "$config"
"$jig" query case TC-0001-01 --repo "$repo" --config "$config"
"$jig" bundle --repo "$repo" --config "$config" --base "$base" --head "$head" \
  --trusted-local --out "$lab/review"
"$jig" verify "$lab/review/assessment.ink" --trust-root "$lab/review/assessment-root.pem" \
  --expect-commit "$head"
```

Open `review/index.html`. Locate REQ-0001, the linked negative test and its baseline assertion. Verify the same file ran against the candidate, then find the killed mutant. Both these deliberate failures appear in the raw receipts. The unit test must pass on both revisions. Check the decision and the list of properties the evidence cannot establish. Try supplying the baseline SHA to the last command and expect exit 1.

The overview links to printable user requirements, functional and design mapping, risk assessment, requirements traceability matrix, test report and validation summary report. Follow a link in `urs.html` for one requirement's version, digest, justification, items and case observations. A case must be linked to the named test to show an observation. Sharing a source file with a passing case gives it no credit. Each page carries the source bundle digest, checkpoint, document approval state and limitations. The mapping explicitly identifies missing design specifications.

The example uses a disposable registry signing key, synthetic QA and requirement-owner identities, ephemeral bundle keys and a short-lived synthetic timestamp authority. Sharing the public key alongside the bundle is convenient for this exercise. A recipient relying on evidence must obtain the authorized root, process digest and revision independently. The operator controls the controller and local keys. A valid local seal confers no authority to release.

For a second check, follow [Receive a Jig assessment offline](pilot.md). It covers the separate receipt, independent QA key and optional operator timestamp service.

## Set a scope before implementation

Use the repository and variables from the example. In a new change, open the change first and implement the fix afterwards. The example already contains both commits so you can practice the whole review. Keep the scope, opening and evidence outside the product.

```sh
echo '{"changeClass":"defect","reason":"Protect record history","files":["record.ts"],"documents":["docs/history.md"]}' > "$lab/scope.json"
"$jig" change start --repo "$repo" --config "$config" --base "$base" \
  --req REQ-0001 --input "$lab/scope.json" --out "$lab/change.json" \
  --trusted-local --json > "$lab/opened.json"
id=$(node -p "require('$lab/opened.json').id")
"$jig" bundle --repo "$repo" --config "$config" --base "$base" --head "$head" \
  --trusted-local --change "$lab/change.json" --expect-change "$id" --out "$lab/scoped"
"$jig" query item REQ-0001.1 --bundle "$lab/scoped/assessment.ink" \
  --trust-root "$lab/scoped/assessment-root.pem" --expect-change "$id" --expect-commit "$head"
```

The opening checks the process seal, approved registry entry and coverage, then runs the frozen unit suite on the baseline. Retain the opening file with its full observation. Keep its change digest separately under reviewer control. The digest binds the reason, exact allowlisted files, document impact, approved version, registry, process, runner, baseline and tests. It cannot prove who chose the scope or when they chose it. Document paths are prompts for review. Include them in `files` too if they may change. The profile accepts repository-relative paths with letters, digits, dot, underscore and hyphen, without globs or traversal.

Supply both opening flags to `run checks`, `run red-green`, `bundle` or `gate`. Jig requires the selected candidate at HEAD, a clean Git status, a matching index and a nonempty change within scope. It runs the full assessment again, including baseline checks. Failure or unavailability at opening cannot establish a healthy baseline. Unscoped rehearsals remain available. Require `--expect-change` on verify, render, recheck or an offline query to refuse a substituted or unscoped bundle. An opening carries no approval authority.

For the same bundle, replace `item REQ-0001.1` with `req REQ-0001`, `case TC-0001-01`, `change "$id"` or `receipt green:acceptance/reason.test.ts`. Change also accepts the full candidate SHA. Receipt accepts a receipt digest from a verdict or a run ID and returns all matching observations. Queries verify the original bundle on every invocation, require a successful assessment and never execute its contents. Use `--json` to retain the selected observations, checkpoint, revision, release status and limitations.

A case query selects the exact case and the tests linked to it in its registered file. The outcome still describes the acceptance item. The baseline and candidate receipts cover the complete file, including other tests in that file, so their digests remain verifiable. Use an item query to compare cases across files.

## Choose a runner

For an automated check of Jig itself, use the [offline job](offline-job.md). It builds in the synthetic examples and accepts no submitted repository. The following commands are for manual review of a trusted example.

`--trusted-local` executes the tests directly on your host with a small environment. A checkout is not a security boundary. Keep repository and controller secrets out of the test environment. For a container rehearsal, first obtain the exact Node image on a trusted local Docker daemon:

```sh
docker pull node@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
npm run jig -- demo --container --out "$lab/container"
```

Use `--container` in place of `--trusted-local` on run, bundle or gate. Docker receives two read-only mounts, the checkout and reporter. It has no network, a read-only root, no capabilities, no privilege escalation, an unprivileged user, one CPU, 384 MiB of memory and a 96-process ceiling. The runner never pulls images automatically or falls back to local execution. Make the Jig checkout accessible to the Docker daemon. Each test has a 20-second timeout and a 1 MiB output limit per stream. The image digest, reporter digest and execution profile travel with the evidence.

## Bring a second synthetic repository

Use explicit Node test callbacks with assertions. A file that registers no tests, an empty suite, a skipped test or a broken hook cannot satisfy a required run. Node reports a named placeholder such as `test('pending')` as executed, just like an empty callback. Review the unit assertions independently. Acceptance tests must also produce an observed baseline assertion failure.

Keep trust settings outside the product. Use absolute paths in your configuration. The example creates a working read-only configuration. Its fields are:

| Field | Purpose |
| --- | --- |
| qa, owner | Distinct Ed25519 public key PEM files for the process and QA approvals, and the requirement owner |
| allowedSigners | OpenSSH allowed signers file for registry commits and annotated tags |
| processDigest | Independent `sha256:` pin of the canonical process definition |
| unit | Relative path to the frozen Node unit test file |
| gitSigningKey, counterKey | Optional operator-managed SSH signing key for writes and separate QA signing key for allocating requirement numbers |

The baseline needs a canonical process and DSSE seal under `.jig/process.json` and `.jig/process.json.dsse`, an approved registry, a unit file and acceptance files under `acceptance/*.test.ts`. Use the fixture in [demo.ts](../../apps/cli/src/demo.ts) to see the sequence. Use only dependency-free TypeScript that Node can execute directly. Keep each scoped acceptance test named and statically tagged with `@verifies` and `@case`, as in [the example](../../fixtures/demo-ts/acceptance/reason.test.ts). The current profile expects every scoped acceptance test to expose a baseline defect. Keep unrelated regression tests in the unit suite.

All registry commands take `--repo DIR --config FILE`. JSON input follows [RequirementInput and TestCaseInput](../../packages/registry/src/model.ts). Create a requirement with `req new --input FILE`, revise with `req revise ID --input FILE`, and create a case with `case new REQ-ID --input FILE`. Use `req approve ID VERSION OWNER.dsse QA.dsse CLASSIFICATION.dsse` or `case approve ID VERSION QA.dsse` to **import** existing records. Approval verifies registry seals and bindings. It cannot prove the identity ceremony. Do not reuse fixture credentials. Inspect the result with `req verify ID` or `case verify ID`.

Use `init --repo DIR --offline` to see which repository checks remain unknown. `--write` adds a dated report without replacing an earlier one. Keep generated files outside the candidate checkout or archive them before running checks. All assessments require the selected HEAD, matching index and clean Git status before and after the checks, including unscoped runs.

`run checks` returns the assessment and `bundle` retains portable evidence. Both use the same controller. `gate` always refuses release in this profile. `render --bundle FILE --trust-root ROOT --out DIR` rebuilds the review from verified bytes. For an independent check pass `--expect-process`, `--expect-commit` or `--expect-policy`. The process pin describes Jig's rules. The policy pin describes the Ink policy envelope for this export.

Render into a fresh private directory. Jig checks for conflicting output files before writing and creates the overview last. After an interrupted or failed render, discard the partial views and retry in a new directory.

Exit 0 means the requested check passed, 1 means blocked or failed, 2 signals invalid usage or inputs, and 3 signals an unavailable verifier or incomplete readiness. A failed or unavailable mandatory receipt blocks checks. `--json` emits machine-readable results.

A case tracks the requirement approval digest at the case's signed draft, approval and current revision. After revising the requirement, review the test and run `case revise ID --input FILE` before importing a new QA decision. A reused item ID alone cannot carry the old approval forward. Informational changes to `externalRefs` leave the digest unchanged.

## What to retain

Retain the original bundle, the independently distributed trust material, committed source and baseline refs, external requirement inventory, approved process, tool versions and the verification report. The HTML, trace JSON and JSONL are derived views. Protect them as evidence because they can include test inputs, logs and user identifiers. A recipient can recompute the internal relationships but cannot discover an omitted real-world requirement without an external inventory. No deployment, identity proofing or human release decision happens in this exercise.

## Repeat one criterion without rewriting history

With the example above, a reviewer can request a new observation. Use the same execution profile and independently selected base, head, process pin and root.

```sh
"$jig" recheck REQ-0001.1 --repo "$repo" --config "$config" \
  --base "$base" --head "$head" --trusted-local \
  --bundle "$lab/review/assessment.ink" --trust-root "$lab/review/assessment-root.pem" \
  --out "$lab/recheck.json"
```

Jig verifies the first bundle and runs the full gate again using the controller's own commands. The item selects what to compare. The controller never executes command strings from the evidence. A changed input, runner or process prevents an equivalence claim. The new JSON file records the original checkpoint, new receipts and outcome. Archive it beside the original. A repeat cannot turn a failed first run into a successful one. A passing repeat still leaves the separate question of whether the test is adequate. Try a previously unseen input and inspect the resulting product state.
