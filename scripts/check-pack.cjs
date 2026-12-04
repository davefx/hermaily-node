// Checks what "npm pack" would publish: only dist/, the READMEs, LICENSE, CHANGELOG.md and package.json.
const { execFileSync } = require('node:child_process');

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const out = execFileSync(npm, ['pack', '--dry-run', '--json', '--ignore-scripts'], { encoding: 'utf8' });
const files = JSON.parse(out)[0].files.map((f) => f.path).sort();
const allowed = /^(dist\/(esm|cjs)\/[\w.-]+\.(js|d\.ts|json)|README(\.es)?\.md|LICENSE|CHANGELOG\.md|package\.json)$/;
const unexpected = files.filter((f) => !allowed.test(f));
const required = ['package.json', 'README.md', 'README.es.md', 'LICENSE', 'CHANGELOG.md',
  'dist/esm/index.js', 'dist/esm/index.d.ts', 'dist/esm/nodemailer.js', 'dist/esm/nodemailer.d.ts',
  'dist/cjs/index.js', 'dist/cjs/index.d.ts', 'dist/cjs/nodemailer.js', 'dist/cjs/nodemailer.d.ts', 'dist/cjs/package.json'];
const missing = required.filter((f) => !files.includes(f));

console.log(files.join('\n'));
if (unexpected.length || missing.length) {
  console.error(`\nUnexpected: ${unexpected.join(', ') || 'none'}\nMissing: ${missing.join(', ') || 'none'}`);
  process.exit(1);
}
console.log(`\n${files.length} files, all expected.`);
