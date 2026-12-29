import { authorityFrom, receive } from './handoff.ts';
import { compareItem } from './recheck.ts';
import { parseArgs } from 'node:util';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { verifyBundle } from '@opengxp/jig-bundle';
import { render } from '@opengxp/jig-render';
import { readiness, saveReadiness } from '@opengxp/jig-readiness';
import { evaluate } from '@opengxp/jig-policy';
import { demo, exportLocal, sampleRepository } from './demo.ts';
import { collect, readChange, startChange } from './controller.ts';
import { queryEvidence } from './query.ts';
import { workspace, registryCommand } from './registry.ts';

const help = `Jig · trusted local TypeScript rehearsal
  jig example --out NEW_DIR
  jig doctor
  jig qualify [--iq] [--oq] --out NEW_DIR
  jig qualify --verify FILE.ink --trust-root ROOT --expect-digest DIGEST
  jig challenge --out NEW_DIR
  jig challenge verify DIR --expect-digest DIGEST
  jig demo --out NEW_DIR [--container] [--scenario fixed|broken|green-base|tampered]
  jig verify FILE.ink --trust-root ROOT.pem [--expect-commit SHA] [--expect-policy DIGEST] [--expect-process DIGEST]
  jig recheck ITEM --bundle FILE --trust-root ROOT --repo DIR --config TRUST.json --base SHA --head SHA (--container|--trusted-local) --out NEW_FILE
  jig receive FILE.ink --receipt RETAINED.json --qa-key QA.pem --as-of UTC [--tsa-config FILE]
  jig render --bundle FILE.ink --trust-root ROOT.pem --out DIR
  jig init --repo DIR --offline [--write]
  jig req|case list|verify|new|revise|approve ... --repo DIR --config TRUST.json
  jig change start --req ID --repo DIR --config TRUST.json --base SHA --input SCOPE.json --out NEW_FILE (--container|--trusted-local)
  jig run red-green|checks --repo DIR --config TRUST.json --base SHA --head SHA (--container|--trusted-local)
  jig bundle [--tsa-config FILE] --repo DIR --config TRUST.json --base SHA --head SHA (--container|--trusted-local) --out NEW_DIR
  jig gate --repo DIR --config TRUST.json --base SHA --head SHA (--container|--trusted-local)
  jig query req|case ID --repo DIR --config TRUST.json
  jig query change|req|case|item|receipt ID --bundle FILE.ink --trust-root ROOT.pem
Run, bundle and gate accept --change FILE --expect-change DIGEST.
Verify, render, query with a bundle and recheck accept --expect-change DIGEST.
All commands accept --json. Local evidence never grants merge authority.`;
async function main() {
  const string = { type: 'string' } as const,
    bool = { type: 'boolean' } as const;
  const {
    values: v,
    positionals: args,
    tokens,
  } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      help: bool,
      iq: bool,
      oq: bool,
      verify: string,
      receipt: string,
      'as-of': string,
      'qa-key': string,
      'tsa-config': string,
      json: bool,
      out: string,
      scenario: string,
      repo: string,
      config: string,
      base: string,
      head: string,
      'trust-root': string,
      bundle: string,
      input: string,
      req: string,
      change: string,
      'expect-change': string,
      'expect-digest': string,
      'expect-commit': string,
      'expect-policy': string,
      'expect-process': string,
      'trusted-local': bool,
      container: bool,
      offline: bool,
      write: bool,
    },
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option' || token.value === undefined) continue;
    if (seen.has(token.name)) throw Error('Repeated option --' + token.name);
    seen.add(token.name);
  }
  const [cmd, sub] = args;
  const required = (value: string | undefined, label: string) => {
    if (!value) throw new Error('Missing ' + label);
    return value;
  };
  const root = resolve(v.repo ?? '.');
  const done = (status: number, result: unknown, summary?: string) => {
    process.exitCode = status;
    console.log(!v.json && summary ? summary : JSON.stringify(result, null, v.json ? undefined : 2));
  };
  if (!cmd || v.help) return done(0, { help }, help);
  if (cmd === 'doctor' || cmd === 'qualify') {
    const replay = v.verify !== undefined;
    const allowed = cmd === 'doctor' ? [] : replay ? ['verify', 'trust-root', 'expect-digest'] : ['iq', 'oq', 'out'];
    if (args.length !== 1 || Object.keys(v).some(k => k !== 'json' && !allowed.includes(k))) throw Error(help);
    if (
      cmd === 'qualify' &&
      (replay ? !v.verify || !v['trust-root'] || !v['expect-digest'] : !v.out || (!v.iq && !v.oq))
    )
      throw Error(help);
    try {
      const { doctor, qualify, verifyQualification } = await import('./qualification/index.ts');
      if (cmd === 'doctor') return done(0, doctor());
      const result = replay
        ? verifyQualification(v.verify!, v['trust-root']!, v['expect-digest']!)
        : await qualify(resolve(v.out!), !!v.iq, !!v.oq);
      return done(0, result);
    } catch (error) {
      const status = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 3 : 1;
      return done(status, { status, message: (error as Error).message });
    }
  }
  if (v.iq || v.oq || v.verify !== undefined) throw Error('Qualification options require qualify');
  if (cmd === 'challenge') {
    const replay = sub === 'verify';
    const allowed = replay ? 'expect-digest' : 'out';
    if (args.length !== (replay ? 3 : 1) || Object.keys(v).some(k => k !== allowed && k !== 'json')) throw Error(help);
    const dir = resolve(required(replay ? args[2] : v.out, replay ? 'DIR' : '--out'));
    const digest = replay ? required(v['expect-digest'], '--expect-digest') : undefined;
    try {
      const { challenge } = await import('./challenge/index.ts');
      const result = await challenge(dir, digest);
      return done(
        0,
        result,
        [
          replay ? 'Offline challenge reproduced' : 'Synthetic challenge recorded',
          'Six assessments · four passed checks · two expected refusals · release blocked',
          'Review · ' + join(dir, 'index.html'),
          'Retain separately · ' + result.digest,
        ].join('\n'),
      );
    } catch (error) {
      const status = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 3 : 1;
      return done(status, { status, message: (error as Error).message });
    }
  }
  if (v['expect-digest'] !== undefined) throw Error('--expect-digest requires challenge verify or qualify --verify');
  const offlineQuery = cmd === 'query' && v.bundle !== undefined;
  const scoped = ['run', 'bundle', 'gate'].includes(cmd);
  if (v.req !== undefined && cmd !== 'change') throw Error('--req requires change start');
  if (v.change !== undefined && !scoped) throw Error('--change requires run, gate or bundle');
  if (cmd !== 'verify' && cmd !== 'render' && !offlineQuery) {
    if (v['expect-change'] !== undefined && !scoped && cmd !== 'recheck')
      throw Error('--expect-change requires change evidence');
    if (v['expect-commit'] !== undefined || v['expect-process'] !== undefined)
      throw Error('--expect-commit and --expect-process require verify or render');
    if (v['expect-policy'] !== undefined && cmd !== 'recheck')
      throw Error('--expect-policy requires verify, render or recheck');
  }
  if (v['tsa-config'] !== undefined && cmd !== 'bundle' && cmd !== 'receive')
    throw Error('--tsa-config requires bundle or receive');
  if (cmd === 'receive') {
    if (
      args.length !== 2 ||
      Object.keys(v).some(k => !['receipt', 'as-of', 'qa-key', 'tsa-config', 'json'].includes(k))
    )
      throw Error(help);
    const receipt = JSON.parse(readFileSync(required(v.receipt, '--receipt'), 'utf8'));
    const qa = readFileSync(required(v['qa-key'], '--qa-key'), 'utf8');
    const operatorTrust =
      v['tsa-config'] === undefined ? undefined : authorityFrom(required(v['tsa-config'], '--tsa-config')).trustedRoot;
    const result = receive(sub, receipt, qa, required(v['as-of'], '--as-of'), operatorTrust);
    return done(result.status, result);
  }
  if (v.receipt !== undefined || v['qa-key'] !== undefined || v['as-of'] !== undefined)
    throw Error('Recipient arguments require receive');
  if (cmd === 'example') {
    const out = resolve(required(v.out, '--out'));
    mkdirSync(out, { mode: 0o700 });
    const keys = mkdtempSync(join(tmpdir(), 'jig-fixture-'));
    try {
      const { base, head, repo, pin } = sampleRepository(out, 'fixed', keys);
      return done(0, {
        nonBindingPilot: true,
        repo: repo.root,
        config: join(out, 'trust.json'),
        base,
        head,
        processDigest: pin,
      });
    } finally {
      rmSync(keys, { recursive: true, force: true });
    }
  }
  if (cmd === 'demo') {
    const out = resolve(required(v.out, '--out'));
    const { review, verification, bundleDigest } = await demo(out, v.scenario, v.container);
    render(out, review, verification.status === 0, bundleDigest);
    const { gate } = review;
    const status = verification.status || Number(gate.checks !== 'pass');
    return done(
      status,
      { out, gate, verification: verification.report ?? verification.reason },
      [
        'Jig rehearsal · ' + out,
        'Checks · ' + gate.checks,
        'Ink · ' + (verification.report?.result ?? verification.reason),
        'Release · blocked (synthetic identities and local execution)',
        ...gate.blockers,
        'Review · ' + join(out, 'index.html'),
      ].join('\n'),
    );
  }
  if (cmd === 'init') {
    const report = readiness(root, !!v.offline);
    const path = v.write ? saveReadiness(root, report) : undefined;
    const status = report.checks.some(c => c.status === 'fail')
      ? 1
      : report.checks.some(c => c.status !== 'pass')
        ? 3
        : 0;
    return done(status, { path, report });
  }
  if (cmd === 'verify' || cmd === 'render' || offlineQuery) {
    if (offlineQuery) {
      const allowed = [
        'json',
        'bundle',
        'trust-root',
        'expect-commit',
        'expect-policy',
        'expect-process',
        'expect-change',
      ];
      if (
        args.length !== 3 ||
        !['change', 'req', 'case', 'item', 'receipt'].includes(sub) ||
        Object.keys(v).some(k => !allowed.includes(k))
      )
        throw Error(help);
    } else if (args.length > 2 || (v.bundle !== undefined && sub !== undefined))
      throw Error('Provide exactly one bundle');
    const verification = verifyBundle(
      required(v.bundle ?? sub, 'bundle'),
      required(v['trust-root'], '--trust-root'),
      undefined,
      {
        commit: v['expect-commit'],
        policy: v['expect-policy'],
        process: v['expect-process'],
        change: v['expect-change'],
      },
    );
    if (offlineQuery && verification.review) return done(0, queryEvidence(verification.review, sub, args[2]));
    if (cmd === 'render' && verification.review)
      render(required(v.out, '--out'), verification.review, true, verification.bundleDigest);
    return done(verification.status, {
      report: verification.report,
      reason: verification.reason,
      gate: verification.review?.gate,
    });
  }
  if (!['req', 'case', 'query', 'run', 'gate', 'bundle', 'recheck', 'change'].includes(cmd)) throw new Error(help);
  const w = workspace(root, required(v.config, '--config'));
  if (cmd === 'req' || cmd === 'case' || cmd === 'query') {
    if (cmd === 'query' && (!['req', 'case'].includes(sub) || !args[2])) throw new Error('Expected query req|case ID');
    const result = registryCommand(w, cmd === 'query' ? [sub, 'verify', args[2]] : args, v.input);
    return done(result && 'approved' in result && !result.approved ? 1 : 0, result);
  }
  if (!!v['trusted-local'] === !!v.container)
    throw new Error('Choose --container or --trusted-local. The latter runs product code directly on this host.');
  if (cmd === 'run' && !['red-green', 'checks'].includes(sub)) throw new Error(help);
  const base = w.repo.resolve(required(v.base, '--base'));
  if (cmd === 'change') {
    const allowed = ['json', 'repo', 'base', 'config', 'trusted-local', 'container', 'req', 'input', 'out'];
    if (args.length !== 2 || sub !== 'start' || Object.keys(v).some(k => !allowed.includes(k))) throw Error(help);
    const proposal = JSON.parse(readFileSync(required(v.input, '--input'), 'utf8'));
    const result = startChange(
      { ...w, base },
      w.settings.unit,
      !!v.container,
      required(v.req, '--req'),
      proposal,
      required(v.out, '--out'),
    );
    const outcome = result.change.baseline.result;
    return done(outcome === 'pass' ? 0 : outcome === 'fail' ? 1 : 3, result);
  }
  const head = w.repo.resolve(required(v.head, '--head'));
  if (cmd === 'recheck') {
    const item = required(sub, 'ITEM'),
      out = required(v.out, '--out');
    const original = verifyBundle(
      required(v.bundle, '--bundle'),
      required(v['trust-root'], '--trust-root'),
      undefined,
      { commit: head, process: w.pin, policy: v['expect-policy'], change: v['expect-change'] },
    );
    if (!original.review) return done(original.status, { reason: original.reason, report: original.report });
    if (original.review.assessment.run.subject.base !== base || w.repo.resolve('HEAD') !== head)
      return done(1, { reason: 'Different baseline or current revision' });
    const fresh = collect(
      { ...w, base, head },
      w.settings.unit,
      v.container,
      original.review.assessment.run.subject.change,
    );
    const result = compareItem(original.review, fresh, item);
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return done(result.reproduced ? 0 : 1, {
      item,
      reproduced: result.reproduced,
      sameContext: result.sameContext,
      release: result.release,
      out,
    });
  }
  const authority =
    v['tsa-config'] !== undefined ? authorityFrom(required(v['tsa-config'], '--tsa-config')) : undefined;
  const change =
    v.change === undefined && v['expect-change'] === undefined
      ? undefined
      : readChange(required(v.change, '--change'), required(v['expect-change'], '--expect-change'));
  const assessment = collect({ ...w, base, head }, w.settings.unit, v.container, change);
  const gate = evaluate(assessment);
  if (cmd === 'bundle') {
    const out = resolve(required(v.out, '--out'));
    const { review, verification, bundleDigest } = await exportLocal(assessment, out, 'assessment', authority);
    render(out, review, verification.status === 0, bundleDigest);
    return done(verification.status || Number(gate.checks !== 'pass'), {
      out,
      gate,
      report: verification.report,
      reason: verification.reason,
    });
  }
  if (v.out) writeFileSync(v.out, JSON.stringify({ assessment, gate }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return done(cmd === 'gate' || gate.checks === 'block' ? 1 : 0, {
    gate,
    trace: assessment.trace,
    receipts: assessment.run.receipts,
  });
}
main().catch(error => {
  const status =
    error.code === 'ENOENT' || error.code === 'GIT_UNAVAILABLE'
      ? 3
      : /^(UNAPPROVED|PROCESS_INVARIANT|Trail checkpoint|CHANGE_BLOCKED)/.test(error.code ?? error.message)
        ? 1
        : 2;
  process.exitCode = status;
  const message = error.message ?? 'Unexpected error';
  console.error(process.argv.includes('--json') ? JSON.stringify({ status, message }) : message);
});
