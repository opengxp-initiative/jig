// Node loads this module in the test child before evaluating the synthetic fixture.
const permissions = process.permission;
permissions.drop('child');
for (const scope of ['child', 'fs.write', 'worker', 'addons', 'wasi', 'inspector'])
  if (permissions.has(scope)) throw Error('Unexpected permission in test child: ' + scope);
