// Used only in the disposable release-check checkout. The actual deployment
// manifests are not changed by a passing trial.
const fs = require('node:fs');
function update(file, change) {
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(manifest);
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}
update('apps/api/package.json', (manifest) => { manifest.dependencies.mongoose = '9.13.6'; });
update('apps/web/package.json', (manifest) => {
  for (const name of ['android', 'cli', 'core']) manifest.devDependencies['@capacitor/' + name] = '8.7.2';
});
update('package.json', (manifest) => {
  const overrides = manifest.pnpm.overrides;
  delete overrides['mongodb@>=6 <6.22.0'];
  delete overrides['tar@>=7 <7.5.24'];
  overrides['@capacitor/cli@8>tar@7'] = '8.2.1';
});
