const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');

(async () => {
  const source = fs.readFileSync(path.join(root, 'src/services/productSearch.js'), 'utf8');
  const { createProductSearchMatcher: search } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const catalog = [
    { name: 'Yestar blue PVC elbow #3/4 (20mm)', code: 'PVC-020', barcode: '00123456789' },
    { name: 'Yestar blue PVC elbow #1/2 (15mm)' },
    { name: 'Yestar blue PVC elbow #1 3/4 (45mm)' },
    { name: 'Yestar blue PVC elbow #3/40 (special)' },
    { name: 'Yestar blue PVC elbow #1/4 (3 pieces)' },
    { name: 'Chappie Iron Hinges 838A HD 1.5 inch' },
    { name: 'Chappie Iron Hinges 838A HD 2.5 inch' },
  ];
  let passed = 0;
  const cases = [
    ['elbow 3/4', [0]],
    ['3/4 elbow', [0]],
    ['YESTAR   PVC elbow', [0, 1, 2, 3, 4]],
    ['yestar blue pvc elbow #3/4 (20mm)', [0]],
    ['pvc 3 / 4', [0]],
    ['elbow ¾', [0]],
    ['elbow 1 3/4', [2]],
    ['elbow 1-3/4', [2]],
    ['elbow 1/2', [1]],
    ['elbow 3/40', [3]],
    ['elbow 20mm', [0]],
    ['CHAPPIE hinges 1.5', [5]],
    ['hing 2.5 chap', [6]],
    ['0012345', [0]],
    ['PVC-020', [0]],
    ['elbow nonexistent', []],
  ];
  for (const [query, expected] of cases) {
    const actual = catalog.flatMap((product, index) => search(query)(product) ? [index] : []);
    try { assert.deepEqual(actual, expected); console.log('PASS:', query); passed += 1; }
    catch (error) { console.error('FAIL:', query, 'expected', expected, 'received', actual); process.exitCode = 1; }
  }
  console.log(`${passed}/${cases.length} size-aware product search checks passed.`);
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
