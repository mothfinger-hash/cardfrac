// Run from any directory with Node. No network or database access.
const {execFileSync} = require('node:child_process');
const path = require('node:path');
process.chdir(path.resolve(__dirname,'../..'));
for (const file of ['pb-app.js','sw.js']) {
  execFileSync(process.execPath, ['--check', file], {stdio:'inherit'});
}
for (const suite of ['mobile','v2','v3','v4']) require('./check-'+suite+'.cjs');
