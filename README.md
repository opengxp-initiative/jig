<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/jig-logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="brand/jig-logo-light.svg">
    <img src="brand/jig-logo-light.svg" alt="Jig" width="233">
  </picture>

  <h1>The validating software factory for GxP software</h1>
  <p>Coding agents build regulated software, a small deterministic core checks their work, and people decide and sign.<br>Agents propose. Jig checks. People sign. Every step leaves evidence.</p>
  <p><strong>Developer preview · TypeScript controller · Offline Ink evidence</strong></p>
  <p>
    <a href="#try-it">Try it</a> ·
    <a href="#the-idea">The idea</a> ·
    <a href="#status-and-next-steps">Status</a> ·
    <a href="#read-and-comment">Whitepaper</a> ·
    <a href="#whats-in-this-repository">Repository</a> ·
    <a href="https://www.opengxp.net/jig/">opengxp.net</a>
  </p>
</div>

---

**Jig checks a proposed software change against approved requirements and exports the results for independent review.** Start with a synthetic record edit. A blank reason must fail, a real reason must work and changing the acceptance test must stop the run.

> **Developer preview.** The current profile checks trusted TypeScript fixtures. Approval identities, release keys and timestamping in the rehearsal are synthetic. A successful check leaves release blocked.

[![Test a change to an approved record in Jig. Open the video player.](docs/demo/preview.gif)](https://www.opengxp.net/jig/#demo)

**[Watch the Jig demo](https://www.opengxp.net/jig/#demo)** · [Transcript](docs/demo/README.md#transcript) · [Run it locally](docs/demo/README.md#reproduce-the-run) · [Developer preview](https://www.opengxp.net/developers/#jig)

**[Run the verification challenge](docs/development/challenge.md)** · Two fixes pass the same test. Decide what a tab means, inspect the saved record and verify six assessments offline.

## Try it

Use Node.js 24.22.1, Git with SSH signing, OpenSSH, OpenSSL 3 and the Rust toolchain pinned in Ink. Jig includes the Ink TypeScript packages. The [verifier pin](deploy/ink-revision) selects the separate Rust CLI. A fresh clone needs no earlier Jig history.

```sh
git clone https://github.com/opengxp-initiative/jig.git
git clone --no-checkout https://github.com/opengxp-initiative/ink.git
git -C ink checkout --detach "$(cat jig/deploy/ink-revision)"
(cd ink/rust && cargo build --locked -p gxp-ink)
cd jig
npm ci --ignore-scripts
lab=$(mktemp -d)
npm run jig -- demo --out "$lab/fixed"
npm run jig -- verify "$lab/fixed/demo.ink" --trust-root "$lab/fixed/demo-root.pem"
```

Open the reported `index.html`. Follow REQ-0001 through the frozen test, its failing baseline assertion, the passing candidate and a deliberate fault caught by the test. The status shows separately whether the checks passed, Ink verified the evidence and release is authorized.

Run `npm run qualify` for the operational rehearsal. It retains a machine-readable report and a signed Ink qualification bundle and stops on a missing verifier, an unexpected pass or an unexpected refusal. It challenges a broken change, a test already passing before the fix, a modified test, a foreign root, a wrong commit and a changed byte.

Use `./apps/cli/jig doctor` to inspect the local installation. The [qualification walkthrough](docs/development/qualification.md) shows how to combine installation and operational checks, then replay their evidence offline from a single `.ink` file with independently retained pins.

The [reference workflow](.github/workflows/ci.yml) defines a runtime-only rehearsal and retains `qualification.json` alongside the runtime SBOM when enabled. GitHub Actions is disabled for this preview. The [offline container job](docs/development/offline-job.md) runs the gates and synthetic rehearsal without a network connection or access to a Docker socket.

For a second review, [verify the handoff offline](docs/development/pilot.md) against a retained receipt, the QA public key and a fixed time. The operator can also configure an RFC 3161 timestamp service.

To [open a scoped change](docs/development/rehearsal.md#set-a-scope-before-implementation), use `jig change start` with an approved requirement and exact file list. Retain the opening digest independently and check it when exporting or verifying the bundle. Reviewers can query the verified bundle offline by change, requirement, case, item or receipt.

To repeat one item without overwriting the first decision, see [the recheck procedure](docs/development/rehearsal.md#repeat-one-criterion-without-rewriting-history). The [operator walkthrough](docs/development/rehearsal.md) covers a persistent example repository, a network-disabled Docker runner, trusted process pins, the registry CLI, separate bundle creation and offline review.

## The idea

The whitepaper describes the target operating model. The table below separates the working profile from the remaining controls.

- **Agents propose, Jig checks, people sign.** Coding, test-writing and review agents are treated as untrusted producers and run in sandboxes. A small, deterministic core runs every check itself and records the result; an agent saying "all tests pass" is commentary, not evidence. Every decision that carries accountability (approving a requirement, setting the risk tier, approving the tests, releasing) is taken and signed by a qualified person. An agent's draft is a recorded proposal and never approves anything.
- **Risk drives depth.** One factory, four risk tiers, from no GxP impact to critical controls such as audit trail and electronic signature. The tier follows the regulated company's risk assessment and is set by QA; an agent may propose a tier but cannot lower one. Higher tiers add human approval of the tests, mutation-score floors, two-person review and two release signatures.
- **Tests before code.** Acceptance tests are written from the approved requirement, without access to the implementation, and held where the implementing agent cannot edit them. Each one must fail on the software as it was and pass on the change; both runs are recorded.
- **Evidence by construction.** Every agent run, check and human decision lands on an append-only, hash-chained delivery trail. Release signatures carry a stated meaning and bind to the exact commit, so a later change invalidates them. The traceability matrix and the validation documents are computed from the signed records, and the evidence bundle is to be written in Ink's format so that an auditor can check it offline.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/whitepaper/figure-2-one-change-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/whitepaper/figure-2-one-change.svg">
    <img src="docs/whitepaper/figure-2-one-change.svg" alt="One change, start to finish: a swimlane figure with three lanes. People decide and sign, Jig checks and records, agents propose. A change moves from the ticket through the signed requirement, the risk tier set by QA, tests written first and shown to fail, the code, the checks and the review to a release signed against the exact version, with every step recorded on the evidence trail." width="100%">
  </picture>
  <p><em>One change, start to finish (whitepaper 2, Figure 2).</em></p>
</div>

Jig is a tool for the people who validate, not a substitute for them. Validation strategy, risk classification, release decisions and the fitness of the software for its intended use remain the responsibility of the regulated company's quality unit.

## Status and next steps

The [roadmap](ROADMAP.md) lists the evidence required before advancing beyond a local rehearsal.

| Working now | Still required before operational use |
| --- | --- |
| SSH-signed registry, DSSE approvals and QA process pin | Independent credential lifecycle, protected refs and live human signature ceremony |
| Frozen Node tests, observed assertions, trace matrix, changed-line comparison and boolean mutations | Independently operated runners, production adapter, calibrated mutation coverage and delivered build identity |
| Local or network-disabled Docker execution, hash-linked events and signed Ink bundles | External timestamping, independent witnessing, recovery drills and monitored retention |
| Offline Rust verification and a printable review | Pilot alongside manual validation, external review, reproducibility and approval on the exact artifact |

## Read and comment

Whitepaper 2, *Validating Software Factory: A Reference Architecture for Agentic Delivery of GxP Software*, version 0.6, technical review draft for comment, by Christian Hoffmann (Normivo GmbH) and Andreas Kwiatkowski (how.fm GmbH), with co-authors Giulio Petek (how.fm GmbH) and Will Davis (Normivo GmbH).

- [Read the summary or request the full whitepaper](https://www.opengxp.net/whitepapers/developing-gxp-software-with-built-in-validation/) (also [in German](https://www.opengxp.net/de/whitepapers/developing-gxp-software-with-built-in-validation/))

Comments on the paper are welcome as issues in this repository. For private feedback, write to hello@opengxp.net.

## What's in this repository

| Path | Contents |
| --- | --- |
| [`apps/cli`](apps/cli) | Commands and synthetic example |
| [`packages`](packages) | Registry, process, harness, traceability, gate, trail, bundle, readiness and review |
| [`vendor/ink`](vendor/ink) | Exact Apache-licensed Ink producer snapshot and upstream commit |
| [`qualification`](qualification) | Tagged requirements and risk rationale |
| [`deploy`](deploy) | Offline job and the public Ink verifier revision |
| [`brand`](brand) | Jig logos |

## Part of OpenGxP

Pin governs AI use. Jig checks changes to software and exports Ink evidence. Tap evaluates local AI configurations.

| Project | What it is | Stage | Whitepaper |
| --- | --- | --- | --- |
| [Pin](https://github.com/opengxp-initiative/pin) | Open-source AI harness: a governed AI workspace with policy, approvals, a hash-chained audit Trail and an egress gateway | Developer preview with synthetic data | [Governing AI use in a GxP quality system](https://www.opengxp.net/whitepapers/governing-ai-use-in-gxp/), v0.8 |
| **Jig** (this repository) | Validating software factory for developing GxP software with coding agents | Local controller and signed evidence preview | [Developing GxP software with built-in validation](https://www.opengxp.net/whitepapers/developing-gxp-software-with-built-in-validation/), v0.6 |
| [Ink](https://github.com/opengxp-initiative/ink) | Open evidence record format, offline verifier and electronic signature service | Offline verifier, viewer and PostgreSQL signing API | [Signing and verifying GxP evidence](https://www.opengxp.net/whitepapers/signing-and-verifying-gxp-evidence/), v0.3 |
| [Tap](https://github.com/opengxp-initiative/tap) | Configured-item identity and bilingual evaluation of local AI | 96 synthetic EN/DE cases and local runner | [Running and qualifying AI models on your own hardware](https://www.opengxp.net/whitepapers/running-and-qualifying-ai-models/), v0.3 |

The whitepaper summaries are on [opengxp.net](https://www.opengxp.net/whitepapers/), where the full drafts can be requested.

## Security and contact

See [Contributing](CONTRIBUTING.md) for local checks and how to propose a change.

Report suspected vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). A weakness in the design counts too: if the architecture would let an agent approve its own work or change the tests it is measured against, we want to know. For everything else, write to hello@opengxp.net.

## Licence and sponsors

Code in this repository is licensed under [Apache-2.0](LICENSE). The documents under `docs/` and the brand assets under `brand/` are licensed under [CC BY 4.0](docs/LICENSE-CC-BY-4.0.md). The [licence gate](scripts/licence-gate.ts) checks npm dependencies. External tools such as Git have their own licences.

The OpenGxP Initiative is a project of Normivo GmbH, sponsored by [Normivo](https://www.normivo.com) and [how.fm](https://how.fm). Normivo plans to launch a commercial open-source offering (supported deployments, implementation and operations) within the coming months; governance functions stay in the open-source core.
