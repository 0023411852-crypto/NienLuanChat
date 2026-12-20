const fs = require('node:fs');
const path = require('node:path');
const server = path.resolve(__dirname, '..');
fs.cpSync(path.join(server, 'src/generated/client'), path.join(server, 'dist/generated/client'), { recursive: true });
