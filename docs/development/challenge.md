# What counts as blank?

A six-step verification exercise for a developer and a reviewer. Give the reviewer the question first. **An approved record needs a reason for each edit. Should a single horizontal tab qualify?** Ask each person to write a prediction and consequence before opening the results. Only the process owner can settle a real disagreement.

## Run locally

Use the [rehearsal prerequisites](../../README.md#try-it) and this revision of Jig. Start with a new directory. The trusted local runner creates disposable Git repositories and SQLite storage. It needs no model, service credentials or network connection.

```sh
mkdir -p test-report
npm run jig -- challenge --out test-report/challenge
```

Open `test-report/challenge/index.html`. Choose a prediction, compare the two assessments, then expand the refusal explanation, the fresh record read and the retry. These controls reveal recorded observations. They never write to the database or change a decision.

## Read the evidence

| Step | What to check | What remains open |
| --- | --- | --- |
| 1. Interpret | Removing spaces permits a tab. Trimming whitespace rejects it. The synthetic decision rejects it. | A real owner must define blank, meaningful content and any minimum length. |
| 2. Compare | Both fixes pass the [original case](../../fixtures/demo-ts/acceptance/reason.test.ts). Each kills its one comparison mutant. A separate probe records opposite results on a tab. | The original case does not specify the tab. A failed first assertion can prevent a later assertion from running. |
| 3. Clarify | The [new case](../../fixtures/challenge/tab.test.ts) has its own synthetic registry entry. Both baselines are frozen before the candidate runs. The test digest for the original case stays fixed. | The spaces-only fix fails the new assertion. A different trim comparison passes. The pattern passes both examples but has no eligible mutation. Its required measurement is missing. |
| 4. Reopen | After a rollback, the scripted client displays “Saved”. A new read-only connection sees Lot 17, revision 1 and zero audit rows. | The client message alone cannot establish persistence. |
| 5. Reconcile | The reply to edit-2 is lost after commit. The reader sees Lot 71, revision 2 and one audit row. Repeating the identical operation changes nothing. | This exercises a fixed schedule. Concurrent writers, changed payloads and process crashes need separate tests. |
| 6. Review | Four Ink results pass. Two fail the required tests rule. All six block release. | No real human authorization, browser-to-server integration, deployment or restore was exercised. |

The tab probe is diagnostic. The [candidate runner](../../apps/cli/src/challenge/trials.ts) runs it against each installed example. Only the clarified assessments count the tab as an acceptance case. The [record exercise](../../apps/cli/src/challenge/records.ts) is a separate transaction example. The Boolean function does not implement a database.

## Reproduce the review offline

Retain the printed `sha256:…` separately from the directory. Give the reviewer an unchanged copy and the digest through a trusted channel. Use the same installed Jig revision and compatible Rust verifier. Verify before opening someone else’s copy. Substitute the retained value for `DIGEST`.

```sh
npm run jig -- challenge verify test-report/challenge --expect-digest DIGEST
```

The verifier checks a fixed inventory of 32 regular files. Each candidate folder contains the Ink bundle, its public root, assessment, trail and handoff. The two shared files are the page and `observations.json`. Additional files, including hidden metadata, fail the inventory check. Keep notes outside the directory.

Jig recomputes the local gate, checks the trail and subject and reruns the independent Ink verifier. For the two negative cases it requires the specific `C-RESULT` for the tests rule with the other Ink checks passing. Those bundles remain refused. All six exported assessments must match the signed evidence and the timestamp trust document named in the handoff. The directory digest also covers the recorded tab probes, page and SQLite observations outside Ink. It authenticates no person.

Replay repeats the storage exercise and compares the results. It never runs code from the supplied directory. To repeat candidate execution and the diagnostic probes, run the first command with a second output path. Compare outcomes, case digests, mutation results, blocker codes and record history. Keys, times, commits and package digests can differ.

Exit 0 means the exercise matched the expected outcomes. Exit 1 indicates a mismatch or failed exercise, 2 indicates incorrect usage and 3 indicates a missing tool or path. An incomplete generation can leave partial output. Keep it separate and retry in a new directory.

The [challenge tests](../../tests/challenge.test.ts) exercise replay with missing, altered and unrelated evidence.
