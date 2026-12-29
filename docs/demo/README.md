# Rehearse a controlled change

[Watch the Jig demo](https://www.opengxp.net/jig/#demo) · [Transcript](#transcript) · [Run it locally](#reproduce-the-run)

This walkthrough presents selected results from a synthetic run. Commands in the video are abbreviated. Generated identifiers and digests can vary.

## Reproduce the run

Follow the [rehearsal](../development/rehearsal.md) through the recheck with the trusted synthetic example. For the last scene run the following command using the same shell and empty output directory. Expect exit 1.

```sh
npm run jig -- demo --scenario tampered --out "$lab/tampered"
```

## Transcript

### 00:00 · Start with an approved record

An edit to an approved record needs a reason. Can we prove the rule holds?

- Product — Reason for a record edit — EXAMPLE
- Requirement — REQ-0001 — TIER 2
- Mode — Synthetic change control — CONTROLLED

### 00:07 · Find the acceptance test

The reviewer can follow one rule from its requirement to the frozen test.

- Criterion — REQ-0001.1 — FOUND
- Expected — Reject a blank reason — REQUIRED
- Test case — TC-0001-01 — LINKED

### 00:14 · Run both versions

The test exposed the original behavior and passed with the fix.

- Baseline — Existing tests — PASSED
- Before change — acceptance/reason.test.ts — FAILED
- After change — acceptance/reason.test.ts — PASSED

### 00:21 · Would the test catch a regression?

Jig changes one comparison in a temporary copy. The test catches it.

- Changed line — record.ts, line 2 — MUTATED
- Test result — Fault detected — KILLED
- Mutation score — 1 of 1 — PASSED

### 00:28 · Verify and repeat the check

Replaying the evidence cannot turn a synthetic identity into a human approval.

- Evidence — assessment.ink — PASS
- Recheck — Same context and result — REPRODUCED
- Release — SIGNER_NOT_HUMAN — BLOCKED

### 00:35 · Change the acceptance test

The changed test cannot silently redefine what counts as success.

- Frozen test — ACCEPTANCE_MODIFIED — DETECTED
- Ink — Required check failed — FAIL
- Release — Evidence rejected — BLOCKED
