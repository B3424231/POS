const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '..', 'src');
const rendererCode = fs.readFileSync(path.join(srcDir, 'renderer.js'), 'utf8');
const soloPosCode = fs.readFileSync(path.join(srcDir, 'services', 'soloPosExpansion.js'), 'utf8');

const files = [
  'components/titlebar/titlebar.html',
  'components/sidebar/sidebar.html',
  'components/status-bar/status-bar.html',
  'components/modals/modals.html',
  'screens/license/license.html',
  'screens/login/login.html',
  'screens/dashboard/dashboard-shell.html',
  'screens/dashboard/dashboard.html',
  'screens/pos/pos.html',
  'screens/products/products.html',
  'screens/expenses/expenses.html',
  'screens/inventory/inventory.html',
  'screens/reports/reports.html',
  'screens/transactions/transactions.html',
  'screens/accounts-receivable/accounts-receivable.html',
  'screens/accounts-payable/accounts-payable.html',
  'screens/receiving-inventory/receiving-inventory.html',
  'screens/customers/customers.html',
  'screens/shifts/shifts.html',
  'screens/users/users.html',
  'screens/settings/settings.html',
  'screens/profile/profile.html',
  'screens/placeholder/placeholder.html',
  'index.html'
];

let fullDom = '';
files.forEach(f => {
  fullDom += fs.readFileSync(path.join(srcDir, f), 'utf8') + '\n';
});

const idRegex = /\bid=["']([^"']+)["']/g;
const allDomIds = new Set();
let m;
while ((m = idRegex.exec(fullDom)) !== null) {
  allDomIds.add(m[1]);
}

function findLocations(id, code, filename) {
  const lines = code.split('\n');
  const locs = [];
  lines.forEach((line, idx) => {
    if (line.includes(`getElementById('${id}')`) || line.includes(`getElementById("${id}")`) || line.includes(`getElementById(\`${id}\`)`)) {
      locs.push({ file: filename, line: idx + 1, text: line.trim() });
    }
  });
  return locs;
}

const idCallRegex = /document\.getElementById\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
const jsIds = new Set();
const combinedJs = rendererCode + '\n' + soloPosCode;
while ((m = idCallRegex.exec(combinedJs)) !== null) {
  jsIds.add(m[1]);
}

const missing = [];
jsIds.forEach(id => {
  if (!allDomIds.has(id)) {
    const locs = [
      ...findLocations(id, rendererCode, 'renderer.js'),
      ...findLocations(id, soloPosCode, 'soloPosExpansion.js')
    ];
    missing.push({ id, locs });
  }
});

console.log('Total missing ID references:', missing.length);
missing.forEach(item => {
  console.log(`\n[ID: ${item.id}]`);
  item.locs.forEach(l => console.log(`   at ${l.file}:${l.line} -> ${l.text}`));
});
