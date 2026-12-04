// The package is "type": "module"; this marks dist/cjs as CommonJS so Node (and TypeScript) read it as such.
require('node:fs').writeFileSync('dist/cjs/package.json', '{\n  "type": "commonjs"\n}\n');
