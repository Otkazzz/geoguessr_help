const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist');
const destDir = path.join(__dirname, '..', 'renderer', 'vendor');

if (!fs.existsSync(srcDir)) {
  console.warn('copy-leaflet: leaflet dist absent (npm install ?)');
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });
for (const f of ['leaflet.css', 'leaflet.js']) {
  fs.copyFileSync(path.join(srcDir, f), path.join(destDir, f));
}
