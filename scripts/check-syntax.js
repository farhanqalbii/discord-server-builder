const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

let checkedCount = 0;

function checkDir(dir) {
  const fullDir = path.join(process.cwd(), dir);
  if (!fs.existsSync(fullDir)) return;

  const entries = fs.readdirSync(fullDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(fullDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') {
        checkDir(path.join(dir, entry.name));
      }
    } else if (entry.name.endsWith('.js')) {
      execSync(`node --check "${fullPath}"`);
      checkedCount++;
    }
  }
}

checkDir('src');
checkDir('scripts');
checkDir('tests');

console.log(`✅ Seluruh ${checkedCount} file JavaScript lolos uji sintaks (node --check)!`);