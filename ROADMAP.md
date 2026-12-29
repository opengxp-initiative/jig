# Jig release criteria

Start with the [local rehearsal](README.md#try-it). A passing local check describes a candidate. The signed release decision remains with the responsible people.

1. **Reproduce the evidence.** Build Ink in a separate checkout. Run `npm run qualify` and retain the output for the fixed, broken, already-green and tampered examples. Record the verifier revision alongside the report. An unavailable verifier leaves interoperability untested.
2. **Isolate the runner.** Start with the [offline job](docs/development/offline-job.md) for known synthetic fixtures. Before processing arbitrary submissions, independently demonstrate that proposed code cannot change governed acceptance cases, controller state or the runner image. Test withdrawal of approval after the source changes, interrupted execution and loss of the evidence store.
3. **Exercise real roles.** Have separate authors, QA reviewers and releasing operators rehearse a change using organisational identity, independent time and a retained trust root. Test revocation, conflicts of interest and a rejected change.
4. **Review the handoff.** Follow the [pilot procedure](docs/development/pilot.md) on another machine. Have an independent security reviewer assess the isolation, signatures and replay controls. Keep the report, unresolved findings and the named release decision with the exact source and artefact digests.
