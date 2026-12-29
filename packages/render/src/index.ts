import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Review } from '@opengxp/jig-bundle';
import { canonicalDigest } from '@opengxp/kit';

import { criteria, documents, escape, type Page } from './documents.ts';

function layout(
  review: Review,
  verified: boolean,
  bundleDigest: string | undefined,
  views: Page[],
  title: string,
  body: string,
) {
  const { gate, checkpoint } = review;
  const source = bundleDigest ? 'Bundle · ' + bundleDigest : 'Assessment · ' + canonicalDigest(review);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
 <title>Jig · ${escape(title)}</title>
 <style>
 body{margin:0 auto;padding:32px 5%;max-width:970px;font:16px/1.55 system-ui;color:#162a33;background:#fff}
 header,nav{display:flex;gap:12px 24px;flex-wrap:wrap;justify-content:space-between;align-items:center}
 header{border-bottom:2px solid #163f45;padding-bottom:14px}strong{color:#953d16}a{color:#09595f}
 h1{font-size:clamp(28px,5vw,40px);line-height:1.16;letter-spacing:-.03em}h2{font-size:22px;margin-top:40px}
 p,li,td,code{overflow-wrap:anywhere}code{font:14px/1.5 monospace}aside{background:#edf5f2;padding:16px 24px}
 .scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:15px}
 td,th{text-align:left;vertical-align:top;padding:10px 12px 10px 0;border-bottom:1px solid #c5d3d5}
 th{color:#26565c}section{break-inside:avoid}nav{justify-content:start;padding-top:20px}
 @media print{body{padding:0}nav{display:none}.scroll{overflow:visible}tr{break-inside:avoid}}
 </style><header><b>Jig / Change review</b><strong>Local rehearsal · Release blocked</strong></header>
 <h1>${escape(title)}</h1>
 <p>${verified ? 'Ink verified the exported evidence against the supplied root.' : 'Local assessment only. Bundle verification did not pass.'} This page is a derived view. Verify the original bundle before relying on any result.</p>
 <p>Pre-decision · Document approval pending · Checks ${gate.checks === 'pass' ? 'passed' : 'blocked'} · Jig 0.1.0</p>
 <p><code>${escape(source)}</code></p>
 <aside><b>What this run leaves open</b><ul>${gate.limits.map(l => '<li>' + escape(l) + '</li>').join('')}</ul></aside>
 <nav aria-label="Review documents"><a href="index.html">Overview</a>${views.map(v => '<a href="' + v.file + '">' + escape(v.title) + '</a>').join('')}</nav>
 <main>${body}</main>
 <footer><p>Decision · <code>${escape(gate.subject)}</code><br>Checkpoint · <code>${escape(checkpoint)}</code></p></footer>
 </html>`;
}

function overview(review: Review, verified: boolean, bundleDigest: string | undefined, views: Page[]) {
  const title =
    review.gate.checks === 'pass'
      ? 'Checks passed. Review is still required.'
      : 'Resolve the failed checks before review.';
  const criteriaReview = review.assessment.requirements.map(r => criteria(review, r)).join('');
  const body =
    '<h2>Review each acceptance criterion</h2>' +
    criteriaReview +
    views.map(page => '<h2>' + escape(page.title) + '</h2>' + page.body).join('');
  return layout(review, verified, bundleDigest, views, title, body);
}

export function html(review: Review, verified: boolean) {
  return overview(review, verified, undefined, documents(review).views);
}

export function render(out: string, review: Review, verified: boolean, bundleDigest: string) {
  mkdirSync(out, { recursive: true });
  const save = (file: string, text: string) => writeFileSync(join(out, file), text, { flag: 'wx', mode: 0o600 });
  const { views, details } = documents(review);
  const pages = [...views, ...details];
  // Reject stale documents (including dangling symlinks) before writing any views.
  // Keep exclusive writes for races and publish the entry point last.
  for (const file of ['index.html', 'trace.json', ...pages.map(p => p.file)]) {
    if (lstatSync(join(out, file), { throwIfNoEntry: false }))
      throw Object.assign(new Error('Review file already exists: ' + file), { code: 'EEXIST' });
  }
  for (const page of pages) save(page.file, layout(review, verified, bundleDigest, views, page.title, page.body));
  save('trace.json', JSON.stringify(review.assessment.trace, null, 2) + '\n');
  save('index.html', overview(review, verified, bundleDigest, views));
}
