const fs = require('fs');
const path = require('path');

console.log('Testing Accounts Receivable Edit and Delete Buttons...');

// 1. Verify accounts-receivable.html has min-width: 220px on Action column
const arHtmlPath = path.join(__dirname, '..', 'src', 'screens', 'accounts-receivable', 'accounts-receivable.html');
const arHtml = fs.readFileSync(arHtmlPath, 'utf8');
if (!arHtml.includes('min-width: 220px; text-align: center;">Action')) {
  throw new Error('Action column header in accounts-receivable.html is missing min-width: 220px');
}
console.log('  [PASS] accounts-receivable.html Action column header verified.');

// 2. Verify accounts-receivable.css has styles for edit and delete buttons
const arCssPath = path.join(__dirname, '..', 'src', 'screens', 'accounts-receivable', 'accounts-receivable.css');
const arCss = fs.readFileSync(arCssPath, 'utf8');
if (!arCss.includes('.ar-action-btn--edit') || !arCss.includes('.ar-action-btn--delete')) {
  throw new Error('accounts-receivable.css is missing styles for .ar-action-btn--edit or .ar-action-btn--delete');
}
console.log('  [PASS] accounts-receivable.css button styling verified.');

// 3. Verify modals.html contains ar-edit-modal
const modalsHtmlPath = path.join(__dirname, '..', 'src', 'components', 'modals', 'modals.html');
const modalsHtml = fs.readFileSync(modalsHtmlPath, 'utf8');
if (!modalsHtml.includes('id="ar-edit-modal"') || !modalsHtml.includes('id="ar-edit-form"')) {
  throw new Error('modals.html is missing ar-edit-modal or ar-edit-form');
}
console.log('  [PASS] modals.html ar-edit-modal markup verified.');

// 4. Verify renderer.js renders edit and delete buttons and handles actions
const rendererPath = path.join(__dirname, '..', 'src', 'renderer.js');
const renderer = fs.readFileSync(rendererPath, 'utf8');
if (!renderer.includes('data-ar-action="edit"') || !renderer.includes('data-ar-action="delete"')) {
  throw new Error('renderer.js is missing data-ar-action="edit" or data-ar-action="delete" in row rendering');
}
if (!renderer.includes('function openArEditModal(') || !renderer.includes('function closeArEditModal(')) {
  throw new Error('renderer.js is missing openArEditModal or closeArEditModal functions');
}
if (!renderer.includes("action === 'edit'") || !renderer.includes("action === 'delete'")) {
  throw new Error('renderer.js is missing action === edit or delete in click listeners');
}
console.log('  [PASS] renderer.js AR action buttons & modal integration verified.');

console.log('\nALL ACCOUNTS RECEIVABLE EDIT & DELETE BUTTON TESTS PASSED SUCCESSFULLY!\n');
