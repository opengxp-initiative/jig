// The reporter runs in the test driver's process, outside the test child.
// Child output is never parsed as a verdict.
export default async function* report(events) {
  const tests = [];
  let observed = false;
  for await (const { type, data } of events) {
    // Node reports a successful file as one global pass even if it registered no tests.
    if (type === 'test:summary' && data.file && data.counts.tests > 0) observed = true;
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const error = data.details?.error;
    const skipped = data.skip !== undefined || data.todo !== undefined;
    const aggregate = type === 'test:pass' || error?.failureType === 'subtestsFailed';
    if (data.details?.type === 'suite' && aggregate && !skipped) continue;
    const assertion = error?.failureType === 'testCodeFailure' && error.cause?.code === 'ERR_ASSERTION';
    tests.push({
      name: data.name,
      skipped,
      outcome: type === 'test:pass' ? 'pass' : assertion ? 'assertion' : 'error',
      message: error?.message,
    });
  }
  yield JSON.stringify(observed ? tests : tests.filter(t => t.outcome === 'error'));
}
