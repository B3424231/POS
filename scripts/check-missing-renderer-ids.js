const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '..', 'src');
const rendererCode = fs.readFileSync(path.join(srcDir, 'renderer.js'), 'utf8');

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

const idCallRegex = /document\.getElementById\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
const lines = rendererCode.split('\n');
const missingRenderer = [];

lines.forEach((line, idx) => {
  let match;
  while ((match = idCallRegex.exec(line)) !== null) {
    const id = match[1];
    if (!allDomIds.has(id)) {
      missingRenderer.push({ line: idx + 1, id, code: line.trim() });
    }
  }
});

console.log('Missing IDs in renderer.js without DOM match:');
missingRenderer.forEach(item => {
  console.log(`${item.line}: ${item.id}\n   ${item.code}\n`);
});
