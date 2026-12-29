import { readFileSync } from 'node:fs';
import type { Observations } from './index.ts';

const escape = (s: unknown) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function renderChallenge({ rows, records }: Observations) {
  const logo = readFileSync(new URL('../../../../brand/jig-logo-light.svg', import.meta.url), 'utf8');
  const style = readFileSync(new URL('./review.css', import.meta.url), 'utf8');
  function results(clarified: boolean) {
    return `<div class="scroll" tabindex="0" role="region" aria-label="Candidate comparison"><table>
   <thead><tr><th>Candidate</th><th>Tab alone</th><th>Mutation</th><th>Checks</th><th>Ink</th></tr></thead>
   <tbody>${rows
     .filter(row => row.clarified === clarified)
     .map(
       row => `<tr>
   <th scope="row"><a href="${row.id}/assessment.json">${row.name}</a><code>${escape(row.expression)}</code></th>
   <td>${row.allowsTab ? 'Allows' : 'Rejects'}</td><td>${row.mutation}</td>
   <td class="${row.checks}">${row.checks === 'block' ? 'Blocked' : 'Pass'}</td>
   <td><a href="${row.id}/assessment.ink" download aria-label="Download ${row.id} Ink bundle">${row.ink} ↓</a></td></tr>`,
     )
     .join('')}</tbody></table></div>`;
  }
  const [rolled, lost, retry] = records.attempts;
  function observation(step: typeof rolled) {
    const { observed } = step;
    return `<div class="record"><div><small>Client · ${step.operation}</small><strong>${step.client}</strong></div>
   <div><small>Reopened QC-017</small><strong>${escape(observed.value)}</strong></div>
   <div><small>Revision</small><strong>${observed.revision}</strong></div>
   <div><small>Audit rows</small><strong>${observed.history.length}</strong></div></div>`;
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>What counts as blank? · Jig verification challenge</title><style>${style}</style></head>
<body><main>
<header>${logo}<span>Verification challenge</span><strong>Release blocked</strong></header>
<section class="hero">
<div><small>01 / 06 &nbsp; · &nbsp; Requirement</small>
<h1>What counts<br>as blank?</h1>
<p>“An approved record rejects an edit with a blank reason.” A reviewer pastes a single tab. Should the edit go through?</p>
<fieldset><legend>Choose a prediction</legend>
<label><input type="radio" name="vote" id="reject"> Reject the edit</label>
<label><input type="radio" name="vote" id="allow"> Allow the edit</label>
<p class="answer" id="one">You included tabs in the rule. Removing literal spaces alone would let this edit through.</p>
<p class="answer" id="two">You treated only spaces as blank. A reviewer who trims all whitespace would reject this edit.</p>
</fieldset></div>
<aside aria-label="Example input, one horizontal tab"><small>Reason for edit</small>
<div class="field"><span>⇥</span></div><code>U+0009 &nbsp; Horizontal tab</code></aside>
</section>
<section><small>02 / 06 &nbsp; · &nbsp; Original case</small><h2>Two fixes pass the same test</h2>
<p>The frozen case rejects three spaces and accepts “Corrected transcription”. Both fixes pass. Flipping the comparison breaks each fix, so both kill their only mutant.</p>
${results(false)}
<p class="note">The tab is a separate observation here. It has no effect on the original gate. Choose a candidate name to inspect its assessment.</p>
</section>
<section><small>03 / 06 &nbsp; · &nbsp; Clarification</small><h2>One more example separates them</h2>
<p>The synthetic owner and QA decision requires rejection of a single tab. A separate case was frozen before the candidate runs. The first case stays unchanged.</p>
${results(true)}
<details><summary>Why are two candidates blocked?</summary>
<p><b>Remove spaces</b> fails the tab assertion. Mutation testing never starts. The edit can still slip through.</p>
<p><b>Find a nonblank</b> passes both cases. There is no comparison operator for the mutation tool to flip. A required measurement is missing.</p>
<p>Both failures are retained. The second comparison after trimming is an acceptable alternative. These examples say nothing about every possible reason.</p></details>
</section>
<section><small>04 / 06 &nbsp; · &nbsp; Record QC-017</small><h2>The screen says “Saved”</h2>
<p>A scripted client requests a correction from ${escape(records.before.value)} to Lot 71. It reports success even though the transaction rolled back.</p>
<details><summary>Reopen the record</summary>${observation(rolled)}
<p>The independent read still shows the original value. Neither the record nor its history changed.</p></details></section>
<section><small>05 / 06 &nbsp; · &nbsp; Interrupted operation</small><h2>The next reply never arrives</h2>
<p>The second attempt commits before the reply is lost. The client cannot tell whether the write took effect. A fresh SQLite connection checks the record and history.</p>
${observation(lost)}
<details><summary>Replay the same operation</summary>${observation(retry)}
<p>One edit, one audit entry. The reason is “${escape(retry.observed.history[0].reason)}”. Reusing the same operation ID with the same request preserved revision 2.</p></details>
</section>
<section><small>06 / 06 &nbsp; · &nbsp; Offline review</small><h2>Check the evidence</h2>
<p>Four assessments passed their checks. Two received the expected Ink refusal. Release remains blocked in all six. Identities, keys and time authority are synthetic.</p>
<p><a href="observations.json">Inspect observations</a> · <a href="clarified-spaces/events.jsonl">Inspect the failed case trail</a></p>
<p>Use the digest you retained separately and the installed Jig controller to verify this directory.</p>
<pre>jig challenge verify DIR --expect-digest DIGEST</pre>
<p class="note">This page plays back recorded results. The command checks all six bundles and repeats the SQLite exercise. The directory digest covers the tab probes, storage observations and page outside Ink. No human approval, production system or deployment was tested.</p>
</section></main>
<details class="tweak"><summary>Display</summary><label><input type="checkbox" id="compact"> Compact spacing</label><label><input type="checkbox" id="large"> Larger text</label></details>
</body></html>\n`;
}
