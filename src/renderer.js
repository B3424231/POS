import './index.css';
const saleDates = require('./services/saleDates');
const { isCashPaymentMethod } = require('./services/paymentMethods');
import appLogoUrl from './assets/app-icon.png';
import brandLogoUrl from './assets/brand-logo.png';
import * as db from './db.js';
import JsBarcode from 'jsbarcode';
import { UndoStack, JobQueue, StockAlertHeap, InventoryLogList, RecordIndex } from './services/dataStructures.js';
import * as soloPos from './services/soloPosExpansion.js';
import { createProductSearchMatcher } from './services/productSearch.js';
import { setupFormArrowNavigation, setupTransactionKeyboardNavigation, setupDropdownKeyboardNavigation } from './services/keyboardNavigation.js';

import titlebarHtml from './components/titlebar/titlebar.html';
import licenseHtml from './screens/license/license.html';
import sidebarHtml from './components/sidebar/sidebar.html';
import statusBarHtml from './components/status-bar/status-bar.html';
import modalsHtml from './components/modals/modals.html';
import loginHtml from './screens/login/login.html';
import dashboardShellHtml from './screens/dashboard/dashboard-shell.html';
import dashboardHtml from './screens/dashboard/dashboard.html';

import posHtml from './screens/pos/pos.html';
import productsHtml from './screens/products/products.html';
import expensesHtml from './screens/expenses/expenses.html';
import inventoryHtml from './screens/inventory/inventory.html';
import reportsHtml from './screens/reports/reports.html';
import transactionsHtml from './screens/transactions/transactions.html';
import accountsReceivableHtml from './screens/accounts-receivable/accounts-receivable.html';
import receivingInventoryHtml from './screens/receiving-inventory/receiving-inventory.html';
import settingsHtml from './screens/settings/settings.html';
import usersHtml from './screens/users/users.html';
import profileHtml from './screens/profile/profile.html';
import placeholderHtml from './screens/placeholder/placeholder.html';
import accountsPayableHtml from './screens/accounts-payable/accounts-payable.html';
import customersHtml from './screens/customers/customers.html';
import shiftsHtml from './screens/shifts/shifts.html';

// Browser preview / standalone development fallback when loaded outside Electron
if (typeof window !== 'undefined' && !window.electronAPI) {
  window.electronAPI = {
    isBrowserSimulation: true,
    minimize: () => {},
    maximize: () => {},
    close: () => {},
    getOfflineLicenseStatus: async () => ({
      valid: true,
      state: 'valid',
      message: 'Browser Preview Mode (Active)',
      customer: 'Hardware Supply POS Preview',
      licenseId: 'DEV-BROWSER-PREVIEW',
      deviceLabel: 'Browser Client',
      licenseType: 'perpetual',
      expiresAt: '',
    }),
    importOfflineLicense: async () => ({ success: true }),
    saveReportPdf: async () => ({ success: true, canceled: false }),
    openPrintPreview: async () => ({ success: true }),
    printBarcode: async () => ({ success: true }),
    registerAppUser: async () => ({ success: true }),
    getRegistrationStatus: async () => ({ registered: true, hasUsers: true }),
    getRememberedAuthSession: async () => null,
    saveRememberedAuthSession: async () => true,
    clearRememberedAuthSession: async () => true,
    getPersistedSystemLogo: async () => null,
    getSecurityRecoveryStatus: async () => ({ hasAdminAccount: true }),
    completeLegacyAdminRecovery: async () => ({ success: true }),
    recordAuthEvent: async () => true,
    getCashierProductCatalog: async () => [],
    getCashierStockMovements: async () => ({ items: [], totalPages: 1 }),
    manageAppUser: async () => ({ success: true }),
    backupApplicationData: async () => ({ success: true }),
    restoreApplicationData: async () => ({ success: true }),
    deleteAllBusinessData: async () => ({ success: true }),
    getPendingRendererRecovery: async () => null,
    rendererRecoveryApplied: async () => true,
    getBackupPreferences: async () => ({}),
    chooseBackupDirectory: async () => ({ canceled: true }),
    updateBackupPreferences: async () => true,
    runAutomaticBackupNow: async () => ({ success: true }),
    completePosSale: async ({ transaction }) => {
      const items = Array.isArray(transaction?.items) ? transaction.items : [];
      const stockResults = [];
      for (const item of items) {
        const prodId = item._pbId || item.id;
        if (prodId) {
          try {
            const prod = await db.api('GET', `/api/collections/products/records/${encodeURIComponent(prodId)}`);
            const oldStock = Number(prod.stock || 0);
            const deduct = Number(item.stockQty || item.qty || 0);
            const nextStock = Math.max(0, Math.round((oldStock - deduct) * 1000) / 1000);
            await db.api('PATCH', `/api/collections/products/records/${encodeURIComponent(prodId)}`, { stock: nextStock });
            await db.api('POST', '/api/collections/stock_movements/records', {
              type: 'out',
              productId: prodId,
              productName: prod.name,
              qty: deduct,
              unit: item.saleUnit || prod.unit || 'piece',
              performedBy: transaction.cashier || 'Admin',
              occurredAt: new Date().toISOString(),
            });
            stockResults.push({ productId: prodId, stock: nextStock });
          } catch (err) {
            console.warn('[BrowserPreview] Stock patch warning:', err);
          }
        }
      }
      const createdRecord = await db.api('POST', '/api/collections/transactions/records', {
        ...transaction,
        occurredAt: new Date().toISOString(),
      });
      return {
        transaction: createdRecord,
        stockResults,
      };
    },
    deletePosTransaction: async ({ transactionId }) => {
      await db.api('DELETE', `/api/collections/transactions/records/${encodeURIComponent(transactionId)}`);
      return { success: true };
    },
  };
}

const SYSTEM_LOGO_CACHE_KEY = 'systemBrandLogoV1';
const MAX_SYSTEM_LOGO_SOURCE_BYTES = 3 * 1024 * 1024;
const MAX_SYSTEM_LOGO_DATA_URL_LENGTH = 1024 * 1024;
let currentSystemLogoUrl = brandLogoUrl;

function isValidSystemLogoDataUrl(value) {
  return typeof value === 'string'
    && value.length <= MAX_SYSTEM_LOGO_DATA_URL_LENGTH
    && /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\r\n]+$/i.test(value);
}

function readCachedSystemLogo() {
  try {
    const cachedLogo = localStorage.getItem(SYSTEM_LOGO_CACHE_KEY) || '';
    return isValidSystemLogoDataUrl(cachedLogo) ? cachedLogo : '';
  } catch (_) {
    return '';
  }
}

function mountAppShell() {
  const appRoot = document.getElementById('app-root');
  if (!appRoot) return;

  const screenHtml = [
    dashboardHtml,

    posHtml,
    productsHtml,
    expensesHtml,
    inventoryHtml,
    reportsHtml,
    transactionsHtml,
    accountsReceivableHtml,
    accountsPayableHtml,
    receivingInventoryHtml,
    customersHtml,
    shiftsHtml,
    usersHtml,
    settingsHtml,
    profileHtml,
    placeholderHtml
  ].join('\n');

  const dashboardHtmlWithScreens = dashboardShellHtml
    .replace('<!-- SIDEBAR -->', sidebarHtml)
    .replace('<!-- SCREENS -->', screenHtml)
    .replace('<!-- STATUS_BAR -->', statusBarHtml);

  appRoot.innerHTML = [
    titlebarHtml,
    licenseHtml,
    loginHtml,
    dashboardHtmlWithScreens,
    modalsHtml,
  ].join('\n');

  appRoot.querySelectorAll('[data-app-logo]').forEach((image) => {
    image.src = appLogoUrl;
  });
  appRoot.querySelectorAll('[data-brand-logo]').forEach((image) => {
    image.src = brandLogoUrl;
  });
}

let receiptLogoDataUrlCache = {
  source: '',
  promise: null,
};

function getBrandLogoDataUrl() {
  const source = currentSystemLogoUrl || brandLogoUrl;
  if (isValidSystemLogoDataUrl(source)) {
    return Promise.resolve(source);
  }
  if (receiptLogoDataUrlCache.source !== source || !receiptLogoDataUrlCache.promise) {
    receiptLogoDataUrlCache = {
      source,
      promise: fetch(source)
      .then((response) => {
        if (!response.ok) throw new Error(`Logo asset returned ${response.status}.`);
        return response.blob();
      })
      .then(blob => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('The receipt logo could not be prepared.'));
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(blob);
      }))
      .catch((error) => {
        console.error('[app] Receipt logo could not be embedded:', error);
        return '';
      }),
    };
  }
  return receiptLogoDataUrlCache.promise;
}

function getSalesReceiptDocumentStyles() {
  return `
    @page { margin: 6mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      color: #172033;
      background: #ffffff;
      font-family: Arial, Helvetica, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt-paper { width: 100%; max-width: 190mm; margin: 0 auto; }
    .sales-receipt { width: 100%; margin: 0; color: #172033; font-size: 10.5pt; line-height: 1.4; }
    .sales-receipt, .sales-receipt * { box-sizing: border-box; }
    .sales-receipt__header {
      display: grid; grid-template-columns: 25mm minmax(0, 1fr) 48mm;
      gap: 5mm; align-items: center; padding-bottom: 5mm; border-bottom: 0.6mm solid #172033;
    }
    .sales-receipt__logo-wrap { min-height: 22mm; display: flex; align-items: center; }
    .sales-receipt__logo { display: block; width: 23mm; max-height: 24mm; object-fit: contain; }
    .sales-receipt__identity { min-width: 0; text-align: center; }
    .sales-receipt__business-name {
      margin: 0; color: #0f172a; font-size: 18pt; font-weight: 800;
      line-height: 1.05; letter-spacing: 0.04em; text-transform: uppercase;
    }
    .sales-receipt__business-subtitle {
      margin: 1mm 0 0; color: #334155; font-size: 11pt; font-weight: 700;
      letter-spacing: 0.11em; text-transform: uppercase;
    }
    .sales-receipt__business-details { margin-top: 2.5mm; color: #475569; font-size: 8.5pt; }
    .sales-receipt__business-details p, .sales-receipt__contact p { margin: 0; }
    .sales-receipt__contact { min-width: 0; color: #334155; font-size: 8.5pt; text-align: right; overflow-wrap: anywhere; }
    .sales-receipt__contact p + p { margin-top: 2mm; }
    .sales-receipt__contact-label { color: #64748b; font-size: 7.5pt; font-weight: 800; text-transform: uppercase; }
    .sales-receipt__meta {
      display: grid; grid-template-columns: 55mm minmax(0, 1fr); gap: 6mm;
      align-items: start; padding: 4mm 0;
    }
    .sales-receipt__receipt-number { margin: 0; color: #0f172a; font-size: 10.5pt; font-weight: 800; overflow-wrap: anywhere; }
    .sales-receipt__receipt-number-label {
      display: block; margin-bottom: 1mm; color: #7c3aed; font-size: 8pt;
      font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase;
    }
    .sales-receipt__meta-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.5mm 5mm; }
    .sales-receipt__meta-item { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2mm; min-width: 0; }
    .sales-receipt__meta-label { color: #64748b; font-weight: 700; }
    .sales-receipt__meta-value { min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
    .sales-receipt__message {
      margin: 0 0 4mm; padding: 2.5mm 3mm; border-left: 1mm solid #f97316;
      color: #475569; background: #fff7ed; font-size: 8.5pt; text-align: center; white-space: pre-line;
    }
    .sales-receipt__items { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .sales-receipt__items th {
      padding: 1.5mm 1.2mm; border-top: 0.3mm solid #94a3b8; border-bottom: 0.3mm solid #94a3b8;
      color: #334155; background: #f8fafc; font-size: 6.8pt; letter-spacing: 0.06em;
      text-align: left; text-transform: uppercase;
    }
    .sales-receipt__items td {
      padding: 1.6mm 1.2mm; border-bottom: 0.2mm solid #e2e8f0; font-size: 8pt;
      line-height: 1.3; vertical-align: top; overflow-wrap: anywhere;
    }
    .sales-receipt__qty { width: 15%; text-align: center !important; }
    .sales-receipt__qty-value { display: block; color: #0f172a; font-weight: 700; }
    .sales-receipt__unit-label { display: block; margin-top: 0.3mm; color: #64748b; font-size: 6.5pt; line-height: 1.15; }
    .sales-receipt__description { width: 41%; }
    .sales-receipt__money { width: 22%; font-variant-numeric: tabular-nums; text-align: right !important; white-space: nowrap; }
    .sales-receipt__item-code { display: block; margin-top: 0.35mm; color: #64748b; font-size: 6.5pt; }
    .sales-receipt__totals {
      width: 70mm; max-width: 100%; margin: 2.5mm 0 0 auto;
      color: #334155; font-size: 8pt; font-variant-numeric: tabular-nums;
    }
    .sales-receipt__total-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3mm; padding: 0.5mm 0; }
    .sales-receipt__total-row > :last-child { min-width: 21mm; text-align: right; white-space: nowrap; }
    .sales-receipt__total-row--grand {
      margin-top: 0.8mm; padding: 1.4mm 0 1mm; border-top: 0.45mm solid #172033;
      color: #0f172a; font-size: 10.5pt; font-weight: 800;
    }
    .sales-receipt__footer {
      margin-top: 3.5mm; padding-top: 2mm; border-top: 0.3mm dashed #94a3b8;
      color: #475569; font-size: 7pt; line-height: 1.35; text-align: center; white-space: pre-line;
    }
    .sales-receipt__signatures {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8mm; margin-top: 8mm; page-break-inside: avoid; break-inside: avoid;
    }
    .sales-receipt__signature { min-width: 0; text-align: center; }
    .sales-receipt__signature-line { min-height: 5mm; border-bottom: 0.3mm solid #334155; font-size: 8pt; font-weight: 700; }
    .sales-receipt__signature-label {
      display: block; margin-top: 1mm; color: #475569; font-size: 6.5pt;
      font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
    }
    .receipt-legacy { margin: 0; font: 9pt/1.35 "Courier New", monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
    .sales-receipt__header, .sales-receipt__meta, .sales-receipt__message,
    .sales-receipt__totals, .sales-receipt__footer, .sales-receipt__signatures,
    .sales-receipt__items tr { page-break-inside: avoid; break-inside: avoid; }
    @media (max-width: 100mm) {
      @page { margin: 3mm; }
      .receipt-paper { max-width: none; }
      .sales-receipt { font-size: 7.5pt; line-height: 1.3; }
      .sales-receipt__header {
        grid-template-columns: 15mm minmax(0, 1fr); gap: 2.5mm;
        align-items: center; padding-bottom: 2.5mm; border-bottom-width: 0.4mm;
      }
      .sales-receipt__logo-wrap { min-height: 13mm; }
      .sales-receipt__logo { width: 13mm; max-height: 14mm; }
      .sales-receipt__identity { text-align: left; }
      .sales-receipt__business-name { font-size: 10pt; letter-spacing: 0.02em; }
      .sales-receipt__business-subtitle { margin-top: 0.5mm; font-size: 6.8pt; letter-spacing: 0.06em; }
      .sales-receipt__business-details { margin-top: 1mm; font-size: 6.2pt; line-height: 1.25; }
      .sales-receipt__contact {
        grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 1mm 3mm; font-size: 6.2pt; line-height: 1.25; text-align: left;
      }
      .sales-receipt__contact p + p { margin-top: 0; }
      .sales-receipt__contact-label { font-size: 5.8pt; }
      .sales-receipt__meta { grid-template-columns: 1fr; gap: 1.5mm; padding: 2.2mm 0; }
      .sales-receipt__receipt-number { font-size: 7.5pt; }
      .sales-receipt__receipt-number-label { display: inline; margin: 0 1mm 0 0; font-size: 6pt; }
      .sales-receipt__meta-grid { gap: 0.8mm 2mm; }
      .sales-receipt__meta-item { gap: 1mm; }
      .sales-receipt__message { margin-bottom: 2mm; padding: 1.5mm 2mm; font-size: 6.5pt; }
      .sales-receipt__items th { padding: 1mm 0.6mm; font-size: 5.8pt; letter-spacing: 0.03em; }
      .sales-receipt__items td { padding: 1.2mm 0.6mm; font-size: 6.8pt; }
      .sales-receipt__qty { width: 18%; }
      .sales-receipt__description { width: 38%; }
      .sales-receipt__money { width: 22%; }
      .sales-receipt__unit-label, .sales-receipt__item-code { font-size: 5.8pt; }
      .sales-receipt__totals { width: 100%; margin-top: 2mm; font-size: 7pt; }
      .sales-receipt__total-row { gap: 2mm; padding: 0.4mm 0; }
      .sales-receipt__total-row > :last-child { min-width: 18mm; }
      .sales-receipt__total-row--grand { font-size: 9pt; }
      .sales-receipt__footer { margin-top: 2.5mm; padding-top: 1.5mm; font-size: 6.2pt; }
      .sales-receipt__signatures { gap: 4mm; margin-top: 7mm; }
      .sales-receipt__signature-line { min-height: 4mm; font-size: 6.8pt; }
      .sales-receipt__signature-label { font-size: 5.5pt; letter-spacing: 0.02em; }
    }
  `;
}

async function printReceiptContent(contentId) {
  const receiptContent = document.getElementById(contentId);
  const sanitizedMarkup = sanitizeReceiptHtml(receiptContent?.innerHTML || '');
  const printableText = String(receiptContent?.textContent || '').trim();
  if (!receiptContent || !printableText) {
    showNotice('There is no receipt content to print.', 'error');
    return;
  }

  const logoDataUrl = await getBrandLogoDataUrl();
  const receiptTemplate = document.createElement('template');
  receiptTemplate.innerHTML = sanitizedMarkup;
  const logoImage = receiptTemplate.content.querySelector('.sales-receipt__logo');
  if (logoImage && logoDataUrl) {
    logoImage.src = logoDataUrl;
    logoImage.style.display = '';
  }
  const printableMarkup = receiptTemplate.innerHTML;
  const html = `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>Customer Receipt</title>
        <style>${getSalesReceiptDocumentStyles()}</style>
      </head>
      <body>
        <main class="receipt-paper">${printableMarkup}</main>
      </body>
    </html>`;
  await openHtmlPrintPreview('Customer Receipt', html, 'Unable to open the receipt print preview.');
}

// ─── Active Session State & POS Data ──────────────────────────────────────────
// State
let dbReady = false; // Whether PocketBase is connected
let currentCategory = 'All';
window.globalLowStockThreshold = 10;
window.paymentMethods = ['Cash', 'GCash', 'Bank Transfer'];
const runtimeSettingsCache = new Map();
let currentCurrencySymbol = '\u20b1';
let configuredItemsPerPage = 10;

function normalizePaymentMethods(methods, fallback = ['Cash']) {
  const unique = [];
  const seen = new Set();

  (Array.isArray(methods) ? methods : []).forEach(method => {
    const label = String(method || '').trim();
    if (!label) return;

    const key = label.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    unique.push(label);
  });

  return unique.length ? unique : [...fallback];
}

function normalizeExpenseCategories(categories, fallback = DEFAULT_EXPENSE_CATEGORIES) {
  const unique = [];
  const seen = new Set();

  (Array.isArray(categories) ? categories : []).forEach(category => {
    const label = String(category || '').trim();
    if (!label) return;
    const key = label.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    unique.push(label);
  });

  return unique.length ? unique : [...fallback];
}

let currentUser = {
  id: '',
  username: '',
  role: '',
  fullname: '',
  phone: '',
  email: '',
  status: '',
  lastLogin: '',
};
let currentSessionRemembered = false;

let products = [];
let expensesList = [];
const PRODUCT_IMAGE_STORAGE_KEY = 'posProductImages';
const EXPENSES_STORAGE_KEY = 'posExpensesV1';
const DEFAULT_EXPENSE_CATEGORIES = ['Delivery', 'Utilities', 'Supplies', 'Rent', 'Payroll', 'Maintenance', 'Transportation', 'Miscellaneous'];
let currentExpenseCategories = [...DEFAULT_EXPENSE_CATEGORIES];
const DEFAULT_PRODUCT_CATEGORIES = ['Tools', 'Lumber', 'Plumbing', 'Electrical', 'Paint', 'Hardware'];
const STANDARD_PRODUCT_UNITS = Object.freeze([
  { value: 'piece', label: 'Piece' },
  { value: 'kilogram', label: 'Kilogram' },
  { value: 'meter', label: 'Meter' },
  { value: 'pack', label: 'Pack' },
  { value: 'gallon', label: 'Gallon' },
]);
const PRODUCT_CODE_MAX_LENGTH = 40;
const BUSINESS_DATASET_KEYS = Object.freeze({
  EXPENSES: EXPENSES_STORAGE_KEY,
  PRODUCT_IMAGES: PRODUCT_IMAGE_STORAGE_KEY,
  RECEIVABLE_META: 'accountsReceivableMetaOverridesV1',
  RECEIVING_INVENTORY: 'receivingInventoryRecordsV2',
  SUPPLIERS: 'supplierDirectoryRecordsV2',
  PAYABLE_VOUCHERS: 'accountsPayableVouchersV1',
  REPORT_MOVEMENTS: 'reportMovementRecordsV1',
  CUSTOMERS: 'customerDirectoryRecordsV1',
  CASH_SHIFTS: 'cashShiftsRecordsV1',
  DRAWER_EVENTS: 'cashDrawerEventsV1',
  INVENTORY_AUDITS: 'inventoryAuditRecordsV1',
  RETURNS: 'inventoryReturnsRecordsV1',
  VOIDED_TRANSACTIONS: 'voidedTransactionsRecordsV1',
});
const BUSINESS_DATASET_DEFAULTS = Object.freeze({
  [BUSINESS_DATASET_KEYS.EXPENSES]: [],
  [BUSINESS_DATASET_KEYS.PRODUCT_IMAGES]: {},
  [BUSINESS_DATASET_KEYS.RECEIVABLE_META]: {},
  [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY]: [],
  [BUSINESS_DATASET_KEYS.SUPPLIERS]: [],
  [BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS]: [],
  [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS]: [],
  [BUSINESS_DATASET_KEYS.CUSTOMERS]: [],
  [BUSINESS_DATASET_KEYS.CASH_SHIFTS]: [],
  [BUSINESS_DATASET_KEYS.DRAWER_EVENTS]: [],
  [BUSINESS_DATASET_KEYS.INVENTORY_AUDITS]: [],
  [BUSINESS_DATASET_KEYS.RETURNS]: [],
  [BUSINESS_DATASET_KEYS.VOIDED_TRANSACTIONS]: [],
});
const CASHIER_ACCESSIBLE_DATASET_KEYS = Object.freeze(new Set([
  BUSINESS_DATASET_KEYS.CASH_SHIFTS,
  BUSINESS_DATASET_KEYS.DRAWER_EVENTS,
  BUSINESS_DATASET_KEYS.CUSTOMERS,
  BUSINESS_DATASET_KEYS.RETURNS,
  BUSINESS_DATASET_KEYS.INVENTORY_AUDITS,
  BUSINESS_DATASET_KEYS.PRODUCT_IMAGES,
  BUSINESS_DATASET_KEYS.VOIDED_TRANSACTIONS,
  BUSINESS_DATASET_KEYS.EXPENSES,
  BUSINESS_DATASET_KEYS.RECEIVABLE_META,
  BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY,
  BUSINESS_DATASET_KEYS.SUPPLIERS,
  BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS,
  BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
]));
const businessDataCache = new Map();
const businessDataRecordIds = new Map();
const businessDataVersions = new Map();
const businessDataRevisions = new Map();
const businessDataDirtyKeys = new Set();
let businessDataHydrated = false;
let businessDataLoadPromise = Promise.resolve();
let businessDataWriteQueue = Promise.resolve();
let businessDataSaveErrorVisible = false;
let lastBusinessDataSaveError = null;
let protectedDataLoading = false;
let productsHydrated = false;
let transactionsHydrated = false;
let stockMovementsHydrated = false;
let protectedOperationalDataReady = false;
let backupDataOperationInProgress = false;
let backupBridgeRegistered = false;
let backupReminderKey = '';
let activeDataWorkflowCount = 0;
let dataWorkflowActivityVersion = 0;
let lastDataWorkflowFinishedAt = 0;
let posJobProcessingPromise = null;
let inventoryWriteQueue = Promise.resolve();
let posCheckoutOperationInProgress = false;
let pendingPosSubmission = null;

function normalizeProductUnit(value, fallback = 'piece') {
  const normalized = String(value || '').trim().toLowerCase();
  const aliases = {
    pc: 'piece',
    pcs: 'piece',
    piece: 'piece',
    pieces: 'piece',
    kg: 'kilogram',
    kgs: 'kilogram',
    kilo: 'kilogram',
    kilos: 'kilogram',
    kilogram: 'kilogram',
    kilograms: 'kilogram',
    m: 'meter',
    meter: 'meter',
    meters: 'meter',
    metre: 'meter',
    metres: 'meter',
    pk: 'pack',
    pkt: 'pack',
    pack: 'pack',
    packs: 'pack',
    gal: 'gallon',
    gals: 'gallon',
    gallon: 'gallon',
    gallons: 'gallon',
  };
  return aliases[normalized] || normalized || fallback;
}

function normalizeProductCode(value = '') {
  return String(value || '').trim();
}

function getProductCodeKey(value = '') {
  return normalizeProductCode(value).toLocaleLowerCase();
}

function generateNextProductCode(extraCodes = []) {
  const usedCodes = new Set([
    ...products.map(product => product.code),
    ...(Array.isArray(extraCodes) ? extraCodes : []),
  ].map(getProductCodeKey).filter(Boolean));

  let sequence = 1;
  while (usedCodes.has(`prd-${String(sequence).padStart(4, '0')}`)) {
    sequence += 1;
  }
  return `PRD-${String(sequence).padStart(4, '0')}`;
}

function getProductCodeValidationError(code, editId = '') {
  const normalizedCode = normalizeProductCode(code);
  if (!normalizedCode) return 'Product Code is required.';
  if (normalizedCode.length > PRODUCT_CODE_MAX_LENGTH) {
    return `Product Code must be ${PRODUCT_CODE_MAX_LENGTH} characters or fewer.`;
  }
  if (/[\u0000-\u001f\u007f]/.test(normalizedCode)) {
    return 'Product Code cannot contain control characters.';
  }
  const duplicate = products.find(product =>
    String(product.id) !== String(editId)
    && getProductCodeKey(product.code) === getProductCodeKey(normalizedCode));
  if (duplicate) {
    return `Product Code "${normalizedCode}" is already used by "${duplicate.name}".`;
  }
  return '';
}

function getProductBarcodeValidationError(barcode, editId = '') {
  const cleanBarcode = String(barcode || '').trim();
  if (!cleanBarcode) return '';
  const duplicate = products.find(product =>
    String(product.id) !== String(editId)
    && String(product.barcode || '').trim().toLowerCase() === cleanBarcode.toLowerCase()
  );
  if (duplicate) {
    return `Barcode "${cleanBarcode}" is already assigned to "${duplicate.name}". Each product must have a unique barcode.`;
  }
  return '';
}

function getProductUnitLabel(value) {
  const normalized = normalizeProductUnit(value);
  return STANDARD_PRODUCT_UNITS.find(unit => unit.value === normalized)?.label
    || String(value || 'Piece').trim();
}

function isKilogramProduct(product = {}) {
  return normalizeProductUnit(product.unit) === 'kilogram';
}

function hasPiecePricing(product = {}) {
  return Number(product.piecePrice || 0) > 0
    && Number(product.kgPerPiece || 0) > 0;
}

function getUnitAbbreviation(value) {
  const normalized = normalizeProductUnit(value);
  const map = {
    piece: 'pc',
    kilogram: 'kg',
    meter: 'm',
    pack: 'pack',
    gallon: 'gal',
    roll: 'roll',
    box: 'box',
    bundle: 'bundle',
    length: 'len',
    bag: 'bag',
    can: 'can',
    tin: 'tin',
    pail: 'pail',
    sheet: 'sheet',
    bar: 'bar',
    pair: 'pr',
  };
  return map[normalized] || normalized;
}

function formatQuantityValue(value) {
  const quantity = Number(value || 0);
  return Number.isInteger(quantity)
    ? String(quantity)
    : quantity.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function formatSaleQuantity(quantity, unit) {
  return `${formatQuantityValue(quantity)} ${getUnitAbbreviation(unit)}`.trim();
}

function beginDataWorkflow() {
  activeDataWorkflowCount += 1;
  dataWorkflowActivityVersion += 1;
  let finished = false;

  return () => {
    if (finished) return;
    finished = true;
    activeDataWorkflowCount = Math.max(0, activeDataWorkflowCount - 1);
    dataWorkflowActivityVersion += 1;
    lastDataWorkflowFinishedAt = Date.now();
  };
}

async function waitForActiveDataWorkflows(timeoutMs = 30000) {
  const startedAt = Date.now();
  while (activeDataWorkflowCount > 0) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('A sale or inventory update is still finishing. Please try again in a moment.');
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

async function runSerializedInventoryWorkflow(work) {
  const operation = inventoryWriteQueue
    .catch(() => null)
    .then(work);
  inventoryWriteQueue = operation.catch(() => null);
  return operation;
}

function getBusinessDataVersionSignature() {
  return [...businessDataVersions.entries()]
    .sort(([left], [right]) => String(left).localeCompare(String(right)))
    .map(([key, version]) => `${key}:${version}`)
    .join('|');
}

function makeBusinessDataBatchRequest(key, value) {
  const recordId = businessDataRecordIds.get(key);
  if (!recordId) {
    throw new Error(`PocketBase dataset "${key}" is not ready. Reload the page and try again.`);
  }
  return {
    method: 'PATCH',
    url: `/api/collections/business_data/records/${recordId}`,
    body: {
      key,
      value: cloneJsonValue(value, BUSINESS_DATASET_DEFAULTS[key]),
      schemaVersion: 1,
      revision: Number(businessDataRevisions.get(key) || 0) + 1,
      updatedBy: currentUser?.username || currentUser?.email || 'System',
    },
  };
}

function acceptBatchSavedBusinessDataset(key, value) {
  businessDataCache.set(key, cloneJsonValue(value, BUSINESS_DATASET_DEFAULTS[key]));
  businessDataVersions.set(key, Number(businessDataVersions.get(key) || 0) + 1);
  businessDataRevisions.set(key, Number(businessDataRevisions.get(key) || 0) + 1);
  businessDataDirtyKeys.delete(key);
}

function cloneJsonValue(value, fallback = null) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_) {
    return cloneJsonValue(fallback, null);
  }
}

function readLegacyJsonValue(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return cloneJsonValue(fallback);
    const parsed = JSON.parse(raw);
    return parsed ?? cloneJsonValue(fallback);
  } catch (_) {
    return cloneJsonValue(fallback);
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function getLegacyRecordIdentity(datasetKey, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return '';
  const candidatesByDataset = {
    [BUSINESS_DATASET_KEYS.EXPENSES]: ['id'],
    [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY]: ['ctrlNo', 'id'],
    [BUSINESS_DATASET_KEYS.SUPPLIERS]: ['id', 'email'],
    [BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS]: ['ctrlNo', 'id'],
    [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS]: ['eventKey', 'id'],
  };
  const candidates = candidatesByDataset[datasetKey] || ['id', 'eventKey', 'ctrlNo'];
  for (const field of candidates) {
    const value = String(record[field] ?? '').trim();
    if (value) return `${field}:${value.toLowerCase()}`;
  }
  return '';
}

function mergeLegacyBusinessValue(datasetKey, savedValue, legacyValue) {
  if (Array.isArray(savedValue) && Array.isArray(legacyValue)) {
    const merged = cloneJsonValue(savedValue, []);
    const savedIdentities = new Set(
      merged.map(item => getLegacyRecordIdentity(datasetKey, item)).filter(Boolean),
    );
    const savedExactValues = new Set(merged.map(canonicalJson));

    legacyValue.forEach(item => {
      const exact = canonicalJson(item);
      const identity = getLegacyRecordIdentity(datasetKey, item);
      if (savedExactValues.has(exact) || (identity && savedIdentities.has(identity))) return;
      merged.push(cloneJsonValue(item));
      savedExactValues.add(exact);
      if (identity) savedIdentities.add(identity);
    });
    return merged;
  }

  const savedIsObject = savedValue && typeof savedValue === 'object' && !Array.isArray(savedValue);
  const legacyIsObject = legacyValue && typeof legacyValue === 'object' && !Array.isArray(legacyValue);
  if (savedIsObject && legacyIsObject) {
    const merged = cloneJsonValue(savedValue, {});
    Object.entries(legacyValue).forEach(([key, value]) => {
      if (!Object.prototype.hasOwnProperty.call(merged, key)) {
        merged[key] = cloneJsonValue(value);
      }
    });
    return merged;
  }

  return cloneJsonValue(savedValue, legacyValue);
}

function readBusinessDataset(key, fallback = null) {
  if (businessDataCache.has(key)) {
    return cloneJsonValue(businessDataCache.get(key), fallback);
  }
  return readLegacyJsonValue(key, fallback);
}

function persistBusinessDataset(key, value) {
  const snapshot = cloneJsonValue(value, BUSINESS_DATASET_DEFAULTS[key]);
  businessDataCache.set(key, snapshot);
  const version = Number(businessDataVersions.get(key) || 0) + 1;
  businessDataVersions.set(key, version);
  businessDataDirtyKeys.add(key);

  if (!businessDataHydrated) {
    return Promise.resolve(null);
  }
  if (backupDataOperationInProgress) {
    return Promise.resolve(null);
  }
  if (!dbReady || !db.isAuthenticated()) {
    showNotice('PocketBase is not connected. This change has not been saved.', 'error');
    return Promise.resolve(null);
  }

  businessDataWriteQueue = businessDataWriteQueue
    .catch(() => null)
    .then(() => db.saveBusinessData(key, snapshot, {
      schemaVersion: 1,
      expectedRevision: Number(businessDataRevisions.get(key) || 0),
      updatedBy: currentUser?.username || currentUser?.email || 'System',
    }))
    .then((record) => {
      if (record?.id) businessDataRecordIds.set(key, record.id);
      if (record) businessDataRevisions.set(key, Number(record.revision || 0));
      if (businessDataVersions.get(key) === version) {
        businessDataDirtyKeys.delete(key);
      }
      if (businessDataDirtyKeys.size === 0) lastBusinessDataSaveError = null;
      businessDataSaveErrorVisible = false;
      return record;
    })
    .catch((err) => {
      lastBusinessDataSaveError = err;
      console.error(`[app] Failed to save PocketBase business dataset "${key}":`, err);
      if (!businessDataSaveErrorVisible) {
        businessDataSaveErrorVisible = true;
        showNotice('A business record could not be saved to PocketBase. Please keep the app open and try again.', 'error');
      }
      return null;
    });

  return businessDataWriteQueue;
}

async function executeSerializedBusinessBatch(requests) {
  const operation = businessDataWriteQueue
    .catch(() => null)
    .then(() => db.executeBatch(requests));
  businessDataWriteQueue = operation.catch((err) => {
    lastBusinessDataSaveError = err;
    return null;
  });
  return operation;
}

function assertBusinessDatasetsWritable(keys = []) {
  assertOperationalDataReady();
  if (!businessDataHydrated) {
    throw new Error('Business data is still loading. Please wait a moment and try again.');
  }
  if (backupDataOperationInProgress) {
    throw new Error('A backup or restore is in progress. Please wait until it finishes.');
  }
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected. No changes were saved.');
  }
  keys.forEach((key) => {
    if (!businessDataRecordIds.get(key)) {
      throw new Error(`PocketBase dataset "${key}" is not ready. Reload the page and try again.`);
    }
  });
}

function assertOperationalDataReady() {
  if (Array.isArray(products) && products.length > 0) {
    productsHydrated = true;
  }
  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
  if (isCashier) {
    transactionsHydrated = true;
    stockMovementsHydrated = true;
  } else {
    if (Array.isArray(transactionsList) && transactionsList.length > 0) {
      transactionsHydrated = true;
    }
    if (Array.isArray(stockMovements) && stockMovements.length > 0) {
      stockMovementsHydrated = true;
    }
  }
  if (productsHydrated) {
    protectedOperationalDataReady = true;
  }

  if (protectedDataLoading && productsHydrated) {
    return;
  }

  if (
    !protectedOperationalDataReady
    || !productsHydrated
  ) {
    if (dbReady && db.isAuthenticated() && Array.isArray(products) && products.length > 0) {
      productsHydrated = true;
      protectedOperationalDataReady = true;
      return;
    }
    throw new Error('Products and transactions are still loading from the database. Please wait a moment and try again.');
  }
}

function resetAdminProtectedRuntimeState({ cashierReady = false } = {}) {
  transactionsList = [];
  stockMovements.length = 0;
  mockUsers = [];
  loginHistory = [];
  expensesList = [];
  suppliersData = [];
  receivingInventoryData = [];
  apvRecords = [];
  reportMovementRecords = [];
  customerRecords = [];
  cashShiftRecords = [];
  cashDrawerEventRecords = [];
  inventoryAuditRecords = [];
  inventoryReturnRecords = [];
  voidedTransactionRecords = [];
  activeCashierShift = null;
  posSeniorPwdDiscount = null;
  posRedeemedLoyalty = 0;
  posMatchedCustomer = null;
  businessDataCache.clear();
  businessDataRecordIds.clear();
  businessDataVersions.clear();
  businessDataRevisions.clear();
  businessDataDirtyKeys.clear();
  Object.entries(BUSINESS_DATASET_DEFAULTS).forEach(([key, value]) => {
    businessDataCache.set(key, cloneJsonValue(value));
  });
  businessDataHydrated = cashierReady;
  transactionsHydrated = cashierReady;
  stockMovementsHydrated = cashierReady;
  rebuildTransactionIndex();
}

async function commitBusinessWorkflow({ requests = [], datasets = [] } = {}) {
  const snapshots = datasets.map(([key, value]) => [
    key, cloneJsonValue(value, BUSINESS_DATASET_DEFAULTS[key]),
  ]);
  if (new Set(snapshots.map(([key]) => key)).size !== snapshots.length) {
    throw new Error('A workflow cannot save the same dataset twice.');
  }
  const recordRequests = cloneJsonValue(requests, []);
  if (recordRequests.length + snapshots.length === 0) return [];
  if (recordRequests.length + snapshots.length > 250) {
    throw new Error('This operation is too large to save atomically. Reduce the number of items and try again.');
  }
  const operation = businessDataWriteQueue.catch(() => null).then(async () => {
    assertOperationalDataReady();
    if (!businessDataHydrated || backupDataOperationInProgress || !dbReady || !db.isAuthenticated()) {
      throw new Error('Business data is unavailable or a backup is running. No changes were saved.');
    }
    for (const [key] of snapshots) {
      if (!Object.prototype.hasOwnProperty.call(BUSINESS_DATASET_DEFAULTS, key)) {
        throw new Error('Unknown business dataset: ' + key);
      }
      if (!businessDataRecordIds.get(key)) {
        let record = await db.getBusinessData(key);
        if (!record?.id) {
          // Initialize only an empty dataset; proposed business changes belong
          // exclusively to the atomic batch below.
          record = await db.saveBusinessData(key, cloneJsonValue(BUSINESS_DATASET_DEFAULTS[key]), {
            schemaVersion: 1,
            updatedBy: currentUser?.username || currentUser?.email || 'System',
          });
        }
        if (record?.id) {
          businessDataRecordIds.set(key, record.id);
          businessDataRevisions.set(key, Number(record.revision || 0));
        }
      }
    }
    assertBusinessDatasetsWritable(snapshots.map(([key]) => key));
    // Build revisions after preceding saves finish. A rejected batch must not
    // publish optimistic state or retry stale snapshots over newer records.
    const result = await db.executeBatch([
      ...recordRequests,
      ...snapshots.map(([key, value]) => makeBusinessDataBatchRequest(key, value)),
    ]);
    snapshots.forEach(([key, value]) => acceptBatchSavedBusinessDataset(key, value));
    return result;
  });
  businessDataWriteQueue = operation.catch((err) => {
    lastBusinessDataSaveError = err;
    return null;
  });
  return operation;
}

async function saveBusinessDatasetsAtomically(entries = []) {
  return commitBusinessWorkflow({ datasets: entries || [] });
}

async function flushBusinessDataWrites({ timeoutMs = 30000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const waitWithinDeadline = (promise, message) => {
    const remaining = Math.max(1, deadline - Date.now());
    let timeoutId;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(message)), remaining);
      }),
    ]).finally(() => clearTimeout(timeoutId));
  };

  await waitWithinDeadline(
    businessDataLoadPromise,
    'Business data is still loading. Please try again.',
  );
  await waitWithinDeadline(
    businessDataWriteQueue,
    'Pending business data took too long to save.',
  );
  if (!businessDataHydrated || businessDataDirtyKeys.size === 0) return;
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected, so pending business changes cannot be secured yet.');
  }

  const failures = [];
  for (const key of [...businessDataDirtyKeys]) {
    const version = businessDataVersions.get(key);
    const snapshot = cloneJsonValue(businessDataCache.get(key), BUSINESS_DATASET_DEFAULTS[key]);
    try {
      const record = await waitWithinDeadline(
        db.saveBusinessData(key, snapshot, {
          schemaVersion: 1,
          expectedRevision: Number(businessDataRevisions.get(key) || 0),
          updatedBy: currentUser?.username || currentUser?.email || 'System',
        }),
        `Business dataset "${key}" took too long to save.`,
      );
      if (record?.id) businessDataRecordIds.set(key, record.id);
      if (record) businessDataRevisions.set(key, Number(record.revision || 0));
      if (businessDataVersions.get(key) === version) {
        businessDataDirtyKeys.delete(key);
      }
    } catch (err) {
      lastBusinessDataSaveError = err;
      failures.push(`${key}: ${err.message || err}`);
    }
  }

  if (failures.length > 0 || businessDataDirtyKeys.size > 0) {
    throw new Error(
      failures[0]
      || lastBusinessDataSaveError?.message
      || 'Pending business changes could not be saved to PocketBase.',
    );
  }
  lastBusinessDataSaveError = null;
  businessDataSaveErrorVisible = false;
}

async function prepareForDataOperation(operationLabel = 'Preparing data') {
  setDataOperationOverlay(operationLabel);
  const deadline = Date.now() + 30000;
  const remainingTime = () => Math.max(1, deadline - Date.now());

  await waitForProtectedDataLoad(remainingTime());
  await drainPosJobQueue({ timeoutMs: remainingTime() });

  let stablePasses = 0;
  while (stablePasses < 2) {
    if (Date.now() >= deadline) {
      throw new Error('Application data is still changing. Please try again in a moment.');
    }

    await waitForActiveDataWorkflows(remainingTime());
    await drainPosJobQueue({ timeoutMs: remainingTime() });
    await db.waitForPendingWrites({ timeoutMs: remainingTime(), quietMs: 500 });
    await flushBusinessDataWrites({ timeoutMs: remainingTime() });
    await db.waitForPendingWrites({ timeoutMs: remainingTime(), quietMs: 500 });

    const before = {
      workflows: dataWorkflowActivityVersion,
      workflowCount: activeDataWorkflowCount,
      business: getBusinessDataVersionSignature(),
      dirtyCount: businessDataDirtyKeys.size,
      writes: db.getPendingWriteState(),
      queueEmpty: !window.posJobQueue || window.posJobQueue.isEmpty(),
      jobActive: Boolean(posJobProcessingPromise),
    };

    await new Promise(resolve => setTimeout(resolve, 250));

    const after = {
      workflows: dataWorkflowActivityVersion,
      workflowCount: activeDataWorkflowCount,
      business: getBusinessDataVersionSignature(),
      dirtyCount: businessDataDirtyKeys.size,
      writes: db.getPendingWriteState(),
      queueEmpty: !window.posJobQueue || window.posJobQueue.isEmpty(),
      jobActive: Boolean(posJobProcessingPromise),
    };

    const unchanged = before.workflows === after.workflows
      && before.workflowCount === 0
      && after.workflowCount === 0
      && before.business === after.business
      && before.dirtyCount === 0
      && after.dirtyCount === 0
      && before.writes.version === after.writes.version
      && before.writes.activeCount === 0
      && after.writes.activeCount === 0
      && before.queueEmpty
      && after.queueEmpty
      && !before.jobActive
      && !after.jobActive;

    stablePasses = unchanged ? stablePasses + 1 : 0;
  }
}

let cart = [];

// Custom Data Structures
window.cartUndoStack = new UndoStack();
window.posJobQueue = new JobQueue();
window.globalStockHeap = new StockAlertHeap();
window.inventoryLog = new InventoryLogList();

let transactionsList = [];
const transactionIndex = new RecordIndex(transaction => transaction.id);
let transactionsCurrentPage = 1;
let transactionsPageSize = 10;
let salesListingCurrentPage = 1;
let salesListingPageSize = 10;
let productsCurrentPage = 1;
let productsPageSize = 10;
let expensesCurrentPage = 1;
let expensesPageSize = 10;
let posProductsCurrentPage = 1;
let posProductsPageSize = 10;
const POS_SCANNER_MIN_LENGTH = 4;
const POS_SCANNER_MAX_KEY_INTERVAL_MS = 80;
const POS_SCANNER_IDLE_RESET_MS = 150;
let posScannerBuffer = '';
let posScannerLastKeyAt = 0;
let posScannerResetTimer = null;

let inventoryCurrentPage = 1;
let inventoryPageSize = 10;
let selectedInventoryProductId = '';
let inventoryAuditScope = 'all';

let dashboardLowStockCurrentPage = 1;
let dashboardLowStockPageSize = 5;
let dashboardTransactionsCurrentPage = 1;
let dashboardTransactionsPageSize = 5;
let reportsCurrentPage = 1;
let reportsPageSize = 10;

// Extended inventory data (supplement the products array with reorder levels & dates)
const inventoryMeta = {};

const stockMovements = [];
let loginHistory = [];

let customerRecords = [];
let customersCurrentPage = 1;
let customersPageSize = 10;

let cashShiftRecords = [];
let shiftsCurrentPage = 1;
let shiftsPageSize = 10;
let cashDrawerEventRecords = [];
let activeCashierShift = null;

let inventoryAuditRecords = [];
let inventoryReturnRecords = [];
let voidedTransactionRecords = [];

let posSeniorPwdDiscount = null;
let posRedeemedLoyalty = 0;
let posMatchedCustomer = null;

// Daily sales data for the line chart (May 01 to May 22)
let salesTrendData = [];

// Sales by Category details matching mock values
let categorySalesData = [];

// Users State & Mock Datasets
let usersCurrentPage = 1;
let usersPageSize = 10;

let loginHistoryCurrentPage = 1;
let loginHistoryPageSize = 10;

let mockUsers = [];
let userDirectoryCache = [];
const DEFAULT_SYSTEM_NAME = 'Primeah Range Construction Supplies';
const DEFAULT_SYSTEM_SUBTITLE = 'POS & Inventory System';
const DEFAULT_BUSINESS_SETTINGS = {
  systemName: DEFAULT_SYSTEM_NAME,
  systemTagline: 'Manage your store.\nTrack inventory. Grow your business.',
  logoDataUrl: '',
  storeName: 'HARDWARE SUPPLY INC.',
  storeAddress: '123 Industrial Ave, Tech City',
  storePhone: 'Tel: (02) 8123-4567',
  storeTin: '123-456-789',
  storeEmail: 'hardwareshop@gmail.com',
  storeSocial: 'Primeah Range Construction Supplies',
};
let offlineLicenseReady = false;
let currentOfflineLicenseStatus = null;

function setLicenseFeedback(message = '', type = 'error') {
  const feedback = document.getElementById('license-feedback');
  if (!feedback) return;
  feedback.textContent = message;
  feedback.classList.toggle('hidden', !message);
  feedback.classList.toggle('success', type === 'success');
}

async function copyTextToClipboard(text, sourceElement) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (!sourceElement) throw new Error('Clipboard access is unavailable.');
  sourceElement.focus();
  sourceElement.select();
  if (!document.execCommand('copy')) {
    throw new Error('The request code could not be copied.');
  }
}

function renderLicenseSettings(status = currentOfflineLicenseStatus) {
  if (!status) return;
  const mappings = {
    'settings-license-status-value': status.valid ? 'Licensed' : 'Activation required',
    'settings-license-customer': status.customer || '—',
    'settings-license-id': status.licenseId || '—',
    'settings-license-device': status.deviceLabel || '—',
    'settings-license-type': status.licenseType
      ? status.licenseType.charAt(0).toUpperCase() + status.licenseType.slice(1)
      : '—',
    'settings-license-expiry': status.expiresAt
      ? new Date(status.expiresAt).toLocaleDateString()
      : (status.valid ? 'No expiration' : '—'),
  };
  Object.entries(mappings).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  });
  const statusElement = document.getElementById('settings-license-status');
  statusElement?.classList.toggle('is-valid', status.valid === true);
}

async function importOfflineLicenseFromUi(button) {
  if (!window.electronAPI?.importOfflineLicense) {
    setLicenseFeedback('Offline licensing is only available in the desktop app.');
    return false;
  }
  const originalText = button?.textContent || '';
  if (button) {
    button.disabled = true;
    button.textContent = 'Checking License...';
  }
  setLicenseFeedback('');
  try {
    const result = await window.electronAPI.importOfflineLicense();
    if (result?.canceled) return false;
    currentOfflineLicenseStatus = result?.status || currentOfflineLicenseStatus;
    renderLicenseSettings(currentOfflineLicenseStatus);
    if (!result?.success) {
      setLicenseFeedback(result?.error || 'The selected license could not be activated.');
      return false;
    }
    setLicenseFeedback('License activated. Opening the POS...', 'success');
    setTimeout(() => window.location.reload(), 700);
    return true;
  } catch (error) {
    setLicenseFeedback(error?.message || 'The selected license could not be activated.');
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
}

async function initializeOfflineLicenseGate() {
  const licenseScreen = document.getElementById('license-screen');
  offlineLicenseReady = true;
  if (licenseScreen) licenseScreen.classList.add('hidden');
  try {
    if (window.electronAPI?.getOfflineLicenseStatus) {
      currentOfflineLicenseStatus = await window.electronAPI.getOfflineLicenseStatus();
    } else {
      currentOfflineLicenseStatus = {
        valid: true,
        state: 'valid',
        message: 'License bypassed (development / unrestricted mode).',
        customer: 'Hardware Supply POS Evaluation',
        licenseId: 'UNRESTRICTED-DEVELOPMENT-LICENSE',
        deviceLabel: 'Evaluation Machine',
        licenseType: 'perpetual',
        expiresAt: '',
      };
    }
  } catch (_e) {
    currentOfflineLicenseStatus = {
      valid: true,
      state: 'valid',
      message: 'License bypassed (development / unrestricted mode).',
      customer: 'Hardware Supply POS Evaluation',
      licenseId: 'UNRESTRICTED-DEVELOPMENT-LICENSE',
      deviceLabel: 'Evaluation Machine',
      licenseType: 'perpetual',
      expiresAt: '',
    };
  }
  const copyBtn = document.getElementById('license-copy-request-btn');
  const importBtn = document.getElementById('license-import-btn');
  const codeArea = document.getElementById('license-request-code');

  if (copyBtn && codeArea) {
    copyBtn.onclick = async () => {
      try {
        await copyTextToClipboard(codeArea.value, codeArea);
        setLicenseFeedback('Device request code copied to clipboard.', 'success');
      } catch (err) {
        setLicenseFeedback('Failed to copy request code: ' + (err.message || err));
      }
    };
  }

  if (importBtn) {
    importBtn.onclick = () => importOfflineLicenseFromUi(importBtn);
  }

  renderLicenseSettings(currentOfflineLicenseStatus);
  return true;
}


async function hydrateSystemLogoFromDatabase() {
  if (!window.electronAPI?.getPersistedSystemLogo) return;
  try {
    const result = await window.electronAPI.getPersistedSystemLogo();
    applySystemLogo(result?.logoDataUrl || '');
  } catch (error) {
    // Keep the last verified local logo cache as a startup fallback. The
    // authenticated settings load will try PocketBase again after login.
    console.warn('[app] The saved system logo could not be loaded before login:', error.message);
  }
}

async function getStartupAuthSession() {
  let browserSession = db.restorePersistedAuthSession();
  let encryptedSession = null;
  try {
    encryptedSession = await window.electronAPI?.getRememberedAuthSession?.();
  } catch (error) {
    console.warn('[app] Remembered login could not be read:', error.message);
  }

  if (!browserSession && encryptedSession?.token && encryptedSession?.user?.id) {
    db.adoptAuthSession(encryptedSession);
    browserSession = {
      token: encryptedSession.token,
      user: encryptedSession.user,
      storage: 'encrypted',
    };
  }

  const sameRememberedUser = Boolean(
    browserSession?.user?.id
    && encryptedSession?.user?.id
    && String(browserSession.user.id) === String(encryptedSession.user.id),
  );
  const legacyRemembered = browserSession?.storage === 'legacy-local';
  const remembered = sameRememberedUser || legacyRemembered || browserSession?.storage === 'encrypted';

  if (
    browserSession?.user?.id
    && encryptedSession?.user?.id
    && !sameRememberedUser
  ) {
    try {
      await window.electronAPI?.clearRememberedAuthSession?.();
    } catch (error) {
      console.warn('[app] An old remembered login could not be cleared:', error.message);
    }
  }

  if (legacyRemembered) {
    try {
      await window.electronAPI?.saveRememberedAuthSession?.({
        token: browserSession.token,
        user: browserSession.user,
      });
      db.persistAuthSession({ token: browserSession.token, user: browserSession.user });
      browserSession.storage = 'encrypted';
    } catch (error) {
      console.warn('[app] The legacy remembered login could not be encrypted:', error.message);
    }
  }

  if (remembered && browserSession?.user) {
    const rememberedEmail = String(
      browserSession.user.email || browserSession.user.username || '',
    ).trim();
    if (rememberedEmail) localStorage.setItem('posRememberedEmail', rememberedEmail);
  }

  return browserSession ? { ...browserSession, remembered } : null;
}

async function saveRememberedAuthPreference(remember, token = '', user = null) {
  if (!window.electronAPI?.clearRememberedAuthSession) {
    if (remember) throw new Error('Secure Remember Me storage is unavailable.');
    return;
  }
  if (!remember) {
    await window.electronAPI.clearRememberedAuthSession();
    return;
  }
  if (!token || !user?.id || !window.electronAPI?.saveRememberedAuthSession) {
    throw new Error('The login session could not be remembered securely.');
  }
  await window.electronAPI.saveRememberedAuthSession({ token, user });
}


let tableResizeObserver = null;
const observedTableContainers = new WeakSet();

function observeTableContainer(container) {
  if (!tableResizeObserver || !container || observedTableContainers.has(container)) return;
  tableResizeObserver.observe(container);
  observedTableContainers.add(container);
}

function syncPinnedTableColumns() {
  const tables = document.querySelectorAll(
    'table.users-table, table.products-table, table.inv-table, table.rl-table, table.sl-table, table.rep-table, table.grid-table, .table-responsive table, [class*="-table-scroll"] table, .users-table-container table, .grid-table-container table, .ap-table-wrap table'
  );

  tables.forEach((table) => {
    if (table.classList.contains('cart-table') || table.classList.contains('sales-receipt__items') || table.classList.contains('pos-table') || table.classList.contains('ar-table') || table.classList.contains('ap-unpaid-table') || table.classList.contains('ap-modern-table')) {
      table.classList.remove('has-horizontal-scroll');
      const container = table.closest(
        '.table-responsive, .products-table-scroll, .inv-table-scroll, .rep-table-scroll, .users-table-container, .grid-table-container, .ap-table-wrap, [class*="-table-scroll"]'
      ) || table.parentElement;
      if (container) container.classList.remove('has-horizontal-scroll');
      return;
    }

    const container = table.closest(
      '.table-responsive, .products-table-scroll, .inv-table-scroll, .rep-table-scroll, .users-table-container, .grid-table-container, .ap-table-wrap, [class*="-table-scroll"]'
    ) || table.parentElement;

    if (!container) return;
    observeTableContainer(container);

    // If container or table is not visible (e.g. in a hidden tab/view), don't alter state
    if (container.clientWidth === 0 || table.offsetWidth === 0) {
      return;
    }

    // A horizontal scrollbar exists on an overflow container when content width exceeds visible client width
    const hasHorizontalScroll = (container.scrollWidth > container.clientWidth + 2) || (table.scrollWidth > container.clientWidth + 2);

    if (hasHorizontalScroll) {
      if (!table.classList.contains('has-horizontal-scroll')) {
        table.classList.add('has-horizontal-scroll');
      }
      if (!container.classList.contains('has-horizontal-scroll')) {
        container.classList.add('has-horizontal-scroll');
      }

      // Sync the exact pixel width of Column 1 for sticky offset
      const col1 = table.querySelector('thead th:nth-child(1)') || table.querySelector('tr th:nth-child(1)') || table.querySelector('tbody td:nth-child(1)');
      if (col1) {
        const rect = col1.getBoundingClientRect();
        if (rect.width > 0) {
          table.style.setProperty('--col1-width', `${Math.round(rect.width)}px`);
        }
      }
    } else {
      if (table.classList.contains('has-horizontal-scroll')) {
        table.classList.remove('has-horizontal-scroll');
      }
      if (container.classList.contains('has-horizontal-scroll')) {
        container.classList.remove('has-horizontal-scroll');
      }
      table.style.removeProperty('--col1-width');
    }
  });
}

function initPinnedTableColumns() {
  if (typeof ResizeObserver !== 'undefined') {
    tableResizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(syncPinnedTableColumns);
    });
    if (document.body) {
      tableResizeObserver.observe(document.body);
    }
  }

  syncPinnedTableColumns();

  window.addEventListener('resize', () => {
    requestAnimationFrame(syncPinnedTableColumns);
  });

  if (typeof MutationObserver !== 'undefined') {
    let animFrame = null;
    const observer = new MutationObserver(() => {
      if (animFrame) cancelAnimationFrame(animFrame);
      animFrame = requestAnimationFrame(syncPinnedTableColumns);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

// Wait for the DOM to be fully loaded
document.addEventListener('DOMContentLoaded', async () => {
  initPinnedTableColumns();
  mountAppShell();
  applySystemLogo(readCachedSystemLogo(), { updateCache: false });
  registerBackupRendererBridge();
  setupWindowControls();
  const isLicensed = await initializeOfflineLicenseGate();
  if (!isLicensed) return;
  await hydrateSystemLogoFromDatabase();
  try {
    await applyPendingRendererRecoveryIfNeeded();
  } catch (error) {
    console.error('[app] Pending browser-data recovery failed:', error);
    alert(`The previous browser data could not be recovered safely.\n\n${error.message || error}`);
    return;
  }
  setupSharedModalControls();
  setupPasswordToggle();
  setupRoleSelector();
  setupAuthCardSwitching();
  setupFormSubmission();
  setupSignupSubmission();
  setupForgotPassword();
  setupLogout();
  startLiveClock();
  setupChartHover();
  setupSidebarNavigation();
  setupUserBadgeDropdown();
  setupPosInputs();
  setupSaleDateControls();
  setupProductsEvents();
  setupExpensesEvents();
  setupInventoryEvents();
  setupReportsEvents();
  setupUsersEvents();
  setupCategorySettings();
  setupExpenseCategorySettings();
  setupPaymentMethods();
  setupSettingsEvents();
  setupProfileEvents();
  setupDashboardEvents();

  setupAccountsReceivableEvents();
  setupReceivingInventoryEvents();
  setupAccountsPayableEvents();

  soloPos.initSoloPosExpansion({
    db,
    getProducts: () => products,
    getCart: () => cart,
    getTransactions: () => transactionsList,
    getStockMovements: () => stockMovements,
    getSuppliers: () => suppliersData,
    getCurrentUser: () => currentUser,
    getUsers: () => (typeof mockUsers !== 'undefined' ? mockUsers : []),
    getCustomerRecords: () => customerRecords,
    setCustomerRecords: (records) => { customerRecords = records; },
    getCashShiftRecords: () => cashShiftRecords,
    setCashShiftRecords: (records) => { cashShiftRecords = records; },
    getCashDrawerEvents: () => cashDrawerEventRecords,
    setCashDrawerEvents: (events) => { cashDrawerEventRecords = events; },
    getInventoryAudits: () => inventoryAuditRecords,
    setInventoryAudits: (audits) => { inventoryAuditRecords = audits; },
    getInventoryReturns: () => inventoryReturnRecords,
    setInventoryReturns: (returns) => { inventoryReturnRecords = returns; },
    getVoidedTransactions: () => voidedTransactionRecords,
    setVoidedTransactions: (records) => { voidedTransactionRecords = records; },
    getActiveShift: () => activeCashierShift,
    setActiveShift: (shift) => { activeCashierShift = shift; },
    getPosSeniorDiscount: () => posSeniorPwdDiscount,
    setPosSeniorDiscount: (discount) => { posSeniorPwdDiscount = discount; },
    getPosRedeemedLoyalty: () => posRedeemedLoyalty,
    setPosRedeemedLoyalty: (points) => { posRedeemedLoyalty = points; },
    getPosMatchedCustomer: () => posMatchedCustomer,
    setPosMatchedCustomer: (cust) => { posMatchedCustomer = cust; },
    renderCart,
    updateTotals,
    calculatePosCartTotals,
    showNotice,
    formatCurrency,
    roundMoney,
    escapeHtml,
    saveBusinessDatasetsAtomically,
    commitBusinessWorkflow,
    runSerializedInventoryWorkflow,
    getReportMovementRecords: () => reportMovementRecords,
    setReportMovementRecords: (records) => { reportMovementRecords = records; },
    getInvoiceNo,
    normalizeReportMovement,
    executeSerializedBusinessBatch,
    makeBusinessDataBatchRequest,
    acceptBatchSavedBusinessDataset,
    getReceivingInventory: () => receivingInventoryData,
    setReceivingInventory: (data) => { receivingInventoryData = data; },
    renderAccountsReceivableTable,
    refreshAccountingViews,
    addReportMovement,
    REPORT_MOVEMENT_TYPES,
    refreshReportsView,
    BUSINESS_DATASET_KEYS,
    getSupplierDisplayName,
    deleteTransactionRecordInternal: deleteTransactionRecord,
    reloadProducts: loadProductsFromDB,
    updateInventoryStats,
    renderInventoryTable,
    renderInventoryMovements,
    updateSalesListingStats,
    renderSalesListingTable,
    renderPosProducts,
  });

  // ── Initialize PocketBase ──
  const restoredSession = await getStartupAuthSession();
  applyRememberedLoginIdentity();
  await initDatabase();
  loadExpensesFromStorage();

  // Render initial views with data (now either from DB or mock fallback)
  renderPosProducts();
  renderProductsList();
  updateExpensesStats();
  renderExpensesTable();
  updateInventoryStats();
  if (typeof updateDashboardStats === 'function') updateDashboardStats();
  renderInventoryTable();
  renderInventoryMovements();
  renderCart();
  updateTotals();
  refreshReportsView();
  updateUsersStats();
  renderUsersTable();
  renderLoginHistoryTable();
  renderProfilePage();

  renderAccountsReceivableTable();
  renderReceivingInventory();
  renderAccountsPayable();
  if (typeof soloPos.renderCustomersTable === 'function') soloPos.renderCustomersTable();
  if (typeof soloPos.renderShiftsTable === 'function') soloPos.renderShiftsTable();
  if (typeof soloPos.renderDrawerEventsTable === 'function') soloPos.renderDrawerEventsTable();
  if (typeof soloPos.updatePosShiftIndicator === 'function') soloPos.updatePosShiftIndicator();
  if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
  if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
  updateDashboardStats(); // Custom Dashboard integration
  if (typeof updateLoginOpsMonitor === 'function') updateLoginOpsMonitor();

  if (dbReady && db.isAuthenticated()) {
    const persistedUser = db.getAuthUser();
    if (persistedUser && persistedUser.id) {
      currentSessionRemembered = Boolean(restoredSession?.remembered);
      currentUser = {
        id: persistedUser.id,
        username: persistedUser.username,
        role: (persistedUser.role || 'Admin').toLowerCase(),
        fullname: persistedUser.fullname || persistedUser.username || persistedUser.email,
        phone: persistedUser.phone || '',
        email: persistedUser.email || '',
        status: persistedUser.status || 'Active',
        lastLogin: persistedUser.lastLogin ? new Date(persistedUser.lastLogin).toLocaleString() : 'Current session',
      };
      db.persistAuthSession({
        token: db.getAuthToken(),
        user: persistedUser,
      });
      if (restoredSession?.remembered) {
        try {
          await saveRememberedAuthPreference(true, db.getAuthToken(), persistedUser);
        } catch (error) {
          console.warn('[app] The refreshed login could not be remembered:', error.message);
          showNotice('Your session is active, but Remember Me could not be updated.', 'info');
        }
      }
      enterAppFromSession(persistedUser);
    }
  } else if (dbReady && restoredSession?.remembered) {
    currentSessionRemembered = false;
    try {
      await saveRememberedAuthPreference(false);
    } catch (error) {
      console.warn('[app] The expired remembered login could not be cleared:', error.message);
    }
  }
  
  // Schedule midnight refresh for daily sales reset
  function scheduleMidnightRefresh() {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    
    const timeUntilMidnight = tomorrow.getTime() - now.getTime();
    
    setTimeout(() => {
      resetDateSensitiveControlsToCurrentDay();
      // Refresh all daily stats
      if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();
      if (typeof updateLoginOpsMonitor === 'function') updateLoginOpsMonitor();
      if (typeof refreshReportsView === 'function') refreshReportsView();
      updateExpensesStats();
      // Schedule next midnight
      scheduleMidnightRefresh();
    }, timeUntilMidnight);
  }
  scheduleMidnightRefresh();
});

function enterAppFromSession(user) {
  const role = (user.role || 'Admin').toLowerCase();
  const formattedRole = role.charAt(0).toUpperCase() + role.slice(1);
  const accountLabel = getCurrentUserLabel(user.username || user.email || '');

  const titleBadge = document.querySelector('.user-badge__name');
  if (titleBadge) titleBadge.textContent = `${accountLabel} (${formattedRole})`;

  const footerUser = document.querySelector('.status-bar__user span');
  if (footerUser) footerUser.textContent = `${formattedRole}: ${accountLabel}`;

  applyRoleAccess(role);

  const dashHeader = document.querySelector('.dashboard-header h2');
  if (dashHeader) {
    const greeting = getGreeting();
    dashHeader.innerHTML = `${greeting}, <span class="username-highlight">${escapeHtml(accountLabel)}</span> <span class="role-pill role-pill--${role}">${formattedRole}</span>`;
  }

  const titlebar = document.querySelector('.titlebar');
  if (titlebar) titlebar.classList.add('in-app');

  const loginScreen = document.querySelector('.login-screen');
  const dashboardScreen = document.getElementById('dashboard-screen');
  if (loginScreen) loginScreen.classList.add('hidden');
  if (dashboardScreen) {
    dashboardScreen.classList.remove('hidden');
    window.dispatchEvent(new Event('resize'));
  }

  renderProfilePage();
  if (role === 'admin') {
    refreshBackupPreferences({ remind: true });
  }
}

/**
 * Initialize PocketBase connection, seed if needed, load data into app state
 */
async function initDatabase() {
  try {
    // Wait up to 5 seconds for PocketBase to become available
    let ready = false;
    for (let i = 0; i < 10; i++) {
      ready = await db.healthCheck();
      if (ready) break;
      await new Promise(r => setTimeout(r, 500));
    }

    if (!ready) {
      console.warn('[app] PocketBase not reachable, using mock data fallback');
      showNotice('Database not available — using demo data.', 'info');
      updateLoginOpsMonitor();
      return;
    }

    dbReady = true;
    console.log('[app] PocketBase connected');

    if (db.isAuthenticated()) {
      try {
        await db.refreshAuthSession();
      } catch (error) {
        console.warn('[app] Saved session is no longer valid:', error.message);
        showNotice(error.message || 'Saved session expired. Please log in again.', 'info');
      }
    }

    if (!db.isAuthenticated()) {
      console.log('[app] PocketBase connected; waiting for login before loading protected data.');
      updateLoginOpsMonitor();
      return;
    }

    protectedDataLoading = true;
    protectedOperationalDataReady = false;
    productsHydrated = false;
    transactionsHydrated = false;
    stockMovementsHydrated = false;

    const isAdminSession = String(db.getAuthUser()?.role || currentUser?.role || '').toLowerCase() === 'admin';
    if (isAdminSession) {
      // Hydrate browser-era operational records first so product images and
      // accounting metadata are available to the remaining loaders.
      businessDataLoadPromise = loadBusinessDataFromDB({ refreshViews: false });
      await businessDataLoadPromise;
    } else {
      resetAdminProtectedRuntimeState({ cashierReady: true });
      businessDataLoadPromise = loadBusinessDataFromDB({ refreshViews: false });
      await businessDataLoadPromise;
    }

    // Load products from DB
    await loadProductsFromDB({ critical: true });

    // Load categories from DB
    await loadCategoriesFromDB();

    // Load payment methods from DB
    await loadPaymentMethodsFromDB();

    // Hydrate stock movements from DB for both Admin and Cashier so the Stock Audit Trail is always populated
    try { await loadStockMovementsFromDB({ critical: false }); } catch (e) { console.warn('[app] Non-fatal stock movements load error:', e); }

    if (isAdminSession) {
      // Load accounting, history, and staff data for Admins (non-fatal so secondary lags never lock the app).
      try { await loadTransactionsFromDB({ critical: false }); } catch (e) { console.warn('[app] Non-fatal transactions load error:', e); }
      try { await loadUsersFromDB(); } catch (e) { console.warn('[app] Non-fatal users load error:', e); }
      try { await loadLoginHistoryFromDB(); } catch (e) { console.warn('[app] Non-fatal login history load error:', e); }
    } else {
      // Load transactions so Cashiers can review Accounts Receivable
      try { await loadTransactionsFromDB({ critical: false }); } catch (e) { console.warn('[app] Non-fatal transactions load error:', e); }
      transactionsHydrated = true;
      stockMovementsHydrated = true;
    }

    // Load settings from DB
    await loadSettingsFromDB();

    // Refresh accounting views after protected records are available.
    applyHydratedBusinessDataState();
    if (!isAdminSession) {
      if (typeof soloPos.updatePosShiftIndicator === 'function') soloPos.updatePosShiftIndicator();
      if (typeof soloPos.updateActiveShiftBanner === 'function') soloPos.updateActiveShiftBanner();
      if (typeof soloPos.renderShiftsTable === 'function') soloPos.renderShiftsTable();
      if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
    }

    protectedOperationalDataReady = true;
    protectedDataLoading = false;
    console.log('[app] Data loaded from PocketBase');
    updateLoginOpsMonitor(); // Update login screen ops monitor after loading data
  } catch (err) {
    protectedOperationalDataReady = false;
    protectedDataLoading = false;
    console.error('[app] DB init error:', err);
    const detail = err?.message ? ` ${err.message}` : '';
    showNotice(`Database error - real data did not fully load.${detail}`, 'error');
  }
}

async function ensureDatabaseReady() {
  if (dbReady) return true;
  await initDatabase();
  return dbReady;
}

async function waitForProtectedDataLoad(timeoutMs = 30000) {
  const startedAt = Date.now();
  while (protectedDataLoading) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('The database is still loading. Try the backup again in a moment.');
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function loadBusinessDataFromDB({ refreshViews = true } = {}) {
  if (!dbReady || !db.isAuthenticated()) return;

  const isAdmin = String(db.getAuthUser()?.role || '').toLowerCase() === 'admin';
  const targetKeys = isAdmin
    ? Object.keys(BUSINESS_DATASET_DEFAULTS)
    : Object.keys(BUSINESS_DATASET_DEFAULTS).filter(key => CASHIER_ACCESSIBLE_DATASET_KEYS.has(key));

  const savedRecords = new Map(
    (await Promise.all(targetKeys.map(async (key) => {
      try {
        const record = await db.getBusinessData(key);
        return [key, record];
      } catch (_) {
        return [key, null];
      }
    }))).filter(([, record]) => Boolean(record)),
  );
  let migratedCount = 0;
  let archivedConflictCount = 0;

  for (const key of targetKeys) {
    const fallback = BUSINESS_DATASET_DEFAULTS[key];
    const savedRecord = savedRecords.get(key);
    if (savedRecord) {
      businessDataRecordIds.set(key, savedRecord.id);
      businessDataRevisions.set(key, Number(savedRecord.revision || 0));
      const savedValue = cloneJsonValue(savedRecord.value, fallback);
      const hasLegacyValue = isAdmin && localStorage.getItem(key) !== null;
      let activeValue = savedValue;

      if (hasLegacyValue) {
        const legacyValue = readLegacyJsonValue(key, fallback);
        if (canonicalJson(savedValue) !== canonicalJson(legacyValue)) {
          const capturedAt = new Date().toISOString();
          const archiveKey = `legacyArchive:${key}:${Date.now()}`.slice(0, 120);
          await db.saveBusinessData(archiveKey, {
            sourceKey: key,
            capturedAt,
            reason: 'Differing browser-era data found during PocketBase migration',
            value: legacyValue,
          }, {
            schemaVersion: 1,
            updatedBy: currentUser?.username || currentUser?.email || 'System',
          });

          activeValue = mergeLegacyBusinessValue(key, savedValue, legacyValue);
          if (canonicalJson(activeValue) !== canonicalJson(savedValue)) {
            const mergedRecord = await db.saveBusinessData(key, activeValue, {
              schemaVersion: 1,
              expectedRevision: Number(businessDataRevisions.get(key) || 0),
              updatedBy: currentUser?.username || currentUser?.email || 'System',
            });
            businessDataRevisions.set(key, Number(mergedRecord?.revision || 0));
          }
          archivedConflictCount += 1;
        }
      }

      businessDataCache.set(key, cloneJsonValue(activeValue, fallback));
      businessDataDirtyKeys.delete(key);
      if (isAdmin) localStorage.removeItem(key);
      continue;
    }

    const hadLegacyValue = isAdmin && localStorage.getItem(key) !== null;
    const initialValue = hadLegacyValue
      ? readLegacyJsonValue(key, fallback)
      : cloneJsonValue(fallback);

    // Cashiers can read these ledgers but only an Admin may initialize them.
    if (!isAdmin && [BUSINESS_DATASET_KEYS.RECEIVABLE_META, BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY,
      BUSINESS_DATASET_KEYS.SUPPLIERS, BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS,
      BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS].includes(key)) {
      businessDataCache.set(key, cloneJsonValue(initialValue, fallback));
      businessDataDirtyKeys.delete(key);
      continue;
    }

    try {
      const createdRecord = await db.saveBusinessData(key, initialValue, {
        schemaVersion: 1,
        updatedBy: currentUser?.username || currentUser?.email || 'System',
      });
      if (createdRecord?.id) businessDataRecordIds.set(key, createdRecord.id);
      businessDataRevisions.set(key, Number(createdRecord?.revision || 0));
      businessDataCache.set(key, cloneJsonValue(initialValue, fallback));
      businessDataDirtyKeys.delete(key);
      if (hadLegacyValue) {
        localStorage.removeItem(key);
        migratedCount += 1;
      }
    } catch (err) {
      console.warn(`[app] Could not initialize business dataset "${key}":`, err?.message || err);
      if (!businessDataCache.has(key)) {
        businessDataCache.set(key, cloneJsonValue(initialValue, fallback));
      }
    }
  }

  businessDataHydrated = true;
  applyHydratedBusinessDataState({ refreshViews });

  if (migratedCount > 0) {
    showNotice(
      `${migratedCount} existing business data set${migratedCount === 1 ? '' : 's'} moved safely into PocketBase.`,
      'success',
    );
  }
  if (archivedConflictCount > 0) {
    showNotice(
      `${archivedConflictCount} differing legacy data set${archivedConflictCount === 1 ? ' was' : 's were'} preserved in PocketBase and local-only records were merged.`,
      'success',
    );
  }
}

function syncCustomersFromTransactions() {
  if (!Array.isArray(customerRecords)) customerRecords = [];
  const existingNames = new Set(customerRecords.flatMap(customer => [customer.name, ...(customer.previousNames || []), ...(customer.aliases || [])])
    .map(name => String(name || '').trim().toLowerCase()));
  let added = false;

  const transactionsByCustomer = new Map();
  (transactionsList || []).forEach(tx => {
    const name = String(tx.customer || '').trim();
    if (name && name.toLowerCase() !== 'walk-in customer' && !existingNames.has(name.toLowerCase())) {
      const key = name.toLowerCase();
      if (!transactionsByCustomer.has(key)) {
        transactionsByCustomer.set(key, {
          name,
          phone: tx.customerPhone || '',
          unpaidTotal: 0,
          totalSpent: 0,
          firstDate: tx.date || tx.createdAt || new Date().toISOString(),
        });
      }
      const data = transactionsByCustomer.get(key);
      const total = Number(tx.total || 0);
      const payment = Number(tx.payment || 0);
      data.totalSpent = roundMoney(data.totalSpent + total);
      if (String(tx.paymentStatus || '').toLowerCase() === 'unpaid' || payment < total) {
        data.unpaidTotal = roundMoney(data.unpaidTotal + Math.max(0, total - payment));
      }
    }
  });

  for (const [key, data] of transactionsByCustomer.entries()) {
    existingNames.add(key);
    customerRecords.push({
      id: `CUST-TX-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: data.name,
      phone: data.phone,
      address: '',
      creditLimit: 100000,
      currentBalance: data.unpaidTotal,
      loyaltyPoints: 0,
      totalSpent: data.totalSpent,
      notes: 'Registered account from transactions/AR',
      createdAt: data.firstDate,
      updatedAt: new Date().toISOString(),
    });
    added = true;
  }

  if (added) {
    saveBusinessDatasetsAtomically([[BUSINESS_DATASET_KEYS.CUSTOMERS, customerRecords]]).catch(console.error);
    if (typeof soloPos.populatePosCustomerDatalist === 'function') {
      soloPos.populatePosCustomerDatalist();
    }
    if (typeof soloPos.renderCustomersTable === 'function') {
      soloPos.renderCustomersTable();
    }
  }
}

function applyHydratedBusinessDataState({ refreshViews = true } = {}) {
  expensesList = readBusinessDataset(BUSINESS_DATASET_KEYS.EXPENSES, [])
    .map(normalizeExpenseRecord)
    .sort((left, right) => (parseAppDate(right.date)?.getTime() || 0) - (parseAppDate(left.date)?.getTime() || 0));

  const savedSuppliers = readBusinessDataset(BUSINESS_DATASET_KEYS.SUPPLIERS, []);
  suppliersData = Array.isArray(savedSuppliers) ? savedSuppliers : [];

  const savedReceiving = readBusinessDataset(BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, []);
  receivingInventoryData = Array.isArray(savedReceiving) ? savedReceiving : [];

  const savedVouchers = readBusinessDataset(BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS, []);
  apvRecords = Array.isArray(savedVouchers) ? savedVouchers : [];

  const savedMovements = readBusinessDataset(BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, []);
  reportMovementRecords = Array.isArray(savedMovements) ? savedMovements : [];

  const savedCustomers = readBusinessDataset(BUSINESS_DATASET_KEYS.CUSTOMERS, []);
  customerRecords = Array.isArray(savedCustomers) ? savedCustomers : [];

  const savedShifts = readBusinessDataset(BUSINESS_DATASET_KEYS.CASH_SHIFTS, []);
  cashShiftRecords = Array.isArray(savedShifts) ? savedShifts : [];

  const savedDrawerEvents = readBusinessDataset(BUSINESS_DATASET_KEYS.DRAWER_EVENTS, []);
  cashDrawerEventRecords = Array.isArray(savedDrawerEvents) ? savedDrawerEvents : [];

  const savedAudits = readBusinessDataset(BUSINESS_DATASET_KEYS.INVENTORY_AUDITS, []);
  inventoryAuditRecords = Array.isArray(savedAudits) ? savedAudits : [];

  const savedReturns = readBusinessDataset(BUSINESS_DATASET_KEYS.RETURNS, []);
  inventoryReturnRecords = Array.isArray(savedReturns) ? savedReturns : [];

  const savedVoided = readBusinessDataset(BUSINESS_DATASET_KEYS.VOIDED_TRANSACTIONS, []);
  voidedTransactionRecords = Array.isArray(savedVoided) ? savedVoided : [];

  const currentUserId = String(db.getAuthUser()?.id || currentUser?.id || '');
  activeCashierShift = cashShiftRecords.find(s => s.status === 'Open' && (s.cashierId === currentUserId || !s.cashierId))
    || cashShiftRecords.find(s => s.status === 'Open')
    || null;

  syncCustomersFromTransactions();

  if (typeof soloPos.updatePosShiftIndicator === 'function') soloPos.updatePosShiftIndicator();
  if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
  if (typeof soloPos.updateVoidedTransactionsBadge === 'function') soloPos.updateVoidedTransactionsBadge();
  if (typeof soloPos.updateReturnsHistoryBadge === 'function') soloPos.updateReturnsHistoryBadge();

  if (!refreshViews) return;
  renderExpensesFilterOptions();
  updateExpensesStats();
  renderExpensesTable();
  renderAccountsReceivableTable();
  refreshAccountingViews();
  if (typeof soloPos.renderCustomersTable === 'function') soloPos.renderCustomersTable();
  if (typeof soloPos.renderShiftsTable === 'function') soloPos.renderShiftsTable();
  if (typeof soloPos.renderDrawerEventsTable === 'function') soloPos.renderDrawerEventsTable();
}

/**
 * Updates the Operations Monitor widgets on the Login screen
 */
async function updateLoginOpsMonitor() {
  const opsTerminalLed = document.getElementById('login-ops-led-terminal');
  const opsTerminalStatus = document.getElementById('login-ops-terminal-status');
  const opsTerminalMeta = document.getElementById('login-ops-terminal-meta');
  const opsCatalogValue = document.getElementById('login-ops-catalog-value');
  const opsCatalogMeta = document.getElementById('login-ops-catalog-meta');
  const opsSalesValue = document.getElementById('login-ops-sales-value');
  const opsSalesMeta = document.getElementById('login-ops-sales-meta');

  if (opsTerminalStatus) {
    opsTerminalStatus.textContent = dbReady ? 'ONLINE' : 'OFFLINE';
    if (opsTerminalLed) {
      opsTerminalLed.className = dbReady ? 'ops-led green' : 'ops-led orange';
    }
    if (opsTerminalMeta) {
      opsTerminalMeta.textContent = dbReady ? 'Sync Speed: ' + Math.floor(Math.random() * 20 + 10) + 'ms' : 'No DB connection';
    }
  }

  let totalProducts = 0;
  let inStockProducts = 0;
  let salesToday = 0;
  let salesYesterday = 0;

  const calculateFromLocalData = () => {
    totalProducts = products.length;
    inStockProducts = products.filter(p => p.stock > 0).length;
    const todayRange = getLocalDayRange();
    const yesterdayRange = getPreviousLocalDayRange();
    transactionsList.forEach(t => {
      const txDate = getTransactionDate(t, true);
      if (isDateInRange(txDate, todayRange.start, todayRange.end)) {
        salesToday += t.total;
      } else if (isDateInRange(txDate, yesterdayRange.start, yesterdayRange.end)) {
        salesYesterday += t.total;
      }
    });
  };

  // Protected collections are loaded only after authentication. Until then,
  // the login dashboard uses whatever has already been hydrated locally.
  calculateFromLocalData();
  if (opsCatalogValue) {
    opsCatalogValue.textContent = totalProducts.toLocaleString() + ' Items';
  }
  if (opsCatalogMeta) {
    const stockHealthPct = totalProducts > 0
      ? ((inStockProducts / totalProducts) * 100).toFixed(0)
      : 0;
    opsCatalogMeta.textContent = stockHealthPct + '% Stock Health';
  }

  if (opsSalesValue) {
    opsSalesValue.textContent = formatCurrencyCompact(salesToday);
  }
  if (opsSalesMeta) {
    if (salesYesterday > 0) {
      const pctChange = ((salesToday - salesYesterday) / salesYesterday * 100).toFixed(1);
      opsSalesMeta.textContent = (pctChange >= 0 ? '+' : '') + pctChange + '% vs yesterday';
    } else if (salesToday > 0) {
      opsSalesMeta.textContent = '+100% vs yesterday';
    } else {
      opsSalesMeta.textContent = '+0% vs yesterday';
    }
  }
}

/**
 * Load products from PocketBase into the local products array
 */
async function loadProductsFromDB({ critical = false } = {}) {
  return runSerializedInventoryWorkflow(async () => {
    try {
      const res = await db.getAllProducts();
      const productRecords = [...(res.items || [])];
      if (String(db.getAuthUser()?.role || '').toLowerCase() === 'admin') {
        const legacyImageStore = readProductImageStore();
        const nextLegacyImageStore = { ...legacyImageStore };
        const imageRequests = [];
        let legacyImageStoreChanged = false;
        productRecords.forEach((record) => {
          const legacyImage = legacyImageStore[String(record.id)];
          if (isValidProductImageDataUrl(legacyImage)) {
            if (!isValidProductImageDataUrl(record.image)) {
              record.image = legacyImage;
              imageRequests.push({
                method: 'PATCH',
                url: `/api/collections/products/records/${record.id}`,
                body: { image: legacyImage },
              });
            }
            delete nextLegacyImageStore[String(record.id)];
            legacyImageStoreChanged = true;
          }
        });
        if (legacyImageStoreChanged) {
          imageRequests.push(
            makeBusinessDataBatchRequest(
              BUSINESS_DATASET_KEYS.PRODUCT_IMAGES,
              nextLegacyImageStore,
            ),
          );
          await executeSerializedBusinessBatch(imageRequests);
          acceptBatchSavedBusinessDataset(
            BUSINESS_DATASET_KEYS.PRODUCT_IMAGES,
            nextLegacyImageStore,
          );
        }
      }

      products = productRecords.map((p) => {
        const metrics = calculateProductMetrics(p.price, p.wholesalePrice);
        return {
          id: p.id,
          _pbId: p.id,
          name: p.name,
          desc: p.description || '',
          brand: p.brand || '',
          category: p.category || '',
          unit: p.unit || 'piece',
          subUnit: p.subUnit || '',
          location: p.location || 'Retail Floor',
          price: p.price || 0,
          piecePrice: Number(p.piecePrice || 0),
          kgPerPiece: Number(p.kgPerPiece || 0),
          wholesalePrice: p.wholesalePrice || 0,
          markupPercent: p.markupPercent ?? metrics.markup,
          profitAmount: p.profitAmount ?? metrics.profit,
          stock: p.stock || 0,
          barcode: p.barcode || '',
          reorderLevel: p.reorderLevel ?? window.globalLowStockThreshold,
          code: normalizeProductCode(p.code),
          image: isValidProductImageDataUrl(p.image) ? p.image : getStoredProductImage(p.id),
        };
      });

      Object.keys(inventoryMeta).forEach(key => delete inventoryMeta[key]);
      products.forEach((p) => {
        inventoryMeta[p.id] = {
          reorderLevel: p.reorderLevel ?? window.globalLowStockThreshold,
          lastUpdated: 'Loaded from DB',
          code: p.code,
        };
      });
      await backfillLegacyReceivingProductIds();
      productsHydrated = true;
    } catch (err) {
      console.error('[app] Failed to load products:', err);
      if (critical) throw err;
    }
  });
}

/**
 * Load categories from PocketBase
 */
async function loadCategoriesFromDB() {
  try {
    const res = await db.getCategories();
    let records = [...(res.items || [])];
    const legacyCategories = readLegacyJsonValue('productCategories', []);
    const productCategories = products.map(product => String(product.category || '').trim()).filter(Boolean);
    const seedCategories = [
      ...(Array.isArray(legacyCategories) ? legacyCategories : []),
      ...productCategories,
    ].map(name => String(name || '').trim()).filter(Boolean);
    if (records.length === 0 && seedCategories.length === 0) {
      seedCategories.push(...DEFAULT_PRODUCT_CATEGORIES);
    }
    const existingNames = new Set(records.map(record => String(record.name || '').trim().toLowerCase()));
    for (const name of seedCategories) {
      const normalizedName = name.toLowerCase();
      if (existingNames.has(normalizedName)) continue;
      records.push(await db.createCategory(name));
      existingNames.add(normalizedName);
    }
    window._categoryRecords = records;
    currentCategories = records.map(record => record.name);
    localStorage.removeItem('productCategories');
    if (typeof renderCategories === 'function') renderCategories();
    if (typeof updateCategoryDropdowns === 'function') updateCategoryDropdowns();
  } catch (err) {
    console.error('[app] Failed to load categories:', err);
    showNotice('Product categories could not be loaded from PocketBase.', 'error');
  }
}

/**
 * Load payment methods from PocketBase
 */
async function loadPaymentMethodsFromDB() {
  try {
    const res = await db.getPaymentMethods();
    let records = [...(res.items || [])];
    const hasLegacyMethods = localStorage.getItem('paymentMethods') !== null;
    const legacyMethods = hasLegacyMethods ? readLegacyJsonValue('paymentMethods', []) : [];
    const seedMethods = hasLegacyMethods
      ? normalizePaymentMethods(legacyMethods, [])
      : (records.length === 0 ? normalizePaymentMethods(window.paymentMethods) : []);
    const existingNames = new Set(records.map(record => String(record.name || '').trim().toLowerCase()));
    for (const name of seedMethods) {
      const normalizedName = name.toLowerCase();
      if (existingNames.has(normalizedName)) continue;
      records.push(await db.createPaymentMethod(name));
      existingNames.add(normalizedName);
    }
    const canonicalByName = new Map();
    const duplicateRecords = [];
    records.forEach((record) => {
      const normalizedName = normalizeLookup(record.name);
      if (!normalizedName) return;
      if (canonicalByName.has(normalizedName)) duplicateRecords.push(record);
      else canonicalByName.set(normalizedName, record);
    });
    if (
      duplicateRecords.length > 0
      && String(db.getAuthUser()?.role || '').toLowerCase() === 'admin'
    ) {
      try {
        await db.executeBatch(duplicateRecords.map(record => ({
          method: 'DELETE',
          url: `/api/collections/payment_methods/records/${record.id}`,
        })));
        const duplicateIds = new Set(duplicateRecords.map(record => record.id));
        records = records.filter(record => !duplicateIds.has(record.id));
      } catch (cleanupError) {
        console.warn('[app] Duplicate payment methods could not be cleaned up:', cleanupError);
      }
    }
    window.paymentMethods = normalizePaymentMethods(records.map(record => record.name));
    window._paymentMethodRecords = records;
    localStorage.removeItem('paymentMethods');
    if (typeof renderPaymentMethodsUI === 'function') renderPaymentMethodsUI();
    if (typeof updatePaymentDropdowns === 'function') updatePaymentDropdowns();
  } catch (err) {
    console.error('[app] Failed to load payment methods:', err);
    showNotice('Payment methods could not be loaded from PocketBase.', 'error');
  }
}

/**
 * Load transactions from PocketBase
 */
async function loadTransactionsFromDB({ critical = false } = {}) {
  return runSerializedInventoryWorkflow(async () => {
  try {
    const firstPage = await db.getTransactions({ page: 1, perPage: 200 });
    const transactionRecords = [...(firstPage.items || [])];
    const totalPages = Math.max(1, Number(firstPage.totalPages || 1));
    if (totalPages > 1) {
      const remainingPages = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, index) => db.getTransactions({ page: index + 2, perPage: 200 }))
      );
      remainingPages.forEach(page => transactionRecords.push(...(page.items || [])));
    }
    transactionsList = transactionRecords.map(t => {
      const items = parseTransactionItems(t.items);
      let extractedDate = null;
      if (t.receiptHtml) {
        const dateStrStart = t.receiptHtml.indexOf('Date: ');
        if (dateStrStart !== -1) {
          const nextNewline = t.receiptHtml.indexOf('\n', dateStrStart);
          const endIdx = nextNewline !== -1 ? nextNewline : t.receiptHtml.indexOf('<', dateStrStart);
          if (endIdx !== -1) {
            const dateStr = t.receiptHtml.substring(dateStrStart + 6, endIdx).trim();
            const parsed = new Date(dateStr);
            if (!Number.isNaN(parsed.getTime())) {
              extractedDate = parsed.toISOString();
            }
          }
        }
      }
      if (!extractedDate && t.transactionNo) {
        const manualMatch = String(t.transactionNo).match(/MANUAL-(\d{13})/);
        if (manualMatch) {
          extractedDate = new Date(Number(manualMatch[1])).toISOString();
        }
      }
      
      const createdAt = t.occurredAt || extractedDate || t.createdAt || t.created || t.date || t.updated || new Date().toISOString();
      const transaction = {
        _pbId: t.id,
        id: t.transactionNo || t.id,
        transactionNo: t.transactionNo || t.id,
        createdAt,
        occurredAt: t.occurredAt || createdAt,
        recordedAt: t.recordedAt || items[0]?.recordedAt || t.created || '',
        paymentReceivedAt: t.paymentReceivedAt || items[0]?.paymentReceivedAt || '',
        updatedAt: t.updated || createdAt,
        date: '',
        customer: t.customer || 'Walk-in Customer',
        cashier: t.cashier || 'Admin',
        method: t.method || 'Cash',
        referenceNo: String(t.referenceNo || (items.length > 0 && items[0].referenceNo) || '').trim(),
        shiftId: String(t.shiftId || (items.length > 0 && items[0].shiftId) || '').trim(),
        itemsCount: Number(t.itemsCount || items.length || 0),
        status: t.status || 'Completed',
        paymentStatus: t.paymentStatus || (items.length > 0 && items[0].paymentStatus) || (Number(t.payment || 0) < Number(t.total || 0) ? 'Unpaid' : 'Paid'),
        dueDate: t.dueDate || (items.length > 0 && items[0].dueDate) || '',
        posted: Boolean(t.posted || (items.length > 0 && items[0].posted)),
        postedAt: t.postedAt || (items.length > 0 && items[0].postedAt) || '',
        subtotal: Number(t.subtotal || 0) > 0 || Number(t.total || 0) === 0
          ? Number(t.subtotal || 0)
          : Number(t.total || 0),
        discountPercent: Number(t.discountPercent || 0),
        discountAmount: Number(t.discountAmount || 0),
        deliveryFee: Number(t.deliveryFee || 0),
        total: Number(t.total || 0),
        payment: Number(t.payment || 0),
        change: Number(t.change || 0),
        items,
        html: t.receiptHtml || '',
        receiptHtml: t.receiptHtml || '',
      };
      transaction.date = getTransactionDateTimeText(transaction);
      return transaction;
    }).sort((a, b) => {
      const dateA = getTransactionDate(a)?.getTime() || 0;
      const dateB = getTransactionDate(b)?.getTime() || 0;
      return dateB - dateA;
    });
    rebuildTransactionIndex();

    const sourceById = new Map(transactionRecords.map(record => [record.id, record]));
    const metadataBackfills = transactionsList.flatMap(transaction => {
      const source = sourceById.get(transaction._pbId);
      if (!source) return [];
      const needsBackfill = !source.paymentStatus
        || !source.occurredAt
        || (transaction.dueDate && !source.dueDate)
        || (transaction.posted && !source.posted)
        || (transaction.postedAt && !source.postedAt);
      if (!needsBackfill) return [];

      const payload = {
        paymentStatus: transaction.paymentStatus,
        occurredAt: (parseAppDate(transaction.createdAt) || new Date()).toISOString(),
        posted: transaction.posted,
      };
      const parsedDueDate = parseAppDate(transaction.dueDate);
      if (parsedDueDate) payload.dueDate = parsedDueDate.toISOString();
      if (transaction.postedAt) payload.postedAt = transaction.postedAt;
      return [db.updateTransaction(transaction._pbId, payload)];
    });
    if (metadataBackfills.length > 0) {
      const results = await Promise.allSettled(metadataBackfills);
      const failed = results.filter(result => result.status === 'rejected');
      if (failed.length > 0) {
        console.warn(`[app] ${failed.length} transaction metadata record(s) could not be backfilled.`);
      }
    }

    transactionsHydrated = true;
    syncCustomersFromTransactions();
    if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
    console.log(`[app] Loaded ${transactionsList.length} transactions from PocketBase`);
  } catch (err) {
    console.error('[app] Failed to load transactions:', err);
    if (transactionsList.length === 0) {
      showNotice(`Transactions could not load: ${err.message}`, 'error');
    } else {
      showNotice('Transactions could not refresh. Showing the last loaded data.', 'error');
    }
    if (critical) throw err;
  }
  });
}

function updateSalesListingStats() {
  const unpaidCountEl = document.getElementById('sales-listing-unpaid-count');
  const paidCountEl = document.getElementById('sales-listing-paid-count');
  const unpaidTotalEl = document.getElementById('sales-listing-unpaid-total');
  const paidTotalEl = document.getElementById('sales-listing-paid-total');
  const salesEl = document.getElementById('sales-listing-today-sales');
  const itemsEl = document.getElementById('sales-listing-today-items');

  let unpaidCount = 0;
  let paidCount = 0;
  let unpaidTotal = 0;
  let paidTotal = 0;
  let totalSalesToday = 0;
  let totalItemsToday = 0;

  const startDateInput = document.getElementById('sales-listing-start-date');
  const endDateInput = document.getElementById('sales-listing-end-date');
  
  let start = null;
  let end = null;
  if (startDateInput && startDateInput.value) {
    start = new Date(startDateInput.value);
    start.setHours(0, 0, 0, 0);
  }
  if (endDateInput && endDateInput.value) {
    end = new Date(endDateInput.value);
    end.setHours(23, 59, 59, 999);
  }

  transactionsList.forEach(t => {
    if (t.paymentStatus === 'Unpaid') {
      unpaidCount += 1;
      unpaidTotal += t.total || 0;
    } else {
      paidCount += 1;
      paidTotal += t.total || 0;
    }
    
    const txDate = getTransactionDate(t, true);
    if (isDateInRange(txDate, start, end)) {
      totalSalesToday += t.total || 0;
      totalItemsToday += Number(t.itemsCount) || t.items?.reduce((sum, item) => sum + (Number(item.qty) || 0), 0) || 0;
    }
  });

  if (unpaidCountEl) unpaidCountEl.textContent = `${unpaidCount} item${unpaidCount !== 1 ? 's' : ''}`;
  if (paidCountEl) paidCountEl.textContent = `${paidCount} item${paidCount !== 1 ? 's' : ''}`;
  if (unpaidTotalEl) unpaidTotalEl.textContent = '₱' + unpaidTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (paidTotalEl) paidTotalEl.textContent = '₱' + paidTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  
  if (salesEl) salesEl.textContent = totalSalesToday.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (itemsEl) itemsEl.textContent = totalItemsToday.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getFilteredSalesListingItems() {
  const startDateInput = document.getElementById('sales-listing-start-date');
  const endDateInput = document.getElementById('sales-listing-end-date');

  const startDate = startDateInput?.value ? parseAppDate(startDateInput.value) : null;
  const endDate = endDateInput?.value ? parseAppDate(endDateInput.value) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);

  // Flatten transactions into individual line items
  const allItems = [];
  transactionsList.forEach((transaction, txIndex) => {
    transaction.items.forEach((item, itemIndex) => {
      allItems.push({
        transactionId: transaction.id,
        transaction,
        item,
        itemIndex,
      });
    });
  });

  return allItems.filter(({ transaction }) => {
    const txDate = getTransactionDate(transaction);
    const matchesStart = !startDate || (txDate && txDate >= startDate);
    const matchesEnd = !endDate || (txDate && txDate <= endDate);
    return matchesStart && matchesEnd;
  });
}

function renderSalesListingTable() {
  const listBody = document.getElementById('sales-listing-list-body');
  if (!listBody) return;

  salesListingPageSize = getConfiguredItemsPerPage(salesListingPageSize);

  const filtered = getFilteredSalesListingItems();
  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / salesListingPageSize) || 1;

  if (salesListingCurrentPage > totalPages) {
    salesListingCurrentPage = totalPages;
  }

  const startIndex = (salesListingCurrentPage - 1) * salesListingPageSize;
  const endIndex = Math.min(startIndex + salesListingPageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  listBody.innerHTML = '';

  if (paginated.length === 0) {
    listBody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; color: #94a3b8; padding: 36px;">
          No sales items found matching the current filters
        </td>
      </tr>
    `;
    const entriesInfo = document.getElementById('sales-listing-entries-info');
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderSalesListingPagination(1, 1);
    return;
  }

  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  paginated.forEach(({ transaction, item, itemIndex }, idx) => {
    const row = document.createElement('tr');
    const date = getTransactionDate(transaction, true);
    const formattedPoDate = `${months[date.getMonth()]} ${String(date.getDate()).padStart(2, '0')}, ${date.getFullYear()} (${days[date.getDay()]})`;
    const itemPrice = item.price || 0;
    const discount = item.discount || 0;
    const lineTotal = (itemPrice * (item.qty || 1)) * (1 - discount / 100);
    const statusClass = transaction.paymentStatus === 'Paid' 
      ? 'sales-listing-status-select sales-listing-status-select--paid' 
      : 'sales-listing-status-select sales-listing-status-select--unpaid';
    const canEditManualSale = String(transaction.transactionNo || '').startsWith('TRX-MANUAL-');

    row.innerHTML = `
      <td style="text-align: center;">${startIndex + idx + 1}</td>
      <td>${escapeHtml(formattedPoDate)}</td>
      <td>
        <span class="product-detail-name">"${escapeHtml(item.name || '-')}"</span>
      </td>
      <td style="text-align: center;">${Number(item.qty || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="text-align: right;">${itemPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="text-align: center;">${Number(discount || 0).toFixed(0)}%</td>
      <td style="text-align: right;">${lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="text-align: center;">
        <select class="${statusClass}" data-transaction-id="${escapeHtml(transaction.id)}">
          <option value="Paid" ${transaction.paymentStatus === 'Paid' ? 'selected' : ''}>Paid</option>
          <option value="Unpaid" ${transaction.paymentStatus === 'Unpaid' ? 'selected' : ''}>Unpaid</option>
        </select>
      </td>
      <td style="text-align: center;">
        <div class="product-actions-cell" style="justify-content: center;">
          ${canEditManualSale ? `<button class="product-action-btn product-action-btn--edit sales-listing-edit-btn" data-id="${escapeHtml(transaction.id)}" aria-label="Edit manual sale" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>` : '<span title="POS sales are corrected through inventory workflows">—</span>'}
        </div>
      </td>
    `;
    listBody.appendChild(row);
  });

  // Add event listeners for status selects
  listBody.querySelectorAll('.sales-listing-status-select').forEach(select => {
    select.addEventListener('change', async (e) => {
      const txId = e.target.dataset.transactionId;
      const tx = transactionsList.find(t => String(t.id) === String(txId));
      if (tx) {
        const newStatus = e.target.value;
        const saved = await saveTransactionPaymentStatus(tx, newStatus);
        if (!saved) {
          e.target.value = tx.paymentStatus || 'Unpaid';
          return;
        }
        refreshReportsView();
        updateSalesListingStats();
        renderSalesListingTable();
        showNotice(`Transaction ${tx.id} marked as ${tx.paymentStatus}`, 'success');
      }
    });
  });

  const entriesInfo = document.getElementById('sales-listing-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderSalesListingPagination(salesListingCurrentPage, totalPages);
}

function renderSalesListingPagination(currentPage, totalPages) {
  const container = document.getElementById('sales-listing-pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  prevBtn.disabled = currentPage === 1;
  prevBtn.addEventListener('click', () => {
    if (salesListingCurrentPage > 1) {
      salesListingCurrentPage -= 1;
      renderSalesListingTable();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i += 1) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    pageBtn.textContent = String(i);
    pageBtn.addEventListener('click', () => {
      salesListingCurrentPage = i;
      renderSalesListingTable();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.addEventListener('click', () => {
    if (salesListingCurrentPage < totalPages) {
      salesListingCurrentPage += 1;
      renderSalesListingTable();
    }
  });
  container.appendChild(nextBtn);
}

function setupSalesListingEvents() {
  const startDateInput = document.getElementById('sales-listing-start-date');
  const endDateInput = document.getElementById('sales-listing-end-date');
  const periodSelect = document.getElementById('sales-listing-period-select');
  const customDates = document.getElementById('sales-listing-custom-dates');
  const salesLabel = document.getElementById('sales-listing-sales-label');
  const itemsLabel = document.getElementById('sales-listing-items-label');

  function applyPeriodFilter(period) {
    const now = new Date();
    let start, end;
    
    end = now;
    if (period === 'today') {
      start = now;
    } else if (period === 'weekly') {
      start = new Date(now);
      const day = start.getDay();
      const diff = start.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
      start.setDate(diff);
    } else if (period === 'monthly') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (period === 'annual') {
      start = new Date(now.getFullYear(), 0, 1);
    }

    if (period !== 'custom') {
      if (startDateInput) startDateInput.value = formatDateInputValue(start);
      if (endDateInput) endDateInput.value = formatDateInputValue(end);
      if (customDates) customDates.style.display = 'none';
    } else {
      if (customDates) customDates.style.display = 'flex';
    }

    const labelMap = {
      today: 'Today',
      weekly: 'This Week',
      monthly: 'This Month',
      annual: 'This Year',
      custom: 'Custom'
    };
    if (salesLabel) salesLabel.textContent = `Total Sales (${labelMap[period]})`;
    if (itemsLabel) itemsLabel.textContent = `Total Item/Services (${labelMap[period]})`;

    salesListingCurrentPage = 1;
    updateSalesListingStats();
    renderSalesListingTable();
  }

  if (periodSelect) {
    periodSelect.value = 'today';
    periodSelect.addEventListener('change', (e) => {
      applyPeriodFilter(e.target.value);
    });
    // Initial apply
    applyPeriodFilter('today');
  } else {
    // Fallback if no select found
    const now = new Date();
    if (startDateInput && !startDateInput.value) startDateInput.value = formatDateInputValue(now);
    if (endDateInput && !endDateInput.value) endDateInput.value = formatDateInputValue(now);
  }

  [startDateInput, endDateInput].forEach(input => {
    if (!input) return;
    input.addEventListener('change', () => {
      if (periodSelect && periodSelect.value !== 'custom') {
        periodSelect.value = 'custom';
        applyPeriodFilter('custom');
      } else {
        salesListingCurrentPage = 1;
        updateSalesListingStats();
        renderSalesListingTable();
      }
    });
  });

  const listBody = document.getElementById('sales-listing-list-body');
  if (listBody) {
    listBody.addEventListener('click', (e) => {
      const editBtn = e.target.closest('.sales-listing-edit-btn');
      if (editBtn) {
        const txId = editBtn.dataset.id;
        openSalesListingEditModal(txId);
      }
    });
  }

  setupManualSaleEvents();
}

let stockMovementsLoading = false;
async function loadStockMovementsFromDB({ critical = false } = {}) {
  if (stockMovementsLoading) return;
  stockMovementsLoading = true;
  try {
    const firstPage = await db.getStockMovements({ page: 1, perPage: 500 });
    const records = [...(firstPage.items || [])];
    const totalPages = Math.max(1, Number(firstPage.totalPages || 1));
    if (totalPages > 1) {
      const remainingPages = await Promise.all(
        Array.from(
          { length: totalPages - 1 },
          (_, index) => db.getStockMovements({ page: index + 2, perPage: 500 }),
        ),
      );
      remainingPages.forEach(page => records.push(...(page.items || [])));
    }
    stockMovements.length = 0;
    records.forEach(record => {
      const createdAt = record.occurredAt || record.created || record.updated || '';
      const createdDate = new Date(createdAt);
      stockMovements.push({
        createdAt,
        type: record.type || 'out',
        internalUse: record.internalUse || '',
        productId: record.productId || '',
        product: record.productName || 'Unknown Product',
        qty: Number(record.qty || 0),
        unit: record.unit || '',
        time: !createdAt || Number.isNaN(createdDate.getTime()) ? '-' : createdDate.toLocaleString(),
        by: record.performedBy || 'Admin'
      });
    });
    stockMovements.sort((a, b) => {
      const dateA = new Date(a.createdAt || a.time || '').getTime() || 0;
      const dateB = new Date(b.createdAt || b.time || '').getTime() || 0;
      return dateB - dateA;
    });
    stockMovementsHydrated = true;
    console.log(`[app] Loaded ${stockMovements.length} stock movements from PocketBase`);
    renderInventoryMovements();
    renderInventorySelection();
  } catch (err) {
    console.error('[app] Failed to load stock movements:', err);
    if (critical) throw err;
  } finally {
    stockMovementsLoading = false;
  }
}

function rebuildTransactionIndex() {
  transactionIndex.rebuild(transactionsList, ['method', 'status']);
}

function parseAppDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed || trimmed === '-') return null;

  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return new Date(Number(year), Number(month) - 1, Number(day));
  }

  const pocketBaseDateTime = trimmed.match(/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/)
    ? trimmed.replace(' ', 'T')
    : trimmed;
  const date = new Date(pocketBaseDateTime);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getLocalDayRange(date = new Date()) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 1);
  end.setMilliseconds(end.getMilliseconds() - 1);
  return { start, end };
}

function getPreviousLocalDayRange(date = new Date()) {
  const { start } = getLocalDayRange(date);
  const previousEnd = new Date(start);
  previousEnd.setMilliseconds(previousEnd.getMilliseconds() - 1);
  return getLocalDayRange(previousEnd);
}

function isDateInRange(date, start, end) {
  return date && start && end && date >= start && date <= end;
}

function parseTransactionItems(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[app] Transaction items could not be parsed:', err);
    return [];
  }
}

function getTransactionDate(transaction, fallbackToNow = false) {
  const candidates = [
    transaction?.occurredAt,
    transaction?.createdAt,
    transaction?.created,
    transaction?.date,
    transaction?.updatedAt,
    transaction?.updated,
  ];

  for (const value of candidates) {
    const date = parseAppDate(value);
    if (date) return date;
  }

  return fallbackToNow && transaction ? new Date() : null;
}

function getTransactionDateTimeText(transaction) {
  const date = getTransactionDate(transaction, true);
  return date ? date.toLocaleString() : '-';
}

function isSameLocalDate(left, right) {
  return !!left && !!right && getDateKey(left) === getDateKey(right);
}

function getInvoiceNo(transaction) {
  const transactionNo = String(transaction?.id || '');
  return transactionNo ? `INV-${transactionNo.replace('TRX-', '')}` : '-';
}

function formatPeso(value) {
  return formatCurrency(value);
}

function getCurrencySymbol() {
  return currentCurrencySymbol || '\u20b1';
}

function getConfiguredItemsPerPage(fallback = 10) {
  const value = Number(configuredItemsPerPage);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function formatCurrency(value, options = {}) {
  const maximumFractionDigits = options.maximumFractionDigits ?? 2;
  const minimumFractionDigits = options.minimumFractionDigits ?? Math.min(2, maximumFractionDigits);
  return `${getCurrencySymbol()} ${Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits,
    maximumFractionDigits,
  })}`;
}

function formatCurrencyCompact(value) {
  const amount = Number(value || 0);
  if (amount >= 1000) {
    return `${getCurrencySymbol()} ${(amount / 1000).toFixed(1)}K`;
  }
  return formatCurrency(amount);
}

function normalizeExpenseRecord(record = {}) {
  const date = parseAppDate(record.date || record.createdAt) || new Date();
  return {
    id: String(record.id || `EXP-${Date.now()}-${Math.floor(Math.random() * 1000)}`),
    date: formatDateInputValue(date),
    category: String(record.category || 'Miscellaneous').trim() || 'Miscellaneous',
    description: String(record.description || '').trim(),
    paymentMethod: String(record.paymentMethod || 'Cash').trim() || 'Cash',
    reference: String(record.reference || '').trim(),
    ...(record.stockMovementId ? { stockMovementId: String(record.stockMovementId) } : {}),
    notes: String(record.notes || '').trim(),
    amount: Number(record.amount || 0),
    status: String(record.status || 'Paid').trim() || 'Paid',
    voidedAt: String(record.voidedAt || ''),
    voidedBy: String(record.voidedBy || ''),
    voidReason: String(record.voidReason || ''),
    priorStatus: String(record.priorStatus || ''),
    createdBy: String(record.createdBy || currentUser.fullname || currentUser.username || currentUser.email || 'System').trim(),
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: record.updatedAt || record.createdAt || new Date().toISOString(),
  };
}

function readExpensesStore() {
  const records = readBusinessDataset(BUSINESS_DATASET_KEYS.EXPENSES, []);
  return Array.isArray(records) ? records : [];
}

function saveExpensesToStorage() {
  return persistBusinessDataset(BUSINESS_DATASET_KEYS.EXPENSES, expensesList);
}

function loadExpensesFromStorage() {
  expensesList = readExpensesStore()
    .map(normalizeExpenseRecord)
    .sort((left, right) => (parseAppDate(right.date)?.getTime() || 0) - (parseAppDate(left.date)?.getTime() || 0));
  renderExpensesFilterOptions();
}

function getExpenseCategories() {
  return [...currentExpenseCategories].sort((left, right) => left.localeCompare(right));
}

function renderExpensesFilterOptions() {
  const filterSelect = document.getElementById('expenses-category-filter');
  const datalist = document.getElementById('expense-category-options');
  const currentFilter = filterSelect ? filterSelect.value : '';

  const categories = getExpenseCategories();

  if (filterSelect) {
    const filterCategories = [...new Set([...categories, ...expensesList.map(expense => expense.category).filter(Boolean)])]
      .sort((left, right) => left.localeCompare(right));
    filterSelect.innerHTML = '<option value="">All Categories</option>' +
      filterCategories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    filterSelect.value = filterCategories.includes(currentFilter) ? currentFilter : '';
    if (typeof filterSelect.updateCustomDropdown === 'function') {
      filterSelect.updateCustomDropdown();
    }
  }

  if (datalist) {
    datalist.innerHTML = categories.map(category => `<option value="${escapeHtml(category)}"></option>`).join('');
  }
}

function populateExpensePaymentOptions(selectedMethod = null) {
  const select = document.getElementById('expense-modal-payment');
  if (!select) return;

  const currentValue = selectedMethod ?? select.value;
  const availableMethods = normalizePaymentMethods(window.paymentMethods);
  if (selectedMethod && !availableMethods.includes(selectedMethod)) availableMethods.push(selectedMethod);
  select.innerHTML = availableMethods
    .map(method => `<option value="${escapeHtml(method)}">${escapeHtml(method)}</option>`)
    .join('');
  if (availableMethods.includes(currentValue)) {
    select.value = currentValue;
  } else {
    select.value = availableMethods.find(isCashPaymentMethod) || availableMethods[0];
  }
}

function getFilteredExpenses() {
  const searchInput = document.getElementById('expenses-search');
  const categoryFilter = document.getElementById('expenses-category-filter');
  const startDateInput = document.getElementById('expenses-start-date');
  const endDateInput = document.getElementById('expenses-end-date');

  const query = (searchInput?.value || '').trim().toLowerCase();
  const selectedCategory = categoryFilter?.value || '';
  const startDate = startDateInput?.value ? parseAppDate(startDateInput.value) : null;
  const endDate = endDateInput?.value ? parseAppDate(endDateInput.value) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);

  return expensesList.filter(expense => {
    if (String(expense.status || '').toLowerCase() === 'voided') return false;
    const expenseDate = parseAppDate(expense.date);
    const matchesQuery = !query || [
      expense.category,
      expense.description,
      expense.paymentMethod,
      expense.reference,
      expense.notes,
      expense.createdBy,
      expense.status,
    ].some(value => String(value || '').toLowerCase().includes(query));
    const matchesCategory = !selectedCategory || expense.category === selectedCategory;
    const matchesStart = !startDate || (expenseDate && expenseDate >= startDate);
    const matchesEnd = !endDate || (expenseDate && expenseDate <= endDate);
    return matchesQuery && matchesCategory && matchesStart && matchesEnd;
  }).sort((left, right) => (parseAppDate(right.date)?.getTime() || 0) - (parseAppDate(left.date)?.getTime() || 0));
}

function getExpensesFilterDescription() {
  const query = String(document.getElementById('expenses-search')?.value || '').trim();
  const category = String(document.getElementById('expenses-category-filter')?.value || '').trim();
  const startDate = String(document.getElementById('expenses-start-date')?.value || '').trim();
  const endDate = String(document.getElementById('expenses-end-date')?.value || '').trim();
  const parts = [];

  if (query) parts.push(`Search: ${query}`);
  parts.push(`Category: ${category || 'All Categories'}`);
  if (startDate || endDate) {
    parts.push(`Date: ${startDate || 'Beginning'} to ${endDate || 'Present'}`);
  } else {
    parts.push('Date: All Dates');
  }

  return parts.join(' | ');
}

function exportExpensesExcel() {
  const records = getFilteredExpenses();
  const totalAmount = records.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const dataStartRow = 6;
  const dataEndRow = records.length + 5;
  const worksheetRows = [
    excelRow([['Expenses Export', 'Title']]),
    excelRow([[`Generated: ${new Date().toLocaleString()}`, 'Subtitle']]),
    excelRow([
      [`Filtered Records: ${records.length}`, 'Blue'],
      ['', 'Text'],
      ['Total Expenses', 'Blue'],
      [totalAmount, 'Currency', 'Number', records.length ? `=SUM(R${dataStartRow}C8:R${dataEndRow}C8)` : ''],
    ]),
    excelRow([[getExpensesFilterDescription(), 'Subtitle']]),
    excelRow([
      ['Date', 'Header'],
      ['Category', 'Header'],
      ['Description', 'Header'],
      ['Notes', 'Header'],
      ['Payment Method', 'Header'],
      ['Reference No.', 'Header'],
      ['Status', 'Header'],
      ['Amount', 'Header'],
      ['Created By', 'Header'],
    ]),
    ...records.map(expense => excelRow([
      [expense.date || '', 'Text'],
      [expense.category || '', 'Text'],
      [expense.description || '', 'Text'],
      [expense.notes || '', 'Text'],
      [expense.paymentMethod || '', 'Text'],
      [expense.reference || '', 'Text'],
      [expense.status || 'Paid', 'Text'],
      [Number(expense.amount || 0), 'Currency', 'Number'],
      [expense.createdBy || '', 'Text'],
    ])),
    excelRow([
      ['Total', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      [totalAmount, 'Currency', 'Number', records.length ? `=SUM(R${dataStartRow}C8:R${dataEndRow}C8)` : ''],
      ['', 'Total'],
    ]),
  ];

  const xml = buildExcelWorkbookXml([{
    name: 'Expenses',
    columns: [110, 145, 220, 200, 135, 135, 95, 120, 140],
    rows: worksheetRows,
  }]);
  downloadTextFile(
    `expenses-${new Date().toISOString().slice(0, 10)}.xls`,
    `\ufeff${xml}`,
    'application/vnd.ms-excel;charset=utf-8',
  );
  showNotice(`Exported ${records.length} expense record${records.length === 1 ? '' : 's'} to Excel.`, 'success');
}

function printExpensesList() {
  const records = getFilteredExpenses();
  const totalAmount = records.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const rows = records.length
    ? records.map(expense => `
        <tr>
          <td>${xmlEscape(expense.date || '-')}</td>
          <td>${xmlEscape(expense.category || '-')}</td>
          <td>
            <strong>${xmlEscape(expense.description || '-')}</strong>
            ${expense.notes ? `<div class="notes">${xmlEscape(expense.notes)}</div>` : ''}
          </td>
          <td>${xmlEscape(expense.paymentMethod || '-')}</td>
          <td>${xmlEscape(expense.reference || '-')}</td>
          <td>${xmlEscape(expense.status || 'Paid')}</td>
          <td class="num">${xmlEscape(formatCurrency(expense.amount || 0))}</td>
        </tr>
      `).join('')
    : '<tr><td colspan="7" class="empty">No expenses match the current filters.</td></tr>';

  const html = `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Expenses Report</title>
        <style>
          @page { size: A4 landscape; margin: 10mm; }
          body { font-family: Arial, sans-serif; color: #0f172a; margin: 0; }
          h1 { font-size: 20px; margin: 0 0 4px; }
          .company { color: #475569; font-size: 12px; font-weight: 700; margin-bottom: 14px; }
          .meta { color: #64748b; font-size: 11px; margin-bottom: 4px; }
          .summary { display: flex; gap: 24px; margin: 14px 0; padding: 10px 12px; background: #f8fafc; border: 1px solid #e2e8f0; }
          .summary strong { margin-left: 5px; }
          table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
          th, td { border: 1px solid #cbd5e1; padding: 7px; text-align: left; vertical-align: top; }
          th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; }
          .num { text-align: right; white-space: nowrap; }
          .notes { color: #64748b; font-size: 9.5px; margin-top: 3px; }
          .empty { color: #64748b; padding: 24px; text-align: center; }
          tfoot td { font-weight: 700; background: #fff7ed; }
        </style>
      </head>
      <body>
        <h1>Expenses Report</h1>
        <div class="company">PRIMEAH RANGE CONSTRUCTION SUPPLY</div>
        <div class="meta">Generated: ${xmlEscape(new Date().toLocaleString())}</div>
        <div class="meta">${xmlEscape(getExpensesFilterDescription())}</div>
        <div class="summary">
          <span>Records:<strong>${xmlEscape(records.length)}</strong></span>
          <span>Total Expenses:<strong>${xmlEscape(formatCurrency(totalAmount))}</strong></span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Category</th>
              <th>Description</th>
              <th>Payment Method</th>
              <th>Reference No.</th>
              <th>Status</th>
              <th class="num">Amount</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
          <tfoot>
            <tr>
              <td colspan="6">Total Expenses</td>
              <td class="num">${xmlEscape(formatCurrency(totalAmount))}</td>
            </tr>
          </tfoot>
        </table>
      </body>
    </html>`;

  openHtmlPrintPreview('Expenses Report', html, 'Unable to open the Expenses print preview.');
}

function updateExpensesStats(filteredList = null) {
  const todayTotalEl = document.getElementById('expenses-today-total');
  const monthTotalEl = document.getElementById('expenses-month-total');
  const entryCountEl = document.getElementById('expenses-entry-count');
  const categoryCountEl = document.getElementById('expenses-category-count');

  const now = new Date();
  const todayKey = getDateKey(now);
  const monthKey = getMonthKey(now);

  let todayTotal = 0;
  let monthTotal = 0;

  const listToUse = filteredList || getFilteredExpenses();

  listToUse.forEach(expense => {
    const date = parseAppDate(expense.date);
    if (!date) return;
    const amount = Number(expense.amount || 0);
    if (getDateKey(date) === todayKey) todayTotal += amount;
    if (getMonthKey(date) === monthKey) monthTotal += amount;
  });

  const uniqueCategories = new Set(listToUse.map(e => String(e.category || '').trim()).filter(Boolean));

  if (todayTotalEl) todayTotalEl.textContent = formatCurrency(todayTotal);
  if (monthTotalEl) monthTotalEl.textContent = formatCurrency(monthTotal);
  if (entryCountEl) entryCountEl.textContent = listToUse.length;
  if (categoryCountEl) {
    categoryCountEl.textContent = `${uniqueCategories.size} ${uniqueCategories.size === 1 ? 'category' : 'categories'}`;
  }
  updateVoidedExpensesBadge();
}

function renderExpensesTable() {
  const listBody = document.getElementById('expenses-list-body');
  if (!listBody) return;

  expensesPageSize = getConfiguredItemsPerPage(expensesPageSize);

  renderExpensesFilterOptions();
  const filtered = getFilteredExpenses();
  updateExpensesStats(filtered);
  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / expensesPageSize) || 1;

  if (expensesCurrentPage > totalPages) {
    expensesCurrentPage = totalPages;
  }

  const startIndex = (expensesCurrentPage - 1) * expensesPageSize;
  const endIndex = Math.min(startIndex + expensesPageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  listBody.innerHTML = '';

  if (paginated.length === 0) {
    listBody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; color: #94a3b8; padding: 36px;">
          No expenses found matching the current filters
        </td>
      </tr>
    `;
    const emptyEntriesInfo = document.getElementById('expenses-entries-info');
    if (emptyEntriesInfo) emptyEntriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderExpensesPagination(1, 1);
    return;
  }

  paginated.forEach(expense => {
    const row = document.createElement('tr');
    const notesText = expense.notes ? `<div class="expense-muted">${escapeHtml(expense.notes)}</div>` : '';
    const status = String(expense.status || 'Paid').trim() || 'Paid';
    const normalizedStatus = status.toLowerCase();
    const statusClass = normalizedStatus === 'paid'
      ? 'inv-status inv-status--in'
      : normalizedStatus === 'voided'
        ? 'inv-status inv-status--out'
        : 'inv-status inv-status--low';

    row.innerHTML = `
      <td>${escapeHtml(expense.date)}</td>
      <td><span class="expense-category-badge">${escapeHtml(expense.category)}</span></td>
      <td>
        <div class="product-detail">
          <span class="product-detail-name">${escapeHtml(expense.description || '-')}</span>
          ${notesText}
        </div>
      </td>
      <td>${escapeHtml(expense.paymentMethod || '-')}</td>
      <td>${escapeHtml(expense.reference || '-')}</td>
      <td class="expense-status-cell"><span class="${statusClass}">${escapeHtml(status)}</span></td>
      <td class="expense-amount">${formatCurrency(expense.amount)}</td>
      <td class="expense-actions-cell">
        <div class="product-actions-cell">
          <button class="product-action-btn product-action-btn--edit" data-id="${escapeHtml(expense.id)}" aria-label="Edit expense" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button class="product-action-btn product-action-btn--delete" data-id="${escapeHtml(expense.id)}" aria-label="Delete expense" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>
      </td>
    `;
    listBody.appendChild(row);
  });

  listBody.querySelectorAll('.product-action-btn--edit').forEach(btn => {
    btn.addEventListener('click', () => openExpenseModal(btn.dataset.id));
  });

  listBody.querySelectorAll('.product-action-btn--delete').forEach(btn => {
    btn.addEventListener('click', () => deleteExpense(btn.dataset.id));
  });

  const entriesInfo = document.getElementById('expenses-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderExpensesPagination(expensesCurrentPage, totalPages);
}

function renderExpensesPagination(currentPage, totalPages) {
  const container = document.getElementById('expenses-pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  prevBtn.disabled = currentPage === 1;
  prevBtn.addEventListener('click', () => {
    if (expensesCurrentPage > 1) {
      expensesCurrentPage -= 1;
      renderExpensesTable();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i += 1) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    pageBtn.textContent = String(i);
    pageBtn.addEventListener('click', () => {
      expensesCurrentPage = i;
      renderExpensesTable();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.addEventListener('click', () => {
    if (expensesCurrentPage < totalPages) {
      expensesCurrentPage += 1;
      renderExpensesTable();
    }
  });
  container.appendChild(nextBtn);
}

function getExpensePaidCashAmount(expense) {
  if (!expense || String(expense.status || 'Paid').trim().toLowerCase() !== 'paid'
    || !isCashPaymentMethod(expense.paymentMethod || 'Cash')) return 0;
  return roundMoney(Math.max(0, Number(expense.amount || 0)));
}

function planExpenseCashAdjustment(previousExpense, nextExpense) {
  const allEvents = cashDrawerEventRecords || [];
  const uniqueLegacyDescription = previousExpense
    && expensesList.filter(record => record.description === previousExpense.description).length === 1;
  const linkedEvents = previousExpense ? allEvents.filter(event => String(event.expenseId || '') === String(previousExpense.id)
    || (!event.expenseId && uniqueLegacyDescription && event.reason === `Expense: ${previousExpense.description || previousExpense.category}`
      && Math.abs(new Date(event.timestamp).getTime() - new Date(previousExpense.createdAt).getTime()) < 60000)) : [];
  const recordedCash = roundMoney(linkedEvents.reduce((sum, event) => sum
    + (event.type === 'Pay Out' ? 1 : -1) * Number(event.amount || 0), 0));
  // Older versions skipped the "Cash Payment" label entirely. On an explicit
  // edit, use its audit entries so a missed payout is posted once, and a void
  // never refunds money that was not taken from the drawer.
  const previousCash = previousExpense && isCashPaymentMethod(previousExpense.paymentMethod)
    && String(previousExpense.paymentMethod).trim().toLowerCase() !== 'cash'
    ? Math.max(0, recordedCash) : getExpensePaidCashAmount(previousExpense);
  const change = roundMoney(getExpensePaidCashAmount(nextExpense) - previousCash);
  if (!change) return null;
  const activeShift = activeCashierShift || (typeof soloPos.getActiveShift === 'function' ? soloPos.getActiveShift() : null);
  const expense = nextExpense || previousExpense;
  if (activeShift && activeShift.status === 'Open') {
    if (typeof soloPos.planDrawerFloatEvent !== 'function') throw new Error('The cash drawer is unavailable.');
    return soloPos.planDrawerFloatEvent(
      change > 0 ? 'Pay Out' : 'Pay In', Math.abs(change),
      `Expense ${previousExpense ? 'adjustment' : 'payment'}: ${expense.description || expense.category}`,
      currentUser?.fullname || currentUser?.username || 'Admin',
      `Ref: ${expense.reference || expense.id} (${expense.category})`,
      { source: 'Expense', expenseId: expense.id },
    );
  }
  if (!previousExpense) return null;
  if (!(recordedCash > 0)) return null;
  if (change > 0) throw new Error('Open a cashier shift before paying additional cash for this expense.');
  if (String(currentUser?.role || '').toLowerCase() !== 'admin') throw new Error('An Admin must sign in to adjust a recorded expense payout.');
  const byShift = new Map();
  linkedEvents.forEach(event => byShift.set(String(event.shiftId || ''),
    (byShift.get(String(event.shiftId || '')) || 0) + (event.type === 'Pay Out' ? 1 : -1) * Number(event.amount || 0)));
  const shifts = cloneJsonValue(cashShiftRecords, []);
  const reversals = [];
  let remaining = roundMoney(Math.min(-change, recordedCash));
  for (const [shiftId, available] of byShift) {
    if (available <= 0 || remaining <= 0) continue;
    const shift = shifts.find(record => String(record.id) === shiftId);
    if (!shift) throw new Error('The original expense shift is missing. The expense was not changed.');
    const amount = roundMoney(Math.min(remaining, available));
    const event = {
      id: `FLT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, shiftId, type: 'Pay In', amount,
      reason: `Expense adjustment: ${expense.description || expense.category}`,
      authorizedBy: currentUser?.fullname || currentUser?.username || 'Admin',
      timestamp: new Date().toISOString(), notes: `Reversal for expense ${expense.id}`,
      source: 'Expense', expenseId: expense.id,
    };
    reversals.push(event);
    shift.payInTotal = roundMoney(Number(shift.payInTotal || 0) + amount);
    shift.expectedCash = roundMoney(Number(shift.startingFloat || 0) + Number(shift.cashSalesTotal || 0)
      + Number(shift.payInTotal || 0) - Number(shift.payOutTotal || 0));
    remaining = roundMoney(remaining - amount);
  }
  const events = [...reversals, ...cloneJsonValue(allEvents, [])];
  return { event: reversals[0], events, shifts, nextActiveShift: activeCashierShift,
    datasets: [[BUSINESS_DATASET_KEYS.DRAWER_EVENTS, events], [BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts]] };
}

function openExpenseModal(editId = null) {
  const modal = document.getElementById('expense-modal');
  const title = document.getElementById('expense-modal-title');
  const form = document.getElementById('expense-form');
  const editIdInput = document.getElementById('expense-edit-id');
  const dateInput = document.getElementById('expense-modal-date');
  const amountInput = document.getElementById('expense-modal-amount');
  const categoryInput = document.getElementById('expense-modal-category');
  const descriptionInput = document.getElementById('expense-modal-description');
  const referenceInput = document.getElementById('expense-modal-reference');
  const notesInput = document.getElementById('expense-modal-notes');
  const statusSelect = document.getElementById('expense-modal-status');

  if (!modal || !form) return;

  form.reset();
  renderExpensesFilterOptions();

  const paymentSelect = document.getElementById('expense-modal-payment');
  if (paymentSelect) paymentSelect.disabled = false;
  if (editId) {
    const expense = expensesList.find(item => String(item.id) === String(editId));
    if (!expense) return;

    if (title) title.textContent = 'Edit Expense';
    if (editIdInput) editIdInput.value = expense.id;
    if (dateInput) dateInput.value = expense.date;
    if (amountInput) amountInput.value = Number(expense.amount || 0).toFixed(2);
    if (categoryInput) categoryInput.value = expense.category;
    populateExpensePaymentOptions(expense.paymentMethod || 'Cash');
    if (paymentSelect) paymentSelect.disabled = Boolean(expense.stockMovementId);
    if (descriptionInput) descriptionInput.value = expense.description || '';
    if (referenceInput) referenceInput.value = expense.reference || '';
    if (notesInput) notesInput.value = expense.notes || '';
    if (statusSelect) statusSelect.value = expense.status || 'Paid';
  } else {
    if (title) title.textContent = 'Add Expense';
    if (editIdInput) editIdInput.value = '';
    if (dateInput) dateInput.value = formatDateInputValue(new Date());
    populateExpensePaymentOptions('');
    if (statusSelect) statusSelect.value = 'Paid';
  }

  modal.classList.remove('hidden');
}

function closeExpenseModal() {
  const modal = document.getElementById('expense-modal');
  if (modal) modal.classList.add('hidden');
}

async function deleteExpense(id) {
  const expense = expensesList.find(item => String(item.id) === String(id));
  if (!expense) return;
  if (!confirm(`Void the expense "${expense.description}"? It will remain in the audit history but no longer count in totals.`)) return;
  const finishWorkflow = beginDataWorkflow();
  let voided = false;
  try {
    await runSerializedInventoryWorkflow(async () => {
      const nextExpenses = cloneJsonValue(expensesList, []);
      const nextExpense = nextExpenses.find(item => String(item.id) === String(id));
      if (!nextExpense) throw new Error('This expense no longer exists.');
      if (String(nextExpense.status || '').toLowerCase() === 'voided') throw new Error('This expense is already voided.');
      const previousExpense = { ...nextExpense };
      nextExpense.priorStatus = nextExpense.status || 'Paid';
      nextExpense.status = 'Voided';
      nextExpense.voidedAt = new Date().toISOString();
      nextExpense.voidedBy = currentUser?.username || currentUser?.email || 'Admin';
      nextExpense.voidReason = 'Voided from Expenses';
      nextExpense.updatedAt = nextExpense.voidedAt;
      const drawerPlan = planExpenseCashAdjustment(previousExpense, nextExpense);
      await commitBusinessWorkflow({ datasets: [
        [BUSINESS_DATASET_KEYS.EXPENSES, nextExpenses], ...(drawerPlan?.datasets || []),
      ] });
      expensesList = nextExpenses;
      if (drawerPlan) soloPos.applyDrawerFloatPlan(drawerPlan);
      voided = true;
    });
  } catch (error) {
    console.error('[app] Expense void failed:', error);
    showNotice(`The expense was not voided: ${error.message || error}`, 'error');
  } finally {
    finishWorkflow();
  }
  if (voided) {
    updateExpensesStats(); renderExpensesTable(); updateVoidedExpensesBadge();
    showNotice('Expense voided and retained in the audit history.', 'info');
  }
}

let voidedExpensesCurrentPage = 1;
const voidedExpensesPageSize = 10;
let voidedExpensesSearchTerm = '';
let voidedExpensesCategoryFilter = '';

function updateVoidedExpensesBadge() {
  const voidedList = (expensesList || []).filter(e => String(e.status || '').toLowerCase() === 'voided');
  const count = voidedList.length;
  const headerBadge = document.getElementById('voided-expenses-count-badge');
  const modalBadge = document.getElementById('voided-expenses-modal-count-badge');
  if (headerBadge) headerBadge.textContent = count;
  if (modalBadge) modalBadge.textContent = `${count} Voided`;
}

function openVoidedExpensesModal() {
  const modal = document.getElementById('voided-expenses-modal');
  if (!modal) return;
  voidedExpensesCurrentPage = 1;
  const searchInput = document.getElementById('voided-expenses-search-input');
  if (searchInput) searchInput.value = '';
  populateVoidedExpensesCategoryFilter();
  renderVoidedExpensesTable();
  modal.classList.remove('hidden');
}

function closeVoidedExpensesModal() {
  const modal = document.getElementById('voided-expenses-modal');
  if (modal) modal.classList.add('hidden');
}

function populateVoidedExpensesCategoryFilter() {
  const select = document.getElementById('voided-expenses-category-filter');
  if (!select) return;
  const currentVal = select.value;
  const categories = Array.from(new Set(
    (expensesList || [])
      .filter(e => String(e.status || '').toLowerCase() === 'voided')
      .map(e => String(e.category || '').trim())
      .filter(Boolean)
  )).sort();
  select.innerHTML = '<option value="">All Categories</option>' +
    categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (categories.includes(currentVal)) {
    select.value = currentVal;
  }
}

function renderVoidedExpensesTable() {
  const tbody = document.getElementById('voided-expenses-table-body');
  if (!tbody) return;

  updateVoidedExpensesBadge();

  const searchInput = document.getElementById('voided-expenses-search-input');
  const categorySelect = document.getElementById('voided-expenses-category-filter');
  voidedExpensesSearchTerm = (searchInput?.value || '').trim().toLowerCase();
  voidedExpensesCategoryFilter = (categorySelect?.value || '').trim();

  const voided = (expensesList || []).filter(e => {
    if (String(e.status || '').toLowerCase() !== 'voided') return false;
    if (voidedExpensesCategoryFilter && e.category !== voidedExpensesCategoryFilter) return false;
    if (voidedExpensesSearchTerm) {
      const q = voidedExpensesSearchTerm;
      const match = [
        e.description,
        e.category,
        e.reference,
        e.notes,
        e.paymentMethod,
        e.voidedBy,
        e.voidReason,
        String(e.amount || '')
      ].some(v => String(v || '').toLowerCase().includes(q));
      if (!match) return false;
    }
    return true;
  });

  voided.sort((a, b) => {
    const timeA = new Date(a.voidedAt || a.updatedAt || a.date || 0).getTime();
    const timeB = new Date(b.voidedAt || b.updatedAt || b.date || 0).getTime();
    return timeB - timeA;
  });

  const totalEntries = voided.length;
  const totalPages = Math.ceil(totalEntries / voidedExpensesPageSize) || 1;
  if (voidedExpensesCurrentPage > totalPages) voidedExpensesCurrentPage = totalPages;

  const startIndex = (voidedExpensesCurrentPage - 1) * voidedExpensesPageSize;
  const endIndex = Math.min(startIndex + voidedExpensesPageSize, totalEntries);
  const paginated = voided.slice(startIndex, endIndex);

  tbody.innerHTML = '';
  if (paginated.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align: center; color: #94a3b8; padding: 36px;">
          No voided expenses found in the audit history.
        </td>
      </tr>
    `;
    const entriesInfo = document.getElementById('voided-expenses-entries-info');
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderVoidedExpensesPagination(1, 1);
    return;
  }

  paginated.forEach((expense, idx) => {
    const row = document.createElement('tr');
    const voidedDateFormatted = expense.voidedAt
      ? new Date(expense.voidedAt).toLocaleString()
      : 'Recorded Void';
    const notesText = expense.notes ? `<div class="expense-muted">${escapeHtml(expense.notes)}</div>` : '';

    row.innerHTML = `
      <td style="color: #64748b; font-weight: 600;">${startIndex + idx + 1}</td>
      <td style="white-space: nowrap;">${escapeHtml(expense.date || '-')}</td>
      <td><span class="expense-category-badge" style="background: #fef2f2; color: #dc2626; border: 1px solid #fecaca;">${escapeHtml(expense.category || '-')}</span></td>
      <td>
        <div class="product-detail">
          <span class="product-detail-name" style="text-decoration: line-through; color: #64748b;">${escapeHtml(expense.description || '-')}</span>
          ${notesText}
        </div>
      </td>
      <td>${escapeHtml(expense.paymentMethod || '-')}</td>
      <td><span style="font-family: monospace; font-size: 11.5px; background: #f1f5f9; padding: 2px 6px; border-radius: 4px;">${escapeHtml(expense.reference || '-')}</span></td>
      <td style="text-align: right; font-weight: 700; color: #dc2626; white-space: nowrap;">
        <span class="inv-status inv-status--danger" style="font-size: 12px;">-${formatCurrency(expense.amount || 0)}</span>
      </td>
      <td style="white-space: nowrap; font-size: 12px; color: #475569;">${escapeHtml(voidedDateFormatted)}</td>
      <td>
        <span class="role-pill role-pill--admin" style="font-size: 11px; padding: 2px 6px;">${escapeHtml(expense.voidedBy || 'Admin')}</span>
      </td>
      <td>
        <span class="inv-status inv-status--danger" style="font-size: 11px;">Voided</span>
        ${expense.voidReason ? `<span style="display: block; font-size: 11px; color: #64748b; margin-top: 2px;">${escapeHtml(expense.voidReason)}</span>` : ''}
      </td>
    `;
    tbody.appendChild(row);
  });

  const entriesInfo = document.getElementById('voided-expenses-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }
  renderVoidedExpensesPagination(voidedExpensesCurrentPage, totalPages);
}

function renderVoidedExpensesPagination(currentPage, totalPages) {
  const container = document.getElementById('voided-expenses-pagination');
  if (!container) return;
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  prevBtn.disabled = currentPage === 1;
  prevBtn.addEventListener('click', () => {
    if (voidedExpensesCurrentPage > 1) {
      voidedExpensesCurrentPage -= 1;
      renderVoidedExpensesTable();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i += 1) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    pageBtn.textContent = String(i);
    pageBtn.addEventListener('click', () => {
      voidedExpensesCurrentPage = i;
      renderVoidedExpensesTable();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.addEventListener('click', () => {
    if (voidedExpensesCurrentPage < totalPages) {
      voidedExpensesCurrentPage += 1;
      renderVoidedExpensesTable();
    }
  });
  container.appendChild(nextBtn);
}

function setupExpensesEvents() {
  const form = document.getElementById('expense-form');
  const addBtn = document.getElementById('expense-add-btn');
  const modal = document.getElementById('expense-modal');
  const closeBtn = document.getElementById('expense-modal-close');
  const cancelBtn = document.getElementById('expense-modal-cancel');
  const searchInput = document.getElementById('expenses-search');
  const categoryFilter = document.getElementById('expenses-category-filter');
  const startDateInput = document.getElementById('expenses-start-date');
  const endDateInput = document.getElementById('expenses-end-date');
  const refreshBtn = document.getElementById('expenses-refresh-btn');
  const exportBtn = document.getElementById('expenses-export-btn');
  const printBtn = document.getElementById('expenses-print-btn');
  const voidHistoryBtn = document.getElementById('expenses-void-history-btn');
  const voidModalClose = document.getElementById('voided-expenses-modal-close');
  const voidModalDismiss = document.getElementById('voided-expenses-modal-dismiss');
  const voidModal = document.getElementById('voided-expenses-modal');
  const voidSearchInput = document.getElementById('voided-expenses-search-input');
  const voidCategoryFilter = document.getElementById('voided-expenses-category-filter');
  const voidRefreshBtn = document.getElementById('voided-expenses-refresh-btn');
  let expenseSaveInProgress = false;

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  if (startDateInput && !startDateInput.value) startDateInput.value = formatDateInputValue(monthStart);
  if (endDateInput && !endDateInput.value) endDateInput.value = formatDateInputValue(now);

  if (addBtn) {
    addBtn.addEventListener('click', () => openExpenseModal());
  }

  if (closeBtn) closeBtn.addEventListener('click', closeExpenseModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeExpenseModal);
  if (modal) {
    modal.addEventListener('click', (event) => {
      // Keep expense drafts open until the user explicitly closes the form.
    });
  }

  if (voidHistoryBtn) {
    voidHistoryBtn.addEventListener('click', () => openVoidedExpensesModal());
  }
  if (voidModalClose) voidModalClose.addEventListener('click', closeVoidedExpensesModal);
  if (voidModalDismiss) voidModalDismiss.addEventListener('click', closeVoidedExpensesModal);
  if (voidModal) {
    voidModal.addEventListener('click', (event) => {
      if (event.target === voidModal) closeVoidedExpensesModal();
    });
  }
  if (voidSearchInput) {
    voidSearchInput.addEventListener('input', () => {
      voidedExpensesCurrentPage = 1;
      renderVoidedExpensesTable();
    });
  }
  if (voidCategoryFilter) {
    voidCategoryFilter.addEventListener('change', () => {
      voidedExpensesCurrentPage = 1;
      renderVoidedExpensesTable();
    });
  }
  if (voidRefreshBtn) {
    voidRefreshBtn.addEventListener('click', () => {
      if (voidSearchInput) voidSearchInput.value = '';
      if (voidCategoryFilter) voidCategoryFilter.value = '';
      voidedExpensesCurrentPage = 1;
      renderVoidedExpensesTable();
      showNotice('Voided expenses refreshed.', 'success');
    });
  }

  [searchInput, categoryFilter, startDateInput, endDateInput].forEach(input => {
    if (!input) return;
    const eventName = input.tagName === 'SELECT' || input.type === 'date' ? 'change' : 'input';
    input.addEventListener(eventName, () => {
      expensesCurrentPage = 1;
      renderExpensesTable();
    });
  });

  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      if (categoryFilter) categoryFilter.value = '';
      if (startDateInput) startDateInput.value = formatDateInputValue(monthStart);
      if (endDateInput) endDateInput.value = formatDateInputValue(now);
      expensesCurrentPage = 1;
      updateExpensesStats();
      renderExpensesTable();
      showNotice('Expenses view refreshed.', 'success');
    });
  }

  if (exportBtn) exportBtn.addEventListener('click', exportExpensesExcel);
  if (printBtn) printBtn.addEventListener('click', printExpensesList);

  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (expenseSaveInProgress) {
        showNotice('This expense is already being saved. Please wait.', 'info');
        return;
      }

      const editId = document.getElementById('expense-edit-id')?.value || '';
      const date = document.getElementById('expense-modal-date')?.value || '';
      const amount = parseFloat(document.getElementById('expense-modal-amount')?.value || '0');
      const category = document.getElementById('expense-modal-category')?.value.trim() || '';
      const paymentMethod = document.getElementById('expense-modal-payment')?.value || 'Cash';
      const description = document.getElementById('expense-modal-description')?.value.trim() || '';
      const reference = document.getElementById('expense-modal-reference')?.value.trim() || '';
      const notes = document.getElementById('expense-modal-notes')?.value.trim() || '';
      const status = document.getElementById('expense-modal-status')?.value || 'Paid';

      if (!date || !category || !description || !Number.isFinite(amount) || amount <= 0) {
        showNotice('Please complete date, category, description, and a valid amount.', 'error');
        return;
      }

      const expenseDate = parseAppDate(date);
      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      if (expenseDate && expenseDate.getTime() > endOfToday.getTime()) {
        showNotice('Expense date cannot be in the future.', 'error');
        document.getElementById('expense-modal-date')?.focus();
        return;
      }

      if (!currentExpenseCategories.some(item => normalizeLookup(item) === normalizeLookup(category))) {
        try {
          await saveExpenseCategories([...currentExpenseCategories, category]);
        } catch (error) {
          console.error('[app] Save expense category failed:', error);
          showNotice(
            error.message || 'The new expense category could not be saved. Try again after reconnecting to PocketBase.',
            'error',
          );
          return;
        }
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      expenseSaveInProgress = true;
      if (submitBtn) submitBtn.disabled = true;
      const finishWorkflow = beginDataWorkflow();
      let saved = false;
      try {
        await runSerializedInventoryWorkflow(async () => {
          const nextExpenses = cloneJsonValue(expensesList, []);
          const previousExpense = editId ? expensesList.find(item => String(item.id) === String(editId)) : null;
          if (editId && !previousExpense) throw new Error('This expense no longer exists.');
          if (String(previousExpense?.status || '').toLowerCase() === 'voided') throw new Error('A voided expense cannot be edited.');
          const nextExpense = normalizeExpenseRecord({
            ...(previousExpense || {}),
            id: previousExpense?.id || `EXP-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            date, amount, category, paymentMethod, description, reference, notes, status,
            ...(previousExpense?.stockMovementId ? { paymentMethod: previousExpense.paymentMethod } : {}),
            createdAt: previousExpense?.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          if (editId) {
            nextExpenses[nextExpenses.findIndex(item => String(item.id) === String(editId))] = nextExpense;
          } else nextExpenses.push(nextExpense);
          nextExpenses.sort((left, right) => (parseAppDate(right.date)?.getTime() || 0) - (parseAppDate(left.date)?.getTime() || 0));
          const drawerPlan = planExpenseCashAdjustment(previousExpense, nextExpense);
          await commitBusinessWorkflow({ datasets: [
            [BUSINESS_DATASET_KEYS.EXPENSES, nextExpenses], ...(drawerPlan?.datasets || []),
          ] });
          expensesList = nextExpenses;
          if (drawerPlan) soloPos.applyDrawerFloatPlan(drawerPlan);
          saved = true;
        });
      } catch (error) {
        console.error('[app] Expense save failed:', error);
        showNotice(`The expense was not saved: ${error.message || error}`, 'error');
      } finally {
        expenseSaveInProgress = false;
        if (submitBtn) submitBtn.disabled = false;
        finishWorkflow();
      }
      if (saved) {
        updateExpensesStats();
        renderExpensesTable();
        closeExpenseModal();
        showNotice(editId ? 'Expense updated successfully.' : 'Expense added successfully.', 'success');
      }
    });
  }
}

function updateTransactionsSummary() {
  const todayCountEl = document.getElementById('trx-today-count');
  const todaySalesEl = document.getElementById('trx-today-sales');
  const updatedEl = document.getElementById('trx-last-updated');

  const todayRange = getLocalDayRange();
  const yesterdayRange = getPreviousLocalDayRange();
  let todayCount = 0;
  let todaySales = 0;
  let yesterdayCount = 0;
  let yesterdaySales = 0;

  transactionsList.forEach(transaction => {
    if (typeof isCompletedReportTransaction === 'function' && !isCompletedReportTransaction(transaction)) {
      return;
    }
    const transactionDate = getTransactionDate(transaction, true);
    if (isDateInRange(transactionDate, todayRange.start, todayRange.end)) {
      todayCount += 1;
      todaySales = roundMoney(todaySales + Number(transaction.total || 0));
    } else if (isDateInRange(transactionDate, yesterdayRange.start, yesterdayRange.end)) {
      yesterdayCount += 1;
      yesterdaySales = roundMoney(yesterdaySales + Number(transaction.total || 0));
    }
  });

  if (todayCountEl) todayCountEl.textContent = todayCount.toString();
  if (todaySalesEl) todaySalesEl.textContent = formatPeso(todaySales);
  if (updatedEl) updatedEl.textContent = `Last Updated: ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  const salesDiff = yesterdaySales > 0 ? ((todaySales - yesterdaySales) / yesterdaySales) * 100 : (todaySales > 0 ? 100 : 0);
  const countDiff = yesterdayCount > 0 ? ((todayCount - yesterdayCount) / yesterdayCount) * 100 : (todayCount > 0 ? 100 : 0);

  const countTrendEl = document.querySelector('#trx-today-count ~ .inv-stat-sub') || document.getElementById('trx-today-count-trend');
  if (countTrendEl) {
    const isUp = countDiff >= 0;
    countTrendEl.style.color = isUp ? '#16a34a' : '#dc2626';
    countTrendEl.innerHTML = `<svg fill="none" stroke="currentColor" stroke-width="2.2" style="width:12px;height:12px;" viewBox="0 0 24 24"><polyline points="${isUp ? '23 6 13.5 15.5 8.5 10.5 1 18' : '23 18 13.5 8.5 8.5 13.5 1 6'}"></polyline><polyline points="${isUp ? '17 6 23 6 23 12' : '17 18 23 18 23 12'}"></polyline></svg> ${Math.abs(countDiff).toFixed(1)}% vs yesterday`;
  }

  const salesTrendEl = document.querySelector('#trx-today-sales ~ .inv-stat-sub') || document.getElementById('trx-today-sales-trend');
  if (salesTrendEl) {
    const isUp = salesDiff >= 0;
    salesTrendEl.style.color = isUp ? '#16a34a' : '#dc2626';
    salesTrendEl.innerHTML = `<svg fill="none" stroke="currentColor" stroke-width="2.2" style="width:12px;height:12px;" viewBox="0 0 24 24"><polyline points="${isUp ? '23 6 13.5 15.5 8.5 10.5 1 18' : '23 18 13.5 8.5 8.5 13.5 1 6'}"></polyline><polyline points="${isUp ? '17 6 23 6 23 12' : '17 18 23 18 23 12'}"></polyline></svg> ${Math.abs(salesDiff).toFixed(1)}% vs yesterday`;
  }
}

/**
 * Load users from PocketBase
 */
function normalizeUserRole(role) {
  const value = String(role || 'Cashier').trim().toLowerCase();
  return value === 'admin' ? 'Admin' : 'Cashier';
}

function normalizeUserStatus(status) {
  const value = String(status || 'Active').trim().toLowerCase();
  return value === 'inactive' ? 'Inactive' : 'Active';
}

function getUserRecordId(index = 0) {
  return `USR-${String(1001 + index).padStart(4, '0')}`;
}

function getNextUserRecordId() {
  const highestRecord = mockUsers.reduce((max, user, index) => {
    const match = String(user.userId || '').match(/^USR-(\d+)$/i);
    if (match) {
      return Math.max(max, parseInt(match[1], 10));
    }
    return Math.max(max, 1001 + index);
  }, 1000);

  return `USR-${String(highestRecord + 1).padStart(4, '0')}`;
}

function formatLastLogin(value) {
  if (!value) return 'Never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function normalizeUserRecord(user = {}, index = 0) {
  const username = String(user.username || '').trim();
  const id = user.id || user._pbId || username || `local-${Date.now()}-${index}`;
  const role = normalizeUserRole(user.role);
  const status = normalizeUserStatus(user.status);
  return {
    id,
    _pbId: user._pbId || user.id || '',
    userId: user.userId || getUserRecordId(index),
    fullname: user.fullname || username || 'Unnamed User',
    username,
    email: user.email || '',
    role,
    contact: user.contact || user.phone || '',
    status,
    lastLogin: user.lastLogin ? formatLastLogin(user.lastLogin) : 'Never',
    createdAt: user.created || user.createdAt || '',
    updatedAt: user.updated || user.updatedAt || '',
  };
}

function readUserDirectoryCache() {
  return userDirectoryCache.map((user, index) => normalizeUserRecord(user, index));
}

function writeUserDirectoryCache() {
  userDirectoryCache = cloneJsonValue(mockUsers, []);
}

function setUsersSyncStatus(message, type = 'info') {
  const statusEl = document.getElementById('usr-sync-status');
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.dataset.type = type;
}

function ensureCurrentUserInDirectory() {
  if (!currentUser.id && !currentUser.username && !currentUser.email) return;
  const existing = mockUsers.find(user =>
    String(user.id) === String(currentUser.id) ||
    String(user._pbId) === String(currentUser.id) ||
    (currentUser.username && user.username === currentUser.username) ||
    (currentUser.email && user.email === currentUser.email)
  );

  const fallbackRecord = normalizeUserRecord({
    id: currentUser.id || currentUser.username || currentUser.email,
    _pbId: currentUser.id || '',
    userId: existing?.userId || getUserRecordId(mockUsers.length),
    fullname: currentUser.fullname || currentUser.username || currentUser.email,
    username: currentUser.username,
    email: currentUser.email || '',
    role: currentUser.role,
    phone: currentUser.phone || '',
    status: currentUser.status || 'Active',
    lastLogin: currentUser.lastLogin || 'Current session',
  }, mockUsers.length);

  if (existing) {
    Object.assign(existing, { ...fallbackRecord, userId: existing.userId });
  } else {
    mockUsers.unshift(fallbackRecord);
  }
}

function syncUsersDirectoryView(message, type = 'info', resetPage = false) {
  if (resetPage) usersCurrentPage = 1;
  writeUserDirectoryCache();
  updateUsersStats();
  renderUsersTable();
  if (message) setUsersSyncStatus(message, type);
}

async function loadUsersFromDB() {
  try {
    const records = [];
    let page = 1;
    let totalPages = 1;
    do {
      const res = await db.getUsers({ page, perPage: 200, sort: '' });
      records.push(...(res.items || []));
      totalPages = Math.max(1, Number(res.totalPages) || 1);
      page += 1;
    } while (page <= totalPages);
    mockUsers = records.map((u, idx) => normalizeUserRecord(u, idx));
    ensureCurrentUserInDirectory();
    writeUserDirectoryCache();
    localStorage.removeItem('posUserDirectoryCache');
    setUsersSyncStatus(`Showing ${mockUsers.length} saved account ${mockUsers.length === 1 ? 'record' : 'records'} from the database.`, 'success');

    if (currentUser.id) {
      const activeRecord = mockUsers.find(user => String(user.id) === String(currentUser.id));
      if (activeRecord) {
        currentUser = {
          ...currentUser,
          username: activeRecord.username,
          fullname: activeRecord.fullname,
          phone: activeRecord.contact,
          email: activeRecord.email || '',
          role: (activeRecord.role || currentUser.role || '').toLowerCase(),
          status: activeRecord.status,
          lastLogin: activeRecord.lastLogin,
        };
      }
    }
  } catch (err) {
    console.error('[app] Failed to load users:', err);
    if (mockUsers.length === 0) {
      mockUsers = readUserDirectoryCache();
    }
    ensureCurrentUserInDirectory();
    setUsersSyncStatus('Could not refresh from the database. Showing cached/current account records.', 'warning');
  }
}

async function loadLoginHistoryFromDB() {
  try {
    const records = [];
    let page = 1;
    let totalPages = 1;
    do {
      const res = await db.getLoginHistory({ page, perPage: 200, sort: '-timestamp' });
      records.push(...(res.items || []));
      totalPages = Math.max(1, Number(res.totalPages) || 1);
      page += 1;
    } while (page <= totalPages);
    loginHistory = records;
    loginHistoryCurrentPage = 1;
    renderLoginHistoryTable();
  } catch (err) {
    console.error('[app] Failed to load login history:', err);
  }
}

async function refreshUsersDirectory({ preservePage = true } = {}) {
  const previousPage = usersCurrentPage;

  if (dbReady && db.isAuthenticated()) {
    await loadUsersFromDB();
  } else {
    if (mockUsers.length === 0) {
      mockUsers = readUserDirectoryCache();
    }
    ensureCurrentUserInDirectory();
    setUsersSyncStatus('Showing cached/current account records.', 'info');
  }

  usersCurrentPage = preservePage ? previousPage : 1;
  syncUsersDirectoryView('', 'info', false);
}

function updateCurrentUserLocally(updates = {}) {
  currentUser = { ...currentUser, ...updates };
  const activeUser = mockUsers.find(user => String(user.id) === String(currentUser.id));
  if (activeUser) {
    if (updates.fullname !== undefined) activeUser.fullname = updates.fullname;
    if (updates.phone !== undefined) activeUser.contact = updates.phone;
    if (updates.email !== undefined) activeUser.email = updates.email;
    if (updates.status !== undefined) activeUser.status = updates.status;
    if (updates.role !== undefined) activeUser.role = getFormattedRole(updates.role);
  }
}

function getCurrentUserLabel(fallback = 'User') {
  return currentUser.fullname || currentUser.username || currentUser.email || fallback;
}

function renderProfilePage() {
  const displayName = getCurrentUserLabel();
  const username = currentUser.username || '-';
  const email = currentUser.email || '-';
  const role = currentUser.role || 'user';
  const status = currentUser.status || 'Active';
  const lastLogin = currentUser.lastLogin || 'Current session';

  const displayNameEl = document.getElementById('profile-display-name');
  const roleBadge = document.getElementById('profile-role-badge');
  const metaUsername = document.getElementById('profile-meta-username');
  const metaEmail = document.getElementById('profile-meta-email');
  const metaStatus = document.getElementById('profile-meta-status');
  const metaLastLogin = document.getElementById('profile-meta-last-login');
  const fullnameInput = document.getElementById('profile-fullname');
  const phoneInput = document.getElementById('profile-phone');
  const usernameInput = document.getElementById('profile-username');
  const emailInput = document.getElementById('profile-email');

  if (displayNameEl) displayNameEl.textContent = displayName;
  if (roleBadge) {
    roleBadge.textContent = getFormattedRole(role);
    roleBadge.className = `profile-role-badge profile-role-badge--${role}`;
  }
  if (metaUsername) metaUsername.textContent = username;
  if (metaEmail) metaEmail.textContent = email;
  if (metaStatus) metaStatus.textContent = status;
  if (metaLastLogin) metaLastLogin.textContent = lastLogin;
  if (fullnameInput) fullnameInput.value = currentUser.fullname || '';
  if (phoneInput) phoneInput.value = sanitizePhoneNumber(currentUser.phone || '');
  if (usernameInput) usernameInput.value = username;
  if (emailInput) emailInput.value = email;
  const ownerRecoveryButton = document.getElementById('profile-save-owner-recovery-btn');
  if (ownerRecoveryButton) ownerRecoveryButton.closest('[data-role]').hidden = String(role).toLowerCase() !== 'admin';
}

function sanitizePhoneNumber(value = '') {
  return String(value).replace(/\D/g, '').slice(0, 11);
}

function setButtonBusy(button, busyText, isBusy) {
  if (!button) return;
  if (isBusy) {
    button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.textContent = busyText;
    return;
  }
  button.disabled = false;
  if (button.dataset.originalHtml) {
    button.innerHTML = button.dataset.originalHtml;
    delete button.dataset.originalHtml;
  }
}

function setupProfileEvents() {
  for (const [id, kind] of [['profile-save-recovery-btn', 'personal'], ['profile-save-owner-recovery-btn', 'owner']]) {
    const button = document.getElementById(id);
    button?.addEventListener('click', async () => {
      setButtonBusy(button, 'Saving...', true);
      try {
        if (!window.electronAPI?.saveAccountRecoveryCode) throw new Error('Restart the updated desktop app to save a recovery code.');
        const result = await window.electronAPI.saveAccountRecoveryCode({ authToken: db.getAuthToken(), kind });
        if (result?.success) showNotice(`Recovery code saved to ${result.filePath}. Keep it private.`, 'success');
      } catch (error) { showNotice(error.message || 'The recovery code could not be saved.', 'error'); }
      finally { setButtonBusy(button, '', false); }
    });
  }
  const detailsForm = document.getElementById('profile-details-form');
  const passwordForm = document.getElementById('profile-password-form');
  const phoneInput = document.getElementById('profile-phone');

  if (phoneInput) {
    phoneInput.addEventListener('input', () => {
      const sanitized = sanitizePhoneNumber(phoneInput.value);
      if (phoneInput.value !== sanitized) {
        phoneInput.value = sanitized;
      }
    });

    phoneInput.addEventListener('paste', (event) => {
      event.preventDefault();
      const pastedText = event.clipboardData?.getData('text') || '';
      phoneInput.value = sanitizePhoneNumber(pastedText);
    });
  }

  if (detailsForm) {
    detailsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('profile-save-details-btn');
      const fullname = document.getElementById('profile-fullname')?.value.trim() || '';
      const phone = sanitizePhoneNumber(document.getElementById('profile-phone')?.value || '');

      if (!currentUser.id) {
        showNotice('No active profile session found.', 'error');
        return;
      }
      if (!fullname) {
        showNotice('Full name is required.', 'error');
        return;
      }
      if (phone.length !== 11) {
        showNotice('Phone number must contain exactly 11 digits.', 'error');
        return;
      }
      if (!dbReady || !db.isAuthenticated()) {
        showNotice('PocketBase is not connected. Profile details were not changed.', 'error');
        return;
      }

      setButtonBusy(saveBtn, 'Saving...', true);
      try {
        const updated = await db.updateUser(currentUser.id, { fullname, phone });
        updateCurrentUserLocally({
          fullname: updated.fullname || fullname || getCurrentUserLabel(),
          phone: updated.phone || phone,
          status: updated.status || currentUser.status || 'Active',
        });

        const livePhoneInput = document.getElementById('profile-phone');
        if (livePhoneInput) livePhoneInput.value = phone;
        renderProfilePage();
        renderUsersTable();
        showNotice('Profile details saved.', 'success');
      } catch (err) {
        console.error('[app] Profile update failed:', err);
        showNotice(err.message || 'Profile details could not be saved.', 'error');
      } finally {
        setButtonBusy(saveBtn, '', false);
      }
    });
  }

  if (passwordForm) {
    passwordForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const changeBtn = document.getElementById('profile-change-password-btn');
      const currentPassword = document.getElementById('profile-current-password')?.value || '';
      const newPassword = document.getElementById('profile-new-password')?.value || '';
      const confirmPassword = document.getElementById('profile-confirm-password')?.value || '';

      const loginIdentity = currentUser.email || currentUser.username;

      if (!dbReady || !db.isAuthenticated() || !currentUser.id || !loginIdentity) {
        showNotice('Database login is required to change your password.', 'error');
        return;
      }
      if (!currentPassword || !newPassword || !confirmPassword) {
        showNotice('Please fill in all password fields.', 'error');
        return;
      }
      if (newPassword.length < 8) {
        showNotice('New password must be at least 8 characters.', 'error');
        return;
      }
      if (newPassword !== confirmPassword) {
        showNotice('New passwords do not match.', 'error');
        return;
      }
      if (newPassword === currentPassword) {
        showNotice('New password must be different from the current password.', 'error');
        return;
      }

      setButtonBusy(changeBtn, 'Changing...', true);
      try {
        await db.login(loginIdentity, currentPassword);
        await db.changeCurrentUserPassword(currentUser.id, currentPassword, newPassword);
        await db.login(loginIdentity, newPassword);
        db.persistAuthSession({ token: db.getAuthToken(), user: db.getAuthUser() });
        await saveRememberedAuthPreference(
          currentSessionRemembered,
          db.getAuthToken(),
          db.getAuthUser(),
        );
        passwordForm.reset();
        currentUser.lastLogin = new Date().toLocaleString();
        renderProfilePage();
        showNotice('Password changed successfully.', 'success');
      } catch (err) {
        console.error('[app] Password change failed:', err);
        showNotice(err.message || 'Password could not be changed. Check your current password.', 'error');
      } finally {
        setButtonBusy(changeBtn, '', false);
      }
    });
  }
}

function readLocalSetting(key, fallback = null) {
  if (runtimeSettingsCache.has(key)) {
    return cloneJsonValue(runtimeSettingsCache.get(key), fallback);
  }
  try {
    const raw = localStorage.getItem(`setting:${key}`);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeLocalSetting(key, value) {
  runtimeSettingsCache.set(key, cloneJsonValue(value));
}

function setFieldValue(id, value) {
  const field = document.getElementById(id);
  if (field && value !== undefined && value !== null) {
    field.value = value;
  }
}

function setSystemLogoPreview(logoDataUrl = '') {
  const safeLogoDataUrl = isValidSystemLogoDataUrl(logoDataUrl) ? logoDataUrl : '';
  const hiddenInput = document.getElementById('setting-system-logo-data');
  const preview = document.getElementById('setting-system-logo-preview');
  if (hiddenInput) hiddenInput.value = safeLogoDataUrl;
  if (preview) preview.src = safeLogoDataUrl || brandLogoUrl;
}

function applySystemLogo(logoDataUrl = '', { updateCache = true } = {}) {
  const safeLogoDataUrl = isValidSystemLogoDataUrl(logoDataUrl) ? logoDataUrl : '';
  currentSystemLogoUrl = safeLogoDataUrl || brandLogoUrl;
  receiptLogoDataUrlCache = { source: '', promise: null };

  document.querySelectorAll('[data-brand-logo]').forEach((image) => {
    image.src = currentSystemLogoUrl;
  });
  setSystemLogoPreview(safeLogoDataUrl);

  if (!updateCache) return;
  try {
    if (safeLogoDataUrl) {
      localStorage.setItem(SYSTEM_LOGO_CACHE_KEY, safeLogoDataUrl);
    } else {
      localStorage.removeItem(SYSTEM_LOGO_CACHE_KEY);
    }
  } catch (error) {
    console.error('[app] The login logo cache could not be updated:', error);
  }
}

function applySystemBranding(systemName = DEFAULT_SYSTEM_NAME) {
  const safeSystemName = String(systemName || DEFAULT_SYSTEM_NAME).trim() || DEFAULT_SYSTEM_NAME;
  const loginSystemName = document.getElementById('login-system-name');
  const titlebarSystemName = document.getElementById('titlebar-system-name');
  const loginSystemSubtitle = document.getElementById('login-system-subtitle');
  const titlebarSystemSubtitle = document.getElementById('titlebar-system-subtitle');

  if (loginSystemName) loginSystemName.textContent = safeSystemName;
  if (titlebarSystemName) titlebarSystemName.textContent = safeSystemName;
  if (loginSystemSubtitle) loginSystemSubtitle.textContent = DEFAULT_SYSTEM_SUBTITLE;
  if (titlebarSystemSubtitle) titlebarSystemSubtitle.textContent = DEFAULT_SYSTEM_SUBTITLE;
  document.title = `${safeSystemName} - ${DEFAULT_SYSTEM_SUBTITLE}`;
}

function applyBusinessSettings(settings = {}) {
  const mergedSettings = { ...DEFAULT_BUSINESS_SETTINGS, ...(settings || {}) };
  mergedSettings.logoDataUrl = isValidSystemLogoDataUrl(mergedSettings.logoDataUrl)
    ? mergedSettings.logoDataUrl
    : '';
  writeLocalSetting('businessInfo', mergedSettings);
  setFieldValue('setting-system-name', mergedSettings.systemName);
  setFieldValue('setting-system-tagline', mergedSettings.systemTagline);
  setFieldValue('setting-store-name', mergedSettings.storeName);
  setFieldValue('setting-store-address', mergedSettings.storeAddress);
  setFieldValue('setting-store-phone', mergedSettings.storePhone);
  setFieldValue('setting-store-tin', mergedSettings.storeTin);
  setFieldValue('setting-store-email', mergedSettings.storeEmail);
  setFieldValue('setting-store-social', mergedSettings.storeSocial);
  applySystemBranding(mergedSettings.systemName);
  applySystemLogo(mergedSettings.logoDataUrl);
  
  const loginSystemTagline = document.getElementById('login-system-tagline');
  if (loginSystemTagline) {
    loginSystemTagline.textContent = String(mergedSettings.systemTagline || '');
    loginSystemTagline.style.whiteSpace = 'pre-line';
  }
}

function applyReceiptSettings(settings = {}) {
  const nextSettings = {
    header: settings.header || '',
    footer: settings.footer || '',
  };
  writeLocalSetting('receiptSettings', nextSettings);
  setFieldValue('setting-receipt-header', nextSettings.header);
  setFieldValue('setting-receipt-footer', nextSettings.footer);
}

function applyGeneralSettings(settings = {}) {
  const previous = readLocalSetting('generalSettings', {});
  const nextSettings = {
    currencySymbol: settings.currencySymbol || previous.currencySymbol || '\u20b1',
    lowStockThreshold: parseInt(settings.lowStockThreshold ?? previous.lowStockThreshold, 10) || 10,
    itemsPerPage: parseInt(settings.itemsPerPage ?? previous.itemsPerPage, 10) || 10,
  };
  writeLocalSetting('generalSettings', nextSettings);

  currentCurrencySymbol = nextSettings.currencySymbol;
  window.globalLowStockThreshold = nextSettings.lowStockThreshold;
  configuredItemsPerPage = nextSettings.itemsPerPage;
  setFieldValue('global-low-stock-threshold', nextSettings.lowStockThreshold);

  productsPageSize = nextSettings.itemsPerPage;
  inventoryPageSize = nextSettings.itemsPerPage;
  transactionsPageSize = nextSettings.itemsPerPage;
  reportsPageSize = nextSettings.itemsPerPage;
  usersPageSize = nextSettings.itemsPerPage;
  posProductsPageSize = nextSettings.itemsPerPage;
  dashboardLowStockPageSize = Math.max(5, nextSettings.itemsPerPage);
  dashboardTransactionsPageSize = Math.max(5, nextSettings.itemsPerPage);

  const select = document.getElementById('setting-items-per-page');
  if (select) select.value = nextSettings.itemsPerPage;
}

function applyExpenseCategories(categories) {
  currentExpenseCategories = normalizeExpenseCategories(categories);
  if (typeof renderExpenseCategoriesSettings === 'function') {
    renderExpenseCategoriesSettings();
  }
  renderExpensesFilterOptions();
  if (document.getElementById('expenses-list-body')) {
    expensesCurrentPage = 1;
    renderExpensesTable();
  }
}

/**
 * Load app settings from PocketBase and migrate legacy browser copies once.
 */
async function loadSettingsFromDB() {
  if (!dbReady || !db.isAuthenticated()) return;

  try {
    const hasLegacyBusiness = localStorage.getItem('setting:businessInfo') !== null;
    const hasLegacyReceipt = localStorage.getItem('setting:receiptSettings') !== null;
    const hasLegacyGeneral = localStorage.getItem('setting:generalSettings') !== null;
    const legacyCurrency = localStorage.getItem('currencySymbol');
    const legacyThreshold = localStorage.getItem('globalLowStockThreshold');
    const legacyItemsPerPage = localStorage.getItem('itemsPerPage');
    const legacyBusiness = readLegacyJsonValue('setting:businessInfo', null);
    const legacyReceipt = readLegacyJsonValue('setting:receiptSettings', null);
    const legacyGeneral = readLegacyJsonValue('setting:generalSettings', {}) || {};
    const [business, receipt, general, expenseCategoriesSetting] = await Promise.all([
      db.getSetting('businessInfo'),
      db.getSetting('receiptSettings'),
      db.getSetting('generalSettings'),
      db.getSetting('expenseCategories'),
    ]);

    const nextBusiness = (hasLegacyBusiness && legacyBusiness)
      ? legacyBusiness
      : (business?.value || DEFAULT_BUSINESS_SETTINGS);
    const nextReceipt = (hasLegacyReceipt && legacyReceipt)
      ? legacyReceipt
      : (receipt?.value || {
      header: 'Thank you for your purchase!\nVisit us again.',
      footer: 'No returns without receipt.\nGoods sold are not refundable.',
      });
    const savedGeneral = general?.value || {};
    const nextGeneral = {
      ...savedGeneral,
      ...(hasLegacyGeneral ? legacyGeneral : {}),
      lowStockThreshold: Number(
        legacyThreshold
        ?? (hasLegacyGeneral ? legacyGeneral.lowStockThreshold : undefined)
        ?? savedGeneral.lowStockThreshold
        ?? 10
      ) || 10,
      currencySymbol: legacyCurrency
        ?? (hasLegacyGeneral ? legacyGeneral.currencySymbol : undefined)
        ?? savedGeneral.currencySymbol
        ?? '\u20b1',
      itemsPerPage: Number(
        legacyItemsPerPage
        ?? (hasLegacyGeneral ? legacyGeneral.itemsPerPage : undefined)
        ?? savedGeneral.itemsPerPage
        ?? 10
      ) || 10,
    };
    const existingExpenseCategories = expensesList
      .map(expense => String(expense.category || '').trim())
      .filter(Boolean);
    const nextExpenseCategories = normalizeExpenseCategories(
      expenseCategoriesSetting?.value,
      normalizeExpenseCategories([
        ...DEFAULT_EXPENSE_CATEGORIES,
        ...existingExpenseCategories,
      ]),
    );

    const missingSettingWrites = [];
    if (!business || hasLegacyBusiness) missingSettingWrites.push(db.saveSetting('businessInfo', nextBusiness));
    if (!receipt || hasLegacyReceipt) missingSettingWrites.push(db.saveSetting('receiptSettings', nextReceipt));
    if (!general || hasLegacyGeneral || legacyCurrency !== null || legacyThreshold !== null || legacyItemsPerPage !== null) {
      missingSettingWrites.push(db.saveSetting('generalSettings', nextGeneral));
    }
    if (!expenseCategoriesSetting) {
      missingSettingWrites.push(db.saveSetting('expenseCategories', nextExpenseCategories));
    }
    await Promise.all(missingSettingWrites);

    applyBusinessSettings(nextBusiness);
    applyReceiptSettings(nextReceipt);
    applyGeneralSettings(nextGeneral);
    applyExpenseCategories(nextExpenseCategories);

    [
      'setting:businessInfo',
      'setting:receiptSettings',
      'setting:generalSettings',
      'currencySymbol',
      'globalLowStockThreshold',
      'itemsPerPage',
    ].forEach(key => localStorage.removeItem(key));
  } catch (err) {
    console.error('[app] Failed to load settings:', err);
    showNotice('Settings could not be loaded from PocketBase.', 'error');
  }
}

/**
 * Custom Window Controls (Frameless window integration)
 */
function setupWindowControls() {
  const minimizeBtn = document.querySelector('[data-window-control="minimize"]');
  const maximizeBtn = document.querySelector('[data-window-control="maximize"]');
  const closeBtn = document.querySelector('[data-window-control="close"]');
  const hamburgerBtn = document.getElementById('hamburger-menu');
  const dashboardScreen = document.getElementById('dashboard-screen');

  if (minimizeBtn && window.electronAPI) {
    minimizeBtn.addEventListener('click', () => {
      window.electronAPI.minimize();
    });
  }

  if (maximizeBtn && window.electronAPI) {
    maximizeBtn.addEventListener('click', () => {
      window.electronAPI.maximize();
    });
  }

  if (closeBtn && window.electronAPI) {
    closeBtn.addEventListener('click', async () => {
      closeBtn.disabled = true;
      if (!offlineLicenseReady) {
        window.electronAPI.close();
        return;
      }
      try {
        await prepareForDataOperation('Finishing data saves');
        window.electronAPI.close();
      } catch (err) {
        console.error('[app] Pending data save did not finish before close:', err);
        setDataOperationOverlay('');
        closeBtn.disabled = false;
        showNotice(
          err.message || 'The app cannot close until pending data is safely saved.',
          'error',
        );
      }
    });
  }

  if (hamburgerBtn && dashboardScreen) {
    hamburgerBtn.addEventListener('click', () => {
      dashboardScreen.classList.toggle('sidebar-collapsed');
    });
  }
}

/**
 * Password Visibility Toggle
 */
function setPasswordVisibility(toggleBtn, passwordInput, isVisible) {
  if (!toggleBtn || !passwordInput) return;

  passwordInput.setAttribute('type', isVisible ? 'text' : 'password');
  toggleBtn.setAttribute('aria-label', isVisible ? 'Hide password' : 'Show password');
  toggleBtn.setAttribute('aria-pressed', String(isVisible));
  toggleBtn.innerHTML = isVisible
    ? `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20" />
      </svg>
    `
    : `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    `;
}

function resetPasswordVisibility(targetId) {
  const passwordInput = document.getElementById(targetId);
  const toggleBtn = document.querySelector(`[data-password-toggle="${targetId}"]`);
  setPasswordVisibility(toggleBtn, passwordInput, false);
}

function setupPasswordToggle() {
  const toggleButtons = document.querySelectorAll('[data-password-toggle]');

  toggleButtons.forEach((toggleBtn) => {
    const targetId = toggleBtn.dataset.passwordToggle;
    const passwordInput = targetId ? document.getElementById(targetId) : null;
    if (!passwordInput || toggleBtn.dataset.passwordToggleBound === 'true') return;

    toggleBtn.addEventListener('click', () => {
      const shouldShow = passwordInput.getAttribute('type') === 'password';
      setPasswordVisibility(toggleBtn, passwordInput, shouldShow);
    });
    toggleBtn.dataset.passwordToggleBound = 'true';
    setPasswordVisibility(toggleBtn, passwordInput, false);
  });
}

/**
 * Custom Role Selector Dropdowns (Generic for multiple instances)
 */
function setupRoleSelector() {
  const roleSelects = document.querySelectorAll('.role-select');

  roleSelects.forEach(container => {
    const inputShell = container.querySelector('.input-shell--select');
    const selectText = container.querySelector('.select-trigger-text');
    const hiddenSelect = container.querySelector('.hidden-select');
    const roleOptions = container.querySelectorAll('.role-option');
    const roleMenu = container.querySelector('.role-menu');

    if (!inputShell || !hiddenSelect) return;

    // Prevent the parent <label> from interfering with clicks inside role-select
    container.addEventListener('click', (e) => {
      e.preventDefault();
    });

    // Toggle dropdown menu — use the entire input-shell--select as click target
    inputShell.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Close other selectors
      roleSelects.forEach(other => {
        if (other !== container) other.classList.remove('open');
      });
      container.classList.toggle('open');
    });

    // Prevent clicks inside the role-menu from bubbling to input-shell or label
    if (roleMenu) {
      roleMenu.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
    }

    // Handle option selection
    roleOptions.forEach(option => {
      option.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();

        const nameEl = option.querySelector('.role-option__name');
        const roleText = nameEl ? nameEl.textContent.trim() : option.textContent.trim();
        const roleValue = option.dataset.value || option.getAttribute('data-value') || roleText.toLowerCase();

        // Update value & trigger change
        hiddenSelect.value = roleValue;
        hiddenSelect.dispatchEvent(new Event('change'));

        // Update UI text and active states
        selectText.textContent = roleText;
        container.classList.add('has-value');

        roleOptions.forEach(opt => opt.classList.remove('active'));
        option.classList.add('active');

        // Update role info banner with permissions preview
        const roleInfo = container.parentElement.querySelector('.role-info');
        if (roleInfo) {
          if (roleValue === 'admin') {
            roleInfo.className = 'role-info role-info--admin visible';
            roleInfo.innerHTML = `
              <div class="role-info__inner">
                <div class="role-info__icon">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                    <path d="m9 12 2 2 4-5" />
                  </svg>
                </div>
                <div class="role-info__text">
                  <span class="role-info__title">Full System Access (Admin)</span>
                  <div class="role-info__perms">
                    <span class="role-tag">Dashboard</span>
                    <span class="role-tag">POS/Sales</span>
                    <span class="role-tag">Products</span>
                    <span class="role-tag">Inventory</span>
                    <span class="role-tag">Profile</span>
                    <span class="role-tag">Reports</span>
                    <span class="role-tag">Users</span>
                    <span class="role-tag">Settings</span>
                  </div>
                </div>
              </div>
            `;
          } else if (roleValue === 'cashier') {
            roleInfo.className = 'role-info role-info--cashier visible';
            roleInfo.innerHTML = `
              <div class="role-info__inner">
                <div class="role-info__icon">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M20 21a8 8 0 0 0-16 0" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </div>
                <div class="role-info__text">
                  <span class="role-info__title">Limited Access (Cashier)</span>
                  <div class="role-info__perms">
                    <span class="role-tag">POS/Sales</span>
                    <span class="role-tag">Profile</span>
                  </div>
                </div>
              </div>
            `;
          } else {
            roleInfo.className = 'role-info';
            roleInfo.innerHTML = '';
          }
        }

        // Close dropdown
        container.classList.remove('open');
      });
    });
  });

  // Close dropdown on click outside
  document.addEventListener('click', () => {
    roleSelects.forEach(container => container.classList.remove('open'));
  });
}

function setupAuthCardSwitching() {
  const loginForm = document.getElementById('login-form');
  const signupForm = document.getElementById('signup-form');
  const showSignupBtn = document.getElementById('show-signup');
  const showLoginBtn = document.getElementById('show-login');
  if (!loginForm || !signupForm) return;
  const showLogin = () => {
    signupForm.classList.add('hidden');
    loginForm.classList.remove('hidden');
  };
  const configureRegistration = () => {
    if (showSignupBtn) {
      showSignupBtn.textContent = 'Create account';
      const authSwitch = showSignupBtn.closest('.auth-switch');
      if (authSwitch) authSwitch.hidden = false;
    }
  };
  let testRegistrationShown = false;
  const refreshRegistration = async () => {
    try {
      const status = await window.electronAPI?.getRegistrationStatus?.();
      configureRegistration();
      window.localAdminRegistrationTestMode = status?.localRegistrationTest === true;
      document.body.classList.toggle('local-registration-test', window.localAdminRegistrationTestMode);
      if (window.localAdminRegistrationTestMode) {
        if (showSignupBtn) {
          showSignupBtn.textContent = 'Create account';
          showSignupBtn.disabled = status.localRegistrationAvailable === false;
        }
        if (!testRegistrationShown && status.localRegistrationAvailable) {
          testRegistrationShown = true;
          const emailField = document.getElementById('signup-email');
          if (emailField && !emailField.value && status.localAdminRecoveryEmail) emailField.value = status.localAdminRecoveryEmail;
          loginForm.classList.add('hidden');
          signupForm.classList.remove('hidden');
          document.getElementById('signup-fullname')?.focus();
        }
      }
    } catch (error) {
      configureRegistration();
      console.warn('[app] Initial account status could not be checked:', error.message);
    }
  };
  showSignupBtn?.addEventListener('click', async () => {
    await refreshRegistration();
    loginForm.classList.add('hidden');
    signupForm.classList.remove('hidden');
    document.getElementById('signup-fullname')?.focus();
  });
  showLoginBtn?.addEventListener('click', () => {
    showLogin();
  });
  refreshRegistration();
}

function setupSignupSubmission() {
  const signupForm = document.getElementById('signup-form');
  const loginForm = document.getElementById('login-form');
  const signupButton = document.getElementById('signup-submit');

  if (!signupForm || !loginForm || !signupButton) return;

  const resetSignupRoleSelector = () => {
    const roleSelect = signupForm.querySelector('.role-select');
    const roleText = roleSelect?.querySelector('.select-trigger-text');
    const roleInput = signupForm.elements['role'];
    const roleInfo = document.getElementById('signup-role-info');

    if (roleInput) roleInput.value = 'admin';
    if (roleText) roleText.textContent = 'Admin';
    if (roleSelect) {
      roleSelect.classList.add('has-value');
      roleSelect.querySelectorAll('.role-option').forEach((option) => {
        option.classList.toggle('active', option.dataset.value === 'admin');
      });
    }

    if (roleInfo) {
      roleInfo.className = 'role-info role-info--admin visible';
      roleInfo.innerHTML = `
        <div class="role-info__inner">
          <div class="role-info__icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 21a8 8 0 0 0-16 0"></path>
              <circle cx="12" cy="7" r="4"></circle>
            </svg>
          </div>
          <div class="role-info__text">
            <span class="role-info__title">Role Assigned Securely</span>
            <div class="role-info__perms">
              <span class="role-tag">Account: Admin</span>
              <span class="role-tag">Add staff later from Users</span>
            </div>
          </div>
        </div>
      `;
    }
  };

  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const fullname = signupForm.elements['fullname'].value.trim();
    const email = signupForm.elements['email'].value.trim();
    const phone = signupForm.elements['phone'].value.trim();
    const password = signupForm.elements['password'].value;
    const passwordConfirm = signupForm.elements['passwordConfirm'].value;
    if (!fullname || !email || !password || !passwordConfirm) {
      showNotice('Please fill in all required sign-up fields.', 'error');
      return;
    }

    if (phone && !/^\d{11}$/.test(phone)) {
      showNotice('Phone number must contain exactly 11 digits.', 'error');
      return;
    }

    if (password.length < 8) {
      showNotice('Password must be at least 8 characters.', 'error');
      return;
    }

    if (password !== passwordConfirm) {
      showNotice('Passwords do not match.', 'error');
      return;
    }

    if (!(await ensureDatabaseReady())) {
      showNotice('Database connection failed. Cannot create account.', 'error');
      return;
    }

    const originalContent = signupButton.innerHTML;
    signupButton.disabled = true;
    signupButton.style.opacity = '0.8';
    signupButton.innerHTML = `
      <svg class="spinner" viewBox="0 0 50 50" style="animation: spin 1s linear infinite; width: 18px; height: 18px;">
        <circle cx="25" cy="25" r="20" fill="none" stroke="currentColor" stroke-width="5" stroke-dasharray="80, 200" stroke-dashoffset="0" stroke-linecap="round"></circle>
      </svg>
      Creating...
    `;

    if (!document.getElementById('spinner-keyframes')) {
      const style = document.createElement('style');
      style.id = 'spinner-keyframes';
      style.innerHTML = `
        @keyframes spin {
          100% { transform: rotate(360deg); }
        }
      `;
      document.head.appendChild(style);
    }

    try {
      const registration = await db.register({
        email,
        password,
        passwordConfirm,
        fullname,
        phone,
      });

      if (registration?.canceled) return;
      showNotice(registration?.recoveredExistingAdmin ? 'Admin password updated. Signing in...' : 'Account created. Signing in...', 'success');

      const loginUsername = loginForm.elements['username'];
      const loginPassword = loginForm.elements['password'];
      if (loginUsername) loginUsername.value = email;
      if (loginPassword) loginPassword.value = password;

      signupForm.reset();
      resetSignupRoleSelector();
      signupForm.classList.add('hidden');
      loginForm.classList.remove('hidden');

      setTimeout(() => {
        if (typeof loginForm.requestSubmit === 'function') {
          loginForm.requestSubmit();
        } else {
          loginForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      }, 250);
    } catch (err) {
      console.error('[app] Sign up failed:', err);
      showNotice(err.message || 'Account could not be created.', 'error');
    } finally {
      signupButton.disabled = false;
      signupButton.style.opacity = '1';
      signupButton.innerHTML = originalContent;
    }
  });
}

/**
 * Form Submission Handling
 */
function applyRememberedLoginIdentity() {
  const form = document.getElementById('login-form');
  if (!form) return;
  const rememberedEmail = localStorage.getItem('posRememberedEmail') || '';
  const rememberCheckbox = form.elements['remember'];
  const usernameInput = form.elements['username'];
  if (usernameInput) usernameInput.value = rememberedEmail;
  if (rememberCheckbox) rememberCheckbox.checked = Boolean(rememberedEmail);
}

function setupFormSubmission() {
  const form = document.getElementById('login-form');
  const loginButton = form?.querySelector('.login-button');

  if (!form || !loginButton) return;

  applyRememberedLoginIdentity();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const username = form.elements['username'].value.trim();
    const password = form.elements['password'].value;

    if (!username || !password) {
      showNotice('Please fill in all fields.', 'error');
      return;
    }

    // Show loading spinner in login button
    const originalContent = loginButton.innerHTML;
    loginButton.disabled = true;
    loginButton.style.opacity = '0.8';
    loginButton.innerHTML = `
      <svg class="spinner" viewBox="0 0 50 50" style="animation: spin 1s linear infinite; width: 18px; height: 18px;">
        <circle cx="25" cy="25" r="20" fill="none" stroke="currentColor" stroke-width="5" stroke-dasharray="80, 200" stroke-dashoffset="0" stroke-linecap="round"></circle>
      </svg>
      Logging in...
    `;

    // Inject temporary spinner keyframe styles if not present
    if (!document.getElementById('spinner-keyframes')) {
      const style = document.createElement('style');
      style.id = 'spinner-keyframes';
      style.innerHTML = `
        @keyframes spin {
          100% { transform: rotate(360deg); }
        }
      `;
      document.head.appendChild(style);
    }

    let role = 'admin';
    let loginSuccess = false;
    let authToken = '';
    let authUser = null;

    // Enforce PocketBase auth
    if (!(await ensureDatabaseReady())) {
      loginButton.disabled = false;
      loginButton.style.opacity = '1';
      loginButton.innerHTML = originalContent;
      showNotice('Database connection failed. Cannot log in.', 'error');
      return;
    }

    try {
      const authResult = await db.login(username, password);
      authToken = authResult.token || '';
      authUser = authResult.user || null;
      role = (authResult.user.role || 'Admin').toLowerCase();
      currentUser = {
        id: authResult.user.id,
        username: authResult.user.username,
        role,
        fullname: authResult.user.fullname || authResult.user.username || authResult.user.email,
        phone: authResult.user.phone || '',
        email: authResult.user.email || '',
        status: authResult.user.status || 'Active',
        lastLogin: authResult.user.lastLogin ? new Date(authResult.user.lastLogin).toLocaleString() : 'Current session',
      };
      loginSuccess = true;
    } catch (err) {
      loginButton.disabled = false;
      loginButton.style.opacity = '1';
      loginButton.innerHTML = originalContent;
      const lowerUser = String(username || '').toLowerCase().trim();
      if (lowerUser === 'admin@hardware.local' || lowerUser === 'admin') {
        showNotice('Default Admin password disabled for security. Click "Forgot password?" below to activate with a new password.', 'error');
      } else {
        showNotice(err.message || 'Invalid username or password.', 'error');
      }
      return;
    }

    if (!loginSuccess) return;

    // Handle "Remember me" functionality
    const rememberCheckbox = form.elements['remember'];
    const rememberChecked = !!(rememberCheckbox && rememberCheckbox.checked);
    currentSessionRemembered = rememberChecked;
    if (rememberChecked) {
      localStorage.setItem('posRememberedEmail', username);
    } else {
      localStorage.removeItem('posRememberedEmail');
    }
    db.persistAuthSession({ token: authToken, user: authUser });
    let rememberPreferenceError = null;
    try {
      await saveRememberedAuthPreference(rememberChecked, authToken, authUser);
    } catch (error) {
      rememberPreferenceError = error;
      console.error('[app] Remember Me preference could not be saved:', error);
    }

    // Show success state
    loginButton.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width: 18px; height: 18px;">
        <path d="m5 12 5 5L20 7" />
      </svg>
      Success
    `;
    loginButton.style.backgroundColor = '#16a34a';
    loginButton.style.boxShadow = '0 4px 6px -1px rgba(22, 163, 74, 0.2)';

    const formattedRole = role.charAt(0).toUpperCase() + role.slice(1);
    showNotice(
      rememberPreferenceError
        ? `Logged in as ${formattedRole}, but Remember Me could not be saved: ${rememberPreferenceError.message}`
        : `Successfully logged in as ${formattedRole}!`,
      rememberPreferenceError ? 'info' : 'success',
    );

    setTimeout(async () => {
      const accountLabel = getCurrentUserLabel(username);

      // Update user badge in titlebar
      const titleBadge = document.querySelector('.user-badge__name');
      if (titleBadge) titleBadge.textContent = `${accountLabel} (${formattedRole})`;

      // Update status bar user info
      const footerUser = document.querySelector('.status-bar__user span');
      if (footerUser) footerUser.textContent = `${formattedRole}: ${accountLabel}`;

      // Apply role-based sidebar visibility
      applyRoleAccess(role);
      // Update dashboard header greeting
      const dashHeader = document.querySelector('.dashboard-header h2');
      if (dashHeader) {
        const greeting = getGreeting();
        dashHeader.innerHTML = `${greeting}, <span class="username-highlight">${escapeHtml(accountLabel)}</span> <span class="role-pill role-pill--${role}">${formattedRole}</span>`;
      }

      // Add class to reveal app features in titlebar
      const titlebar = document.querySelector('.titlebar');
      if (titlebar) titlebar.classList.add('in-app');

      // Transition screen panels
      const loginScreen = document.querySelector('.login-screen');
      const dashboardScreen = document.getElementById('dashboard-screen');
      if (loginScreen) loginScreen.classList.add('hidden');
      if (dashboardScreen) {
        dashboardScreen.classList.remove('hidden');
        window.dispatchEvent(new Event('resize'));
      }

      // Re-fetch data from PocketBase now that we are authenticated
      await initDatabase();
      resetDateSensitiveControlsToCurrentDay();

      // Update UI components with fetched data
      renderPosProducts();
      renderProductsList();
      updateInventoryStats();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();
      if (typeof renderTransactionsTable === 'function') renderTransactionsTable();
      if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut();
      if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
      renderInventoryTable();

      // Explicitly reload stock movements from DB and re-render to ensure
      // the sidebar is populated after a logout/re-login cycle.
      if (role === 'admin') {
        try { await loadStockMovementsFromDB(); } catch (_) { /* handled internally */ }
      }
      renderInventoryMovements();
      renderCart();
      updateTotals();
  refreshReportsView();
      updateUsersStats();
      renderUsersTable();
      renderProfilePage();

      // Restore login button styling
      loginButton.disabled = false;
      loginButton.style.opacity = '1';
      loginButton.innerHTML = originalContent;
      loginButton.style.backgroundColor = '';
      loginButton.style.boxShadow = '';

      // Clear login card inputs
      form.reset();
      applyRememberedLoginIdentity();
      const roleText = form.querySelector('.select-trigger-text');
      const roleContainer = form.querySelector('.role-select');
      if (roleText && roleContainer) {
        roleText.textContent = 'Select your role';
        roleContainer.classList.remove('has-value');
        roleContainer.querySelectorAll('.role-option').forEach(opt => opt.classList.remove('active'));
      }
      const loginRoleInfo = document.getElementById('login-role-info');
      if (loginRoleInfo) {
        loginRoleInfo.className = 'role-info';
        loginRoleInfo.innerHTML = '';
      }

      // initDatabase already refreshed protected data after authentication.
    }, 1000);
  });
}

/**
 * Toast Notice Alert helper
 */
window.showNotice = showNotice;
function showNotice(message, type = 'info') {
  let noticeContainer = document.querySelector('.toast-container');
  if (!noticeContainer) {
    noticeContainer = document.createElement('div');
    noticeContainer.className = 'toast-container';
    noticeContainer.style.cssText = `
      position: fixed;
      top: 24px;
      right: 24px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      gap: 10px;
    `;
    document.body.appendChild(noticeContainer);
  }

  const toast = document.createElement('div');
  toast.style.cssText = `
    padding: 12px 20px;
    border-radius: 8px;
    color: #ffffff;
    font-size: 13px;
    font-weight: 500;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
    transform: translateY(-20px);
    opacity: 0;
    transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    background-color: ${type === 'success' ? '#16a34a' : type === 'error' ? '#ef4444' : '#3b82f6'};
    display: flex;
    align-items: center;
    gap: 8px;
  `;

  // Set message and type icon
  const icon = type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ';
  const iconElement = document.createElement('span');
  const messageElement = document.createElement('span');
  iconElement.textContent = icon;
  messageElement.textContent = String(message || '');
  toast.append(iconElement, messageElement);

  noticeContainer.appendChild(toast);

  // Trigger animation in
  setTimeout(() => {
    toast.style.transform = 'translateY(0)';
    toast.style.opacity = '1';
  }, 10);

  // Animation out and remove
  setTimeout(() => {
    toast.style.transform = 'translateY(-20px)';
    toast.style.opacity = '0';
    setTimeout(() => {
      toast.remove();
      if (noticeContainer.children.length === 0) {
        noticeContainer.remove();
      }
    }, 300);
  }, 3000);
}

function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeTextBar(percent, width = 24) {
  const safePercent = Math.max(0, Math.min(100, Number(percent || 0)));
  const filled = Math.round((safePercent / 100) * width);
  return `${'#'.repeat(filled)}${'-'.repeat(Math.max(0, width - filled))}`;
}

function makeReportExportFileName(data, extension) {
  const period = String(data?.period || new Date().toISOString().slice(0, 10))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `hardware-store-operations-report-${period || 'report'}.${extension}`;
}

function getCurrentReportExportData() {
  try {
    const range = getReportsDateRange();
    const activeTransactions = getReportsActiveTransactions();
    const financials = getReportsFinancialMetrics(activeTransactions);
    const totalSales = financials.grossSales;
    const totalTransactions = activeTransactions.length;
    const averageOrderValue = totalTransactions ? totalSales / totalTransactions : 0;
    const inventoryValue = financials.inventoryRetail;

    const productTotals = new Map();
    activeTransactions.forEach((transaction) => {
      const items = transaction.items || [];
      const itemNetTotal = items.reduce((sum, item) => sum + getReportItemNetSales(item), 0);
      const allocationFactor = itemNetTotal > 0
        ? getTransactionMerchandiseNet(transaction) / itemNetTotal
        : 1;
      items.forEach((item) => {
        const key = item.name || item.productName || item.id || 'Unknown Product';
        const current = productTotals.get(key) || { sales: 0, qty: 0 };
        current.sales += getReportItemNetSales(item) * allocationFactor;
        current.qty += Number(item.qty || 0);
        productTotals.set(key, current);
      });
    });

    const bestProductEntry = Array.from(productTotals.entries())
      .sort((left, right) => right[1].sales - left[1].sales)[0];

    const categoryRows = buildCategorySalesRows(activeTransactions).map(row => [
      row.category,
      Number(row.sales || 0),
      Number(row.percent || 0),
    ]);

    const paymentRows = buildReportPaymentRows(activeTransactions)
      .map(row => [row.method, row.count, row.sales, totalSales ? (row.sales / totalSales) * 100 : 0]);

    const rangeDays = Math.max(1, Math.round((range.end - range.start) / 86400000) + 1);
    const exportTrendPeriod = rangeDays > 180 ? 'monthly' : rangeDays > 45 ? 'weekly' : 'daily';
    const dailySales = buildSalesTrendData(exportTrendPeriod, activeTransactions, range)
      .map(item => [item.date, Number(item.sales || 0)]);

    const peakDailyRow = dailySales.reduce((winner, row) => row[1] >= winner[1] ? row : winner, dailySales[0] || ['-', 0]);
    const topCategory = categoryRows[0]?.[0] || '-';
    const topPayment = paymentRows[0]?.[0] || '-';
    const toExportMovement = record => ({
      date: formatReportMovementDateTime(record),
      action: record.action || 'Movement',
      reference: record.reference || '',
      relatedReference: record.relatedReference || '',
      party: record.party || '',
      method: record.method || '',
      details: record.details || '',
      quantity: Number(record.quantity || 0),
      amount: Number(record.amount || 0),
      balance: Number(record.balance || 0),
      status: record.status || '',
    });
    const receivingMovements = getReportsActiveReceiving().map(toExportMovement);
    const accountsReceivable = getReportsActiveAccountsReceivable().map(toExportMovement);
    const accountsPayable = getReportsActiveAccountsPayable().map(toExportMovement);
    const receivingNetTotal = financials.purchases;
    const accountsReceivableCreditTotal = accountsReceivable
      .filter(record => record.action === 'Credit Sale' || record.action === 'Balance Reopened')
      .reduce((sum, record) => sum + record.amount, 0);
    const accountsReceivableCollectionTotal = accountsReceivable
      .filter(record => record.action === 'Customer Payment')
      .reduce((sum, record) => sum + record.amount, 0);
    const accountsPayableCreatedTotal = accountsPayable
      .filter(record => record.action === 'Payable Created')
      .reduce((sum, record) => sum + record.amount, 0);
    const accountsPayablePaymentTotal = accountsPayable
      .filter(record =>
        record.action === 'Supplier Payment'
        || record.action === 'Supplier Payment Reversed')
      .reduce((sum, record) => sum + record.amount, 0);

    return {
      title: 'Hardware Store Operations Report',
      period: formatReportRangeLabel(range.start, range.end),
      totalSales,
      totalTransactions,
      cogs: financials.cogs,
      grossProfit: financials.grossProfit,
      grossMargin: financials.grossMargin,
      expensesTotal: financials.expenses,
      netProfit: financials.netProfit,
      netMargin: financials.netMargin,
      bestProduct: bestProductEntry?.[0] || '-',
      bestProductSales: bestProductEntry?.[1]?.sales || 0,
      bestProductQty: bestProductEntry?.[1]?.qty || 0,
      inventoryValue,
      inventoryCostValue: financials.inventoryCost,
      accountsReceivableOutstanding: financials.arOutstanding,
      accountsReceivableOverdue: financials.arOverdue,
      accountsPayableOutstanding: financials.apOutstanding,
      accountsPayableOverdue: financials.apOverdue,
      purchasesTotal: financials.purchases,
      expenses: financials.activeExpenses.map(expense => ({
        date: expense.date || '',
        category: expense.category || '',
        description: expense.description || '',
        paymentMethod: expense.paymentMethod || '',
        reference: expense.reference || '',
        status: expense.status || '',
        amount: Number(expense.amount || 0),
      })),
      transactions: activeTransactions.map(transaction => ({
        invoiceNo: getInvoiceNo(transaction),
        date: getTransactionDateTimeText(transaction),
        customer: transaction.customer || 'Walk-in Customer',
        method: transaction.method || '',
        items: (transaction.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0),
        total: Number(transaction.total || 0),
        payment: Math.min(Number(transaction.total || 0), Math.max(0, Number(transaction.payment || 0))),
        status: transaction.paymentStatus || transaction.status || '',
      })),
      averageOrderValue,
      peakSalesDay: peakDailyRow[1] > 0 ? peakDailyRow[0] : '-',
      peakSalesAmount: peakDailyRow[1] || 0,
      categories: categoryRows,
      payments: paymentRows,
      dailySales,
      topCategory,
      topPayment,
      receivingMovements,
      receivingNetTotal,
      accountsReceivable,
      accountsReceivableCreditTotal,
      accountsReceivableCollectionTotal,
      accountsPayable,
      accountsPayableCreatedTotal,
      accountsPayablePaymentTotal,
    };
  } catch (err) {
    console.error('[reports] Could not build report export data:', err);
    throw new Error('Report data could not be prepared. Please refresh the Reports page and try again.');
  }
}

function buildReportLineChartSvg(data) {
  const width = 760;
  const height = 250;
  const padding = { top: 30, right: 34, bottom: 46, left: 70 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const dailySalesRows = Array.isArray(data.dailySales) && data.dailySales.length ? data.dailySales : [['-', 0]];
  const highestSales = Math.max(0, ...dailySalesRows.map(([, sales]) => Number(sales || 0)));
  const maxValue = getNiceDashboardSalesMax(highestSales);
  const pointDivisor = Math.max(1, dailySalesRows.length - 1);
  const peakIndex = dailySalesRows.reduce((winner, row, index) => Number(row[1] || 0) >= Number(dailySalesRows[winner]?.[1] || 0) ? index : winner, 0);
  const points = dailySalesRows.map(([, sales], index) => {
    const x = padding.left + (index / pointDivisor) * chartWidth;
    const y = padding.top + chartHeight - (sales / maxValue) * chartHeight;
    return { x, y, sales };
  });
  const linePath = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${padding.top + chartHeight} L ${points[0].x} ${padding.top + chartHeight} Z`;

  const grid = [1, 0.75, 0.5, 0.25, 0].map((ratio) => {
    const value = maxValue * ratio;
    const y = padding.top + chartHeight - (value / maxValue) * chartHeight;
    return `
      <line x1="${padding.left}" x2="${width - padding.right}" y1="${y}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="4 4"/>
      <text x="${padding.left - 12}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="11">${formatCurrency(value, { maximumFractionDigits: 0 })}</text>
    `;
  }).join('');

  const dateLabels = dailySalesRows.map(([date], index) => {
    if (index % 2 !== 0 && index !== dailySalesRows.length - 1) return '';
    const x = padding.left + (index / pointDivisor) * chartWidth;
    const label = date.replace(/,\s+\d{4}$/, '');
    return `<text x="${x}" y="${height - 16}" text-anchor="middle" fill="#64748b" font-size="10">${label}</text>`;
  }).join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" class="pdf-chart">
      <defs>
        <linearGradient id="pdfSalesFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="#2563eb" stop-opacity="0.18"/>
          <stop offset="100%" stop-color="#2563eb" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid}
      <path d="${areaPath}" fill="url(#pdfSalesFill)"/>
      <path d="${linePath}" fill="none" stroke="#2563eb" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      ${points.map((point, index) => `
        <circle cx="${point.x}" cy="${point.y}" r="${index === peakIndex && highestSales > 0 ? 6 : 3.5}" fill="${index === peakIndex && highestSales > 0 ? '#ea580c' : '#ffffff'}" stroke="#2563eb" stroke-width="2"/>
      `).join('')}
      <rect x="${Math.max(padding.left, Math.min(width - padding.right - 138, points[peakIndex].x - 118))}" y="${Math.max(4, points[peakIndex].y - 46)}" width="138" height="32" rx="6" fill="#0f172a"/>
      <text x="${Math.max(padding.left + 10, Math.min(width - padding.right - 128, points[peakIndex].x - 108))}" y="${Math.max(23, points[peakIndex].y - 27)}" fill="#ffffff" font-size="11" font-weight="700">${xmlEscape(data.peakSalesDay)}: ${formatCurrency(data.peakSalesAmount)}</text>
      ${dateLabels}
    </svg>
  `;
}

function buildDesignedPdfReportHtml(data = getCurrentReportExportData()) {
  const topCategory = data.topCategory || data.categories[0]?.[0] || '-';
  const topCategoryPercent = data.categories[0]?.[2] || 0;
  const topPayment = data.topPayment || data.payments[0]?.[0] || '-';
  const topPaymentEntries = data.payments[0]?.[1] || 0;
  const topPaymentPercent = data.payments[0]?.[3] || 0;
  const receivingMovements = Array.isArray(data.receivingMovements) ? data.receivingMovements : [];
  const accountsReceivable = Array.isArray(data.accountsReceivable) ? data.accountsReceivable : [];
  const accountsPayable = Array.isArray(data.accountsPayable) ? data.accountsPayable : [];
  const expenses = Array.isArray(data.expenses) ? data.expenses : [];
  const receivingNetTotal = Number(data.receivingNetTotal || 0);
  const accountsReceivableCreditTotal = Number(data.accountsReceivableCreditTotal || 0);
  const accountsReceivableCollectionTotal = Number(data.accountsReceivableCollectionTotal || 0);
  const accountsPayableCreatedTotal = Number(data.accountsPayableCreatedTotal || 0);
  const accountsPayablePaymentTotal = Number(data.accountsPayablePaymentTotal || 0);
  const categoryRows = (data.categories.length ? data.categories : [['No sales data', 0, 0]]).map(([name, sales, percent]) => `
    <div class="bar-row">
      <div class="bar-label">${xmlEscape(name)}</div>
      <div class="bar-track"><span style="width:${Math.max(2, percent)}%"></span></div>
      <div class="bar-value">${formatCurrency(sales)} <em>${percent.toFixed(1)}%</em></div>
    </div>
  `).join('');

  const paymentRows = (data.payments.length ? data.payments : [['No payment data', 0, 0, 0]]).map(([method, orders, sales, percent]) => `
    <tr>
      <td>${xmlEscape(method)}</td>
      <td>${orders}</td>
      <td>${formatCurrency(sales)}</td>
      <td>
        <div class="mini-progress"><span style="width:${percent}%"></span></div>
        <strong>${percent.toFixed(1)}%</strong>
      </td>
    </tr>
  `).join('');

  const receivingRows = (receivingMovements.length ? receivingMovements : [{
    date: '-', action: 'No receiving movements', reference: '-', party: '-', details: '-', amount: 0, balance: 0, status: '-',
  }]).map(record => `
    <tr>
      <td>${xmlEscape(record.date)}</td>
      <td>${xmlEscape(record.action)}</td>
      <td>${xmlEscape(record.reference)}</td>
      <td>${xmlEscape(record.party)}</td>
      <td>${xmlEscape(record.details)}</td>
      <td>${formatCurrency(record.amount)}</td>
      <td>${formatCurrency(record.balance)}</td>
      <td>${xmlEscape(record.status)}</td>
    </tr>
  `).join('');

  const accountsReceivableRows = (accountsReceivable.length ? accountsReceivable : [{
    date: '-', action: 'No Accounts Receivable movements', reference: '-', party: '-', method: '-', amount: 0, balance: 0, status: '-',
  }]).map(record => `
    <tr>
      <td>${xmlEscape(record.date)}</td>
      <td>${xmlEscape(record.action)}</td>
      <td>${xmlEscape(record.reference)}</td>
      <td>${xmlEscape(record.party)}</td>
      <td>${xmlEscape(record.method)}</td>
      <td>${formatCurrency(record.amount)}</td>
      <td>${formatCurrency(record.balance)}</td>
      <td>${xmlEscape(record.status)}</td>
    </tr>
  `).join('');

  const accountsPayableRows = (accountsPayable.length ? accountsPayable : [{
    date: '-', action: 'No Accounts Payable movements', reference: '-', relatedReference: '-', party: '-', method: '-', amount: 0, balance: 0, status: '-',
  }]).map(record => `
    <tr>
      <td>${xmlEscape(record.date)}</td>
      <td>${xmlEscape(record.action)}</td>
      <td>${xmlEscape(record.reference)}</td>
      <td>${xmlEscape(record.relatedReference)}</td>
      <td>${xmlEscape(record.party)}</td>
      <td>${xmlEscape(record.method)}</td>
      <td>${formatCurrency(record.amount)}</td>
      <td>${formatCurrency(record.balance)}</td>
      <td>${xmlEscape(record.status)}</td>
    </tr>
  `).join('');

  const expenseRows = (expenses.length ? expenses : [{
    date: '-', category: 'No expenses', description: '-', paymentMethod: '-', reference: '-', status: '-', amount: 0,
  }]).map(record => `
    <tr>
      <td>${xmlEscape(record.date)}</td>
      <td>${xmlEscape(record.category)}</td>
      <td>${xmlEscape(record.description)}</td>
      <td>${xmlEscape(record.paymentMethod)}</td>
      <td>${xmlEscape(record.reference)}</td>
      <td>${xmlEscape(record.status)}</td>
      <td>${formatCurrency(record.amount)}</td>
    </tr>
  `).join('');

  const cards = [
    ['Total Sales', formatCurrency(data.totalSales), 'sales'],
    ['Transactions', data.totalTransactions, 'transactions'],
    ['Estimated Gross Profit', formatCurrency(data.grossProfit), 'products'],
    ['Operating Expenses', formatCurrency(data.expensesTotal), 'inventory'],
    ['Estimated Net Profit', formatCurrency(data.netProfit), 'sales'],
    ['Outstanding AR', formatCurrency(data.accountsReceivableOutstanding), 'transactions'],
  ].map(([label, value, icon]) => `
    <article class="kpi-card">
      <div class="kpi-icon">${icon === 'sales' ? 'PHP' : icon === 'transactions' ? '#' : icon === 'inventory' ? 'INV' : '*'}</div>
      <span>${xmlEscape(label)}</span>
      <strong>${xmlEscape(value)}</strong>
    </article>
  `).join('');

  return `<!doctype html>
  <html>
  <head>
    <meta charset="utf-8">
    <title>${xmlEscape(data.title)}</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; background: #ffffff; color: #0f172a; font-family: "Segoe UI", Arial, sans-serif; }
      .page { min-height: 1122px; padding: 48px; page-break-after: always; }
      .page:last-child { page-break-after: auto; }
      .cover { display: flex; flex-direction: column; justify-content: space-between; background: linear-gradient(135deg, #ffffff 0%, #f8fafc 62%, #fff7ed 100%); }
      .brand-row { display: flex; align-items: center; justify-content: space-between; }
      .brand-mark { width: 58px; height: 58px; border-radius: 14px; background: #ea580c; color: #fff; display: grid; place-items: center; font-size: 28px; font-weight: 900; }
      .cover h1 { font-size: 46px; line-height: 1.05; max-width: 620px; margin: 90px 0 18px; }
      .cover .period { display: inline-flex; padding: 11px 16px; border-radius: 999px; background: #eff6ff; color: #1d4ed8; font-weight: 800; }
      .cover-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 80px; }
      .cover-tile, .section, .kpi-card, .insight { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.06); }
      .cover-tile { padding: 18px; }
      .cover-tile span, .kpi-card span { display: block; color: #64748b; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; }
      .cover-tile strong { display: block; margin-top: 8px; font-size: 22px; }
      .report-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 22px; }
      .report-head h2 { margin: 0; font-size: 26px; }
      .badge { padding: 8px 12px; border-radius: 999px; background: #fff7ed; color: #c2410c; font-weight: 800; font-size: 12px; }
      .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 18px; }
      .kpi-card { padding: 18px; min-height: 122px; }
      .kpi-icon { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; color: #2563eb; background: #eff6ff; font-weight: 900; margin-bottom: 12px; }
      .kpi-card strong { display: block; margin-top: 8px; font-size: 22px; }
      .section { padding: 22px; margin-top: 18px; }
      .section h3 { margin: 0 0 8px; font-size: 19px; }
      .section p { color: #475569; line-height: 1.5; margin: 0 0 16px; }
      .pdf-chart { width: 100%; height: auto; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff; }
      .bar-row { display: grid; grid-template-columns: 145px 1fr 160px; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
      .bar-label { font-weight: 800; }
      .bar-track, .mini-progress { height: 12px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
      .bar-track span, .mini-progress span { display: block; height: 100%; background: linear-gradient(90deg, #2563eb, #60a5fa); border-radius: inherit; }
      .bar-value { text-align: right; font-weight: 800; }
      .bar-value em { color: #64748b; font-style: normal; margin-left: 6px; }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; }
      th { background: #f8fafc; color: #475569; text-align: left; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
      th, td { padding: 12px; border-bottom: 1px solid #e2e8f0; }
      td { font-weight: 650; }
      .movement-table th, .movement-table td { font-size: 9px; padding: 7px 6px; vertical-align: top; }
      .mini-progress { display: inline-block; width: 150px; vertical-align: middle; margin-right: 8px; }
      .insight-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
      .insight { padding: 18px; background: #f8fafc; }
      .insight strong { display: block; color: #ea580c; margin-bottom: 8px; }
      .footer-note { margin-top: 24px; color: #64748b; font-size: 12px; }
      @media print { .page { min-height: 1122px; } }
    </style>
  </head>
  <body>
    <section class="page cover">
      <div>
        <div class="brand-row">
          <div class="brand-mark">HS</div>
          <div class="badge">Business Presentation Report</div>
        </div>
        <h1>${xmlEscape(data.title)}</h1>
        <div class="period">${xmlEscape(data.period)}</div>
        <div class="cover-grid">
          <div class="cover-tile"><span>Total Sales</span><strong>${formatCurrency(data.totalSales)}</strong></div>
          <div class="cover-tile"><span>Transactions</span><strong>${data.totalTransactions}</strong></div>
          <div class="cover-tile"><span>Top Category</span><strong>${xmlEscape(topCategory)}</strong></div>
        </div>
      </div>
      <p class="footer-note">Prepared for hardware store sales monitoring, inventory planning, and school/business presentation use.</p>
    </section>

    <section class="page">
      <div class="report-head"><h2>Dashboard Summary</h2><span class="badge">${xmlEscape(data.period)}</span></div>
      <div class="kpi-grid">${cards}</div>
      <div class="section">
        <h3>Sales Performance</h3>
        <p>The selected report range peaks on ${xmlEscape(data.peakSalesDay)} with ${formatCurrency(data.peakSalesAmount)} in sales.</p>
        ${buildReportLineChartSvg(data)}
      </div>
      <div class="section">
        <h3>Sales by Category</h3>
        <p>${xmlEscape(topCategory)} is the strongest category, contributing ${topCategoryPercent.toFixed(1)}% of total sales.</p>
        ${categoryRows}
      </div>
    </section>

    <section class="page">
      <div class="report-head"><h2>Payment Methods and Insights</h2><span class="badge">Hardware Store Analysis</span></div>
      <div class="section">
        <h3>Payment Method Breakdown</h3>
        <p>${xmlEscape(topPayment)} is the main payment method, with ${topPaymentEntries} ${topPaymentEntries === 1 ? 'entry' : 'entries'} and ${topPaymentPercent.toFixed(1)}% of sales.</p>
        <table>
          <thead><tr><th>Payment Method</th><th>Entries</th><th>Sales Amount</th><th>Share</th></tr></thead>
          <tbody>${paymentRows}</tbody>
        </table>
      </div>
      <div class="section">
        <h3>Business Insights</h3>
        <div class="insight-grid">
          <div class="insight"><strong>Peak day</strong>Most of the sales happened on ${xmlEscape(data.peakSalesDay)}. Monitor daily sales more regularly to catch demand spikes.</div>
          <div class="insight"><strong>Top category</strong>${xmlEscape(topCategory)} is the strongest product category. Keep enough fast-moving inventory for this category.</div>
          <div class="insight"><strong>Payment behavior</strong>${xmlEscape(topPayment)} is the main payment method. Keep payment handling and receipts organized.</div>
        </div>
        <p class="footer-note">Recommendation: review slow-moving categories for pricing, display placement, or bundling opportunities.</p>
      </div>
    </section>

    <section class="page">
      <div class="report-head"><h2>Receiving Inventory Movements</h2><span class="badge">${receivingMovements.length} movement${receivingMovements.length === 1 ? '' : 's'}</span></div>
      <div class="section">
        <h3>Receiving Activity</h3>
        <p>Net receiving inventory recorded during the selected report range is ${formatCurrency(receivingNetTotal)}.</p>
        <table class="movement-table">
          <thead><tr><th>Date &amp; Time</th><th>Movement</th><th>Receiving</th><th>Supplier</th><th>Details</th><th>Amount</th><th>Balance</th><th>Status</th></tr></thead>
          <tbody>${receivingRows}</tbody>
        </table>
      </div>
      <p class="footer-note">Updates and voids are preserved as separate movements for audit history.</p>
    </section>

    <section class="page">
      <div class="report-head"><h2>Accounts Receivable Movements</h2><span class="badge">${accountsReceivable.length} movement${accountsReceivable.length === 1 ? '' : 's'}</span></div>
      <div class="section">
        <h3>Customer Credit and Collections</h3>
        <p>Credit activity totals ${formatCurrency(accountsReceivableCreditTotal)} and customer collections total ${formatCurrency(accountsReceivableCollectionTotal)}.</p>
        <table class="movement-table">
          <thead><tr><th>Date &amp; Time</th><th>Movement</th><th>Invoice</th><th>Customer</th><th>Method</th><th>Amount</th><th>Balance</th><th>Status</th></tr></thead>
          <tbody>${accountsReceivableRows}</tbody>
        </table>
      </div>
      <p class="footer-note">Credit sales and later customer payments remain separate movements.</p>
    </section>

    <section class="page">
      <div class="report-head"><h2>Accounts Payable Movements</h2><span class="badge">${accountsPayable.length} movement${accountsPayable.length === 1 ? '' : 's'}</span></div>
      <div class="section">
        <h3>AP Payment Activity</h3>
        <p>New payables total ${formatCurrency(accountsPayableCreatedTotal)} and supplier payments total ${formatCurrency(accountsPayablePaymentTotal)}.</p>
        <table class="movement-table">
          <thead><tr><th>Date &amp; Time</th><th>Movement</th><th>Reference</th><th>Receiving</th><th>Payee</th><th>Method</th><th>Amount</th><th>Balance</th><th>Status</th></tr></thead>
          <tbody>${accountsPayableRows}</tbody>
        </table>
      </div>
      <p class="footer-note">Accounts Payable movements are recorded separately from sales so payment activity does not change sales totals.</p>
    </section>

    <section class="page">
      <div class="report-head"><h2>Operating Expenses</h2><span class="badge">${expenses.length} expense${expenses.length === 1 ? '' : 's'}</span></div>
      <div class="section">
        <h3>Expense Activity</h3>
        <p>Operating expenses total ${formatCurrency(data.expensesTotal)}. Estimated net profit after item cost and recorded expenses is ${formatCurrency(data.netProfit)}.</p>
        <table class="movement-table">
          <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Payment Method</th><th>Reference</th><th>Status</th><th>Amount</th></tr></thead>
          <tbody>${expenseRows}</tbody>
        </table>
      </div>
      <p class="footer-note">Profit figures are estimates when historical item cost was not saved with a sale.</p>
    </section>
  </body>
  </html>`;
}

async function exportDesignedPdfReport() {
  const data = getCurrentReportExportData();
  const html = buildDesignedPdfReportHtml(data);
  const defaultPath = makeReportExportFileName(data, 'pdf');

  if (window.electronAPI?.saveReportPdf) {
    const result = await window.electronAPI.saveReportPdf({ html, defaultPath });
    if (result?.canceled) {
      showNotice('PDF export canceled.', 'info');
      return;
    }
    showNotice('PDF operations report saved successfully.', 'success');
    return;
  }

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showNotice('Unable to open PDF print window.', 'error');
    return;
  }
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

function excelCell(value = '', style = 'Text', type = 'String', formula = '') {
  const formulaAttr = formula ? ` ss:Formula="${xmlEscape(formula)}"` : '';
  return `<Cell ss:StyleID="${style}"${formulaAttr}><Data ss:Type="${type}">${xmlEscape(value)}</Data></Cell>`;
}

function excelRow(cells, style = '') {
  return `<Row>${cells.map(cell => Array.isArray(cell) ? excelCell(...cell) : excelCell(cell, style)).join('')}</Row>`;
}

function buildExcelWorkbookXml(sheets) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="18" ss:Color="#0F172A"/><Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Subtitle"><Font ss:Bold="1" ss:Size="11" ss:Color="#EA580C"/></Style>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#EA580C" ss:Pattern="Solid"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#C2410C"/></Borders></Style>
  <Style ss:ID="Section"><Font ss:Bold="1" ss:Color="#0F172A"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Text"><Font ss:Color="#0F172A"/></Style>
  <Style ss:ID="Number"><NumberFormat ss:Format="#,##0"/></Style>
  <Style ss:ID="Currency"><NumberFormat ss:Format="&quot;&#8369;&quot;#,##0.00"/></Style>
  <Style ss:ID="Percent"><NumberFormat ss:Format="0.0%"/></Style>
  <Style ss:ID="Total"><Font ss:Bold="1" ss:Color="#0F172A"/><Interior ss:Color="#FFF7ED" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Blue"><Font ss:Bold="1" ss:Color="#1D4ED8"/><Interior ss:Color="#EFF6FF" ss:Pattern="Solid"/></Style>
 </Styles>
 ${sheets.map(sheet => `
  <Worksheet ss:Name="${xmlEscape(sheet.name)}">
   <Table>${(sheet.columns || []).map(width => `<Column ss:AutoFitWidth="0" ss:Width="${Number(width) || 100}"/>`).join('')}${sheet.rows.join('')}</Table>
   <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
    <PageSetup><Layout x:Orientation="Landscape"/></PageSetup>
    <FitToPage/>
   </WorksheetOptions>
  </Worksheet>
 `).join('')}
</Workbook>`;
}

function buildReportExcelXml(data = getCurrentReportExportData()) {
  const categoryData = Array.isArray(data.categories) && data.categories.length ? data.categories : [['No sales data', 0, 0]];
  const paymentData = Array.isArray(data.payments) && data.payments.length ? data.payments : [['No payment data', 0, 0, 0]];
  const dailyData = Array.isArray(data.dailySales) && data.dailySales.length ? data.dailySales : [['No sales data', 0]];
  const receivingData = Array.isArray(data.receivingMovements) && data.receivingMovements.length
    ? data.receivingMovements
    : [{ date: 'No receiving movements', action: '', reference: '', party: '', details: '', quantity: 0, amount: 0, balance: 0, status: '' }];
  const accountsReceivableData = Array.isArray(data.accountsReceivable) && data.accountsReceivable.length
    ? data.accountsReceivable
    : [{ date: 'No AR movements', action: '', reference: '', party: '', method: '', details: '', amount: 0, balance: 0, status: '' }];
  const accountsPayableData = Array.isArray(data.accountsPayable) && data.accountsPayable.length
    ? data.accountsPayable
    : [{ date: 'No AP movements', action: '', reference: '', relatedReference: '', party: '', method: '', details: '', amount: 0, balance: 0, status: '' }];
  const transactionData = Array.isArray(data.transactions) && data.transactions.length
    ? data.transactions
    : [{ invoiceNo: 'No sales transactions', date: '', customer: '', method: '', items: 0, total: 0, payment: 0, status: '' }];
  const expenseData = Array.isArray(data.expenses) && data.expenses.length
    ? data.expenses
    : [{ date: 'No expenses', category: '', description: '', paymentMethod: '', reference: '', status: '', amount: 0 }];
  const categoryEndRow = categoryData.length + 1;
  const paymentEndRow = paymentData.length + 1;
  const dailyEndRow = dailyData.length + 1;
  const categoryTotalFormula = `=SUM(R2C2:R${categoryEndRow}C2)`;
  const paymentSalesFormula = `=SUM(R2C3:R${paymentEndRow}C3)`;
  const dailyTotalFormula = `=SUM(R2C2:R${dailyEndRow}C2)`;
  const dailyMax = Math.max(0, ...dailyData.map(([, sales]) => Number(sales || 0)));

  const summaryRows = [
    excelRow([['Hardware Store Operations Report', 'Title']]),
    excelRow([['Report Period: ' + data.period, 'Subtitle']]),
    excelRow(['']),
    excelRow([['Metric', 'Header'], ['Value', 'Header'], ['Formula / Note', 'Header']]),
    excelRow([['Total Sales', 'Section'], [data.totalSales, 'Currency', 'Number', `=SUM('Daily Sales Trend'!R2C2:R${dailyEndRow}C2)`], ['SUM of daily sales', 'Text']]),
    excelRow([['Total Transactions', 'Section'], [data.totalTransactions, 'Number', 'Number'], ['Completed sales in the report period', 'Text']]),
    excelRow([['Estimated Cost of Goods', 'Section'], [Number(data.cogs || 0), 'Currency', 'Number'], ['Saved item cost or latest available product cost', 'Text']]),
    excelRow([['Estimated Gross Profit', 'Section'], [Number(data.grossProfit || 0), 'Currency', 'Number'], ['Sales less estimated item cost', 'Text']]),
    excelRow([['Operating Expenses', 'Section'], [Number(data.expensesTotal || 0), 'Currency', 'Number'], ['Recorded expenses in report period', 'Text']]),
    excelRow([['Estimated Net Profit', 'Section'], [Number(data.netProfit || 0), 'Currency', 'Number'], ['Gross profit less operating expenses', 'Text']]),
    excelRow([['Outstanding Accounts Receivable', 'Section'], [Number(data.accountsReceivableOutstanding || 0), 'Currency', 'Number'], ['Current open balances from sales in range', 'Text']]),
    excelRow([['Outstanding Accounts Payable', 'Section'], [Number(data.accountsPayableOutstanding || 0), 'Currency', 'Number'], ['Current supplier balances from purchases in range', 'Text']]),
    excelRow([['Receiving Inventory', 'Section'], [Number(data.receivingNetTotal || 0), 'Currency', 'Number'], [`${Array.isArray(data.receivingMovements) ? data.receivingMovements.length : 0} movement(s)`, 'Text']]),
    excelRow([['Accounts Receivable Credit', 'Section'], [Number(data.accountsReceivableCreditTotal || 0), 'Currency', 'Number'], ['Credit sales and reopened balances', 'Text']]),
    excelRow([['Accounts Receivable Collections', 'Section'], [Number(data.accountsReceivableCollectionTotal || 0), 'Currency', 'Number'], ['Customer payments recorded in this range', 'Text']]),
    excelRow([['Accounts Payable Created', 'Section'], [Number(data.accountsPayableCreatedTotal || 0), 'Currency', 'Number'], ['Payables created from receiving', 'Text']]),
    excelRow([['Accounts Payable Payments', 'Section'], [Number(data.accountsPayablePaymentTotal || 0), 'Currency', 'Number'], ['Supplier payments recorded in this range', 'Text']]),
    excelRow([['Average Order Value', 'Section'], [data.averageOrderValue, 'Currency', 'Number'], ['Total Sales / Total Transactions', 'Text']]),
    excelRow([['Best Selling Product', 'Section'], [data.bestProduct, 'Text'], [`${formatCurrency(data.bestProductSales)} / ${data.bestProductQty} sold`, 'Text']]),
    excelRow([['Inventory Value', 'Section'], [data.inventoryValue, 'Currency', 'Number'], ['Current inventory value', 'Text']]),
    excelRow([['Peak Sales Day', 'Section'], [data.peakSalesDay, 'Text'], [formatCurrency(data.peakSalesAmount), 'Currency', 'Number']]),
  ];

  const categoryRows = [
    excelRow([['Category', 'Header'], ['Sales Amount', 'Header'], ['Percentage Share', 'Header'], ['Visual Bar', 'Header']]),
    ...categoryData.map(([name, sales, percent]) => excelRow([
      [name, 'Text'],
      [sales, 'Currency', 'Number'],
      [percent / 100, 'Percent', 'Number', `=IF(SUM(R2C2:R${categoryEndRow}C2)=0,0,RC[-1]/SUM(R2C2:R${categoryEndRow}C2))`],
      [makeTextBar(percent), 'Blue'],
    ])),
    excelRow([['Total', 'Total'], [data.totalSales, 'Currency', 'Number', categoryTotalFormula], [data.totalSales > 0 ? 1 : 0, 'Percent', 'Number'], ['', 'Total']]),
  ];

  const paymentRows = [
    excelRow([['Payment Method', 'Header'], ['Number of Entries', 'Header'], ['Sales Amount', 'Header'], ['Percentage Share', 'Header'], ['Visual Bar', 'Header']]),
    ...paymentData.map(([method, orders, sales, percent]) => excelRow([
      [method, 'Text'],
      [orders, 'Number', 'Number'],
      [sales, 'Currency', 'Number'],
      [percent / 100, 'Percent', 'Number', `=IF(SUM(R2C3:R${paymentEndRow}C3)=0,0,RC[-1]/SUM(R2C3:R${paymentEndRow}C3))`],
      [makeTextBar(percent), 'Blue'],
    ])),
    excelRow([['Total', 'Total'], ['', 'Total'], [data.totalSales, 'Currency', 'Number', paymentSalesFormula], [data.totalSales > 0 ? 1 : 0, 'Percent', 'Number'], ['', 'Total']]),
  ];

  const dailyRows = [
    excelRow([['Date', 'Header'], ['Daily Sales', 'Header'], ['Trend', 'Header']]),
    ...dailyData.map(([date, sales]) => {
      const salesAmount = Number(sales || 0);
      const percent = dailyMax > 0 ? (salesAmount / dailyMax) * 100 : 0;
      return excelRow([
        [date, 'Text'],
        [salesAmount, 'Currency', 'Number'],
        [makeTextBar(percent), salesAmount > 0 ? 'Blue' : 'Text'],
      ]);
    }),
    excelRow([['Total Sales', 'Total'], [data.totalSales, 'Currency', 'Number', dailyTotalFormula], ['', 'Total']]),
  ];

  const receivingRows = [
    excelRow([['Date & Time', 'Header'], ['Movement', 'Header'], ['Receiving No.', 'Header'], ['Supplier', 'Header'], ['Details', 'Header'], ['Quantity', 'Header'], ['Amount', 'Header'], ['Balance', 'Header'], ['Status', 'Header']]),
    ...receivingData.map(record => excelRow([
      [record.date || '-', 'Text'],
      [record.action || '', 'Text'],
      [record.reference || '', 'Text'],
      [record.party || '', 'Text'],
      [record.details || '', 'Text'],
      [Number(record.quantity || 0), 'Number', 'Number'],
      [Number(record.amount || 0), 'Currency', 'Number'],
      [Number(record.balance || 0), 'Currency', 'Number'],
      [record.status || '', 'Text'],
    ])),
    excelRow([['Total Activity', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], [Number(data.receivingNetTotal || 0), 'Currency', 'Number'], ['', 'Total'], ['', 'Total']]),
  ];

  const accountsReceivableRows = [
    excelRow([['Date & Time', 'Header'], ['Movement', 'Header'], ['Invoice No.', 'Header'], ['Customer', 'Header'], ['Method', 'Header'], ['Details', 'Header'], ['Amount', 'Header'], ['Balance', 'Header'], ['Status', 'Header']]),
    ...accountsReceivableData.map(record => excelRow([
      [record.date || '-', 'Text'],
      [record.action || '', 'Text'],
      [record.reference || '', 'Text'],
      [record.party || '', 'Text'],
      [record.method || '', 'Text'],
      [record.details || '', 'Text'],
      [Number(record.amount || 0), 'Currency', 'Number'],
      [Number(record.balance || 0), 'Currency', 'Number'],
      [record.status || '', 'Text'],
    ])),
    excelRow([['Collections', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], [Number(data.accountsReceivableCollectionTotal || 0), 'Currency', 'Number'], ['', 'Total'], ['', 'Total']]),
  ];

  const accountsPayableRows = [
    excelRow([['Date & Time', 'Header'], ['Movement', 'Header'], ['Reference', 'Header'], ['Receiving No.', 'Header'], ['Payee', 'Header'], ['Payment Method', 'Header'], ['Details', 'Header'], ['Amount', 'Header'], ['Remaining Balance', 'Header'], ['Status', 'Header']]),
    ...accountsPayableData.map(record => excelRow([
      [record.date || '-', 'Text'],
      [record.action || '', 'Text'],
      [record.reference || '', 'Text'],
      [record.relatedReference || '', 'Text'],
      [record.party || '', 'Text'],
      [record.method || '', 'Text'],
      [record.details || '', 'Text'],
      [Number(record.amount || 0), 'Currency', 'Number'],
      [Number(record.balance || 0), 'Currency', 'Number'],
      [record.status || '', 'Text'],
    ])),
    excelRow([['Total AP Payments', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], [Number(data.accountsPayablePaymentTotal || 0), 'Currency', 'Number'], ['', 'Total'], ['', 'Total']]),
  ];

  const transactionRows = [
    excelRow([['Invoice No.', 'Header'], ['Date & Time', 'Header'], ['Customer', 'Header'], ['Payment Method', 'Header'], ['Items', 'Header'], ['Total', 'Header'], ['Collected', 'Header'], ['Status', 'Header']]),
    ...transactionData.map(record => excelRow([
      [record.invoiceNo || '', 'Text'],
      [record.date || '', 'Text'],
      [record.customer || '', 'Text'],
      [record.method || '', 'Text'],
      [Number(record.items || 0), 'Number', 'Number'],
      [Number(record.total || 0), 'Currency', 'Number'],
      [Number(record.payment || 0), 'Currency', 'Number'],
      [record.status || '', 'Text'],
    ])),
    excelRow([['Total Sales', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], [Number(data.totalSales || 0), 'Currency', 'Number'], ['', 'Total'], ['', 'Total']]),
  ];

  const expenseRows = [
    excelRow([['Date', 'Header'], ['Category', 'Header'], ['Description', 'Header'], ['Payment Method', 'Header'], ['Reference', 'Header'], ['Status', 'Header'], ['Amount', 'Header']]),
    ...expenseData.map(record => excelRow([
      [record.date || '', 'Text'],
      [record.category || '', 'Text'],
      [record.description || '', 'Text'],
      [record.paymentMethod || '', 'Text'],
      [record.reference || '', 'Text'],
      [record.status || '', 'Text'],
      [Number(record.amount || 0), 'Currency', 'Number'],
    ])),
    excelRow([['Total Expenses', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], ['', 'Total'], [Number(data.expensesTotal || 0), 'Currency', 'Number']]),
  ];

  return buildExcelWorkbookXml([
    { name: 'Summary Dashboard', columns: [190, 150, 270], rows: summaryRows },
    { name: 'Sales by Category', columns: [190, 130, 130, 280], rows: categoryRows },
    { name: 'Payment Methods', columns: [180, 120, 130, 130, 280], rows: paymentRows },
    { name: 'Daily Sales Trend', columns: [150, 130, 280], rows: dailyRows },
    { name: 'Receiving Movements', columns: [145, 145, 130, 180, 260, 90, 120, 120, 100], rows: receivingRows },
    { name: 'Accounts Receivable', columns: [145, 145, 140, 180, 120, 220, 120, 120, 100], rows: accountsReceivableRows },
    { name: 'Accounts Payable', columns: [145, 145, 130, 130, 180, 140, 220, 120, 130, 100], rows: accountsPayableRows },
    { name: 'Sales Transactions', columns: [145, 155, 180, 140, 80, 120, 120, 100], rows: transactionRows },
    { name: 'Operating Expenses', columns: [110, 150, 230, 140, 140, 100, 120], rows: expenseRows },
  ]);
}

function exportDesignedExcelReport() {
  const data = getCurrentReportExportData();
  const xml = buildReportExcelXml(data);
  downloadTextFile(
    makeReportExportFileName(data, 'xls'),
    `\ufeff${xml}`,
    'application/vnd.ms-excel;charset=utf-8'
  );
  showNotice('Excel operations report exported successfully.', 'success');
}

/**
 * Handle Forgot Password action
 */
function setupForgotPassword() {
  const link = document.getElementById('forgot-password-link');
  const modal = document.getElementById('forgot-password-modal');
  const form = document.getElementById('forgot-password-form');
  const closeButton = document.getElementById('forgot-password-modal-close');
  const message = document.getElementById('security-recovery-message');
  const accountFields = document.getElementById('forgot-account-fields');
  const emailField = document.getElementById('forgot-email');
  const codeField = document.getElementById('forgot-recovery-code');
  const passwordField = document.getElementById('forgot-new-password');
  let legacyRecoveryRequired = false;
  const configure = () => {
    if (message && !legacyRecoveryRequired) message.textContent = 'Enter your account email and the private recovery code saved from Profile. Each code works once. If you have no code, an Admin can reset your password from Users.';
    if (accountFields) accountFields.hidden = legacyRecoveryRequired;
    if (emailField) emailField.required = !legacyRecoveryRequired;
    if (codeField) codeField.required = !legacyRecoveryRequired;
    if (passwordField) passwordField.minLength = legacyRecoveryRequired ? 12 : 8;
    if (closeButton) closeButton.hidden = legacyRecoveryRequired;
  };
  link?.addEventListener('click', event => {
    event.preventDefault();
    if (window.localAdminRegistrationTestMode) {
      showNotice('For this test session, sign in as your new Admin and reset passwords from Users.', 'info');
      return;
    }
    configure();
    if (emailField && !legacyRecoveryRequired) emailField.value = document.getElementById('login-username')?.value || '';
    modal?.classList.remove('hidden');
    (legacyRecoveryRequired ? passwordField : emailField)?.focus();
  });
  const clearSecrets = () => {
    if (codeField) codeField.value = '';
    if (passwordField) passwordField.value = '';
    const confirm = document.getElementById('forgot-reenter-password');
    if (confirm) confirm.value = '';
  };
  closeButton?.addEventListener('click', clearSecrets);
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    const password = passwordField?.value || '';
    const passwordConfirm = document.getElementById('forgot-reenter-password')?.value || '';
    const minimum = legacyRecoveryRequired ? 12 : 8;
    if (password.length < minimum) {
      showNotice('The new password must contain at least ' + minimum + ' characters.', 'error'); return;
    }
    if (password !== passwordConfirm) { showNotice('Passwords do not match.', 'error'); return; }
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const payload = { password, passwordConfirm, email: emailField?.value.trim() || '', recoveryCode: codeField?.value || '' };
      const reset = legacyRecoveryRequired ? window.electronAPI?.completeLegacyAdminRecovery : window.electronAPI?.resetAppUserPassword;
      if (!reset) throw new Error('Restart the updated desktop app to reset your password.');
      const result = await reset(payload);
      if (!result?.success) throw new Error('The password could not be reset.');
      legacyRecoveryRequired = false;
      form.reset(); configure(); modal?.classList.add('hidden');
      const loginUsername = document.getElementById('login-username');
      if (loginUsername) loginUsername.value = result.email || '';
      const loginPassword = document.getElementById('password');
      if (loginPassword) { loginPassword.value = ''; loginPassword.focus(); }
      showNotice('Password reset. Sign in with your new password, then save a new recovery code from Profile.', 'success');
    } catch (error) {
      showNotice(error.message || 'The password could not be reset.', 'error');
    } finally { if (submit) submit.disabled = false; }
  });
  window.electronAPI?.getSecurityRecoveryStatus?.().then(status => {
    legacyRecoveryRequired = status?.required === true;
    configure();
    if (!legacyRecoveryRequired) return;
    if (message) message.textContent = 'The public default password for ' + status.email + ' was disabled. Choose a new private password to reactivate this Admin account.';
    modal?.classList.remove('hidden');
  }).catch(error => { console.error('[app] Security recovery status could not be checked:', error); });
}

function setupSharedModalControls() {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const receipt = ['receipt-modal', 'checkout-modal']
      .map(id => document.getElementById(id))
      .find(modal => modal && !modal.classList.contains('hidden'));
    if (!receipt) return;
    event.preventDefault();
    receipt.classList.add('hidden');
    if (receipt.id === 'receipt-modal') {
      document.querySelector('#transactions-list-body tr[tabindex="0"]')?.focus();
    }
  });
  const closeBindings = [
    ['receipt-modal-close', 'receipt-modal'],
    ['receipt-modal-cancel', 'receipt-modal'],
    ['all-transactions-modal-close', 'all-transactions-modal'],
    ['all-low-stock-modal-close', 'all-low-stock-modal'],
    ['checkout-modal-close', 'checkout-modal'],
    ['all-movements-modal-close', 'all-movements-modal'],
    ['all-reports-modal-close', 'all-reports-modal'],
    ['logout-modal-cancel', 'logout-modal'],
    ['forgot-password-modal-close', 'forgot-password-modal'],
    ['supplier-select-modal-close', 'supplier-select-modal'],
  ];

  closeBindings.forEach(([buttonId, modalId]) => {
    const button = document.getElementById(buttonId);
    const modal = document.getElementById(modalId);
    if (!button || !modal) return;
    button.addEventListener('click', () => modal.classList.add('hidden'));
  });

  [
    ['receipt-modal-print', 'receipt-content'],
    ['checkout-print-receipt-btn', 'checkout-receipt-content'],
  ].forEach(([buttonId, contentId]) => {
    document.getElementById(buttonId)?.addEventListener('click', () => {
      printReceiptContent(contentId);
    });
  });
}

/**
 * Handle Logout action
 */
function setupLogout() {
  const logoutBtn = document.getElementById('logout-btn');
  const loginScreen = document.querySelector('.login-screen');
  const dashboardScreen = document.getElementById('dashboard-screen');
  const titlebar = document.querySelector('.titlebar');

  if (!logoutBtn || !loginScreen || !dashboardScreen || !titlebar) return;

  logoutBtn.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('logout-modal').classList.remove('hidden');
  });

  const confirmLogoutBtn = document.getElementById('confirm-logout-btn');
  if (confirmLogoutBtn) {
    confirmLogoutBtn.addEventListener('click', async () => {
      document.getElementById('logout-modal').classList.add('hidden');
      confirmLogoutBtn.disabled = true;

      try {
        await prepareForDataOperation('Finishing data saves');
        if (dbReady && currentUser.id) {
          await db.logLogout(
            currentUser.id,
            currentUser.username || currentUser.email || 'User',
            currentUser.role === 'admin' ? 'Admin' : 'Cashier',
          );
          await db.waitForPendingWrites();
        }
      } catch (err) {
        console.error('[app] Logout blocked by pending data:', err);
        setDataOperationOverlay('');
        confirmLogoutBtn.disabled = false;
        showNotice(
          err.message || 'Logout is blocked until pending data is saved safely.',
          'error',
        );
        return;
      }

      try {
        await saveRememberedAuthPreference(false);
      } catch (error) {
        console.warn('[app] Remembered login could not be cleared during logout:', error.message);
      }
      if (dbReady) db.logout();
      currentSessionRemembered = false;
      resetAdminProtectedRuntimeState();
      setDataOperationOverlay('');
      confirmLogoutBtn.disabled = false;

      // Clear session state
      currentUser = {
        id: '',
        username: '',
        role: '',
        fullname: '',
        phone: '',
        email: '',
        status: '',
        lastLogin: '',
      };

      // Hide dashboard and show login screen
      dashboardScreen.classList.add('hidden');
      loginScreen.classList.remove('hidden');
      applyRememberedLoginIdentity();

      // Remove in-app class from titlebar
      titlebar.classList.remove('in-app');

      // Reset dashboard header
      const dashHeader = document.querySelector('.dashboard-header h2');
      if (dashHeader) dashHeader.innerHTML = 'Dashboard';

      // Reset user badge
      const titleBadge = document.querySelector('.user-badge__name');
      if (titleBadge) titleBadge.textContent = 'Admin';

      // Reset status bar
      const footerUser = document.querySelector('.status-bar__user span');
      if (footerUser) footerUser.textContent = 'User: Admin';

      // Restore all sidebar items visibility
      document.querySelectorAll('.menu-item[data-role]').forEach(item => {
        item.classList.remove('menu-item--hidden');
      });
      // Ensure settings panels visibility resets on logout
      if (typeof applySettingsAccess === 'function') applySettingsAccess('');
      document.querySelectorAll('.menu-item:not(.logout-btn)').forEach(item => {
        item.classList.toggle('active', getViewKeyFromMenuItem(item) === 'dashboard');
      });
      showAppView('dashboard');

      showNotice('Logged out successfully.', 'info');
    });
  }
}

/**
 * Apply role-based access control to sidebar menu items
 * Admin: all items visible
 * Cashier: items with data-role="admin" are hidden
 */
function legacyApplyRoleAccess(role) {
  const adminOnlyItems = document.querySelectorAll('.menu-item[data-role="admin"]');

  if (role === 'admin') {
    // Show all admin-only items
    adminOnlyItems.forEach(item => {
      item.classList.remove('menu-item--hidden');
    });
    showNotice('Admin access granted — all features unlocked.', 'info');
  } else if (role === 'cashier') {
    // Hide admin-only items from cashier
    adminOnlyItems.forEach(item => {
      item.classList.add('menu-item--hidden');
    });
    showNotice('Cashier access granted — limited features available.', 'info');
  }
}

/**
 * Returns a time-appropriate greeting
 */
function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Sidebar navigation – switch active panel on menu click
 */
function legacySetupSidebarNavigation() {
  const menuItems = document.querySelectorAll('.menu-item:not(.logout-btn)');
  const viewDashboard = document.getElementById('view-dashboard');
  const viewPos = document.getElementById('view-pos');
  const viewProducts = document.getElementById('view-products');
  const viewInventory = document.getElementById('view-inventory');
  const viewReports = document.getElementById('view-reports');
  const viewTransactions = document.getElementById('view-transactions');
  const viewUsers = document.getElementById('view-users');
  const viewSettings = document.getElementById('view-settings');
  const viewPlaceholder = document.getElementById('view-placeholder');
  const placeholderTitle = document.getElementById('placeholder-title');

  const allViews = [viewDashboard, viewPos, viewProducts, viewInventory, viewReports, viewTransactions, viewUsers, viewSettings, viewPlaceholder];

  function hideAllViews() {
    allViews.forEach(v => { if (v) v.classList.add('hidden'); });
  }

  menuItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      menuItems.forEach(mi => mi.classList.remove('active'));
      item.classList.add('active');

      const label = item.textContent.trim();

      hideAllViews();

      // Switch views based on sidebar item selection
      if (label === 'Dashboard') {
        if (viewDashboard) viewDashboard.classList.remove('hidden');
      } else if (label === 'POS / Sales') {
        if (viewPos) viewPos.classList.remove('hidden');
        renderPosProducts();
      } else if (label === 'Products') {
        if (viewProducts) viewProducts.classList.remove('hidden');
        renderProductsList();
      } else if (label === 'Inventory') {
        if (viewInventory) viewInventory.classList.remove('hidden');
        updateInventoryStats();
        renderInventoryTable();
        renderInventoryMovements();
      } else if (label === 'Reports') {
        if (viewReports) viewReports.classList.remove('hidden');
        refreshReportsView();
      } else if (label === 'Transactions') {
        if (viewTransactions) viewTransactions.classList.remove('hidden');
        if (typeof renderTransactionsTable === 'function') renderTransactionsTable();
        if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut();
      } else if (label === 'Users') {
        if (viewUsers) viewUsers.classList.remove('hidden');
        updateUsersStats();
        renderUsersTable();
      } else if (label === 'Settings') {
        if (viewSettings) viewSettings.classList.remove('hidden');
      } else {
        if (viewPlaceholder) {
          viewPlaceholder.classList.remove('hidden');
          if (placeholderTitle) {
            placeholderTitle.textContent = label;
          }
        }
      }

      // Update dashboard header title to match active section
      const viewId = label === 'Dashboard' ? 'dashboard' : label === 'POS / Sales' ? 'pos' : label === 'Products' ? 'products' : label === 'Inventory' ? 'inventory' : label === 'Reports' ? 'reports' : label === 'Transactions' ? 'transactions' : label === 'Users' ? 'users' : label === 'Settings' ? 'settings' : 'placeholder';
      const dashHeader = document.querySelector('#view-' + viewId + ' .dashboard-header h2');
      const allHeaders = document.querySelectorAll('.dashboard-header h2');
      allHeaders.forEach(h => {
        const greeting = getGreeting();
        if (h.closest('#view-dashboard')) {
          if (label === 'Dashboard') {
            h.innerHTML = `${greeting}, <span class="username-highlight">${escapeHtml(getCurrentUserLabel())}</span> <span class="role-pill role-pill--${currentUser.role}">${getFormattedRole(currentUser.role)}</span>`;
          }
        }
      });
    });
  });
}

function getFormattedRole(role = currentUser.role) {
  const value = role || 'user';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function getViewKeyFromMenuItem(item) {
  if (!item) return 'placeholder';
  if (item.dataset.view) return item.dataset.view;

  const label = item.textContent.trim();
  const legacyMap = {
    'Dashboard': 'dashboard',
    'POS / Sales': 'pos',
    'Products': 'products',
    'Expenses': 'expenses',
    'Inventory': 'inventory',
    'Reports': 'reports',
    'Users': 'users',
    'Settings': 'settings',
    'Profile': 'profile',
  };
  return legacyMap[label] || 'placeholder';
}

function updateDashboardGreeting() {
  const dashHeader = document.querySelector('#view-dashboard .dashboard-header h2');
  if (!dashHeader) return;
  const greeting = getGreeting();
  const role = currentUser.role || 'user';
  dashHeader.innerHTML = `${greeting}, <span class="username-highlight">${escapeHtml(getCurrentUserLabel())}</span> <span class="role-pill role-pill--${role}">${getFormattedRole(role)}</span>`;
}

function setActiveSidebarItem(viewKey) {
  const menuItems = document.querySelectorAll('.menu-item:not(.logout-btn)');
  menuItems.forEach(item => item.classList.remove('active'));
  const targetItem = Array.from(menuItems).find(item => getViewKeyFromMenuItem(item) === viewKey);
  if (targetItem) targetItem.classList.add('active');
}

function showAppView(viewKey) {
  const viewMap = {
    dashboard: document.getElementById('view-dashboard'),
    pos: document.getElementById('view-pos'),

    products: document.getElementById('view-products'),
    expenses: document.getElementById('view-expenses'),
    inventory: document.getElementById('view-inventory'),
    reports: document.getElementById('view-reports'),
    transactions: document.getElementById('view-transactions'),
    'accounts-receivable': document.getElementById('view-accounts-receivable'),
    'accounts-payable': document.getElementById('view-accounts-payable'),
    'receiving-inventory': document.getElementById('view-receiving-inventory'),
    customers: document.getElementById('view-customers'),
    shifts: document.getElementById('view-shifts'),
    users: document.getElementById('view-users'),
    settings: document.getElementById('view-settings'),
    profile: document.getElementById('view-profile'),
    placeholder: document.getElementById('view-placeholder'),
  };

  Object.values(viewMap).forEach(view => {
    if (view) view.classList.add('hidden');
  });

  const targetView = viewMap[viewKey] || viewMap.placeholder;
  if (targetView) targetView.classList.remove('hidden');

  if (viewKey === 'dashboard') {
    updateDashboardGreeting();
    if (typeof updateDashboardStats === 'function') {
      updateDashboardStats();
    }

  } else if (viewKey === 'pos') {
    renderPosProducts();
    if (typeof soloPos.updatePosShiftIndicator === 'function') soloPos.updatePosShiftIndicator();
    if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
  } else if (viewKey === 'products') {
    renderProductsList();
  } else if (viewKey === 'expenses') {
    updateExpensesStats();
    renderExpensesTable();
    updateVoidedExpensesBadge();
  } else if (viewKey === 'inventory') {
    updateInventoryStats();
    renderInventoryTable();
    renderInventoryMovements();
    if (stockMovements.length === 0 && db.isAuthenticated() && !stockMovementsLoading) {
      loadStockMovementsFromDB({ critical: false });
    }
    if (typeof soloPos.updateReturnsHistoryBadge === 'function') soloPos.updateReturnsHistoryBadge();
  } else if (viewKey === 'reports') {
    refreshReportsView();
  } else if (viewKey === 'transactions') {
    if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
    if (typeof renderTransactionsTable === 'function') renderTransactionsTable();
    if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut();
    if (typeof soloPos.updateVoidedTransactionsBadge === 'function') soloPos.updateVoidedTransactionsBadge();
  } else if (viewKey === 'accounts-receivable') {
    renderAccountsReceivableTable();
  } else if (viewKey === 'accounts-payable') {
    renderAccountsPayable();
  } else if (viewKey === 'receiving-inventory') {
    renderReceivingInventory();
  } else if (viewKey === 'customers') {
    if (typeof soloPos.renderCustomersTable === 'function') soloPos.renderCustomersTable();
  } else if (viewKey === 'shifts') {
    if (typeof soloPos.renderShiftsTable === 'function') soloPos.renderShiftsTable();
    if (typeof soloPos.renderDrawerEventsTable === 'function') soloPos.renderDrawerEventsTable();
    if (typeof soloPos.updateActiveShiftBanner === 'function') soloPos.updateActiveShiftBanner();
  } else if (viewKey === 'users') {
    updateUsersStats();
    renderUsersTable();
  } else if (viewKey === 'profile') {
    renderProfilePage();
  } else if (viewKey === 'placeholder') {
    const placeholderTitle = document.getElementById('placeholder-title');
    if (placeholderTitle) placeholderTitle.textContent = 'Coming Soon';
  }
  requestAnimationFrame(syncPinnedTableColumns);
}

function navigateToView(viewKey) {
  const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
  const cashierAllowedViews = ['pos', 'inventory', 'profile', 'expenses', 'accounts-receivable', 'accounts-payable'];
  if (role === 'cashier' && !cashierAllowedViews.includes(viewKey)) {
    showNotice('Access denied: Cashiers cannot access this view.', 'error');
    viewKey = 'pos';
  }
  setActiveSidebarItem(viewKey);
  showAppView(viewKey);
}

function applyRoleAccess(role) {
  syncPosSaleDate({ reset: true });
  const isCashier = String(role || '').toLowerCase().trim() === 'cashier';
  const adminOnlyElements = document.querySelectorAll('[data-role="admin"], .admin-only, .admin-only-feature');

  if (!isCashier) {
    document.body.classList.add('role-admin');
    document.body.classList.remove('role-cashier');
    adminOnlyElements.forEach(item => {
      item.classList.remove('menu-item--hidden');
      item.classList.remove('hidden-for-cashier');
      if (item.dataset.hiddenByRole === 'true') {
        item.style.display = '';
        delete item.dataset.hiddenByRole;
      }
    });
    const activeItem = document.querySelector('.menu-item.active:not(.logout-btn)');
    if (!activeItem || activeItem.classList.contains('menu-item--hidden')) {
      navigateToView('dashboard');
    }
    showNotice('Admin access granted - all features unlocked.', 'info');
    return;
  }

  document.body.classList.add('role-cashier');
  document.body.classList.remove('role-admin');
  adminOnlyElements.forEach(item => {
    item.classList.add('menu-item--hidden');
    item.classList.add('hidden-for-cashier');
    item.style.display = 'none';
    item.dataset.hiddenByRole = 'true';
  });
  navigateToView('pos');
  showNotice('Cashier access granted.', 'info');
}

function setupSidebarNavigation() {
  const menuItems = document.querySelectorAll('.menu-item:not(.logout-btn)');
  menuItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      if (item.classList.contains('menu-item--hidden')) return;

      const viewKey = getViewKeyFromMenuItem(item);
      const cashierAllowedViews = ['pos', 'inventory', 'profile', 'expenses', 'accounts-receivable', 'accounts-payable'];
      if (currentUser.role === 'cashier' && !cashierAllowedViews.includes(viewKey)) {
        showNotice('Access denied: Cashiers cannot access this view.', 'error');
        navigateToView('pos');
        return;
      }

      navigateToView(viewKey);
    });
  });
}

/**
 * Escape HTML utility helper
 */
function escapeHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function productImagePlaceholderSvg() {
  return `
    <svg fill="none" stroke="#94a3b8" stroke-width="1.5" style="width: 32px; height: 32px;" viewBox="0 0 24 24">
      <rect height="18" rx="2" ry="2" width="18" x="3" y="3"></rect>
      <circle cx="8.5" cy="8.5" r="1.5"></circle>
      <polyline points="21 15 16 10 5 21"></polyline>
    </svg>
  `;
}

function isValidProductImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\/(png|jpe?g|webp);base64,/i.test(value);
}

function readProductImageStore() {
  const store = readBusinessDataset(BUSINESS_DATASET_KEYS.PRODUCT_IMAGES, {});
  return store && typeof store === 'object' && !Array.isArray(store) ? store : {};
}

function writeProductImageStore(store) {
  persistBusinessDataset(BUSINESS_DATASET_KEYS.PRODUCT_IMAGES, store);
}

function getStoredProductImage(id) {
  if (!id) return '';
  const image = readProductImageStore()[String(id)];
  return isValidProductImageDataUrl(image) ? image : '';
}

function setStoredProductImage(id, image) {
  if (!id) return;
  const store = readProductImageStore();
  if (isValidProductImageDataUrl(image)) {
    store[String(id)] = image;
  } else {
    delete store[String(id)];
  }
  writeProductImageStore(store);
}

function removeStoredProductImage(id) {
  if (!id) return;
  const store = readProductImageStore();
  delete store[String(id)];
  writeProductImageStore(store);
}

function getProductImage(product) {
  if (!product) return '';
  if (isValidProductImageDataUrl(product.image)) return product.image;
  return getStoredProductImage(product.id) || getStoredProductImage(product._pbId);
}

function renderProductThumbnail(product) {
  const image = getProductImage(product);
  if (image) {
    return `<img alt="${escapeHtml(product.name || 'Product image')}" src="${image}" />`;
  }
  return getProductIcon(product.category || '');
}

function setProductImagePreview(image = '') {
  const preview = document.getElementById('product-modal-image-preview');
  const hiddenInput = document.getElementById('product-modal-image');
  const safeImage = isValidProductImageDataUrl(image) ? image : '';

  if (hiddenInput) hiddenInput.value = safeImage;
  if (!preview) return;

  if (safeImage) {
    preview.innerHTML = `<img alt="Product image preview" src="${safeImage}" style="width: 100%; height: 100%; object-fit: cover;" />`;
  } else {
    preview.innerHTML = productImagePlaceholderSvg();
  }
}

function resizeImageFileToDataUrl(file, { maxSize = 320, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      reject(new Error('Please choose a PNG, JPG, or WebP image.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('The selected file is not a valid image.'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const outputType = file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';
        resolve(canvas.toDataURL(outputType, quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function compressDataUrlIfNeeded(dataUrl, { maxSize = 320, quality = 0.82 } = {}) {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return Promise.resolve(dataUrl || null);
  }
  // If already compact (<= 80 KB), avoid recompression
  if (dataUrl.length <= 80000) {
    return Promise.resolve(dataUrl);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function resizeSystemLogoFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!file || !allowedTypes.has(String(file.type || '').toLowerCase())) {
      reject(new Error('Choose a PNG, JPG, or WebP logo image.'));
      return;
    }
    if (Number(file.size || 0) > MAX_SYSTEM_LOGO_SOURCE_BYTES) {
      reject(new Error('The logo file must be 3 MB or smaller.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The logo image could not be read.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The selected logo is not a valid image.'));
      image.onload = () => {
        const renderLogo = (maxSize, quality) => {
          const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          context.clearRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          return canvas.toDataURL('image/webp', quality);
        };

        let logoDataUrl = renderLogo(800, 0.88);
        if (logoDataUrl.length > MAX_SYSTEM_LOGO_DATA_URL_LENGTH) {
          logoDataUrl = renderLogo(600, 0.78);
        }
        if (!isValidSystemLogoDataUrl(logoDataUrl)) {
          reject(new Error('The processed logo is too large. Choose a smaller image.'));
          return;
        }
        resolve(logoDataUrl);
      };
      image.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Render POS Catalog Products
 */
function renderPosProducts(filterText = '') {
  const listEl = document.getElementById('pos-product-list');
  if (!listEl) return;

  const query = filterText.toLowerCase().trim();
  const filtered = products.filter(createProductSearchMatcher(query));

  listEl.innerHTML = '';

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; color: #94a3b8; padding: 24px;">
          No products found matching "${escapeHtml(filterText)}"
        </td>
      </tr>
    `;
    const entriesInfo = document.getElementById('pos-entries-info');
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderPosProductsPagination(1, 1);
    return;
  }

  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / posProductsPageSize) || 1;
  
  // Make sure current page is valid
  if (posProductsCurrentPage > totalPages) posProductsCurrentPage = 1;
  
  const startIndex = (posProductsCurrentPage - 1) * posProductsPageSize;
  const endIndex = Math.min(startIndex + posProductsPageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  paginated.forEach(p => {
    const row = document.createElement('tr');

    const isLow = p.stock <= window.globalLowStockThreshold && p.stock > 0;
    const isOut = p.stock === 0;

    let stockClass = '';
    let stockLabel = formatSaleQuantity(p.stock, p.unit);
    if (isOut) {
      stockClass = 'low-stock';
      stockLabel = 'Out of Stock';
    } else if (isLow) {
      stockClass = 'low-stock';
      stockLabel = `${formatSaleQuantity(p.stock, p.unit)} (Low)`;
    }

    row.innerHTML = `
      <td class="pos-product-thumb-cell" style="cursor: pointer;" data-product-id="${p.id}">
        <div class="pos-product-thumb">${renderProductThumbnail(p)}</div>
      </td>
      <td class="product-info" style="cursor: pointer;" data-product-id="${p.id}">
        <span class="product-name">${escapeHtml(p.name)}</span>
        ${p.barcode ? `<span class="product-barcode">Barcode: ${escapeHtml(p.barcode)}</span>` : ''}
      </td>
      <td class="product-price">
        ${hasPiecePricing(p) ? `
          <div class="pos-dual-price"><span>Per ${escapeHtml(getProductUnitLabel(p.unit))}</span><strong>${formatCurrency(p.price)}</strong></div>
          <div class="pos-dual-price"><span>Per ${escapeHtml(p.subUnit ? getProductUnitLabel(p.subUnit) : (normalizeProductUnit(p.unit) === 'kilogram' ? 'Piece' : 'Kilo'))}</span><strong>${formatCurrency(p.piecePrice)}</strong></div>
          <label class="pos-sale-unit-control">
            <span>Customer buys</span>
            <select class="pos-sale-unit-select" data-id="${p.id}" aria-label="How the customer buys ${escapeHtml(p.name)}">
              <option value="${escapeHtml(normalizeProductUnit(p.unit))}">Per ${escapeHtml(getProductUnitLabel(p.unit))} — ${formatCurrency(p.price)}</option>
              <option value="${escapeHtml(p.subUnit ? normalizeProductUnit(p.subUnit) : (normalizeProductUnit(p.unit) === 'kilogram' ? 'piece' : 'kilo'))}">Per ${escapeHtml(p.subUnit ? getProductUnitLabel(p.subUnit) : (normalizeProductUnit(p.unit) === 'kilogram' ? 'Piece' : 'Kilo'))} — ${formatCurrency(p.piecePrice)}</option>
            </select>
          </label>
        ` : `
          <div style="font-weight: 700; ${(document.getElementById('cart-sale-type')?.value === 'Wholesale' && Number(p.wholesalePrice || 0) > 0) ? 'color: #0284c7;' : ''}">
            ${formatCurrency((document.getElementById('cart-sale-type')?.value === 'Wholesale' && Number(p.wholesalePrice || 0) > 0) ? Number(p.wholesalePrice) : Number(p.price || 0))} / ${escapeHtml(getUnitAbbreviation(p.unit))}
          </div>
          ${Number(p.wholesalePrice || 0) > 0 ? `
            <div style="font-size: 11px; margin-top: 3px; display: flex; align-items: center; gap: 4px;">
              <span style="background: ${document.getElementById('cart-sale-type')?.value === 'Wholesale' ? '#0284c7' : '#e0f2fe'}; color: ${document.getElementById('cart-sale-type')?.value === 'Wholesale' ? '#ffffff' : '#0369a1'}; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 700;">WHOLESALE</span>
              <span style="color: #0284c7; font-weight: 600;">${formatCurrency(p.wholesalePrice)}</span>
            </div>
          ` : ''}
        `}
      </td>
      <td class="product-stock ${stockClass}">${stockLabel}</td>
      <td style="text-align: center;">
        <button class="add-to-cart-btn" data-id="${p.id}" ${isOut && !isHistoricalStockAlreadyAdjusted() ? 'disabled' : ''} aria-label="Add to cart">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </td>
    `;
    listEl.appendChild(row);
  });

  listEl.querySelectorAll('[data-product-id]').forEach(el => {
    el.addEventListener('click', (e) => {
      const productId = el.dataset.productId;
      const saleUnit = el.closest('tr')?.querySelector('.pos-sale-unit-select')?.value;
      addToCart(productId, saleUnit);
    });
  });

  listEl.querySelectorAll('.add-to-cart-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const saleUnit = btn.closest('tr')?.querySelector('.pos-sale-unit-select')?.value;
      addToCart(id, saleUnit);
    });
  });

  const entriesInfo = document.getElementById('pos-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderPosProductsPagination(posProductsCurrentPage, totalPages);
}

function renderPosProductsPagination(currentPage, totalPages) {
  const container = document.getElementById('view-pos').querySelector('.pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  if (currentPage === 1) prevBtn.disabled = true;
  prevBtn.addEventListener('click', () => {
    if (posProductsCurrentPage > 1) {
      posProductsCurrentPage--;
      renderPosProducts(document.getElementById('pos-search')?.value || '');
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i++) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn ${i === currentPage ? 'page-btn--active' : ''}`;
    pageBtn.textContent = i;
    pageBtn.addEventListener('click', () => {
      posProductsCurrentPage = i;
      renderPosProducts(document.getElementById('pos-search')?.value || '');
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  if (currentPage === totalPages) nextBtn.disabled = true;
  nextBtn.addEventListener('click', () => {
    if (posProductsCurrentPage < totalPages) {
      posProductsCurrentPage++;
      renderPosProducts(document.getElementById('pos-search')?.value || '');
    }
  });
  container.appendChild(nextBtn);
}

/**
 * Add Product to Cart
 */
function getCartKey(productId, saleUnit) {
  return `${String(productId)}::${normalizeProductUnit(saleUnit)}`;
}

function getCartItemKey(item = {}) {
  return item.cartKey || getCartKey(item.id, item.saleUnit || item.unit);
}

function getSaleStockFactor(product = {}, saleUnit = product.unit) {
  const baseUnit = normalizeProductUnit(product.unit);
  const normalizedSaleUnit = normalizeProductUnit(saleUnit, baseUnit);
  if (normalizedSaleUnit !== baseUnit && Number(product.kgPerPiece || 0) > 0) {
    const ratio = Number(product.kgPerPiece);
    return ratio >= 1 ? (1 / ratio) : ratio;
  }
  return 1;
}

function getCartItemStockQty(item = {}, quantity = item.qty) {
  const factor = Number(item.stockQtyPerUnit || 1);
  return Math.round(Number(quantity || 0) * factor * 1000000) / 1000000;
}

function getReservedBaseStock(productId, excludeCartKey = '') {
  return cart.reduce((total, item) => {
    if (String(item.id) !== String(productId) || getCartItemKey(item) === excludeCartKey) return total;
    return total + getCartItemStockQty(item);
  }, 0);
}

function getMaxSaleQuantity(product, saleUnit, excludeCartKey = '') {
  if (typeof isHistoricalStockAlreadyAdjusted === 'function' && isHistoricalStockAlreadyAdjusted()) return Number.MAX_SAFE_INTEGER;
  const factor = getSaleStockFactor(product, saleUnit);
  if (!Number.isFinite(factor) || factor <= 0) return 0;
  const availableBaseStock = Math.max(
    0,
    Number(product.stock || 0) - getReservedBaseStock(product.id, excludeCartKey),
  );
  const rawMaximum = availableBaseStock / factor;
  return Math.floor((rawMaximum + 0.000000001) * 1000000) / 1000000;
}

function addToCart(productId, requestedSaleUnit = '') {
  const product = products.find(p => String(p.id) === String(productId));
  if (!product) return;

  if (product.stock <= 0 && !(typeof isHistoricalStockAlreadyAdjusted === 'function' && isHistoricalStockAlreadyAdjusted())) {
    showNotice('Item is out of stock.', 'error');
    return;
  }

  const baseUnit = normalizeProductUnit(product.unit);
  const saleUnit = normalizeProductUnit(requestedSaleUnit, baseUnit);
  if (saleUnit !== baseUnit && !hasPiecePricing(product)) {
    showNotice(`${product.name} is not configured for sale by ${getProductUnitLabel(saleUnit)}.`, 'error');
    return;
  }

  const saleTypeInput = document.getElementById('cart-sale-type');
  const isWholesaleSale = saleTypeInput ? saleTypeInput.value === 'Wholesale' : false;

  let price = 0;
  let isWholesale = false;
  if (saleUnit !== baseUnit && hasPiecePricing(product)) {
    price = Number(product.piecePrice || 0);
    isWholesale = false;
  } else if (isWholesaleSale && Number(product.wholesalePrice || 0) > 0) {
    price = Number(product.wholesalePrice);
    isWholesale = true;
  } else {
    price = Number(product.price || 0);
  }

  const stockQtyPerUnit = getSaleStockFactor(product, saleUnit);
  const cartKey = getCartKey(product.id, saleUnit);
  const cartItem = cart.find(item => getCartItemKey(item) === cartKey);
  const previousQty = Number(cartItem?.qty || 0);
  const maxQuantity = getMaxSaleQuantity(product, saleUnit, cartKey);
  const nextQty = cartItem ? previousQty + 1 : Math.min(1, maxQuantity);
  if (maxQuantity <= 0 || nextQty > maxQuantity + 0.000001) {
    showNotice(
      `Only ${formatSaleQuantity(maxQuantity, saleUnit)} of ${product.name} is available.`,
      'error',
    );
    return;
  }

  if (cartItem) {
    cartItem.qty = nextQty;
    cartItem.stockQty = getCartItemStockQty(cartItem);
    cartItem.price = price;
    cartItem.isWholesale = isWholesale;
    cartItem.saleType = isWholesale ? 'Wholesale' : 'Retail';
  } else {
    cart.push({
      id: product.id,
      cartKey,
      name: product.name,
      price,
      isWholesale,
      saleType: isWholesale ? 'Wholesale' : 'Retail',
      unitCost: Number(product.wholesalePrice || 0) * stockQtyPerUnit,
      qty: nextQty,
      maxStock: maxQuantity,
      unit: saleUnit,
      saleUnit,
      baseUnit,
      stockQtyPerUnit,
      stockQty: Math.round(nextQty * stockQtyPerUnit * 1000000) / 1000000,
      category: product.category || '',
      _pbId: product._pbId || product.id
    });
  }

  if (window.cartUndoStack) {
    window.cartUndoStack.push({ action: 'add', cartKey, previousQty });
  }

  showNotice(`Added ${product.name} by ${getProductUnitLabel(saleUnit)} to cart.`, 'success');
  renderCart();
  updateTotals();
}

/**
 * Render POS Shopping Cart
 */
function renderCart() {
  const cartListEl = document.getElementById('cart-items-list');
  const emptyMsgEl = document.getElementById('cart-empty-msg');
  if (!cartListEl) return;

  cartListEl.innerHTML = '';

  if (cart.length === 0) {
    if (emptyMsgEl) emptyMsgEl.classList.remove('hidden');
    return;
  }

  if (emptyMsgEl) emptyMsgEl.classList.add('hidden');

  cart.forEach(item => {
    const row = document.createElement('tr');
    const cartKey = getCartItemKey(item);

    if (item.originalPrice === undefined) {
      item.originalPrice = item.price;
    }

    const grossItemTotal = roundMoney(Number(item.price || 0) * Number(item.qty || 0));
    let lineDiscountAmount = 0;
    if (item.discountType === 'percent' && Number(item.discountValue) > 0) {
      lineDiscountAmount = roundMoney(grossItemTotal * (Number(item.discountValue) / 100));
    } else if (item.discountType === 'amount' && Number(item.discountValue) > 0) {
      lineDiscountAmount = roundMoney(Number(item.discountValue) * Number(item.qty || 0));
    }
    lineDiscountAmount = Math.min(grossItemTotal, lineDiscountAmount);
    item.lineDiscountTotal = lineDiscountAmount;
    const itemTotal = Math.max(0, roundMoney(grossItemTotal - lineDiscountAmount));

    const product = products.find(candidate => String(candidate.id) === String(item.id));
    const maxQuantity = product
      ? getMaxSaleQuantity(product, item.saleUnit || item.unit, cartKey)
      : Number(item.maxStock || item.qty);
    const quantityStep = '0.000001';

    const isWholesale = item.isWholesale || item.saleType === 'Wholesale';

    row.innerHTML = `
      <td>
        <span class="cart-item-name">${escapeHtml(item.name)}</span>
        <span class="cart-item-unit">
          Sold by ${escapeHtml(getProductUnitLabel(item.saleUnit || item.unit))}
          ${isWholesale ? `<span style="background: #e0f2fe; color: #0369a1; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 700; margin-left: 4px;">WHOLESALE</span>` : ''}
        </span>
        <div style="display: flex; align-items: center; gap: 6px; margin-top: 4px;">
          ${lineDiscountAmount > 0 ? `
            <button type="button" class="item-discount-btn item-discount-active cart-item-discount-trigger" data-key="${escapeHtml(cartKey)}" title="Click to edit item discount or price override">
              🏷️ -${formatCurrency(lineDiscountAmount)}
            </button>
          ` : `
            <button type="button" class="item-discount-btn cart-item-discount-trigger" data-key="${escapeHtml(cartKey)}" title="Click to add item discount or price override">
              🏷️ Disc / Override
            </button>
          `}
        </div>
      </td>
      <td style="text-align: center;">
        <div class="cart-qty-ctrl">
          <button class="cart-qty-btn cart-qty-btn--minus" data-key="${escapeHtml(cartKey)}">-</button>
          <input type="number" class="cart-qty-input" data-key="${escapeHtml(cartKey)}" value="${item.qty}" min="${quantityStep}" step="${quantityStep}" max="${maxQuantity}" style="width: 60px; text-align: center; border: 1px solid #cbd5e1; border-radius: 4px; padding: 4px;" />
          <button class="cart-qty-btn cart-qty-btn--plus" data-key="${escapeHtml(cartKey)}">+</button>
        </div>
      </td>
      <td class="cart-item-price" style="text-align: right;">
        <div class="cart-price-cell cart-price-override-trigger" data-key="${escapeHtml(cartKey)}" title="Click to override unit price or add discount">
          ${item.isPriceOverridden ? `
            <span style="font-size: 10px; text-decoration: line-through; color: #94a3b8;">${formatCurrency(item.originalPrice)}</span>
            <strong style="color: #ea580c;">${formatCurrency(item.price)}</strong>
            <span class="price-override-tag">OVERRIDE</span>
          ` : `
            <span>${formatCurrency(item.price)}</span>
          `}
        </div>
      </td>
      <td class="cart-item-total" style="text-align: right; font-weight: 700;">${formatCurrency(itemTotal)}</td>
      <td style="text-align: center;">
        <button class="cart-remove-btn" data-key="${escapeHtml(cartKey)}" aria-label="Remove item">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
        </button>
      </td>
    </tr>
    `;
    cartListEl.appendChild(row);
  });

  cartListEl.querySelectorAll('.cart-qty-btn--minus').forEach(btn => {
    btn.addEventListener('click', () => {
      updateCartQty(btn.dataset.key, -1);
    });
  });

  cartListEl.querySelectorAll('.cart-qty-btn--plus').forEach(btn => {
    btn.addEventListener('click', () => {
      updateCartQty(btn.dataset.key, 1);
    });
  });

  cartListEl.querySelectorAll('.cart-qty-input').forEach(input => {
    input.addEventListener('change', () => {
      const newQty = parseFloat(input.value);
      setCartQty(input.dataset.key, newQty);
    });
  });

  cartListEl.querySelectorAll('.cart-remove-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      removeFromCart(btn.dataset.key);
    });
  });

  cartListEl.querySelectorAll('.cart-price-override-trigger, .cart-item-discount-trigger').forEach(el => {
    el.addEventListener('click', () => {
      if (typeof soloPos.openItemDiscountOverrideModal === 'function') {
        soloPos.openItemDiscountOverrideModal(el.dataset.key);
      }
    });
  });
}

function updateCartQty(cartKey, delta) {
  const item = cart.find(candidate => getCartItemKey(candidate) === cartKey);
  if (!item) return;

  const newQty = item.qty + delta;
  if (newQty <= 0) {
    removeFromCart(cartKey);
    return;
  }

  setCartQty(cartKey, newQty);
}

function setCartQty(cartKey, newQty) {
  const item = cart.find(candidate => getCartItemKey(candidate) === cartKey);
  if (!item) return;

  if (isNaN(newQty) || newQty <= 0) {
    removeFromCart(cartKey);
    return;
  }

  const saleUnit = normalizeProductUnit(item.saleUnit || item.unit);

  const product = products.find(candidate => String(candidate.id) === String(item.id));
  const maxQuantity = product
    ? getMaxSaleQuantity(product, saleUnit, cartKey)
    : Number(item.maxStock || 0);
  if (newQty > maxQuantity + 0.000001) {
    showNotice(`Only ${formatSaleQuantity(maxQuantity, saleUnit)} is available in stock.`, 'error');
    renderCart();
    return;
  }

  item.qty = newQty;
  item.stockQty = getCartItemStockQty(item);
  const grossItemTotal = roundMoney(Number(item.price || 0) * Number(item.qty || 0));
  if (Number(item.discountValue || 0) > 0) {
    let disc = 0;
    if (item.discountType === 'percent') {
      disc = roundMoney(grossItemTotal * (Number(item.discountValue) / 100));
    } else {
      disc = roundMoney(Number(item.discountValue) * Number(item.qty || 0));
    }
    item.lineDiscountTotal = Math.min(grossItemTotal, disc);
  } else {
    item.lineDiscountTotal = 0;
  }
  renderCart();
  updateTotals();
}

function removeFromCart(cartKey) {
  const index = cart.findIndex(item => getCartItemKey(item) === cartKey);
  if (index !== -1) {
    const removedItem = { ...cart[index] };
    const itemName = removedItem.name;
    cart.splice(index, 1);

    if (window.cartUndoStack) {
      window.cartUndoStack.push({ action: 'remove', item: removedItem });
    }

    showNotice(`Removed ${itemName} from cart.`, 'info');
    renderCart();
    updateTotals();
  }
}

function getPosDiscountAmount({ normalizeInput = false } = {}) {
  const discountInput = document.getElementById('cart-discount');
  const parsed = Number(discountInput?.value || 0);
  const discountAmount = roundMoney(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
  if (normalizeInput && discountInput) {
    discountInput.value = discountAmount.toFixed(2);
  }
  return discountAmount;
}

function getPosDeliveryFee({ normalizeInput = false } = {}) {
  const deliveryFeeInput = document.getElementById('cart-delivery-fee');
  const parsed = Number(deliveryFeeInput?.value || 0);
  const deliveryFee = roundMoney(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
  if (normalizeInput && deliveryFeeInput) {
    deliveryFeeInput.value = deliveryFee.toFixed(2);
  }
  return deliveryFee;
}

async function refreshCartPrices({ silent = false } = {}) {
  if (!Array.isArray(cart) || cart.length === 0) {
    if (!silent) showNotice('Cart is empty. Nothing to refresh.', 'info');
    return 0;
  }
  const saleTypeInput = document.getElementById('cart-sale-type');
  const isWholesaleSale = saleTypeInput ? saleTypeInput.value === 'Wholesale' : false;

  let changedCount = 0;
  cart.forEach(item => {
    if (item.isPriceOverridden) return;
    const prod = products.find(p => String(p.id) === String(item.id) || String(p._pbId) === String(item.id));
    if (!prod) return;

    const baseUnit = normalizeProductUnit(prod.unit);
    const saleUnit = normalizeProductUnit(item.saleUnit || item.unit, baseUnit);
    const isLooseSubUnit = saleUnit !== baseUnit && hasPiecePricing(prod);

    let nextPrice = 0;
    if (isLooseSubUnit) {
      nextPrice = Number(prod.piecePrice || 0);
      item.isWholesale = false;
      item.saleType = 'Retail';
    } else if (isWholesaleSale && Number(prod.wholesalePrice || 0) > 0) {
      nextPrice = Number(prod.wholesalePrice);
      item.isWholesale = true;
      item.saleType = 'Wholesale';
    } else {
      nextPrice = Number(prod.price || 0);
      item.isWholesale = false;
      item.saleType = 'Retail';
    }

    if (Math.abs(Number(item.price || 0) - nextPrice) > 0.000001) {
      item.price = nextPrice;
      item.originalPrice = nextPrice;
      changedCount += 1;
    }
  });

  renderCart();
  updateTotals();

  if (!silent) {
    if (changedCount > 0) {
      showNotice(`Updated ${changedCount} item price(s) from product catalog.`, 'info');
    } else {
      showNotice('Cart prices are up to date.', 'info');
    }
  }
  return changedCount;
}

function calculatePosCartTotals(
  discountAmount = getPosDiscountAmount(),
  deliveryFee = getPosDeliveryFee(),
) {
  const rawSubtotal = roundMoney(cart.reduce(
    (sum, item) => sum + roundMoney(Number(item.price || 0) * Number(item.qty || 0)),
    0,
  ));
  const lineDiscountsTotal = roundMoney(cart.reduce(
    (sum, item) => sum + roundMoney(Number(item.lineDiscountTotal || 0)),
    0,
  ));
  const merchandiseNetBeforeOrderDiscount = Math.max(0, roundMoney(rawSubtotal - lineDiscountsTotal));

  const totalOrderDeduction = roundMoney((Number(discountAmount) || 0) + (Number(posRedeemedLoyalty) || 0));
  const safeOrderDiscountAmount = roundMoney(Math.min(
    merchandiseNetBeforeOrderDiscount,
    Math.max(0, totalOrderDeduction),
  ));
  const totalCombinedDiscount = roundMoney(lineDiscountsTotal + safeOrderDiscountAmount);
  const merchandiseNet = roundMoney(Math.max(0, merchandiseNetBeforeOrderDiscount - safeOrderDiscountAmount));
  const safeDeliveryFee = roundMoney(Math.max(0, Number(deliveryFee) || 0));
  const total = roundMoney(merchandiseNet + safeDeliveryFee);
  return {
    rawSubtotal,
    lineDiscountsTotal,
    subtotal: rawSubtotal,
    netSubtotal: merchandiseNetBeforeOrderDiscount,
    discountPercent: 0,
    discountAmount: totalCombinedDiscount,
    orderDiscountAmount: safeOrderDiscountAmount,
    loyaltyRedeemed: Number(posRedeemedLoyalty) || 0,
    merchandiseNet,
    deliveryFee: safeDeliveryFee,
    total,
  };
}

function updateTotals() {
  const subtotalEl = document.getElementById('cart-subtotal');
  const lineDiscountRow = document.getElementById('cart-line-discount-row');
  const lineDiscountVal = document.getElementById('cart-line-discount');
  const totalEl = document.getElementById('cart-total');
  const paymentInput = document.getElementById('cart-payment-input');
  const changeEl = document.getElementById('cart-change');
  const payBtn = document.getElementById('pos-pay-btn') || document.getElementById('pos-checkout-btn');

  if (posSeniorPwdDiscount) {
    const rawSub = roundMoney(cart.reduce(
      (sum, item) => sum + roundMoney(Number(item.price || 0) * Number(item.qty || 0)),
      0,
    ));
    const lineDiscs = roundMoney(cart.reduce(
      (sum, item) => sum + roundMoney(Number(item.lineDiscountTotal || 0)),
      0,
    ));
    const currentSub = Math.max(0, roundMoney(rawSub - lineDiscs));
    if (currentSub <= 0) {
      posSeniorPwdDiscount = null;
      const discountInput = document.getElementById('cart-discount');
      if (discountInput) discountInput.value = '0.00';
    } else {
      const vatExempt = roundMoney(currentSub / 1.12);
      const vatBackout = roundMoney(currentSub - vatExempt);
      const senior20 = roundMoney(vatExempt * 0.20);
      const totalDeduction = roundMoney(vatBackout + senior20);
      posSeniorPwdDiscount.subtotal = currentSub;
      posSeniorPwdDiscount.vatExempt = vatExempt;
      posSeniorPwdDiscount.vatBackout = vatBackout;
      posSeniorPwdDiscount.senior20 = senior20;
      posSeniorPwdDiscount.totalDeduction = totalDeduction;
      const discountInput = document.getElementById('cart-discount');
      if (discountInput) {
        discountInput.value = totalDeduction.toFixed(2);
      }
    }
  }

  if (!totalEl || !changeEl) return;

  const { rawSubtotal, lineDiscountsTotal, total } = calculatePosCartTotals();
  if (subtotalEl) subtotalEl.textContent = formatCurrency(rawSubtotal);
  if (lineDiscountRow && lineDiscountVal) {
    if (lineDiscountsTotal > 0) {
      lineDiscountRow.style.display = 'flex';
      lineDiscountVal.textContent = `-${formatCurrency(lineDiscountsTotal)}`;
    } else {
      lineDiscountRow.style.display = 'none';
    }
  }
  totalEl.textContent = formatCurrency(total);

  let payment = 0;
  if (paymentInput) {
    payment = parseFloat(paymentInput.value) || 0;
    if (payment < 0) {
      payment = 0;
      paymentInput.value = 0;
    }
  }

  let change = 0;
  if (cart.length > 0 && payment >= total) {
    change = roundMoney(Math.max(0, payment - total));
  }
  changeEl.textContent = formatCurrency(change);

  if (payBtn) {
    if (cart.length > 0 && payment >= total) {
      payBtn.disabled = false;
    } else {
      payBtn.disabled = true;
    }
  }

  const dueDateRow = document.getElementById('cart-due-date-row');
  if (dueDateRow) {
    if (cart.length > 0 && payment < total) {
      dueDateRow.style.display = 'flex';
      const dueDateInput = document.getElementById('cart-due-date-input');
      if (dueDateInput) {
        dueDateInput.min = document.getElementById('cart-sale-date')?.value || saleDates.getStoreDate();
      }
      if (payBtn) payBtn.disabled = false;
    } else {
      dueDateRow.style.display = 'none';
    }
  }
}

function buildLocalTransaction(transactionData, createdRecord = null) {
  const createdAt = transactionData.occurredAt || transactionData.createdAt || createdRecord?.createdAt || createdRecord?.created || new Date().toISOString();
  const updatedAt = createdRecord?.updated || createdAt;
  return {
    _pbId: createdRecord?.id || transactionData._pbId || '',
    id: transactionData.transactionNo,
    createdAt,
    occurredAt: transactionData.occurredAt || createdAt,
    recordedAt: transactionData.recordedAt || transactionData.items?.[0]?.recordedAt || createdRecord?.recordedAt || createdRecord?.created || '',
    paymentReceivedAt: transactionData.paymentReceivedAt || transactionData.items?.[0]?.paymentReceivedAt || '',
    updatedAt,
    date: new Date(createdAt).toLocaleString(),
    customer: transactionData.customer,
    cashier: transactionData.cashier,
    method: transactionData.method,
    referenceNo: String(transactionData.referenceNo || createdRecord?.referenceNo || transactionData.items?.[0]?.referenceNo || '').trim(),
    shiftId: String(transactionData.shiftId || createdRecord?.shiftId || transactionData.items?.[0]?.shiftId || '').trim(),
    itemsCount: transactionData.itemsCount,
    status: transactionData.status,
    paymentStatus: transactionData.paymentStatus || (Number(transactionData.payment || 0) < Number(transactionData.total || 0) ? 'Unpaid' : 'Paid'),
    dueDate: transactionData.dueDate || transactionData.items?.[0]?.dueDate || '',
    posted: Boolean(transactionData.posted || transactionData.items?.[0]?.posted),
    postedAt: transactionData.postedAt || transactionData.items?.[0]?.postedAt || '',
    subtotal: Number(transactionData.subtotal || 0) > 0 || Number(transactionData.total || 0) === 0
      ? Number(transactionData.subtotal || 0)
      : Number(transactionData.total || 0),
    discountPercent: Number(transactionData.discountPercent || 0),
    discountAmount: Number(transactionData.discountAmount || 0),
    deliveryFee: Number(transactionData.deliveryFee || 0),
    total: transactionData.total,
    payment: transactionData.payment,
    change: transactionData.change,
    items: transactionData.items,
    html: transactionData.receiptHtml || '',
    receiptHtml: transactionData.receiptHtml || '',
  };
}

function refreshAfterSale(filterText = '') {
  rebuildTransactionIndex();
  if (typeof renderTransactionsTable === 'function') renderTransactionsTable();
  if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut();
  if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
  if (typeof renderProductsList === 'function') renderProductsList();
  if (typeof updateDashboardStats === 'function') updateDashboardStats();
  if (typeof updateLoginOpsMonitor === 'function') updateLoginOpsMonitor();
  renderPosProducts(filterText);
  refreshReportsView();
}

function normalizeBarcodeValue(value = '') {
  return String(value || '').trim();
}

function getProductSearchText(product = {}) {
  return [
    product.name,
    product.barcode,
    product.code,
    product.category,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function findProductByBarcode(value = '') {
  const normalizedValue = normalizeBarcodeValue(value);
  if (!normalizedValue) return null;

  return products.find(product =>
    normalizeBarcodeValue(product.barcode) === normalizedValue ||
    getProductCodeKey(product.code) === getProductCodeKey(normalizedValue)
  ) || null;
}

function resetPosScannerBuffer() {
  posScannerBuffer = '';
  posScannerLastKeyAt = 0;
  if (posScannerResetTimer) {
    clearTimeout(posScannerResetTimer);
    posScannerResetTimer = null;
  }
}

function schedulePosScannerBufferReset() {
  if (posScannerResetTimer) clearTimeout(posScannerResetTimer);
  posScannerResetTimer = setTimeout(() => {
    posScannerBuffer = '';
    posScannerResetTimer = null;
  }, POS_SCANNER_IDLE_RESET_MS);
}

function isPosViewVisible() {
  const posView = document.getElementById('view-pos');
  return !!posView && !posView.classList.contains('hidden');
}

function handlePosBarcodeScan(rawValue, { showNotFoundNotice = true, clearSearch = true } = {}) {
  const scannedValue = normalizeBarcodeValue(rawValue);
  if (!scannedValue) return false;

  const matchedProduct = findProductByBarcode(scannedValue);
  if (!matchedProduct) {
    if (showNotFoundNotice) {
      showNotice(`No product found for barcode "${scannedValue}".`, 'error');
    }
    return false;
  }

  addToCart(matchedProduct.id);

  if (clearSearch) {
    const searchInput = document.getElementById('pos-search');
    if (searchInput) searchInput.value = '';
    renderPosProducts('');
  }

  return true;
}

function clearCheckoutFields(paymentInput, customerInput) {
  cart = [];
  posRedeemedLoyalty = 0;
  posSeniorPwdDiscount = null;
  posMatchedCustomer = null;
  const loyaltyWrap = document.getElementById('cart-customer-loyalty-wrap');
  if (loyaltyWrap) loyaltyWrap.classList.add('hidden');
  const redeemedText = document.getElementById('cart-customer-redeemed-text');
  if (redeemedText) redeemedText.classList.add('hidden');
  if (paymentInput) paymentInput.value = '';
  if (customerInput) customerInput.value = '';
  const saleTypeInput = document.getElementById('cart-sale-type');
  if (saleTypeInput) saleTypeInput.value = 'Retail';
  const cartPaymentInput = document.getElementById('cart-payment-input');
  if (cartPaymentInput) cartPaymentInput.value = '0';
  const cartDueDateInput = document.getElementById('cart-due-date-input');
  if (cartDueDateInput) cartDueDateInput.value = '';
  syncPosSaleDate({ reset: true });
  const discountInput = document.getElementById('cart-discount');
  if (discountInput) discountInput.value = '0';
  const deliveryFeeInput = document.getElementById('cart-delivery-fee');
  if (deliveryFeeInput) deliveryFeeInput.value = '0';
  const cartMethod = document.getElementById('cart-payment-method');
  const defaultCashMethod = cartMethod ? [...cartMethod.options].find(option => isCashPaymentMethod(option.value))?.value : '';
  if (cartMethod && defaultCashMethod && cartMethod.value !== defaultCashMethod) {
    cartMethod.value = defaultCashMethod;
    cartMethod.dispatchEvent(new Event('change'));
  }
  const refInput = document.getElementById('cart-payment-ref-input');
  if (refInput) refInput.value = '';
  const refWrap = document.getElementById('cart-payment-ref-wrap');
  if (refWrap) refWrap.style.display = 'none';
  renderCart();
  updateTotals();
}

function getPendingPosSubmission(details = {}) {
  const fingerprint = JSON.stringify({
    customer: String(details.customer || '').trim(),
    cashier: String(details.cashier || '').trim(),
    method: String(details.method || '').trim(),
    referenceNo: String(details.referenceNo || '').trim(),
    discountAmount: Number(details.discountAmount || 0).toFixed(2),
    loyaltyRedeemed: Number(details.loyaltyRedeemed || 0),
    deliveryFee: Number(details.deliveryFee || 0).toFixed(2),
    total: Number(details.total || 0).toFixed(2),
    payment: Number(details.payment || 0).toFixed(2),
    change: Number(details.change || 0).toFixed(2),
    paymentStatus: String(details.paymentStatus || 'Paid'),
    dueDate: String(details.dueDate || ''),
    saleDate: String(details.saleDate || ''),
    paymentReceivedToday: details.paymentReceivedToday,
    stockAlreadyAdjusted: details.stockAlreadyAdjusted,
    items: (details.items || []).map(item => ({
      id: String(item.id || item._pbId || ''),
      name: String(item.name || ''),
      qty: Number(item.qty || 0),
      price: Number(item.price || 0).toFixed(2),
      saleUnit: normalizeProductUnit(item.saleUnit || item.unit),
      stockQty: Number(item.stockQty || getCartItemStockQty(item)).toFixed(6),
    })),
  });

  if (!pendingPosSubmission || pendingPosSubmission.fingerprint !== fingerprint) {
    const now = new Date();
    pendingPosSubmission = {
      fingerprint,
      transactionNo: `TRX-${now.getFullYear()}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      createdAt: now.toISOString(),
    };
  }

  return pendingPosSubmission;
}

function confirmPendingPosSubmission(transactionNo) {
  if (
    pendingPosSubmission
    && String(pendingPosSubmission.transactionNo) === String(transactionNo)
  ) {
    pendingPosSubmission = null;
  }
}

async function persistCompletedSale(transactionData) {
  const finishWorkflow = beginDataWorkflow();
  try {
  return await runSerializedInventoryWorkflow(async () => {
  assertOperationalDataReady();
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected. The sale was not completed.');
  }
  const occurredAt = transactionData.occurredAt || transactionData.createdAt || new Date().toISOString();
  const dueDateSource = String(transactionData.dueDate || '').trim();
  const dueDateValue = /^\d{4}-\d{2}-\d{2}$/.test(dueDateSource)
    ? `${dueDateSource}T00:00:00`
    : dueDateSource;
  const parsedDueDate = dueDateValue ? new Date(dueDateValue) : null;
  const normalizedDueDate = parsedDueDate && !Number.isNaN(parsedDueDate.getTime())
    ? parsedDueDate.toISOString()
    : '';
  const transactionPayload = {
    ...transactionData,
    items: transactionData.items.map(item => ({
      ...item,
      saleUnit: normalizeProductUnit(item.saleUnit || item.unit),
      unit: normalizeProductUnit(item.saleUnit || item.unit),
      baseUnit: normalizeProductUnit(item.baseUnit || item.unit),
      stockQty: Number(item.stockQty || getCartItemStockQty(item)),
    })),
    paymentStatus: transactionData.paymentStatus || 'Paid',
    occurredAt,
    dueDate: normalizedDueDate,
  };

  if (transactionPayload.items.length > 0) {
    transactionPayload.items[0].paymentStatus = transactionPayload.paymentStatus;
    if (transactionPayload.dueDate) {
      transactionPayload.items[0].dueDate = transactionPayload.dueDate;
    }
  }
  const stockPlansByProduct = new Map();
  for (const item of transactionPayload.items) {
    const product = products.find(candidate => String(candidate.id) === String(item.id));
    if (!product || !product._pbId) {
      throw new Error(`Product "${item.name || item.id}" is not linked to PocketBase. Refresh products and try again.`);
    }
    const quantity = Number(item.stockQty || item.qty || 0);
    const key = String(product._pbId);
    const plan = stockPlansByProduct.get(key) || {
      product,
      oldStock: Number(product.stock || 0),
      quantity: 0,
    };
    plan.quantity = Math.round((plan.quantity + quantity) * 1000000) / 1000000;
    stockPlansByProduct.set(key, plan);
  }

  const stockPlans = [...stockPlansByProduct.values()].map(plan => ({
    ...plan,
    newStock: transactionPayload.stockAlreadyAdjusted ? plan.oldStock : Math.round((plan.oldStock - plan.quantity) * 1000000) / 1000000,
  }));
  const insufficientPlan = stockPlans.find(plan => plan.quantity <= 0 || plan.newStock < 0);
  if (insufficientPlan) {
    throw new Error(`Insufficient stock for "${insufficientPlan.product.name}". Refresh inventory and try again.`);
  }

  if (!window.electronAPI?.completePosSale) {
    throw new Error('The secure checkout service is unavailable. Restart the desktop app.');
  }
  let completion;
  try {
    completion = await window.electronAPI.completePosSale({
      authToken: db.getAuthToken(),
      transaction: transactionPayload,
    });
  } catch (err) {
    throw new Error(`Sale was not completed and no inventory was changed: ${err.message || err}`);
  }
  const createdRecord = completion?.transaction;
  if (!createdRecord?.id) {
    throw new Error('PocketBase did not confirm the completed sale.');
  }
  const committedStockById = new Map(
    (completion.stockResults || []).map(result => [String(result.productId), Number(result.stock)]),
  );
  stockPlans.forEach((plan) => {
    const committedStock = committedStockById.get(String(plan.product._pbId));
    if (Number.isFinite(committedStock)) plan.newStock = committedStock;
  });

  const localTransaction = buildLocalTransaction({
    ...transactionPayload,
    ...createdRecord,
    receiptHtml: transactionPayload.receiptHtml || '',
  }, createdRecord);
  localTransaction.paymentStatus = createdRecord.paymentStatus || transactionPayload.paymentStatus || 'Paid';
  try {
    for (const plan of (createdRecord.items?.[0]?.stockDeducted === false ? [] : stockPlans)) {
      plan.product.stock = plan.newStock;
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      stockMovements.unshift({
        createdAt: now.toISOString(),
        type: 'out',
        productId: plan.product.id || plan.product._pbId || '',
        product: plan.product.name,
        qty: plan.quantity,
        unit: plan.product.unit || 'piece',
        time: `${dateStr} ${timeStr}`,
        by: transactionPayload.cashier || 'Admin'
      });
    }

    transactionsList.unshift(localTransaction);

    if (
      String(db.getAuthUser()?.role || '').toLowerCase() === 'admin'
      && isAccountsReceivableMovement(localTransaction)
    ) {
      const receivable = getAccountsReceivableRow(localTransaction);
      addReportMovement({
        eventKey: `ar:${receivable.id}:created`,
        type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
        action: 'Credit Sale',
        date: getTransactionDate(localTransaction, true) || new Date(),
        source: 'POS',
        reference: receivable.invoiceNo,
        party: receivable.customer,
        method: receivable.method,
        details: `Due ${formatShortDate(receivable.dueDate)}`,
        amount: receivable.netDue,
        balance: receivable.netDue,
        status: receivable.accountStatus,
        dueDate: receivable.dueDate?.toISOString?.() || '',
      });
    }
    refreshAfterSale(document.getElementById('pos-search')?.value || '');
    updateSalesListingStats();
    if (typeof renderSalesListingTable === 'function') renderSalesListingTable();

    // ── Solo POS Expansion Post-Commit Triggers ──
    const saleTotal = Number(localTransaction.total || 0);

    // 1. Update Active Cashier Shift
    if (activeCashierShift && activeCashierShift.status === 'Open'
      && localTransaction.items?.[0]?.paymentReceivedToday !== false) {
      const isCash = isCashPaymentMethod(localTransaction.paymentMethod || localTransaction.method);
      const paidAmount = Number(localTransaction.payment || 0);
      const actualCollected = paidAmount >= saleTotal ? saleTotal : Math.max(0, paidAmount);

      if (isCash) {
        activeCashierShift.cashSalesTotal = roundMoney(Number(activeCashierShift.cashSalesTotal || 0) + actualCollected);
      } else {
        activeCashierShift.nonCashSalesTotal = roundMoney(Number(activeCashierShift.nonCashSalesTotal || 0) + actualCollected);
      }
      activeCashierShift.expectedCash = roundMoney(
        Number(activeCashierShift.startingFloat || 0) +
        Number(activeCashierShift.cashSalesTotal || 0) +
        Number(activeCashierShift.payInTotal || 0) -
        Number(activeCashierShift.payOutTotal || 0)
      );

      const shifts = cashShiftRecords || [];
      const shiftIdx = shifts.findIndex(s => s.id === activeCashierShift.id);
      if (shiftIdx !== -1) shifts[shiftIdx] = { ...activeCashierShift };
      saveBusinessDatasetsAtomically([[BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts]]).catch(console.error);
      if (typeof soloPos.updatePosShiftIndicator === 'function') soloPos.updatePosShiftIndicator();
      if (typeof soloPos.updateActiveShiftBanner === 'function') soloPos.updateActiveShiftBanner();
    }

    // 2. Accrue Customer Loyalty Points & Update AR Balance
    const customerName = String(localTransaction.customer || '').trim();
    if (customerName) {
      const targetCustomer = customerRecords.find(c => !c.deletedAt && (
        String(c.name || '').toLowerCase() === customerName.toLowerCase() ||
        (posMatchedCustomer && c.id === posMatchedCustomer.id) ||
        [...(c.previousNames || []), ...(c.aliases || [])].some(alias => String(alias).toLowerCase() === customerName.toLowerCase())
      ));
      if (targetCustomer) {
        const earnedPoints = Math.floor(saleTotal / 200); // 1 point per ₱200
        const netPointsChange = earnedPoints - (Number(posRedeemedLoyalty) || 0);
        targetCustomer.loyaltyPoints = Math.max(0, Number(targetCustomer.loyaltyPoints || 0) + netPointsChange);
        targetCustomer.totalSpent = roundMoney(Number(targetCustomer.totalSpent || 0) + saleTotal);
        if (localTransaction.paymentStatus === 'Unpaid') {
          const unpaidAmount = roundMoney(saleTotal - Number(localTransaction.payment || 0));
          targetCustomer.currentBalance = roundMoney(Number(targetCustomer.currentBalance || 0) + unpaidAmount);
        }
        saveBusinessDatasetsAtomically([[BUSINESS_DATASET_KEYS.CUSTOMERS, customerRecords]]).catch(console.error);
        if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
      } else if (customerName.toLowerCase() !== 'walk-in customer') {
        const unpaidAmount = localTransaction.paymentStatus === 'Unpaid' ? roundMoney(saleTotal - Number(localTransaction.payment || 0)) : 0;
        customerRecords.push({
          id: `CUST-${Date.now()}`,
          name: customerName,
          phone: '',
          address: '',
          creditLimit: 100000,
          currentBalance: unpaidAmount,
          loyaltyPoints: Math.floor(saleTotal / 200),
          totalSpent: roundMoney(saleTotal),
          notes: 'Auto-registered from POS checkout',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        saveBusinessDatasetsAtomically([[BUSINESS_DATASET_KEYS.CUSTOMERS, customerRecords]]).catch(console.error);
        if (typeof soloPos.populatePosCustomerDatalist === 'function') soloPos.populatePosCustomerDatalist();
        if (typeof soloPos.renderCustomersTable === 'function') soloPos.renderCustomersTable();
      }
    }

    // 3. Reset POS state
    posRedeemedLoyalty = 0;
    posSeniorPwdDiscount = null;
    posMatchedCustomer = null;
    const loyaltyWrap = document.getElementById('cart-customer-loyalty-wrap');
    if (loyaltyWrap) loyaltyWrap.classList.add('hidden');
    const redeemedText = document.getElementById('cart-customer-redeemed-text');
    if (redeemedText) redeemedText.classList.add('hidden');
  } catch (postCommitError) {
    console.error('[app] Sale committed, but the local view could not refresh:', postCommitError);
    showNotice('Sale saved successfully. Reloading the screen to confirm the committed data.', 'info');
    setTimeout(() => window.location.reload(), 0);
  }

  return localTransaction;
  });
  } finally {
    finishWorkflow();
  }
}

/**
 * Setup POS user actions and inputs
 */
function isHistoricalStockAlreadyAdjusted() {
  const date = document.getElementById('cart-sale-date')?.value || '';
  return String(db.getAuthUser()?.role || '').toLowerCase() === 'admin'
    && !!date && date < saleDates.getStoreDate()
    && document.getElementById('cart-stock-already-adjusted')?.checked === true;
}

function syncPosSaleDate({ reset = false } = {}) {
  const input = document.getElementById('cart-sale-date');
  if (!input) return;
  const today = saleDates.getStoreDate();
  const isAdmin = String(db.getAuthUser()?.role || '').toLowerCase() === 'admin';
  if (reset || !input.value || !isAdmin
    || (input.dataset.storeToday && input.dataset.storeToday !== today
      && input.value === input.dataset.storeToday && input.dataset.dateChosen !== 'true')) input.value = today;
  if (reset) input.dataset.dateChosen = 'false';
  input.dataset.storeToday = today;
  input.max = today;
  input.readOnly = !isAdmin;
  const historical = isAdmin && input.value < today;
  const received = document.getElementById('cart-payment-received-today');
  const stock = document.getElementById('cart-stock-already-adjusted');
  if (reset || input.dataset.previousDate !== input.value || !historical) {
    if (received) received.checked = !historical;
    if (stock) stock.checked = false;
  }
  input.dataset.previousDate = input.value;
  document.getElementById('cart-historical-options')?.classList.toggle('hidden', !historical);
  const due = document.getElementById('cart-due-date-input');
  if (due) due.min = input.value;
  const note = document.getElementById('cart-sale-date-note');
  if (note) note.textContent = historical
    ? (stock?.checked ? 'Historical entry: stock will stay unchanged. Payment enters the current shift only if received today.'
      : 'Historical entry: this checkout deducts current stock once. Correct an existing sale in Transactions instead of entering it again.')
    : (isAdmin ? 'Use the actual sale date. Recorded On is saved automatically.' : 'Only an Admin can enter or correct a past sale date.');
}

function readPosSaleDateOptions() {
  syncPosSaleDate();
  const today = saleDates.getStoreDate();
  const saleDate = saleDates.validateSaleDate(document.getElementById('cart-sale-date')?.value || today);
  const historical = saleDate < today;
  if (historical && String(db.getAuthUser()?.role || '').toLowerCase() !== 'admin') {
    throw new Error('Only an Admin can enter a past sale date.');
  }
  return { saleDate,
    paymentReceivedToday: !historical || document.getElementById('cart-payment-received-today')?.checked === true,
    stockAlreadyAdjusted: historical && document.getElementById('cart-stock-already-adjusted')?.checked === true,
  };
}

function setupSaleDateControls() {
  const dateInput = document.getElementById('cart-sale-date');
  const update = () => {
    syncPosSaleDate(); updateTotals(); renderCart();
    renderPosProducts(document.getElementById('pos-search')?.value || '');
  };
  dateInput?.addEventListener('change', () => { dateInput.dataset.dateChosen = 'true'; update(); });
  document.getElementById('cart-stock-already-adjusted')?.addEventListener('change', update);
  document.getElementById('cart-payment-received-today')?.addEventListener('change', () => syncPosSaleDate());
  syncPosSaleDate({ reset: true });
  const modal = document.getElementById('sale-date-modal');
  const close = () => modal?.classList.add('hidden');
  document.getElementById('sale-date-cancel')?.addEventListener('click', close);
  document.getElementById('sale-date-close')?.addEventListener('click', close);
  document.getElementById('sale-date-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const button = document.getElementById('sale-date-save');
    if (button.disabled) return;
    const finish = beginDataWorkflow();
    button.disabled = true;
    let saved = false;
    try {
      const transactionId = modal.dataset.transactionId;
      const saleDate = saleDates.validateSaleDate(document.getElementById('sale-date-value').value);
      const reason = document.getElementById('sale-date-reason').value.trim();
      if (!reason) throw new Error('Enter a reason for correcting the sale date.');
      await runSerializedInventoryWorkflow(async () => {
        if (!window.electronAPI?.correctSaleDate) throw new Error('Restart the updated app to correct a sale date.');
        const result = await window.electronAPI.correctSaleDate({ authToken: db.getAuthToken(),
          transactionId, saleDate, reason });
        if (!result?.transaction?.id) throw new Error('The database did not confirm the corrected date.');
        const live = transactionsList.find(transaction => transaction._pbId === result.transaction.id);
        if (live) Object.assign(live, buildLocalTransaction(result.transaction, result.transaction));
        saved = true;
      });
      await loadTransactionsFromDB({ critical: true });
      close();
      refreshAfterSale(document.getElementById('pos-search')?.value || '');
      renderSalesListingTable(); renderAccountsReceivableTable();
      showNotice('Sale date corrected. Stock, payments and drawer totals were preserved.', 'success');
    } catch (error) {
      if (saved) close();
      showNotice(saved ? 'Sale date saved. Reload the app to refresh the reports.' : (error.message || 'Sale date could not be corrected.'), 'error');
    } finally { button.disabled = false; finish(); }
  });
}

function openSaleDateCorrection(transaction) {
  if (document.getElementById('sale-date-save')?.disabled) {
    showNotice('Please wait for the current date correction to finish.', 'info'); return;
  }
  if (String(db.getAuthUser()?.role || '').toLowerCase() !== 'admin') {
    showNotice('Only an Admin can correct a sale date.', 'error'); return;
  }
  if (!transaction?._pbId) { showNotice('Refresh Transactions before correcting this date.', 'error'); return; }
  const modal = document.getElementById('sale-date-modal');
  if (!modal) return;
  modal.dataset.transactionId = transaction._pbId;
  const input = document.getElementById('sale-date-value');
  input.value = saleDates.getTransactionSaleDate(transaction);
  input.max = saleDates.getStoreDate();
  document.getElementById('sale-date-reason').value = '';
  document.getElementById('sale-date-transaction').textContent = transaction.id;
  const recorded = saleDates.getTransactionRecordedAt(transaction);
  document.getElementById('sale-date-recorded').textContent = recorded ? new Date(recorded).toLocaleString() : 'Not recorded for this older sale';
  const history = transaction.items?.[0]?.dateCorrectionHistory || [];
  document.getElementById('sale-date-history').textContent = history.length ? history.map(entry =>
    `${entry.oldDate} → ${entry.newDate} · ${entry.changedBy} · ${new Date(entry.changedAt).toLocaleString()} · ${entry.reason}`).join('\n') : 'No previous date corrections.';
  modal.classList.remove('hidden');
  input.focus();
}

function setupPosInputs() {
  const discountInput = document.getElementById('cart-discount');
  const deliveryFeeInput = document.getElementById('cart-delivery-fee');
  const paymentInput = document.getElementById('cart-payment-input');
  const searchInput = document.getElementById('pos-search');
  const clearCartBtn = document.getElementById('clear-cart-btn');
  const posClearBtn = document.getElementById('pos-clear-btn');
  const posUndoBtn = document.getElementById('pos-undo-btn');
  const posPayBtn = document.getElementById('pos-pay-btn');
  const posCheckoutBtn = document.getElementById('pos-checkout-btn');
  const posRefreshCartBtn = document.getElementById('pos-refresh-cart-btn');
  if (posRefreshCartBtn) {
    posRefreshCartBtn.addEventListener('click', async () => {
      await loadProductsFromDB().catch(() => {});
      await refreshCartPrices();
    });
  }

  const saleTypeSelect = document.getElementById('cart-sale-type');
  if (saleTypeSelect) {
    saleTypeSelect.addEventListener('change', () => {
      const isWholesale = saleTypeSelect.value === 'Wholesale';
      cart.forEach(item => {
        const prod = products.find(p => String(p.id) === String(item.id));
        if (!prod) return;
        if (isWholesale && Number(prod.wholesalePrice || 0) > 0) {
          item.price = Number(prod.wholesalePrice);
          item.isWholesale = true;
          item.saleType = 'Wholesale';
        } else {
          const isLooseSubUnit = normalizeProductUnit(item.saleUnit) !== normalizeProductUnit(prod.unit) && hasPiecePricing(prod);
          item.price = isLooseSubUnit
            ? Number(prod.piecePrice || 0)
            : Number(prod.price || 0);
          item.isWholesale = false;
          item.saleType = 'Retail';
        }
      });
      renderCart();
      updateTotals();
      renderPosProducts(document.getElementById('pos-search')?.value || '');
      showNotice(
        isWholesale ? 'Switched to Wholesale pricing mode. Cart prices updated automatically.' : 'Switched to Retail pricing mode. Cart prices updated.',
        'info'
      );
    });
  }

  if (paymentInput) {
    paymentInput.addEventListener('input', () => {
      updateTotals();
    });
  }

  if (discountInput) {
    discountInput.addEventListener('input', updateTotals);
    discountInput.addEventListener('blur', () => {
      getPosDiscountAmount({ normalizeInput: true });
      const { orderDiscountAmount, discountAmount } = calculatePosCartTotals();
      discountInput.value = (orderDiscountAmount !== undefined ? orderDiscountAmount : discountAmount).toFixed(2);
      updateTotals();
    });
  }

  if (deliveryFeeInput) {
    deliveryFeeInput.addEventListener('input', updateTotals);
    deliveryFeeInput.addEventListener('blur', () => {
      getPosDeliveryFee({ normalizeInput: true });
      updateTotals();
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      renderPosProducts(e.target.value);
    });

    searchInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const didScan = handlePosBarcodeScan(searchInput.value, { showNotFoundNotice: false });
      if (!didScan) return;
      event.preventDefault();
      resetPosScannerBuffer();
    });
  }

  const posRefInput = document.getElementById('cart-payment-ref-input');
  if (posRefInput) {
    posRefInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const checkoutBtn = document.getElementById('pos-checkout-btn');
        if (checkoutBtn && !checkoutBtn.disabled) {
          checkoutBtn.click();
        }
      }
    });
    posRefInput.addEventListener('input', (e) => {
      e.stopPropagation();
    });
    posRefInput.addEventListener('focus', () => {
      resetPosScannerBuffer();
    });
  }



  document.addEventListener('keydown', (event) => {
    if (!isPosViewVisible()) {
      resetPosScannerBuffer();
      return;
    }

    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;

    const activeElement = document.activeElement;
    const tagName = activeElement?.tagName || '';
    const isEditable = !!activeElement && (
      activeElement.isContentEditable ||
      tagName === 'INPUT' ||
      tagName === 'TEXTAREA' ||
      tagName === 'SELECT'
    );
    const isSearchFocused = activeElement === searchInput;

    if (isEditable && !isSearchFocused) return;

    if (event.key === 'Enter') {
      if (posScannerBuffer.length >= POS_SCANNER_MIN_LENGTH) {
        const didScan = handlePosBarcodeScan(posScannerBuffer);
        resetPosScannerBuffer();
        if (didScan) event.preventDefault();
      }
      return;
    }

    if (event.key === 'Escape') {
      resetPosScannerBuffer();
      return;
    }

    if (event.key.length !== 1) return;

    const now = Date.now();
    if (now - posScannerLastKeyAt > POS_SCANNER_MAX_KEY_INTERVAL_MS) {
      posScannerBuffer = '';
    }

    posScannerLastKeyAt = now;
    posScannerBuffer += event.key;
    schedulePosScannerBufferReset();
  });

  const triggerClear = () => {
    if (cart.length === 0) return;
    if (confirm('Are you sure you want to clear the shopping cart?')) {
      cart = [];
      posRedeemedLoyalty = 0;
      posSeniorPwdDiscount = null;
      posMatchedCustomer = null;
      const loyaltyWrap = document.getElementById('cart-customer-loyalty-wrap');
      if (loyaltyWrap) loyaltyWrap.classList.add('hidden');
      const redeemedText = document.getElementById('cart-customer-redeemed-text');
      if (redeemedText) redeemedText.classList.add('hidden');
      if (paymentInput) paymentInput.value = 0;
      if (discountInput) discountInput.value = 0;
      if (deliveryFeeInput) deliveryFeeInput.value = 0;
      let customerInput = document.getElementById('cart-customer-name');
      if (customerInput) customerInput.value = '';
      const refInput = document.getElementById('cart-payment-ref-input');
      if (refInput) refInput.value = '';
      const refWrap = document.getElementById('cart-payment-ref-wrap');
      if (refWrap) refWrap.style.display = 'none';
      renderCart();
      updateTotals();
      showNotice('Cart cleared.', 'info');
    }
  };

  if (clearCartBtn) clearCartBtn.addEventListener('click', triggerClear);
  if (posClearBtn) posClearBtn.addEventListener('click', triggerClear);

  if (posUndoBtn) {
    posUndoBtn.addEventListener('click', () => {
      if (window.cartUndoStack && !window.cartUndoStack.isEmpty()) {
        const lastAction = window.cartUndoStack.pop();
        if (lastAction.action === 'remove') {
          cart.push(lastAction.item);
          showNotice(`Undo: Added ${lastAction.item.name} back to cart.`, 'success');
        } else if (lastAction.action === 'add') {
          const idx = cart.findIndex(item => getCartItemKey(item) === lastAction.cartKey);
          if (idx !== -1) {
            if (Number(lastAction.previousQty || 0) > 0) {
              cart[idx].qty = Number(lastAction.previousQty);
              cart[idx].stockQty = getCartItemStockQty(cart[idx]);
            } else {
              cart.splice(idx, 1);
            }
            showNotice('Undo: Reverted the last cart addition.', 'info');
          }
        }
        renderCart();
        updateTotals();
      } else {
        showNotice('Nothing to undo.', 'info');
      }
    });
  }

  if (posPayBtn) {
    posPayBtn.addEventListener('click', () => {
      if (posCheckoutBtn) posCheckoutBtn.click();
    });
  }

  if (posCheckoutBtn) {
    posCheckoutBtn.addEventListener('click', async () => {
      if (posCheckoutOperationInProgress) {
        showNotice('A checkout is already being processed. Please wait.', 'info');
        return;
      }
      if (cart.length === 0) {
        showNotice('Cart is empty. Nothing to checkout.', 'error');
        return;
      }
      let customerInput = document.getElementById('cart-customer-name');
      let customerName = customerInput ? customerInput.value.trim() : '';
      if (!customerName) {
        customerName = 'Walk-in Customer';
      }

      const {
        subtotal,
        discountPercent,
        discountAmount,
        orderDiscountAmount,
        deliveryFee,
        total,
      } = calculatePosCartTotals();
      let paymentVal = parseFloat(paymentInput ? paymentInput.value : 0) || 0;
      if (!Number.isFinite(paymentVal) || paymentVal < 0) {
        showNotice('Payment amount cannot be negative.', 'error');
        paymentInput?.focus();
        return;
      }

      let saleDateOptions;
      try { saleDateOptions = readPosSaleDateOptions(); }
      catch (error) { showNotice(error.message, 'error'); document.getElementById('cart-sale-date')?.focus(); return; }
      let isChargeOrPartial = false;
      let dueDateVal = '';
      if (paymentVal < total) {
        if (!customerName || customerName.toLowerCase() === 'walk-in customer') {
          showNotice('Credit / Charge sales require a registered customer name. Please select or enter a customer.', 'error');
          customerInput?.focus();
          return;
        }

        const dueDateInput = document.getElementById('cart-due-date-input');
        dueDateVal = dueDateInput ? dueDateInput.value : '';
        if (!dueDateVal) {
          showNotice('Please set a Due Date for the remaining balance.', 'error');
          return;
        }
        if (dueDateVal < saleDateOptions.saleDate) {
          showNotice('Due Date cannot be earlier than the sale date.', 'error');
          dueDateInput?.focus();
          return;
        }

        const remainingBalance = roundMoney(total - paymentVal);
        const matchingCustomer = customerRecords.find(c =>
          !c.deletedAt && [c.name, ...(c.previousNames || []), ...(c.aliases || [])].some(name =>
            String(name || '').toLowerCase() === customerName.toLowerCase())
        );

        if (matchingCustomer && Number(matchingCustomer.creditLimit || 0) > 0) {
          const limit = Number(matchingCustomer.creditLimit);
          const currentBal = Number(matchingCustomer.currentBalance || 0);
          const projectedBal = roundMoney(currentBal + remainingBalance);
          if (projectedBal > limit) {
            const overage = roundMoney(projectedBal - limit);
            const overrideLimit = confirm(`⚠️ Credit Limit Warning:\nCustomer "${matchingCustomer.name}" has a credit limit of ₱${limit.toFixed(2)}.\nCurrent AR Balance: ₱${currentBal.toFixed(2)}\nNew Charge: ₱${remainingBalance.toFixed(2)}\nProjected Balance: ₱${projectedBal.toFixed(2)} (Exceeds by ₱${overage.toFixed(2)})\n\nDo you want to proceed with Manager Override?`);
            if (!overrideLimit) return;
          }
        }
        
        const formattedDue = formatShortDate(new Date(dueDateVal));
        const confirmCharge = confirm(`Payment amount (₱${paymentVal.toFixed(2)}) is less than the total (₱${total.toFixed(2)}).\n\nDo you want to charge the remaining ₱${remainingBalance.toFixed(2)} to Accounts Receivable for customer "${customerName}" due on ${formattedDue}?`);
        if (!confirmCharge) {
          return;
        }
        isChargeOrPartial = true;
      }

      let methodElement = document.getElementById('cart-payment-method');
      let paymentMethod = methodElement ? methodElement.value : 'Cash';
      let refInput = document.getElementById('cart-payment-ref-input');
      let referenceNo = refInput ? refInput.value.trim() : '';

      const isOnlineMethod = ['gcash', 'bank transfer'].includes(paymentMethod.toLowerCase());
      // Reference # is optional for GCash / Bank Transfer; proceed smoothly without blocking modal dialogs

      const activeShift = activeCashierShift || (typeof soloPos.getActiveShift === 'function' ? soloPos.getActiveShift() : null);
      const currentShiftId = saleDateOptions.paymentReceivedToday ? (activeShift?.id || '') : '';

      if (isCashPaymentMethod(paymentMethod) && saleDateOptions.paymentReceivedToday) {
        if (!activeShift || activeShift.status !== 'Open') {
          const proceedWithoutShift = confirm('⚠️ No Cashier Shift is currently active!\n\nThis cash transaction will not be linked to any cash drawer shift. Physical cash in the drawer will not match system shift reports.\n\nDo you want to proceed with this sale anyway?');
          if (!proceedWithoutShift) return;
        }
      }

      // Show processing state
      const originalText = posCheckoutBtn.innerHTML;
      posCheckoutOperationInProgress = true;
      posCheckoutBtn.innerHTML = 'Processing...';
      posCheckoutBtn.disabled = true;
      if (posPayBtn) posPayBtn.disabled = true;

      let changeVal = isChargeOrPartial ? 0 : roundMoney(Math.max(0, paymentVal - total));

      const pendingSubmission = getPendingPosSubmission({
        ...saleDateOptions,
        customer: customerName,
        cashier: currentUser?.username || 'Admin',
        method: paymentMethod,
        referenceNo,
        discountAmount: orderDiscountAmount,
        loyaltyRedeemed: Number(posRedeemedLoyalty) || 0,
        deliveryFee,
        total,
        payment: paymentVal,
        change: changeVal,
        paymentStatus: isChargeOrPartial ? 'Unpaid' : 'Paid',
        dueDate: dueDateVal,
        items: cart,
        shiftId: currentShiftId,
      });
      const receiptNo = pendingSubmission.transactionNo;

      const transactionData = {
        ...saleDateOptions,
        transactionNo: receiptNo,
        customer: customerName,
        cashier: currentUser?.username || 'Admin',
        method: paymentMethod,
        referenceNo,
        itemsCount: cart.length,
        status: 'Completed',
        paymentStatus: isChargeOrPartial ? 'Unpaid' : 'Paid',
        subtotal,
        discountPercent,
        discountAmount: orderDiscountAmount,
        loyaltyRedeemed: Number(posRedeemedLoyalty) || 0,
        deliveryFee,
        total,
        payment: paymentVal,
        change: changeVal,
        dueDate: dueDateVal,
        items: cart.map(item => ({ ...item })),
        receiptHtml: '',
        createdAt: pendingSubmission.createdAt,
        shiftId: currentShiftId,
      };

      try {
        const completedTransaction = await persistCompletedSale(transactionData);
        confirmPendingPosSubmission(receiptNo);

        const receiptContent = document.getElementById('checkout-receipt-content');
        if (receiptContent) {
          receiptContent.innerHTML = sanitizeReceiptHtml(buildSalesReceiptHtml(completedTransaction, { referenceNo }));
        }

        document.getElementById('checkout-modal')?.classList.remove('hidden');
        clearCheckoutFields(paymentInput, customerInput);
        showNotice(`Transaction ${completedTransaction.id} recorded successfully.`, 'success');
      } catch (err) {
        console.error('[app] Transaction save failed:', err);
        const errMsg = err?.message || String(err);
        if (/price of .* changed/i.test(errMsg) || /refresh the cart/i.test(errMsg)) {
          await loadProductsFromDB().catch(() => {});
          await refreshCartPrices({ silent: true });
          showNotice(`Notice: ${errMsg} Cart prices have been refreshed with the latest catalog rates. Please review and click Checkout again.`, 'warning', 7000);
        } else {
          showNotice(`Transaction was not saved: ${errMsg}`, 'error');
        }
      } finally {
        posCheckoutOperationInProgress = false;
        posCheckoutBtn.innerHTML = originalText;
        posCheckoutBtn.disabled = false;
        if (posPayBtn) posPayBtn.disabled = false;
      }
    });
  }
}

/**
 * User badge dropdown in titlebar for quick profile info
 */
function setupUserBadgeDropdown() {
  const badge = document.getElementById('user-badge');
  if (!badge) return;

  badge.addEventListener('click', (e) => {
    e.stopPropagation();
    const dashboardScreen = document.getElementById('dashboard-screen');
    if (dashboardScreen && !dashboardScreen.classList.contains('hidden')) {
      navigateToView('profile');
      badge.classList.remove('open');
      return;
    }
    badge.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    badge.classList.remove('open');
  });
}

/**
 * Live Clock Timer updates bottom status bar
 */
function startLiveClock() {
  const clockEl = document.getElementById('live-time-display');
  if (!clockEl) return;

  function updateClock() {
    const now = new Date();

    // Format Date: Jun 10, 2026
    const optionsDate = { month: 'short', day: 'numeric', year: 'numeric' };
    const datePart = now.toLocaleDateString('en-US', optionsDate);

    // Format Time: 02:30 PM
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12; // 0 becomes 12

    clockEl.innerHTML = `${datePart} &nbsp;&nbsp; ${hours}:${minutes} ${ampm}`;
  }

  setInterval(updateClock, 1000);
  updateClock();
}

/**
 * Sales Line Chart hover interactive tooltips
 */
function setupChartHover() {
  const dots = document.querySelectorAll('.sales-chart-svg .chart-dot');
  const tooltip = document.querySelector('.sales-chart-svg .chart-tooltip');
  if (!dots.length || !tooltip) return;

  dots.forEach((dot) => {
    dot.addEventListener('mouseenter', () => {
      // Remove active class from all dots
      dots.forEach(d => d.classList.remove('chart-dot--active'));

      // Make this dot active
      dot.classList.add('chart-dot--active');

      // Update tooltip coordinates (positioning tooltip above dot)
      const cx = parseFloat(dot.getAttribute('cx'));
      const cy = parseFloat(dot.getAttribute('cy'));

      // Center tooltip on cx and place it above cy
      const tooltipX = cx - 56; // Tooltip width is 112, so center is cx
      const tooltipY = cy - 45; // Offset above the dot

      tooltip.setAttribute('transform', `translate(${tooltipX}, ${tooltipY})`);

      // Update text values inside tooltip
      const texts = tooltip.querySelectorAll('text');
      if (texts.length >= 2) {
        texts[0].textContent = dot.getAttribute('data-date') || '';
        texts[1].textContent = `Sales: ${dot.getAttribute('data-sales') || formatCurrency(0)}`;
      }
    });
  });
}

/**
 * Get Inline SVG Icon based on Product Category
 */
function getProductIcon(category) {
  const cat = (category || '').toLowerCase();
  if (cat.includes('cement')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M12 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><line x1="4" y1="14" x2="20" y2="14"/></svg>`;
  } else if (cat.includes('paint')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v12a8 8 0 0 0 16 0V5"/><line x1="8" y1="10" x2="16" y2="10"/></svg>`;
  } else if (cat.includes('pipe') || cat.includes('fitting')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="12" r="3"/><line x1="6" y1="9" x2="18" y2="9"/><line x1="6" y1="15" x2="18" y2="15"/></svg>`;
  } else if (cat.includes('electrical') || cat.includes('wire')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10H12V2z"/><circle cx="12" cy="12" r="6"/><line x1="12" y1="12" x2="22" y2="12"/></svg>`;
  } else if (cat.includes('nail') || cat.includes('fastener') || cat.includes('screw')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="18" x2="18" y2="6"/><line x1="5" y1="17" x2="7" y2="19"/><line x1="17" y1="5" x2="19" y2="7"/></svg>`;
  } else if (cat.includes('tool') || cat.includes('accessories') || cat.includes('brush')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;
  } else if (cat.includes('abrasive') || cat.includes('sand')) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16v16H4z"/><circle cx="8" cy="8" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="16" cy="16" r="1"/><circle cx="16" cy="8" r="1"/><circle cx="8" cy="16" r="1"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>`;
}

/**
 * Render Products Table
 */
function renderProductsList() {
  const listBody = document.getElementById('products-list-body');
  const searchInput = document.getElementById('products-search');
  const categoryFilter = document.getElementById('products-category-filter');

  if (!listBody) return;

  const query = searchInput ? searchInput.value.toLowerCase().trim() : '';
  const selectedCategory = categoryFilter ? categoryFilter.value : '';

  // Match partial search words across product details, in any order.
  const matchesProduct = createProductSearchMatcher(query);
  const filtered = products.filter(p => {
    const matchesSearch = matchesProduct(p);
    const matchesCategory = !selectedCategory || p.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / productsPageSize) || 1;

  if (productsCurrentPage > totalPages) {
    productsCurrentPage = totalPages;
  }

  const startIndex = (productsCurrentPage - 1) * productsPageSize;
  const endIndex = Math.min(startIndex + productsPageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  listBody.innerHTML = '';

  if (paginated.length === 0) {
    listBody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align: center; color: #94a3b8; padding: 36px;">
          No products found matching filters
        </td>
      </tr>
    `;
    const entriesInfo = document.getElementById('products-entries-info');
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderProductsPagination(1, 1);
    return;
  }

  paginated.forEach(p => {
    const row = document.createElement('tr');
    const thumbnailHtml = renderProductThumbnail(p);
    const metrics = calculateProductMetrics(p.price, p.wholesalePrice);
    const estProfit = Number(p.profitAmount ?? metrics.profit);
    const estMarkup = Number(p.markupPercent ?? metrics.markup);
    const subUnitLabel = p.subUnit || (normalizeProductUnit(p.unit) === 'kilogram' ? 'pc' : 'sub-unit');

    row.innerHTML = `
      <td class="product-id">${escapeHtml(p.code || 'N/A')}</td>
      <td>
        <div class="product-cell">
          <div class="product-thumbnail">${thumbnailHtml}</div>
          <div class="product-detail">
            <span class="product-detail-name">${escapeHtml(p.name)}</span>
            <span class="product-detail-desc">${escapeHtml(p.desc || '')}</span>
          </div>
        </div>
      </td>
      <td>${escapeHtml(p.barcode || 'N/A')}</td>
      <td>${escapeHtml(p.category || 'N/A')}</td>
      <td>${escapeHtml(getProductUnitLabel(p.unit))}</td>
      <td class="product-price">
        <div>${formatCurrency(p.price)} / ${escapeHtml(getUnitAbbreviation(p.unit))}</div>
        ${hasPiecePricing(p) ? `<small style="display:block;color:#64748b;margin-top:2px;">${formatCurrency(p.piecePrice)} / ${escapeHtml(subUnitLabel)}</small>` : ''}
      </td>
      <td class="product-wholesale-price">
        <div style="font-weight: 600; color: #0284c7;">${formatCurrency(p.wholesalePrice || 0)} / ${escapeHtml(getUnitAbbreviation(p.unit))}</div>
      </td>
      <td class="product-profit" style="font-weight: 600; color: ${estProfit >= 0 ? '#16a34a' : '#dc2626'};">
        <div>${estProfit >= 0 ? '+' : ''}${formatCurrency(estProfit)}</div>
        <small style="display:block;color:#64748b;font-weight:normal;margin-top:2px;">(${estMarkup.toFixed(1)}% markup)</small>
      </td>
      <td class="product-stock">${escapeHtml(formatSaleQuantity(p.stock, p.unit))}</td>
      <td>
        <div class="product-actions-cell">
          <button class="product-action-btn product-action-btn--edit" data-id="${p.id}" aria-label="Edit product">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button class="product-action-btn product-action-btn--print" data-id="${p.id}" aria-label="Print barcode" style="color: #3b82f6;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect height="4" width="12" x="6" y="14"/></svg>
          </button>
          <button class="product-action-btn product-action-btn--delete" data-id="${p.id}" aria-label="Delete product">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>
      </td>
    `;
    listBody.appendChild(row);
  });

  listBody.querySelectorAll('.product-action-btn--edit').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      openProductModal(id);
    });
  });

  listBody.querySelectorAll('.product-action-btn--delete').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      deleteProduct(id);
    });
  });

  listBody.querySelectorAll('.product-action-btn--print').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      openBarcodePrintModal(id);
    });
  });

  const entriesInfo = document.getElementById('products-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderProductsPagination(productsCurrentPage, totalPages);
}

/**
 * Render Pagination for Products
 */
function renderProductsPagination(currentPage, totalPages) {
  const container = document.getElementById('products-pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  if (currentPage === 1) prevBtn.disabled = true;
  prevBtn.addEventListener('click', () => {
    if (productsCurrentPage > 1) {
      productsCurrentPage--;
      renderProductsList();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i++) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn ${i === currentPage ? 'page-btn--active' : ''}`;
    pageBtn.textContent = i;
    pageBtn.addEventListener('click', () => {
      productsCurrentPage = i;
      renderProductsList();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  if (currentPage === totalPages) nextBtn.disabled = true;
  nextBtn.addEventListener('click', () => {
    if (productsCurrentPage < totalPages) {
      productsCurrentPage++;
      renderProductsList();
    }
  });
  container.appendChild(nextBtn);
}

/**
 * Open Modal in Add / Edit Mode
 */
function openProductModal(editId = null) {
  const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
  if (role === 'cashier') {
    showNotice('Access denied: Cashiers have view-only access to products.', 'error');
    return;
  }
  const modal = document.getElementById('product-modal');
  const title = document.getElementById('product-modal-title');
  const form = document.getElementById('product-form');

  if (!modal || !form) return;

  form.reset();

  const editIdInput = document.getElementById('product-edit-id');
  const nameInput = document.getElementById('product-modal-name');
  const codeInput = document.getElementById('product-modal-code');
  const barcodeInput = document.getElementById('product-modal-barcode');
  const descInput = document.getElementById('product-modal-desc');
  const brandInput = document.getElementById('product-modal-brand');
  const categorySelect = document.getElementById('product-modal-category');
  const unitInput = document.getElementById('product-modal-unit');
  const priceInput = document.getElementById('product-modal-price');
  const priceLabel = document.getElementById('product-modal-price-label');
  const piecePriceInput = document.getElementById('product-modal-piece-price');
  const kgPerPieceInput = document.getElementById('product-modal-kg-per-piece');
  const piecePricingRow = document.getElementById('product-piece-pricing-row');
  const wholesaleInput = document.getElementById('product-modal-wholesale');
  const wholesaleLabel = document.getElementById('product-modal-wholesale-label');
  const markupInput = document.getElementById('product-modal-markup');
  const profitInput = document.getElementById('product-modal-profit');
  const stockInput = document.getElementById('product-modal-stock');
  const stockLabel = document.getElementById('product-modal-stock-label');

  const hasSubUnitCheckbox = document.getElementById('product-modal-has-sub-unit');
  const subUnitInput = document.getElementById('product-modal-sub-unit');

  const syncProductPricingPreview = () => {
    const wholesale = Number(wholesaleInput?.value || 0);
    const price = Number(priceInput?.value || 0);
    const metrics = calculateProductMetrics(price, wholesale);
    if (profitInput) profitInput.value = metrics.profit.toFixed(2);
    if (document.activeElement !== markupInput && markupInput) {
      markupInput.value = metrics.markup.toFixed(2);
    }

    // Sub-unit profit calculation
    const ratio = Number(kgPerPieceInput?.value || 0);
    const subPrice = Number(piecePriceInput?.value || 0);
    const subProfitEl = document.getElementById('product-modal-sub-profit');
    const subMarkupEl = document.getElementById('product-modal-sub-markup');
    if (ratio > 0 && subPrice > 0) {
      const subCost = wholesale > 0 ? wholesale / ratio : 0;
      const subProfit = roundMoney(subPrice - subCost);
      const subMarkup = subCost > 0 ? roundMoney((subProfit / subCost) * 100) : 0;
      if (subProfitEl) subProfitEl.textContent = formatCurrency(subProfit);
      if (subMarkupEl) subMarkupEl.textContent = `(${subMarkup.toFixed(1)}% markup)`;
    } else {
      if (subProfitEl) subProfitEl.textContent = '₱0.00';
      if (subMarkupEl) subMarkupEl.textContent = '(0% markup)';
    }
  };

  const handleMarkupInput = () => {
    const wholesale = Number(wholesaleInput?.value || 0);
    const markup = Number(markupInput?.value || 0);
    if (wholesale > 0) {
      const calculatedPrice = roundMoney(wholesale * (1 + markup / 100));
      if (priceInput) priceInput.value = calculatedPrice.toFixed(2);
      if (profitInput) profitInput.value = (calculatedPrice - wholesale).toFixed(2);
    }
  };

  if (priceInput) priceInput.oninput = syncProductPricingPreview;
  if (wholesaleInput) wholesaleInput.oninput = syncProductPricingPreview;
  if (markupInput) markupInput.oninput = handleMarkupInput;
  if (piecePriceInput) piecePriceInput.oninput = syncProductPricingPreview;
  if (kgPerPieceInput) kgPerPieceInput.oninput = syncProductPricingPreview;

  const setUnitInputValue = (value) => {
    if (!unitInput) return;
    unitInput.value = String(value || 'Piece').trim();
  };

  const syncPiecePricingVisibility = () => {
    const selectedUnit = normalizeProductUnit(unitInput?.value);
    const selectedUnitLabel = getProductUnitLabel(selectedUnit);
    const selectedUnitAbbreviation = getUnitAbbreviation(selectedUnit);
    if (priceLabel) priceLabel.textContent = `Selling Price per ${selectedUnitLabel} (₱)`;
    if (wholesaleLabel) {
      wholesaleLabel.textContent = `Cost / Wholesale Price per ${selectedUnitLabel} (₱)`;
    }
    if (stockLabel) stockLabel.textContent = `Stock Quantity (${selectedUnitAbbreviation})`;

    const isChecked = Boolean(hasSubUnitCheckbox?.checked);
    piecePricingRow?.classList.toggle('hidden', !isChecked);
    if (piecePriceInput) piecePriceInput.disabled = !isChecked;
    if (kgPerPieceInput) kgPerPieceInput.disabled = !isChecked;
    if (subUnitInput) subUnitInput.disabled = !isChecked;

    const subRatioLabel = document.getElementById('product-modal-ratio-label');
    const subUnitName = subUnitInput?.value?.trim() || 'Sub-Unit';
    if (subRatioLabel) {
      subRatioLabel.textContent = `${subUnitName}s contained in 1 ${selectedUnitLabel}`;
    }
    const subPriceLabel = document.getElementById('product-modal-sub-price-label');
    if (subPriceLabel) {
      subPriceLabel.textContent = `Selling Price per ${subUnitName} (₱)`;
    }
    syncProductPricingPreview();
  };

  if (hasSubUnitCheckbox) {
    hasSubUnitCheckbox.onchange = syncPiecePricingVisibility;
  }
  if (subUnitInput) {
    subUnitInput.oninput = syncPiecePricingVisibility;
  }
  if (unitInput) {
    unitInput.oninput = syncPiecePricingVisibility;
    unitInput.onchange = syncPiecePricingVisibility;
  }

  if (editId) {
    const prod = products.find(p => String(p.id) === String(editId));
    if (!prod) return;

    if (title) title.textContent = 'Edit Product';
    if (editIdInput) editIdInput.value = prod.id;
    if (nameInput) nameInput.value = prod.name;
    if (codeInput) codeInput.value = prod.code || generateNextProductCode();
    if (barcodeInput) barcodeInput.value = prod.barcode || '';
    if (descInput) descInput.value = prod.desc || '';
    if (brandInput) brandInput.value = prod.brand || '';
    if (categorySelect) categorySelect.value = prod.category || '';
    const locationInput = document.getElementById('product-modal-location');
    const reorderInput = document.getElementById('product-modal-reorder');
    if (locationInput) locationInput.value = prod.location || 'Retail Floor';
    if (reorderInput) reorderInput.value = prod.reorderLevel ?? inventoryMeta[prod.id]?.reorderLevel ?? window.globalLowStockThreshold;
    setUnitInputValue(prod.unit || 'Piece');

    const hasSubUnit = Number(prod.piecePrice || 0) > 0 && Number(prod.kgPerPiece || 0) > 0;
    if (hasSubUnitCheckbox) hasSubUnitCheckbox.checked = hasSubUnit;
    if (subUnitInput) subUnitInput.value = prod.subUnit || (normalizeProductUnit(prod.unit) === 'kilogram' ? 'Piece' : 'Kilo');
    if (priceInput) priceInput.value = prod.price;
    if (piecePriceInput) piecePriceInput.value = Number(prod.piecePrice || 0) || '';
    if (kgPerPieceInput) kgPerPieceInput.value = Number(prod.kgPerPiece || 0) || '';
    if (wholesaleInput) wholesaleInput.value = Number(prod.wholesalePrice || 0);
    if (stockInput) {
      stockInput.value = prod.stock;
      stockInput.readOnly = false;
      stockInput.title = '';
    }
    syncProductPricingPreview();
    setProductImagePreview(getProductImage(prod));
  } else {
    if (title) title.textContent = 'Add New Product';
    if (editIdInput) editIdInput.value = '';
    if (codeInput) codeInput.value = generateNextProductCode();
    if (barcodeInput) barcodeInput.value = '';
    if (brandInput) brandInput.value = '';
    const locationInput = document.getElementById('product-modal-location');
    const reorderInput = document.getElementById('product-modal-reorder');
    if (locationInput) locationInput.value = 'Bodega / Main Warehouse';
    if (reorderInput) reorderInput.value = window.globalLowStockThreshold || 10;
    setUnitInputValue('Piece');
    if (hasSubUnitCheckbox) hasSubUnitCheckbox.checked = false;
    if (subUnitInput) subUnitInput.value = '';
    if (piecePriceInput) piecePriceInput.value = '';
    if (kgPerPieceInput) kgPerPieceInput.value = '';
    if (wholesaleInput) wholesaleInput.value = '0.00';
    if (stockInput) {
      stockInput.readOnly = false;
      stockInput.title = '';
    }
    syncProductPricingPreview();
    setProductImagePreview('');
  }
  syncPiecePricingVisibility();

  modal.classList.remove('hidden');
  requestAnimationFrame(() => nameInput?.focus());
}

/**
 * Close Modal dialog
 */
function closeProductModal() {
  const modal = document.getElementById('product-modal');
  if (modal) modal.classList.add('hidden');
}

let currentDetailProductId = null;

/**
 * Open Product Detail Modal
 */
function openProductDetailModal(productId) {
  const product = products.find(p => String(p.id) === String(productId));
  if (!product) return;

  currentDetailProductId = productId;
  const modal = document.getElementById('product-detail-modal');
  const titleEl = document.getElementById('product-detail-title');
  const bodyEl = document.getElementById('product-detail-modal-body');
  const addBtn = document.getElementById('product-detail-add-btn');

  if (titleEl) titleEl.textContent = product.name;

  const isLow = product.stock <= window.globalLowStockThreshold && product.stock > 0;
  const isOut = product.stock === 0;

  let stockClass = '';
  let stockLabel = formatSaleQuantity(product.stock, product.unit);
  if (isOut) {
    stockClass = 'color: #ef4444; font-weight: bold;';
    stockLabel = 'Out of Stock';
  } else if (isLow) {
    stockClass = 'color: #f59e0b; font-weight: bold;';
  }

  const productImage = getProductImage(product);
  let imageHtml = '';
  if (productImage) {
    imageHtml = `<img src="${productImage}" alt="${escapeHtml(product.name)}" style="width: 100%; height: 250px; object-fit: cover; border-radius: 8px; margin-bottom: 20px;" />`;
  } else {
    imageHtml = `<div style="width: 100%; height: 250px; background: #f1f5f9; border-radius: 8px; display: flex; align-items: center; justify-content: center; margin-bottom: 20px;">${getProductIcon(product.category || '')}</div>`;
  }

  if (bodyEl) {
    bodyEl.innerHTML = `
      ${imageHtml}
      <div style="display: flex; gap: 20px; margin-bottom: 14px; flex-wrap: wrap;">
        <div>
          <span style="font-size: 13px; color: #64748b; font-weight: 600; text-transform: uppercase;">Retail Price</span>
          <div style="font-size: 22px; font-weight: 800; color: #0f172a;">${formatCurrency(product.price)} / ${escapeHtml(getUnitAbbreviation(product.unit))}</div>
        </div>
        ${hasPiecePricing(product) ? `
          <div>
            <span style="font-size: 13px; color: #16a34a; font-weight: 600; text-transform: uppercase;">Sub-Unit Price</span>
            <div style="font-size: 22px; font-weight: 800; color: #16a34a;">${formatCurrency(product.piecePrice)} / ${escapeHtml(product.subUnit || 'Sub-Unit')}</div>
          </div>
        ` : ''}
        <div>
          <span style="font-size: 13px; color: #0284c7; font-weight: 600; text-transform: uppercase;">Wholesale Cost</span>
          <div style="font-size: 22px; font-weight: 800; color: #0284c7;">${formatCurrency(product.wholesalePrice || 0)} / ${escapeHtml(getUnitAbbreviation(product.unit))}</div>
        </div>
      </div>
      ${hasPiecePricing(product) ? `
        <label style="display:block;margin-bottom:12px;">
          <span style="display:block;font-size:14px;color:#64748b;font-weight:600;margin-bottom:5px;">How is the customer buying?</span>
          <select id="product-detail-sale-unit" style="width:100%;padding:9px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;">
            <option value="${escapeHtml(normalizeProductUnit(product.unit))}">Per ${escapeHtml(getProductUnitLabel(product.unit))} — ${formatCurrency(product.price)}</option>
            <option value="${escapeHtml(normalizeProductUnit(product.subUnit || 'piece'))}">Per ${escapeHtml(product.subUnit || 'Sub-Unit')} — ${formatCurrency(product.piecePrice)}</option>
          </select>
        </label>
        <div style="margin:-4px 0 12px;color:#64748b;font-size:12px;">
          1 ${escapeHtml(product.subUnit || 'Sub-Unit')} = ${escapeHtml(formatQuantityValue(product.kgPerPiece >= 1 ? (1 / product.kgPerPiece) : product.kgPerPiece))} ${escapeHtml(getUnitAbbreviation(product.unit))} (${escapeHtml(formatQuantityValue(product.kgPerPiece))} ${escapeHtml(product.subUnit || 'units')} per ${escapeHtml(getProductUnitLabel(product.unit))}).
        </div>
      ` : ''}
      <div style="margin-bottom: 12px;">
        <span style="font-size: 14px; color: #64748b; font-weight: 600;">Stock</span>
        <div style="font-size: 16px; ${stockClass}">${stockLabel}</div>
      </div>
      ${product.description ? `<div style="margin-bottom: 12px;"><span style="font-size: 14px; color: #64748b; font-weight: 600;">Description</span><div style="font-size: 14px; color: #334155; margin-top: 4px;">${escapeHtml(product.description)}</div></div>` : ''}
      ${product.category ? `<div style="margin-bottom: 12px;"><span style="font-size: 14px; color: #64748b; font-weight: 600;">Category</span><div style="font-size: 14px; color: #334155; margin-top: 4px;">${escapeHtml(product.category)}</div></div>` : ''}
    `;
  }

  if (addBtn) {
    addBtn.disabled = isOut;
    addBtn.style.opacity = isOut ? '0.5' : '1';
  }

  if (modal) modal.classList.remove('hidden');
}

/**
 * Close Product Detail Modal
 */
function closeProductDetailModal() {
  const modal = document.getElementById('product-detail-modal');
  if (modal) modal.classList.add('hidden');
  currentDetailProductId = null;
}

let currentBarcodeProduct = null;

/**
 * Open Barcode Print Modal
 */
function openBarcodePrintModal(productId) {
  const product = products.find(p => String(p.id) === String(productId));
  if (!product) return;

  if (!product.barcode) {
    showNotice('This product does not have a barcode.', 'error');
    return;
  }

  currentBarcodeProduct = product;
  const modal = document.getElementById('barcode-print-modal');
  const productNameInput = document.getElementById('barcode-product-name');
  const barcodeInput = document.getElementById('barcode-value');
  const quantityInput = document.getElementById('barcode-print-quantity');
  const canvas = document.getElementById('barcode-preview-canvas');

  if (productNameInput) productNameInput.value = product.name;
  if (barcodeInput) barcodeInput.value = product.barcode;
  if (quantityInput) quantityInput.value = 1;

  // Render barcode preview
  if (canvas) {
    try {
      JsBarcode(canvas, product.barcode, {
        format: 'CODE128',
        width: 2,
        height: 80,
        displayValue: true,
        fontSize: 14,
        margin: 10
      });
    } catch (e) {
      console.error('Failed to render barcode:', e);
      showNotice('Failed to render barcode.', 'error');
    }
  }

  if (modal) modal.classList.remove('hidden');
}

/**
 * Close Barcode Print Modal
 */
function closeBarcodePrintModal() {
  const modal = document.getElementById('barcode-print-modal');
  if (modal) modal.classList.add('hidden');
  currentBarcodeProduct = null;
}

/**
 * Print Barcode
 */
async function printBarcode() {
  if (!currentBarcodeProduct) return;

  const quantityInput = document.getElementById('barcode-print-quantity');
  const quantity = quantityInput ? Math.max(1, parseInt(quantityInput.value) || 1) : 1;

  // Create a temporary canvas to generate data URLs for each barcode
  let barcodesHtml = '';
  for (let i = 0; i < quantity; i++) {
    const tempCanvas = document.createElement('canvas');
    try {
      JsBarcode(tempCanvas, currentBarcodeProduct.barcode, {
        format: 'CODE128',
        width: 2,
        height: 80,
        displayValue: true,
        fontSize: 14,
        margin: 10
      });
      const dataUrl = tempCanvas.toDataURL('image/png');
      
      barcodesHtml += `
        <div style="display: inline-block; margin: 10px; padding: 10px; border: 1px solid #eee; text-align: center; page-break-inside: avoid;">
          <div style="font-size: 12px; margin-bottom: 5px;">${escapeHtml(currentBarcodeProduct.name)}</div>
          <img src="${dataUrl}" alt="Barcode" style="max-width: 100%;">
          <div style="font-size: 10px; margin-top: 5px;">${escapeHtml(currentBarcodeProduct.barcode)}</div>
        </div>
      `;
    } catch (e) {
      console.error('Failed to generate barcode data URL:', e);
      showNotice('Failed to generate barcode: ' + e.message, 'error');
      return;
    }
  }

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Print Barcodes - ${escapeHtml(currentBarcodeProduct.name)}</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          margin: 20px;
        }
      </style>
    </head>
    <body>
      <div id="barcodes-container">${barcodesHtml}</div>
    </body>
    </html>
  `;

  try {
    const result = await window.electronAPI.printBarcode({ html });
    if (!result.success) {
      if (result.canceled) {
        // User canceled save, no error message
      } else {
        showNotice('Failed to print barcode: ' + (result.error || 'Unknown error'), 'error');
      }
    }
  } catch (error) {
    console.error('Error printing barcode:', error);
    showNotice('Failed to print barcode: ' + error.message, 'error');
  }
}

/**
 * Delete product from list
 */
function productHasOperationalHistory(product) {
  return receivingInventoryData.some(record =>
    (record.items || []).some(item =>
      String(item.productId || '') === String(product._pbId)
      || normalizeLookup(item.product) === normalizeLookup(product.name)))
    || transactionsList.some(transaction =>
      (transaction.items || []).some(item =>
        String(item._pbId || item.id || '') === String(product._pbId)
        || normalizeLookup(item.name) === normalizeLookup(product.name)))
    || stockMovements.some(movement => movementMatchesProduct(movement, product));
}

async function deleteProduct(id) {
  const prod = products.find(p => String(p.id) === String(id));
  if (!prod) return;
  if (!dbReady || !db.isAuthenticated() || !prod._pbId) {
    showNotice('PocketBase is not connected. The product was not deleted.', 'error');
    return;
  }
  if (Number(prod.stock || 0) !== 0) {
    showNotice('Set this product stock to zero through Stock Adjustment before deleting it.', 'error');
    return;
  }

  const hasHistory = productHasOperationalHistory(prod);
  const confirmationMessage = hasHistory
    ? `Delete "${prod.name}" from the product catalog?\n\nIts past sales, receiving records, and stock movements will remain in reports.`
    : `Are you sure you want to delete "${prod.name}"?`;
  if (!confirm(confirmationMessage)) return;

  const finishWorkflow = beginDataWorkflow();
  try {
    await runSerializedInventoryWorkflow(async () => {
      assertOperationalDataReady();
      const liveProduct = products.find(product => String(product.id) === String(id));
      if (
        !liveProduct
        || !liveProduct._pbId
        || Number(liveProduct.stock || 0) !== 0
      ) {
        showNotice(
          liveProduct
            ? 'This product now has stock. Set it to zero before deleting it.'
            : 'This product no longer exists.',
          'error',
        );
        return;
      }
      try {
        await db.deleteProduct(liveProduct._pbId);
      } catch (err) {
        console.error('[app] Product delete failed:', err);
        showNotice(`Product was not deleted: ${err.message}`, 'error');
        return;
      }

      const index = products.findIndex(p => String(p.id) === String(id));
      if (index !== -1) {
        products.splice(index, 1);
        delete inventoryMeta[liveProduct.id];
        delete inventoryMeta[liveProduct._pbId];
        if (
          currentBarcodeProduct
          && (
            String(currentBarcodeProduct.id || '') === String(liveProduct.id)
            || String(currentBarcodeProduct._pbId || '') === String(liveProduct._pbId)
          )
        ) {
          currentBarcodeProduct = null;
        }
        showNotice(
          hasHistory
            ? `Deleted product "${liveProduct.name}". Historical records were preserved.`
            : `Deleted product "${liveProduct.name}".`,
          'success',
        );

        const totalPages = Math.ceil(products.length / productsPageSize) || 1;
        if (productsCurrentPage > totalPages) {
          productsCurrentPage = totalPages;
        }

        renderProductsList();
        renderPosProducts();
        updateInventoryStats();
        renderInventoryTable();
        renderInventoryMovements();
        if (typeof updateDashboardStats === 'function') updateDashboardStats();
      }
    });
  } finally {
    finishWorkflow();
  }
}

/**
 * Setup Products list actions, filter dropdowns, and form submits
 */
function setupProductsEvents() {
  const form = document.getElementById('product-form');
  setupFormArrowNavigation(form);
  const addBtn = document.getElementById('add-product-btn');
  const closeBtn = document.getElementById('product-modal-close');
  const cancelBtn = document.getElementById('product-modal-cancel');
  const searchInput = document.getElementById('products-search');
  const categoryFilter = document.getElementById('products-category-filter');
  const refreshBtn = document.getElementById('products-refresh-btn');
  const imageInput = document.getElementById('product-modal-image');
  const imageFileInput = document.getElementById('product-modal-image-file');
  const imageUploadBtn = document.getElementById('product-image-upload-btn');
  const imageRemoveBtn = document.getElementById('product-image-remove-btn');
  let productSaveInProgress = false;

  if (addBtn) {
    addBtn.addEventListener('click', () => {
      openProductModal();
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', closeProductModal);
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', closeProductModal);
  }

  // Product entry closes only through its explicit controls or a successful save.
  // Accidental backdrop clicks must not discard entered product details.

  // Product Detail Modal Events
  const detailModal = document.getElementById('product-detail-modal');
  const detailCloseBtn = document.getElementById('product-detail-modal-close');
  const detailCancelBtn = document.getElementById('product-detail-modal-cancel');
  const detailAddBtn = document.getElementById('product-detail-add-btn');

  if (detailCloseBtn) {
    detailCloseBtn.addEventListener('click', closeProductDetailModal);
  }
  if (detailCancelBtn) {
    detailCancelBtn.addEventListener('click', closeProductDetailModal);
  }
  if (detailModal) {
    detailModal.addEventListener('click', (e) => {
      if (e.target === detailModal) {
        closeProductDetailModal();
      }
    });
  }
  if (detailAddBtn) {
    detailAddBtn.addEventListener('click', () => {
      if (currentDetailProductId) {
        const saleUnit = document.getElementById('product-detail-sale-unit')?.value;
        addToCart(currentDetailProductId, saleUnit);
        closeProductDetailModal();
      }
    });
  }

  // Barcode Print Modal Events
  const barcodeModal = document.getElementById('barcode-print-modal');
  const barcodeCloseBtn = document.getElementById('barcode-print-modal-close');
  const barcodeCancelBtn = document.getElementById('barcode-print-modal-cancel');
  const barcodePrintBtn = document.getElementById('barcode-print-btn');
  const barcodeQuantityInput = document.getElementById('barcode-print-quantity');

  if (barcodeCloseBtn) {
    barcodeCloseBtn.addEventListener('click', closeBarcodePrintModal);
  }
  if (barcodeCancelBtn) {
    barcodeCancelBtn.addEventListener('click', closeBarcodePrintModal);
  }
  if (barcodeModal) {
    barcodeModal.addEventListener('click', (e) => {
      if (e.target === barcodeModal) {
        closeBarcodePrintModal();
      }
    });
  }
  if (barcodePrintBtn) {
    barcodePrintBtn.addEventListener('click', printBarcode);
  }
  if (barcodeQuantityInput) {
    barcodeQuantityInput.addEventListener('change', () => {
      if (currentBarcodeProduct) {
        // Re-render preview if needed
        const canvas = document.getElementById('barcode-preview-canvas');
        if (canvas) {
          try {
            JsBarcode(canvas, currentBarcodeProduct.barcode, {
              format: 'CODE128',
              width: 2,
              height: 80,
              displayValue: true,
              fontSize: 14,
              margin: 10
            });
          } catch (e) {
            console.error('Failed to render barcode:', e);
          }
        }
      }
    });
  }

  if (imageUploadBtn && imageFileInput) {
    imageUploadBtn.addEventListener('click', () => {
      imageFileInput.click();
    });
  }

  if (imageFileInput) {
    imageFileInput.addEventListener('change', async () => {
      const file = imageFileInput.files && imageFileInput.files[0];
      if (!file) return;

      try {
        const dataUrl = await resizeImageFileToDataUrl(file);
        setProductImagePreview(dataUrl);
      } catch (err) {
        showNotice(err.message || 'Product image could not be loaded.', 'error');
      } finally {
        imageFileInput.value = '';
      }
    });
  }

  if (imageRemoveBtn) {
    imageRemoveBtn.addEventListener('click', () => {
      setProductImagePreview('');
      if (imageFileInput) imageFileInput.value = '';
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      productsCurrentPage = 1;
      renderProductsList();
    });
  }

  if (categoryFilter) {
    categoryFilter.addEventListener('change', () => {
      productsCurrentPage = 1;
      renderProductsList();
    });
  }

  const filtersBtn = document.getElementById('products-filters-btn');
  if (filtersBtn) {
    filtersBtn.addEventListener('click', () => {
      if (categoryFilter) categoryFilter.focus();
    });
  }

  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.style.opacity = '0.5';
      if (searchInput) searchInput.value = '';
      if (categoryFilter) categoryFilter.value = '';
      productsCurrentPage = 1;

      await loadProductsFromDB();
      renderProductsList();
      updateInventoryStats();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();

      refreshBtn.style.opacity = '1';
      showNotice('Products list refreshed from database.', 'success');
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (productSaveInProgress) {
        showNotice('This product is already being saved. Please wait.', 'info');
        return;
      }
      const rawUnit = document.getElementById('product-modal-unit')?.value.trim() || 'Piece';
      const unit = rawUnit;
      const hasSubUnit = Boolean(document.getElementById('product-modal-has-sub-unit')?.checked);
      const subUnitName = document.getElementById('product-modal-sub-unit')?.value.trim() || '';
      const piecePriceVal = hasSubUnit ? parseFloat(document.getElementById('product-modal-piece-price')?.value) || 0 : 0;
      const kgPerPieceVal = hasSubUnit ? parseFloat(document.getElementById('product-modal-kg-per-piece')?.value) || 0 : 0;

      const submission = {
        editId: document.getElementById('product-edit-id')?.value || '',
        name: document.getElementById('product-modal-name')?.value.trim() || '',
        code: normalizeProductCode(document.getElementById('product-modal-code')?.value),
        barcode: document.getElementById('product-modal-barcode')?.value.trim() || '',
        desc: document.getElementById('product-modal-desc')?.value.trim() || '',
        brand: document.getElementById('product-modal-brand')?.value.trim() || '',
        category: document.getElementById('product-modal-category')?.value || '',
        unit,
        subUnit: hasSubUnit ? subUnitName : '',
        price: parseFloat(document.getElementById('product-modal-price')?.value) || 0,
        piecePrice: piecePriceVal,
        kgPerPiece: kgPerPieceVal,
        wholesalePrice: parseFloat(document.getElementById('product-modal-wholesale')?.value) || 0,
        stock: parseFloat(document.getElementById('product-modal-stock')?.value) || 0,
        image: imageInput ? imageInput.value : '',
        location: document.getElementById('product-modal-location')?.value.trim() || 'Retail Floor',
        reorderLevel: parseFloat(document.getElementById('product-modal-reorder')?.value || '0'),
      };
      productSaveInProgress = true;
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      const finishWorkflow = beginDataWorkflow();
      try {
        await runSerializedInventoryWorkflow(async () => {
      assertOperationalDataReady();

      const {
        editId, name, code, barcode, desc, brand, category, subUnit,
        price, piecePrice, kgPerPiece, wholesalePrice, stock, image,
        location, reorderLevel,
      } = submission;
      const metrics = calculateProductMetrics(price, wholesalePrice);

      if (!name || !category || !unit) {
        showNotice('Please fill in all required fields.', 'error');
        return;
      }
      const productCodeError = getProductCodeValidationError(code, editId);
      if (productCodeError) {
        showNotice(productCodeError, 'error');
        document.getElementById('product-modal-code')?.focus();
        return;
      }
      const productBarcodeError = getProductBarcodeValidationError(barcode, editId);
      if (productBarcodeError) {
        showNotice(productBarcodeError, 'error');
        document.getElementById('product-modal-barcode')?.focus();
        return;
      }
      if (!Number.isFinite(price) || price <= 0) {
        showNotice('Selling price must be greater than zero (₱0.00).', 'error');
        document.getElementById('product-modal-price')?.focus();
        return;
      }
      if (!Number.isFinite(wholesalePrice) || wholesalePrice < 0) {
        showNotice('Wholesale / Cost price cannot be negative.', 'error');
        document.getElementById('product-modal-wholesale')?.focus();
        return;
      }
      if (!Number.isFinite(stock) || stock < 0) {
        showNotice('Stock quantity cannot be negative.', 'error');
        document.getElementById('product-modal-stock')?.focus();
        return;
      }
      if (wholesalePrice > 0 && price < wholesalePrice) {
        const confirmLoss = confirm(`⚠️ Warning: Selling Price (₱${price.toFixed(2)}) is lower than Wholesale / Cost Price (₱${wholesalePrice.toFixed(2)}).\n\nThis product will be sold at a loss of ₱${(wholesalePrice - price).toFixed(2)} per unit.\n\nDo you want to proceed anyway?`);
        if (!confirmLoss) return;
      }
      if (hasSubUnit && (piecePriceVal <= 0 || kgPerPieceVal <= 0)) {
        showNotice(
          'Please enter a valid sub-unit selling price and conversion ratio, or uncheck loose selling.',
          'error',
        );
        return;
      }
      if (!dbReady || !db.isAuthenticated()) {
        showNotice('PocketBase is not connected. The product was not saved.', 'error');
        return;
      }

      if (editId) {
        const prod = products.find(p => String(p.id) === String(editId));
        if (prod) {
          if (!prod._pbId) {
            showNotice('This product is not linked to PocketBase. Refresh products and try again.', 'error');
            return;
          }
          if (
            normalizeLookup(name) !== normalizeLookup(prod.name)
            && productHasUnresolvedReceivingLink(prod)
          ) {
            showNotice('This product cannot be renamed until its older receiving history is linked. Open and resave the matching receiving record first.', 'error');
            return;
          }

          const oldStock = Number(prod.stock || 0);
          const newStock = Number(stock || 0);
          const stockDiff = Math.round((newStock - oldStock) * 1000000) / 1000000;

          // Persist to DB before updating local state so logout/login returns the same data.
          try {
            const productPatch = {
              name, code, barcode, description: desc, brand, category, unit, subUnit, price, piecePrice, kgPerPiece, wholesalePrice,
              markupPercent: metrics.markup, profitAmount: metrics.profit, image, location, reorderLevel, stock: newStock
            };

            if (stockDiff !== 0) {
              const now = new Date();
              const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
              const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
              const moveType = stockDiff > 0 ? 'in' : 'out';
              const performedBy = currentUser?.username || currentUser?.email || 'Admin';

              await db.executeBatch([
                {
                  method: 'PATCH',
                  url: `/api/collections/products/records/${prod._pbId}`,
                  body: productPatch,
                },
                {
                  method: 'POST',
                  url: '/api/collections/stock_movements/records',
                  body: {
                    type: moveType,
                    productId: prod._pbId,
                    productName: name,
                    qty: Math.abs(stockDiff),
                    unit: prod.unit || unit,
                    performedBy,
                    occurredAt: now.toISOString(),
                  },
                },
              ]);

              stockMovements.unshift({
                type: moveType,
                productId: prod.id || prod._pbId || '',
                product: name,
                qty: Math.abs(stockDiff),
                unit: prod.unit || unit,
                time: `${dateStr} ${timeStr}`,
                by: performedBy,
              });
              if (inventoryMeta[prod.id]) inventoryMeta[prod.id].lastUpdated = dateStr;
            } else {
              await db.updateProduct(prod._pbId, productPatch);
            }
          } catch (err) {
            console.error('[app] Product update failed:', err);
            showNotice(`Product was not saved: ${err.message}`, 'error');
            return;
          }

          prod.name = name;
          prod.code = code;
          prod.barcode = barcode;
          prod.desc = desc;
          prod.brand = brand;
          prod.category = category;
          prod.unit = unit;
          prod.subUnit = subUnit;
          prod.price = price;
          prod.piecePrice = piecePrice;
          prod.kgPerPiece = kgPerPiece;
          prod.wholesalePrice = wholesalePrice;
          prod.markupPercent = metrics.markup;
          prod.profitAmount = metrics.profit;
          prod.stock = newStock;
          prod.image = image;
          prod.location = location;
          prod.reorderLevel = reorderLevel;
          inventoryMeta[prod.id] = {
            ...(inventoryMeta[prod.id] || {}),
            reorderLevel: reorderLevel,
            code,
            lastUpdated: new Date().toLocaleString(),
          };
          showNotice(`Updated product "${name}"`, 'success');
        } else {
          showNotice('This product no longer exists. Refresh products and try again.', 'error');
          return;
        }
      } else {
        const productId = createPocketBaseRecordId();
        const productData = {
          id: productId,
          name,
          code,
          barcode,
          description: desc,
          brand,
          category,
          unit,
          subUnit,
          price,
          piecePrice,
          kgPerPiece,
          wholesalePrice,
          markupPercent: metrics.markup,
          profitAmount: metrics.profit,
          stock,
          image,
          location,
          reorderLevel,
        };

        try {
          const batchRequests = [{
            method: 'POST',
            url: '/api/collections/products/records',
            body: productData,
          }];
          if (stock > 0) {
            batchRequests.push({
              method: 'POST',
              url: '/api/collections/stock_movements/records',
              body: {
                type: 'in',
                productId,
                productName: name,
                qty: stock,
                unit,
                performedBy: currentUser?.username || currentUser?.email || 'Admin',
                occurredAt: new Date().toISOString(),
              },
            });
          }
          const batchResults = await db.executeBatch(batchRequests);
          const created = batchResults?.[0]?.body;
          if (!created?.id) throw new Error('PocketBase did not confirm the new product.');
          const product = {
            id: created.id, _pbId: created.id,
            name, code, barcode, desc, brand, category, unit, subUnit, price, piecePrice, kgPerPiece, wholesalePrice,
            markupPercent: metrics.markup, profitAmount: metrics.profit, stock, image, location, reorderLevel
          };
          products.push(product);
          inventoryMeta[product.id] = {
            reorderLevel: reorderLevel,
            lastUpdated: new Date().toLocaleString(),
            code,
          };
          if (stock > 0) {
            const now = new Date();
            stockMovements.unshift({
              createdAt: now.toISOString(),
              type: 'in',
              productId: created.id,
              product: name,
              qty: stock,
              unit,
              time: now.toLocaleString(),
              by: currentUser?.username || currentUser?.email || 'Admin',
            });
          }
          showNotice(`Created product "${name}"`, 'success');
        } catch (err) {
          console.error('[app] Product create failed:', err);
          showNotice(`Product was not saved: ${err.message}`, 'error');
          return;
        }
      }

      closeProductModal();
      renderProductsList();
      renderPosProducts();
      updateInventoryStats();
      renderInventoryTable();
      renderInventoryMovements();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();
        });
      } finally {
        productSaveInProgress = false;
        if (submitBtn) submitBtn.disabled = false;
        finishWorkflow();
      }
    });
  }
}
/**
 * Compute and update the inventory stat cards from the products array
 */
function updateInventoryStats() {
  const totalEl = document.getElementById('inv-total-items');
  const lowEl = document.getElementById('inv-low-items');
  const outEl = document.getElementById('inv-out-items');
  const valEl = document.getElementById('inv-stock-value');

  let total = products.length;
  let low = 0;
  let out = 0;
  let val = 0;

  products.forEach(p => {
    const meta = inventoryMeta[p.id] || { reorderLevel: window.globalLowStockThreshold };
    if (p.stock === 0) out++;
    else if (p.stock <= meta.reorderLevel) low++;
    val += p.price * p.stock;
  });

  if (totalEl) totalEl.textContent = total;
  if (lowEl) lowEl.textContent = low;
  if (outEl) outEl.textContent = out;
  if (valEl) valEl.textContent = formatCurrency(val);
}

function getFilteredInventoryProducts() {
  const searchEl = document.getElementById('inv-search');
  const catEl = document.getElementById('inv-category-filter');
  const locEl = document.getElementById('inv-location-filter');
  const query = searchEl ? searchEl.value.toLowerCase().trim() : '';
  const cat = catEl ? catEl.value : '';
  const loc = locEl ? locEl.value : '';

  return products.filter(p => {
    const meta = inventoryMeta[p.id] || {};
    const matchSearch = createProductSearchMatcher(query)({ ...p, code: p.code || meta.code });
    const matchCat = !cat || p.category === cat;
    const matchLoc = !loc || (p.location || 'Retail Floor') === loc;
    return matchSearch && matchCat && matchLoc;
  });
}

function getInventoryProductMeta(product) {
  const meta = inventoryMeta[product.id] || {};
  return {
    ...meta,
    reorderLevel: meta.reorderLevel ?? product.reorderLevel ?? window.globalLowStockThreshold,
    lastUpdated: meta.lastUpdated || 'N/A',
    code: product.code || meta.code || '',
  };
}

function getInventoryStatus(product, meta) {
  if (Number(product.stock || 0) === 0) {
    return { variant: 'out', label: 'Out of Stock' };
  }
  if (Number(product.stock || 0) <= Number(meta.reorderLevel || 0)) {
    return { variant: 'low', label: 'Low Stock' };
  }
  return { variant: 'in', label: 'In Stock' };
}

function getInventorySelectedProduct(filteredProducts = getFilteredInventoryProducts()) {
  if (!filteredProducts.length) {
    selectedInventoryProductId = '';
    return null;
  }

  const selected = filteredProducts.find(product => String(product.id) === String(selectedInventoryProductId));
  if (selected) return selected;

  selectedInventoryProductId = filteredProducts[0].id;
  return filteredProducts[0];
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function calculateProductMetrics(price, wholesalePrice) {
  const salesPrice = Number(price) || 0;
  const wholesale = Number(wholesalePrice) || 0;
  const profit = roundMoney(salesPrice - wholesale);
  const markup = wholesale > 0 ? roundMoney((profit / wholesale) * 100) : 0;
  return { profit, markup };
}

function movementMatchesProduct(movement, product) {
  if (!movement || !product) return false;
  if (movement.productId && String(movement.productId) === String(product.id)) return true;
  if (movement.productId && product._pbId && String(movement.productId) === String(product._pbId)) return true;
  return String(movement.product || '').toLowerCase() === String(product.name || '').toLowerCase();
}

function renderInventorySelection(filteredProducts = getFilteredInventoryProducts()) {
  const product = getInventorySelectedProduct(filteredProducts);
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  const editBtn = document.getElementById('inv-edit-product-btn');
  const printBtn = document.getElementById('inv-print-barcode-btn');
  const imageEl = document.getElementById('inv-selected-image');
  const statusBadge = document.getElementById('inv-selected-status-badge');
  const filterCountEl = document.getElementById('inv-selected-filter-count');

  if (filterCountEl) {
    filterCountEl.textContent = `${filteredProducts.length} item${filteredProducts.length === 1 ? '' : 's'} visible`;
  }

  if (!product) {
    setText('inv-selected-name', 'No product selected');
    setText('inv-selected-subtitle', 'Choose an item from the inventory table to inspect its details.');
    setText('inv-selected-code', '-');
    setText('inv-selected-barcode', '-');
    setText('inv-selected-category', '-');
    setText('inv-selected-location', '-');
    setText('inv-selected-brand', '-');
    setText('inv-selected-unit', '-');
    setText('inv-selected-stock', '-');
    setText('inv-selected-reorder', '-');
    setText('inv-selected-price', formatCurrency(0));
    setText('inv-selected-wholesale', formatCurrency(0));
    setText('inv-selected-markup', '0.00%');
    setText('inv-selected-profit', formatCurrency(0));
    setText('inv-selected-value', formatCurrency(0));
    setText('inv-selected-description', 'No description available.');
    setText('inv-selected-updated', '-');
    setText('inv-selected-status-text', 'No selection');
    setText('inv-selected-gap', '-');
    setText('inv-selected-movement-count', '0');
    if (statusBadge) {
      statusBadge.className = 'inv-status inv-status--neutral';
      statusBadge.textContent = 'Waiting';
    }
    if (imageEl) {
      imageEl.innerHTML = `
        <div class="inv-detail-media__placeholder">
          <svg aria-hidden="true" viewbox="0 0 24 24">
            <rect height="18" rx="2" ry="2" width="18" x="3" y="3"></rect>
            <circle cx="8.5" cy="8.5" r="1.5"></circle>
            <polyline points="21 15 16 10 5 21"></polyline>
          </svg>
        </div>
      `;
    }
    if (editBtn) editBtn.disabled = true;
    if (printBtn) printBtn.disabled = true;
    return;
  }

  const meta = getInventoryProductMeta(product);
  const status = getInventoryStatus(product, meta);
  const metrics = calculateProductMetrics(product.price, product.wholesalePrice);
  const markup = Number(product.markupPercent ?? metrics.markup);
  const profit = Number(product.profitAmount ?? metrics.profit);
  const reorderGap = Math.max(0, Number(meta.reorderLevel || 0) - Number(product.stock || 0));
  const movements = stockMovements.filter(movement => movementMatchesProduct(movement, product));
  const productImage = getProductImage(product);

  setText('inv-selected-name', product.name || 'Unnamed product');
  setText('inv-selected-subtitle', `${product.brand || 'General item'} • ${product.category || 'Uncategorized'}`);
  setText('inv-selected-code', meta.code || '-');
  setText('inv-selected-barcode', product.barcode || 'No barcode');
  setText('inv-selected-category', product.category || 'Uncategorized');
  setText('inv-selected-location', product.location || 'Retail Floor');
  setText('inv-selected-brand', product.brand || 'Unspecified');
  setText('inv-selected-unit', product.unit || 'piece');
  setText('inv-selected-stock', `${product.stock} ${product.unit || 'unit'}${Number(product.stock) === 1 ? '' : 's'}`);
  setText('inv-selected-reorder', `${meta.reorderLevel ?? window.globalLowStockThreshold}`);
  setText('inv-selected-price', formatCurrency(Number(product.price || 0)));
  setText('inv-selected-wholesale', formatCurrency(Number(product.wholesalePrice || 0)));
  setText('inv-selected-markup', `${markup.toFixed(2)}%`);
  setText('inv-selected-profit', formatCurrency(profit));
  setText('inv-selected-value', formatCurrency(Number(product.price || 0) * Number(product.stock || 0)));
  setText('inv-selected-description', product.desc || product.description || 'No description available.');
  setText('inv-selected-updated', meta.lastUpdated || 'N/A');
  setText('inv-selected-status-text', status.label);
  setText('inv-selected-gap', reorderGap > 0 ? `${reorderGap} below target` : 'At or above target');
  setText('inv-selected-movement-count', String(movements.length));

  if (statusBadge) {
    statusBadge.className = `inv-status inv-status--${status.variant}`;
    statusBadge.textContent = status.label;
  }

  if (imageEl) {
    imageEl.innerHTML = productImage
      ? `<img alt="${escapeHtml(product.name || 'Product image')}" src="${productImage}" />`
      : `<div class="inv-detail-media__placeholder">${productImagePlaceholderSvg()}</div>`;
  }

  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
  if (editBtn) {
    if (isCashier) {
      editBtn.style.display = 'none';
      editBtn.disabled = true;
    } else {
      editBtn.disabled = false;
    }
  }
  if (printBtn) printBtn.disabled = false;
}

/**
 * Render the Inventory Table
 */
function renderInventoryTable() {
  const tbody = document.getElementById('inv-table-body');
  if (!tbody) return;

  const searchEl = document.getElementById('inv-search');
  const clearEl = document.getElementById('inv-search-clear-btn');
  if (clearEl && searchEl) {
    clearEl.style.display = searchEl.value.trim() ? 'flex' : 'none';
  }

  const filtered = getFilteredInventoryProducts();
  const selectedProduct = getInventorySelectedProduct(filtered);

  const total = filtered.length;
  const pages = Math.ceil(total / inventoryPageSize) || 1;
  if (inventoryCurrentPage > pages) inventoryCurrentPage = pages;

  const start = (inventoryCurrentPage - 1) * inventoryPageSize;
  const end = Math.min(start + inventoryPageSize, total);
  const paginated = filtered.slice(start, end);

  tbody.innerHTML = '';

  if (paginated.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;color:#94a3b8;padding:36px;">No inventory records match your search.</td></tr>`;
    const info = document.getElementById('inv-entries-info');
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    renderInventoryPagination(1, 1);
    renderInventorySelection(filtered);
    renderInventoryMovements();
    return;
  }

  paginated.forEach((p, idx) => {
    const meta = getInventoryProductMeta(p);
    const status = getInventoryStatus(p, meta);

    const row = document.createElement('tr');
    row.className = 'inv-table-row';
    if (selectedProduct && String(selectedProduct.id) === String(p.id)) {
      row.classList.add('inv-table-row--active');
    }
    row.dataset.productId = String(p.id);
    row.innerHTML = `
      <td>${start + idx + 1}</td>
      <td class="bold inv-td-code" title="${escapeHtml(meta.code || 'N/A')}">${escapeHtml(meta.code || 'N/A')}</td>
      <td class="bold inv-td-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</td>
      <td class="inv-td-barcode" title="${escapeHtml(p.barcode || 'N/A')}">${escapeHtml(p.barcode || 'N/A')}</td>
      <td class="inv-td-cat" title="${escapeHtml(p.category || 'N/A')}">${escapeHtml(p.category || 'N/A')}</td>
      <td class="inv-td-loc" title="${escapeHtml(p.location || 'Retail Floor')}">${escapeHtml(p.location || 'Retail Floor')}</td>
      <td class="inv-td-unit" title="${escapeHtml(p.unit || 'piece')}">${escapeHtml(p.unit || 'piece')}</td>
      <td class="bold">${p.stock}</td>
      <td>${meta.reorderLevel}</td>
      <td class="time-stamp" title="${escapeHtml(meta.lastUpdated)}">${meta.lastUpdated}</td>
      <td><span class="inv-status inv-status--${status.variant}">${status.label}</span></td>
    `;
    row.addEventListener('click', () => {
      selectedInventoryProductId = p.id;
      renderInventoryTable();
    });
    row.addEventListener('dblclick', () => {
      const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
      if (isCashier) {
        showNotice('Cashiers have view-only access to product details.', 'info');
        return;
      }
      openProductModal(p.id);
    });
    tbody.appendChild(row);
  });

  const info = document.getElementById('inv-entries-info');
  if (info) info.textContent = `Showing ${start + 1} to ${end} of ${total} entries`;
  renderInventoryPagination(inventoryCurrentPage, pages);
  renderInventorySelection(filtered);
  renderInventoryMovements();
}

/**
 * Render pagination for Inventory table
 */
function renderInventoryPagination(currentPage, totalPages) {
  const container = document.getElementById('inv-pagination');
  if (!container) return;
  container.innerHTML = '';

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (currentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (inventoryCurrentPage > 1) { inventoryCurrentPage--; renderInventoryTable(); }
  });
  container.appendChild(prev);

  // Show max 7 page buttons with ellipsis logic
  for (let i = 1; i <= totalPages; i++) {
    if (totalPages > 7) {
      if (i !== 1 && i !== totalPages && Math.abs(i - currentPage) > 2) {
        if (i === 2 || i === totalPages - 1) {
          const dots = document.createElement('button');
          dots.className = 'page-btn';
          dots.textContent = '...';
          dots.disabled = true;
          container.appendChild(dots);
        }
        continue;
      }
    }
    const btn = document.createElement('button');
    btn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => { inventoryCurrentPage = i; renderInventoryTable(); });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (currentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (inventoryCurrentPage < totalPages) { inventoryCurrentPage++; renderInventoryTable(); }
  });
  container.appendChild(next);
}

/**
 * Render Recent Stock Movements sidebar
 */
function renderInventoryMovements() {
  const listEl = document.getElementById('inv-movements-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const scopeAllBtn = document.getElementById('inv-audit-scope-all');
  const scopeSelBtn = document.getElementById('inv-audit-scope-selected');
  if (scopeAllBtn && scopeSelBtn) {
    if (inventoryAuditScope === 'selected') {
      scopeAllBtn.classList.remove('active');
      scopeSelBtn.classList.add('active');
    } else {
      scopeAllBtn.classList.add('active');
      scopeSelBtn.classList.remove('active');
    }
  }

  const product = getInventorySelectedProduct();
  let matchingMovements = [];
  if (inventoryAuditScope === 'selected' && product) {
    matchingMovements = stockMovements.filter(movement => movementMatchesProduct(movement, product)).slice(0, 50);
  } else {
    matchingMovements = stockMovements.slice(0, 50);
  }

  if (matchingMovements.length === 0) {
    if (inventoryAuditScope === 'selected' && product && stockMovements.length > 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding: 24px 16px; text-align: center; color: #94a3b8; font-size: 12px;">
          <div>No stock activity recorded for <strong style="color: #475569;">${escapeHtml(product.name)}</strong>.</div>
          <button type="button" id="inv-audit-empty-view-all-btn" style="display: inline-block; margin-top: 8px; background: none; border: none; color: #2563eb; font-weight: 600; cursor: pointer; text-decoration: underline; font-size: 12px;">
            View All Store Activity (${stockMovements.length})
          </button>
        </div>`;
      const switchBtn = document.getElementById('inv-audit-empty-view-all-btn');
      if (switchBtn) {
        switchBtn.addEventListener('click', () => {
          inventoryAuditScope = 'all';
          renderInventoryMovements();
        });
      }
    } else {
      listEl.innerHTML = '<div class="empty-state" style="padding: 20px; text-align: center; color: #94a3b8;">No stock activity recorded yet.</div>';
    }
    return;
  }

  matchingMovements.forEach(m => {
    const isIn = m.type === 'in';
    const isAdjust = m.type === 'adjust';
    const entry = document.createElement('div');
    entry.className = 'inv-movement-entry';
    entry.innerHTML = `
      <div class="inv-movement-icon inv-movement-icon--${isIn ? 'in' : (isAdjust ? 'adjust' : 'out')}">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          ${isIn
        ? '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>'
        : (isAdjust
          ? '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0-.33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
          : '<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>')}
        </svg>
      </div>
      <div class="inv-movement-info">
        <span class="inv-movement-type">${getStockMovementLabel(m)}</span>
        <span class="inv-movement-product">${escapeHtml(m.product)}</span>
        <span class="inv-movement-time">${escapeHtml(m.time)}</span>
        <span class="inv-movement-by">By: ${escapeHtml(m.by)}</span>
      </div>
      <span class="inv-movement-qty ${isIn ? 'inv-movement-qty--in' : (isAdjust ? 'inv-movement-qty--adjust' : 'inv-movement-qty--out')}">${isIn ? '+' : (isAdjust ? '±' : '-')}${escapeHtml(m.qty)} ${escapeHtml(m.unit)}</span>
    `;
    listEl.appendChild(entry);
  });
}

function getStockMovementLabel(movement) {
  if (movement.type === 'in') return 'Stock In';
  if (movement.type === 'adjust') return 'Stock Adjustment';
  if (movement.internalUse === 'record-expense') return 'Internal Use · Expense Recorded';
  if (movement.internalUse === 'already-expensed') return 'Internal Use · Already Expensed';
  return 'Stock Out';
}

function getInternalUseExpenseAmount(product, qty) {
  const unitCost = Number(product.wholesalePrice);
  if (!Number.isFinite(unitCost) || unitCost <= 0) {
    throw new Error('Set the product’s Cost / Wholesale Price before recording an internal-use expense.');
  }
  const total = unitCost * qty;
  const amount = roundMoney(total + total * Number.EPSILON);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('The expense total must be at least 0.01.');
  }
  return amount;
}

function describeInternalUseCost(product, qty) {
  return `${formatSaleQuantity(qty, product.unit)} × ${formatCurrency(product.wholesalePrice, { maximumFractionDigits: 6 })} per ${getUnitAbbreviation(product.unit)}`;
}

async function saveInventoryStockChange(product, movement, nextStock) {
  const requests = [
    {
      method: 'PATCH',
      url: `/api/collections/products/records/${product._pbId}`,
      body: {
        stock: movement.internalUse ? Number((product.stock - movement.qty).toFixed(6)) : nextStock,
        ...(movement.internalUse ? { internalUseStock: product.stock } : {}),
        ...(movement.internalUse === 'record-expense' ? { internalUseCost: product.wholesalePrice } : {}),
      },
    },
    { method: 'POST', url: '/api/collections/stock_movements/records', body: movement },
  ];
  if (movement.internalUse !== 'record-expense') {
    const result = await db.executeBatch(requests);
    return { stock: result[0].body.stock };
  }
  const expense = normalizeExpenseRecord({
    id: `EXP-${movement.id}`,
    stockMovementId: movement.id,
    reference: movement.id,
    description: `Internal use — ${product.name}`,
    notes: describeInternalUseCost(product, movement.qty),
    category: 'Supplies',
    amount: getInternalUseExpenseAmount(product, movement.qty),
    paymentMethod: 'Inventory use (non-cash)',
    createdBy: movement.performedBy,
    createdAt: movement.occurredAt,
  });
  const nextExpenses = [expense, ...expensesList];
  const result = await commitBusinessWorkflow({
    requests,
    datasets: [[BUSINESS_DATASET_KEYS.EXPENSES, nextExpenses]],
  });
  expensesList = nextExpenses;
  return { stock: result[0].body.stock, expense };
}

function setupInventoryEvents() {
  const searchEl = document.getElementById('inv-search');
  const clearBtn = document.getElementById('inv-search-clear-btn');
  const catEl = document.getElementById('inv-category-filter');
  const stockInBtn = document.getElementById('inv-stock-in-btn');
  const stockOutBtn = document.getElementById('inv-stock-out-btn');
  const viewMovBtn = document.getElementById('inv-view-movements-btn');
  const editProductBtn = document.getElementById('inv-edit-product-btn');
  const printBarcodeBtn = document.getElementById('inv-print-barcode-btn');

  const toggleInventorySearchClear = () => {
    if (clearBtn) clearBtn.hidden = !searchEl || !searchEl.value.trim();
  };

  if (searchEl) {
    searchEl.addEventListener('input', () => {
      inventoryCurrentPage = 1;
      renderInventoryTable();
      toggleInventorySearchClear();
    });
  }

  if (clearBtn && searchEl) {
    clearBtn.addEventListener('click', () => {
      searchEl.value = '';
      inventoryCurrentPage = 1;
      renderInventoryTable();
      toggleInventorySearchClear();
      searchEl.focus();
    });
  }

  if (catEl) {
    catEl.addEventListener('change', () => {
      inventoryCurrentPage = 1;
      renderInventoryTable();
    });
  }

  const locEl = document.getElementById('inv-location-filter');
  if (locEl) {
    locEl.addEventListener('change', () => {
      inventoryCurrentPage = 1;
      renderInventoryTable();
    });
  }

  const stockModal = document.getElementById('stock-modal');
  const stockForm = document.getElementById('stock-form');
  const stockTypeInput = document.getElementById('stock-modal-type');
  const stockProductInput = document.getElementById('stock-modal-product');
  const stockQtyInput = document.getElementById('stock-modal-qty');
  const stockTitle = document.getElementById('stock-modal-title');
  const stockQtyLabel = document.getElementById('stock-modal-qty-label');
  const stockCloseBtn = document.getElementById('stock-modal-close');
  const stockCancelBtn = document.getElementById('stock-modal-cancel');
  const stockOutOptions = document.getElementById('stock-out-options');
  const stockOutReason = document.getElementById('stock-out-reason');
  const expensePreview = document.getElementById('stock-out-expense-preview');
  let stockOperationInProgress = false;
  let movementId = '';

  function updateExpensePreview() {
    const product = products.find(item => String(item.id) === stockProductInput.value);
    const qty = stockQtyInput.valueAsNumber;
    let message = '';
    if (stockOutReason.value === 'already-expensed') {
      message = 'The cost was recorded earlier. Only stock will be deducted.';
    } else if (stockOutReason.value === 'record-expense') {
      message = 'Select a product and enter the quantity to see the expense.';
      if (product && qty > 0) {
        try {
          const amount = getInternalUseExpenseAmount(product, qty);
          message = `${describeInternalUseCost(product, qty)} = ${formatCurrency(amount)} expense. No cash payout.`;
        } catch (error) {
          message = error.message;
        }
      }
    }
    expensePreview.textContent = message;
  }
  stockOutReason.addEventListener('change', updateExpensePreview);
  stockProductInput.addEventListener('change', updateExpensePreview);
  stockQtyInput.addEventListener('input', updateExpensePreview);

  function openStockModal(type, presetProductId = '') {
    if (!stockModal || stockOperationInProgress) return;
    movementId = createPocketBaseRecordId();
    stockOutOptions.hidden = type !== 'out';
    stockOutReason.value = '';
    expensePreview.textContent = '';
    stockTypeInput.value = type;
    stockProductInput.innerHTML = '<option value="">Select Product</option>';
    products.forEach(p => {
      const option = document.createElement('option');
      option.value = p.id;
      option.textContent = `${p.name} (Current: ${p.stock})`;
      stockProductInput.appendChild(option);
    });
    stockQtyInput.value = '';

    if (type === 'in') {
      stockTitle.textContent = 'Stock In';
      stockQtyLabel.textContent = 'Quantity to Add';
    } else if (type === 'out') {
      stockTitle.textContent = 'Stock Out';
      stockQtyLabel.textContent = 'Quantity to Remove';
    } else {
      stockTitle.textContent = 'Adjust Stock';
      stockQtyLabel.textContent = 'Set New Total Quantity';
    }

    if (presetProductId) {
      stockProductInput.value = String(presetProductId);
    }

    stockModal.classList.remove('hidden');
  }

  if (stockCloseBtn) stockCloseBtn.onclick = () => stockModal.classList.add('hidden');
  if (stockCancelBtn) stockCancelBtn.onclick = () => stockModal.classList.add('hidden');

  if (stockForm) {
    stockForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (stockOperationInProgress) {
        showNotice('This stock change is already being saved. Please wait.', 'info');
        return;
      }
      stockOperationInProgress = true;
      const stockSubmitBtn = stockForm.querySelector('button[type="submit"]');
      if (stockSubmitBtn) stockSubmitBtn.disabled = true;
      const submission = {
        type: stockTypeInput.value,
        prodId: stockProductInput.value,
        qty: parseFloat(stockQtyInput.value),
        internalUse: stockTypeInput.value === 'out' ? stockOutReason.value : '',
        movementId,
      };
      const finishWorkflow = beginDataWorkflow();
      try {
      await runSerializedInventoryWorkflow(async () => {
      assertOperationalDataReady();
      const { type, prodId, qty } = submission;

      if (!prodId) { showNotice('Please select a product.', 'error'); return; }
      if (!Number.isFinite(qty) || qty < 0) { showNotice('Invalid quantity.', 'error'); return; }

      const prod = products.find(p => String(p.id) === String(prodId));
      if (!prod) { showNotice('Product not found.', 'error'); return; }
      if (!dbReady || !db.isAuthenticated() || !prod._pbId) {
        showNotice('PocketBase is not connected. Stock was not changed.', 'error');
        return;
      }

      const oldStock = Number(prod.stock || 0);
      let nextStock = oldStock;
      let diff = 0;

      if (type === 'in') {
        if (qty === 0) { showNotice('Quantity must be > 0', 'error'); return; }
        nextStock += qty;
        diff = qty;
      } else if (type === 'out') {
        if (qty === 0) { showNotice('Quantity must be > 0', 'error'); return; }
        if (qty > Number(oldStock.toFixed(6))) { showNotice(`Cannot remove more than current stock (${oldStock}).`, 'error'); return; }
        nextStock -= qty;
        diff = -qty;
      } else {
        diff = qty - oldStock;
        nextStock = qty;
      }

      if (diff !== 0) {
        const now = new Date();
        const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        const moveType = diff > 0 ? 'in' : 'out';
        const performedBy = currentUser?.username || 'Admin';

        const movement = {
          id: submission.movementId,
          type: moveType,
          productId: prod._pbId,
          productName: prod.name,
          qty: Math.abs(diff),
          unit: prod.unit,
          performedBy,
          occurredAt: now.toISOString(),
          internalUse: submission.internalUse,
        };
        const saved = await saveInventoryStockChange(prod, movement, nextStock);
        prod.stock = saved.stock;

        stockMovements.unshift({
          createdAt: now.toISOString(),
          type: moveType,
          internalUse: movement.internalUse,
          productId: prod.id || prod._pbId || '',
          product: prod.name,
          qty: Math.abs(diff),
          unit: prod.unit,
          time: `${dateStr} ${timeStr}`,
          by: performedBy
        });
        if (inventoryMeta[prod.id]) inventoryMeta[prod.id].lastUpdated = dateStr;

        let msg = '';
        if (type === 'in') msg = `Stock In: +${qty} ${prod.unit} added to "${prod.name}".`;
        else if (type === 'out') msg = `Stock Out: -${qty} ${prod.unit} removed from "${prod.name}".`;
        else msg = `Stock Adjusted: "${prod.name}" set from ${oldStock} to ${qty}.`;
        if (saved.expense) {
          renderExpensesTable();
          msg += ` ${formatCurrency(saved.expense.amount)} recorded in Expenses.`;
        }
        showNotice(msg, 'success');
      }

      selectedInventoryProductId = prod.id;
      updateInventoryStats();
      renderInventoryTable();
      renderInventoryMovements();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();
      stockModal.classList.add('hidden');
      stockForm.reset();
      });
      } catch (error) {
        console.error('[app] Stock update failed:', error);
        showNotice(`Could not confirm the stock change. ${error.message || error}`, 'error');
      } finally {
        stockOperationInProgress = false;
        if (stockSubmitBtn) stockSubmitBtn.disabled = false;
        finishWorkflow();
      }
    });
  }

  const scopeAllBtn = document.getElementById('inv-audit-scope-all');
  const scopeSelBtn = document.getElementById('inv-audit-scope-selected');
  if (scopeAllBtn) {
    scopeAllBtn.addEventListener('click', () => {
      inventoryAuditScope = 'all';
      renderInventoryMovements();
    });
  }
  if (scopeSelBtn) {
    scopeSelBtn.addEventListener('click', () => {
      inventoryAuditScope = 'selected';
      renderInventoryMovements();
    });
  }

  if (stockInBtn) {
    stockInBtn.addEventListener('click', () => openStockModal('in', selectedInventoryProductId));
  }

  if (stockOutBtn) {
    stockOutBtn.addEventListener('click', () => openStockModal('out', selectedInventoryProductId));
  }

  if (viewMovBtn) {
    viewMovBtn.addEventListener('click', (event) => {
      event.preventDefault();
      window.openAllMovementsModal(event);
      showNotice('Showing all recorded stock movements.', 'info');
    });
  }

  if (editProductBtn) {
    editProductBtn.addEventListener('click', () => {
      const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
      if (isCashier) {
        showNotice('Cashiers have view-only access to products.', 'error');
        return;
      }
      if (!selectedInventoryProductId) return;
      openProductModal(selectedInventoryProductId);
    });
  }

  if (printBarcodeBtn) {
    printBarcodeBtn.addEventListener('click', () => {
      if (!selectedInventoryProductId) return;
      openBarcodePrintModal(selectedInventoryProductId);
    });
  }

  // Complete Inventory Register Modal wiring
  const viewAllRegisterBtn = document.getElementById('inv-view-all-register-btn');
  const viewAllModal = document.getElementById('inventory-view-all-modal');
  const viewAllCloseBtn = document.getElementById('inventory-view-all-modal-close');
  const viewAllDismissBtn = document.getElementById('inventory-view-all-modal-dismiss');
  const viewAllSearch = document.getElementById('inv-view-all-search');
  const viewAllCategory = document.getElementById('inv-view-all-category');
  const viewAllLocation = document.getElementById('inv-view-all-location');
  const viewAllStatus = document.getElementById('inv-view-all-status');
  const viewAllRefreshBtn = document.getElementById('inv-view-all-refresh-btn');

  if (viewAllRegisterBtn) {
    viewAllRegisterBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openInventoryViewAllModal();
    });
  }

  if (viewAllCloseBtn) {
    viewAllCloseBtn.addEventListener('click', () => closeInventoryViewAllModal());
  }
  if (viewAllDismissBtn) {
    viewAllDismissBtn.addEventListener('click', () => closeInventoryViewAllModal());
  }
  if (viewAllModal) {
    viewAllModal.addEventListener('click', (e) => {
      if (e.target === viewAllModal) closeInventoryViewAllModal();
    });
  }

  if (viewAllSearch) {
    viewAllSearch.addEventListener('input', () => {
      inventoryViewAllCurrentPage = 1;
      renderInventoryViewAllTable();
    });
  }
  if (viewAllCategory) {
    viewAllCategory.addEventListener('change', () => {
      inventoryViewAllCurrentPage = 1;
      renderInventoryViewAllTable();
    });
  }
  if (viewAllLocation) {
    viewAllLocation.addEventListener('change', () => {
      inventoryViewAllCurrentPage = 1;
      renderInventoryViewAllTable();
    });
  }
  if (viewAllStatus) {
    viewAllStatus.addEventListener('change', () => {
      inventoryViewAllCurrentPage = 1;
      renderInventoryViewAllTable();
    });
  }
  if (viewAllRefreshBtn) {
    viewAllRefreshBtn.addEventListener('click', () => {
      renderInventoryViewAllTable();
      showNotice('Inventory table refreshed.', 'info');
    });
  }

  toggleInventorySearchClear();
}

/**
 * Complete Inventory Register View All Modal Implementation
 */
let inventoryViewAllCurrentPage = 1;
const inventoryViewAllPageSize = 20;

function openInventoryViewAllModal() {
  const modal = document.getElementById('inventory-view-all-modal');
  if (!modal) return;

  const catSelect = document.getElementById('inv-view-all-category');
  if (catSelect) {
    const cats = [...new Set(products.map(p => p.category).filter(Boolean))];
    const currentVal = document.getElementById('inv-category-filter')?.value || '';
    catSelect.innerHTML = '<option value="">All Categories</option>' + cats.map(c => `<option value="${escapeHtml(c)}" ${c === currentVal ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');
  }

  const locSelect = document.getElementById('inv-view-all-location');
  if (locSelect) {
    const locs = [...new Set(products.map(p => p.location).filter(Boolean))];
    const currentVal = document.getElementById('inv-location-filter')?.value || '';
    locSelect.innerHTML = '<option value="">All Locations</option>' + locs.map(l => `<option value="${escapeHtml(l)}" ${l === currentVal ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('');
  }

  const searchInput = document.getElementById('inv-view-all-search');
  if (searchInput) {
    searchInput.value = document.getElementById('inv-search')?.value || '';
  }

  inventoryViewAllCurrentPage = 1;
  renderInventoryViewAllTable();
  modal.classList.remove('hidden');
}

function closeInventoryViewAllModal() {
  const modal = document.getElementById('inventory-view-all-modal');
  if (modal) modal.classList.add('hidden');
}

function getFilteredInventoryViewAllProducts() {
  const searchVal = (document.getElementById('inv-view-all-search')?.value || '').toLowerCase().trim();
  const catVal = document.getElementById('inv-view-all-category')?.value || '';
  const locVal = document.getElementById('inv-view-all-location')?.value || '';
  const statusVal = document.getElementById('inv-view-all-status')?.value || '';

  return products.filter(p => {
    const meta = getInventoryProductMeta(p);
    const status = getInventoryStatus(p, meta);
    const matchSearch = !searchVal
      || (p.name || '').toLowerCase().includes(searchVal)
      || (p.barcode || '').toLowerCase().includes(searchVal)
      || (meta.code || '').toLowerCase().includes(searchVal)
      || (p.brand || '').toLowerCase().includes(searchVal);
    const matchCat = !catVal || p.category === catVal;
    const matchLoc = !locVal || (p.location || 'Retail Floor') === locVal;
    const matchStatus = !statusVal || status.variant === statusVal;
    return matchSearch && matchCat && matchLoc && matchStatus;
  });
}

function renderInventoryViewAllTable() {
  const tbody = document.getElementById('inv-view-all-tbody');
  if (!tbody) return;

  const filtered = getFilteredInventoryViewAllProducts();
  const total = filtered.length;
  const pages = Math.ceil(total / inventoryViewAllPageSize) || 1;
  if (inventoryViewAllCurrentPage > pages) inventoryViewAllCurrentPage = pages;

  const start = (inventoryViewAllCurrentPage - 1) * inventoryViewAllPageSize;
  const end = Math.min(start + inventoryViewAllPageSize, total);
  const paginated = filtered.slice(start, end);

  const badgeEl = document.getElementById('inv-view-all-badge');
  if (badgeEl) badgeEl.textContent = `${total} Item${total === 1 ? '' : 's'}`;

  const infoEl = document.getElementById('inv-view-all-entries-info');
  if (infoEl) {
    infoEl.textContent = total === 0 ? 'Showing 0 to 0 of 0 entries' : `Showing ${start + 1} to ${end} of ${total} entries`;
  }

  tbody.innerHTML = '';
  if (paginated.length === 0) {
    tbody.innerHTML = '<tr><td colspan="12" style="text-align:center; color:#94a3b8; padding:36px;">No products match the filter criteria.</td></tr>';
    renderInventoryViewAllPagination(1, 1);
    return;
  }

  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';

  paginated.forEach((p, idx) => {
    const meta = getInventoryProductMeta(p);
    const status = getInventoryStatus(p, meta);
    const priceVal = Number(p.price || 0);
    const stockVal = Number(p.stock || 0);
    const totalVal = priceVal * stockVal;

    const row = document.createElement('tr');
    row.className = 'inv-table-row';
    row.innerHTML = `
      <td>${start + idx + 1}</td>
      <td class="bold">${escapeHtml(meta.code || 'N/A')}</td>
      <td class="bold">${escapeHtml(p.name)}</td>
      <td>${escapeHtml(p.barcode || 'N/A')}</td>
      <td>${escapeHtml(p.category || 'N/A')}</td>
      <td>${escapeHtml(p.location || 'Retail Floor')}</td>
      <td>${escapeHtml(p.unit || 'piece')}</td>
      <td style="font-weight:700;">${stockVal}</td>
      <td>${meta.reorderLevel}</td>
      <td style="font-weight:600;">${formatCurrency(priceVal)}</td>
      <td style="font-weight:700;">${formatCurrency(totalVal)}</td>
      <td><span class="inv-status inv-status--${status.variant}">${status.label}</span></td>
    `;
    row.addEventListener('click', () => {
      selectedInventoryProductId = p.id;
      renderInventoryTable();
    });
    row.addEventListener('dblclick', () => {
      if (isCashier) {
        showNotice('Cashiers have view-only access to products.', 'info');
        return;
      }
      closeInventoryViewAllModal();
      openProductModal(p.id);
    });
    tbody.appendChild(row);
  });

  renderInventoryViewAllPagination(inventoryViewAllCurrentPage, pages);
}

function renderInventoryViewAllPagination(currentPage, totalPages) {
  const container = document.getElementById('inv-view-all-pagination');
  if (!container) return;
  container.innerHTML = '';

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (currentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (inventoryViewAllCurrentPage > 1) {
      inventoryViewAllCurrentPage--;
      renderInventoryViewAllTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    if (totalPages > 7) {
      if (i !== 1 && i !== totalPages && Math.abs(i - currentPage) > 2) {
        if (i === 2 || i === totalPages - 1) {
          const dots = document.createElement('button');
          dots.className = 'page-btn';
          dots.textContent = '...';
          dots.disabled = true;
          container.appendChild(dots);
        }
        continue;
      }
    }
    const btn = document.createElement('button');
    btn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      inventoryViewAllCurrentPage = i;
      renderInventoryViewAllTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (currentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (inventoryViewAllCurrentPage < totalPages) {
      inventoryViewAllCurrentPage++;
      renderInventoryViewAllTable();
    }
  });
  container.appendChild(next);
}

/**
 * Update the Reports Stat Cards dynamically
 */
function getDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getMonthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function getWeekStart(date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return start;
}

function formatDateInputValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatReportRangeLabel(start, end, includeYear = true) {
  const options = includeYear
    ? { month: 'short', day: 'numeric', year: 'numeric' }
    : { month: 'short', day: 'numeric' };
  return `${start.toLocaleDateString('en-US', options)} - ${end.toLocaleDateString('en-US', options)}`;
}

function getLatestTransactionDate(sourceTransactions = transactionsList) {
  let latest = null;
  sourceTransactions.forEach(transaction => {
    const date = getTransactionDate(transaction);
    if (!date) return;
    if (!latest || date > latest) latest = date;
  });
  return latest || new Date();
}

function getCurrentReportDefaultRange() {
  const { start: todayStart, end: todayEnd } = getLocalDayRange();
  const start = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1);
  start.setHours(0, 0, 0, 0);
  return { start, end: todayEnd };
}

function resetDateSensitiveControlsToCurrentDay() {
  ensureReportsDateRangeDefaults(true);

  const transactionStartInput = document.getElementById('trans-start-date');
  const transactionEndInput = document.getElementById('trans-end-date');
  if (transactionStartInput) transactionStartInput.value = '';
  if (transactionEndInput) transactionEndInput.value = '';

  const salesSummaryPeriod = document.getElementById('sales-summary-period');
  if (salesSummaryPeriod) salesSummaryPeriod.value = 'day';
}

function ensureReportsDateRangeDefaults(force = false) {
  const startInput = document.getElementById('rep-start-date');
  const endInput = document.getElementById('rep-end-date');
  if (!startInput || !endInput) return;

  const { start: defaultStart, end: defaultEnd } = getCurrentReportDefaultRange();

  if (force || !startInput.value) startInput.value = formatDateInputValue(defaultStart);
  if (force || !endInput.value) endInput.value = formatDateInputValue(defaultEnd);

  if (startInput.value && endInput.value && startInput.value > endInput.value) {
    startInput.value = endInput.value;
  }
}

function getReportsDateRange() {
  ensureReportsDateRangeDefaults();

  const startInput = document.getElementById('rep-start-date');
  const endInput = document.getElementById('rep-end-date');
  const defaultRange = getCurrentReportDefaultRange();

  let start = startInput?.value ? new Date(`${startInput.value}T00:00:00`) : null;
  let end = endInput?.value ? new Date(`${endInput.value}T23:59:59.999`) : null;

  if (!start || Number.isNaN(start.getTime())) {
    start = new Date(defaultRange.start);
  }

  if (!end || Number.isNaN(end.getTime())) {
    end = new Date(defaultRange.end);
  }

  if (start > end) {
    end = new Date(start);
    end.setHours(23, 59, 59, 999);
    if (endInput) endInput.value = formatDateInputValue(end);
  }

  return { start, end };
}

function filterTransactionsByDateRange(sourceTransactions, start, end) {
  return sourceTransactions.filter(transaction => {
    const date = getTransactionDate(transaction);
    return date && date >= start && date <= end;
  });
}

function filterTransactionsByCategory(sourceTransactions, category) {
  if (!category || category === 'All') return sourceTransactions;
  return sourceTransactions.map(tx => {
    const matchingItems = (tx.items || []).filter(item => resolveTransactionItemCategory(item) === category);
    if (matchingItems.length === 0) return null;
    const allItemNet = (tx.items || []).reduce((sum, item) => sum + getReportItemNetSales(item), 0);
    const matchingNet = matchingItems.reduce((sum, item) => sum + getReportItemNetSales(item), 0);
    const allocationFactor = allItemNet > 0 ? getTransactionMerchandiseNet(tx) / allItemNet : 0;
    return { ...tx, items: matchingItems, total: matchingNet * allocationFactor, deliveryFee: 0 };
  }).filter(tx => tx !== null);
}

function isCompletedReportTransaction(transaction) {
  const status = String(transaction?.status || 'Completed').trim().toLowerCase();
  return !['pending', 'voided', 'void', 'refunded', 'refund', 'cancelled', 'canceled'].includes(status);
}

function getReportsActiveTransactions() {
  const { start, end } = getReportsDateRange();
  return filterTransactionsByDateRange(transactionsList, start, end)
    .filter(isCompletedReportTransaction);
}

function getReportsActiveExpenses() {
  const { start, end } = getReportsDateRange();
  return (Array.isArray(expensesList) ? expensesList : []).filter(expense => {
    const date = parseAppDate(expense?.date || expense?.createdAt);
    const status = String(expense?.status || '').toLowerCase();
    return date && date >= start && date <= end && !['voided', 'cancelled', 'canceled'].includes(status);
  });
}

function getReportItemNetSales(item = {}) {
  const gross = Math.max(0, Number(item.price || 0) * Number(item.qty || 0));
  if (item.lineDiscountTotal !== undefined && item.lineDiscountTotal !== null
    && Number.isFinite(Number(item.lineDiscountTotal))) {
    return Math.max(0, gross - Math.max(0, Math.min(gross, Number(item.lineDiscountTotal))));
  }
  const discount = Math.max(0, Math.min(100, Number(item.discount || 0)));
  return gross * (1 - discount / 100);
}

function getTransactionDeliveryFee(transaction = {}) {
  const deliveryFee = Number(transaction.deliveryFee || 0);
  return Number.isFinite(deliveryFee) ? Math.max(0, deliveryFee) : 0;
}

function getTransactionMerchandiseNet(transaction = {}) {
  return Math.max(
    0,
    Number(transaction.total || 0) - getTransactionDeliveryFee(transaction),
  );
}

function findReportProduct(item = {}) {
  return products.find(product =>
    String(product.id) === String(item.id)
    || String(product._pbId) === String(item.id)
    || String(product.id) === String(item.productId)
    || String(product._pbId) === String(item.productId)
    || (item.name && normalizeLookup(product.name) === normalizeLookup(item.name))
  ) || null;
}

let reportReceivingCostCache = { signature: '', costs: new Map() };

function getReportReceivingCostMap() {
  const source = Array.isArray(receivingInventoryData) ? receivingInventoryData : [];
  const signature = source.map(record => [
    record.ctrlNo,
    record.updatedAt || record.purchaseDate || record.date || '',
    record.voided ? '1' : '0',
    (record.items || []).length,
  ].join(':')).join('|');
  if (reportReceivingCostCache.signature === signature) return reportReceivingCostCache.costs;

  const costs = new Map();
  [...source]
    .filter(record => !record.voided)
    .sort((left, right) =>
      (parseAppDate(right.updatedAt || right.purchaseDate || right.date)?.getTime() || 0)
      - (parseAppDate(left.updatedAt || left.purchaseDate || left.date)?.getTime() || 0))
    .forEach(record => {
      (record.items || []).forEach(item => {
        const name = normalizeLookup(item.product || item.name || '');
        if (name && !costs.has(name)) costs.set(name, Number(item.purchasePrice || item.newPurchasePrice || 0));
      });
    });
  reportReceivingCostCache = { signature, costs };
  return costs;
}

function getLatestReceivingItemCost(item = {}) {
  const targetName = normalizeLookup(item.name || item.product || '');
  if (!targetName) return 0;
  return Number(getReportReceivingCostMap().get(targetName) || 0);
}

function getReportItemUnitCost(item = {}) {
  const savedCost = Number(item.unitCost ?? item.wholesalePrice ?? item.purchasePrice ?? 0);
  if (savedCost > 0) return savedCost;
  const product = findReportProduct(item);
  const productCost = Number(product?.wholesalePrice || 0);
  return productCost > 0 ? productCost : getLatestReceivingItemCost(item);
}

function getReportInventoryUnitCost(product = {}) {
  const savedCost = Number(product.wholesalePrice || 0);
  return savedCost > 0 ? savedCost : getLatestReceivingItemCost({ name: product.name });
}

function getReportsCurrentReceivingRecords() {
  const { start, end } = getReportsDateRange();
  return (Array.isArray(receivingInventoryData) ? receivingInventoryData : []).filter(record => {
    const date = parseAppDate(record.purchaseDate || record.date || record.created);
    return !record.voided && date && date >= start && date <= end;
  });
}

function getReportsFinancialMetrics(activeTransactions = getReportsActiveTransactions()) {
  const activeExpenses = getReportsActiveExpenses();
  const receivingRecords = getReportsCurrentReceivingRecords();
  const grossSales = activeTransactions.reduce((sum, transaction) => sum + Number(transaction.total || 0), 0);
  let costedUnits = 0;
  let soldUnits = 0;
  const cogs = activeTransactions.reduce((sum, transaction) => sum + (transaction.items || [])
    .reduce((itemSum, item) => {
      const quantity = Math.max(0, Number(item.qty || 0));
      const unitCost = getReportItemUnitCost(item);
      soldUnits += quantity;
      if (unitCost > 0) costedUnits += quantity;
      return itemSum + (unitCost * quantity);
    }, 0), 0);
  const grossProfit = grossSales - cogs;
  const expenses = activeExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const netProfit = grossProfit - expenses;
  const allTransactions = Array.isArray(transactionsList) ? transactionsList : [];
  const arRows = allTransactions
    .filter(isAccountsReceivableMovement)
    .map(getAccountsReceivableRow)
    .filter(row => Number(row.netDue || 0) > 0);
  const arOutstanding = arRows.reduce((sum, row) => sum + Number(row.netDue || 0), 0);
  const arOverdueRows = arRows.filter(row => row.overdue);
  const arOverdue = arOverdueRows.reduce((sum, row) => sum + Number(row.netDue || 0), 0);
  const allReceivingRecords = (Array.isArray(receivingInventoryData) ? receivingInventoryData : [])
    .filter(record => !record.voided);
  const apOutstandingRows = allReceivingRecords.filter(record => getPurchaseNetDue(record) > 0);
  const apOutstanding = apOutstandingRows.reduce((sum, record) => sum + getPurchaseNetDue(record), 0);
  const apOverdueRows = apOutstandingRows.filter(record => getReceivingStatus(record) === 'Overdue');
  const apOverdue = apOverdueRows.reduce((sum, record) => sum + getPurchaseNetDue(record), 0);
  const purchases = receivingRecords.reduce((sum, record) => sum + Number(record.total || 0), 0);
  const inventoryRetail = roundMoney(products.reduce((sum, product) => sum + (Number(product.price || 0) * Math.max(0, Number(product.stock || 0))), 0));
  const inventoryCost = roundMoney(products.reduce((sum, product) => sum + (getReportInventoryUnitCost(product) * Math.max(0, Number(product.stock || 0))), 0));
  const unitsOnHand = products.reduce((sum, product) => sum + Math.max(0, Number(product.stock || 0)), 0);
  const lowStockProducts = products.filter(product => {
    const reorderLevel = Number(product.reorderLevel ?? getInventoryProductMeta(product)?.reorderLevel ?? window.globalLowStockThreshold ?? 0);
    return Number(product.stock || 0) <= reorderLevel;
  });
  const outOfStockProducts = products.filter(product => Number(product.stock || 0) <= 0);

  return {
    grossSales,
    cogs,
    grossProfit,
    grossMargin: grossSales ? (grossProfit / grossSales) * 100 : 0,
    costCoverage: soldUnits ? (costedUnits / soldUnits) * 100 : null,
    expenses,
    netProfit,
    netMargin: grossSales ? (netProfit / grossSales) * 100 : 0,
    activeExpenses,
    receivingRecords,
    purchases,
    arRows,
    arOutstanding,
    arOverdueRows,
    arOverdue,
    apOutstandingRows,
    apOutstanding,
    apOverdueRows,
    apOverdue,
    inventoryRetail,
    inventoryCost,
    unitsOnHand,
    lowStockProducts,
    outOfStockProducts,
  };
}

function buildReportPaymentRows(transactions = []) {
  const paymentTotals = new Map();
  const addPayment = (method, amount) => {
    if (!amount) return;
    const label = String(method || 'Cash');
    const current = paymentTotals.get(label) || { sales: 0, count: 0 };
    current.sales = roundMoney(current.sales + amount);
    if (amount > 0) current.count += 1;
    paymentTotals.set(label, current);
  };
  transactions.forEach(transaction => {
    const entries = getAccountsReceivablePaymentEntries(transaction);
    entries.forEach(entry => addPayment(entry.method, entry.amount));
    const collected = entries.reduce((sum, entry) => sum + entry.amount, 0);
    addPayment('Charged to Accounts Receivable', Math.max(0, Number(transaction.total || 0) - collected));
  });
  return Array.from(paymentTotals.entries()).map(([method, values]) => ({ method, ...values }))
    .filter(row => row.sales > 0).sort((left, right) => right.sales - left.sales);
}

function getPreviousPeriodRange(start, end) {
  const daySpan = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
  const previousEnd = new Date(start);
  previousEnd.setMilliseconds(previousEnd.getMilliseconds() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setDate(previousStart.getDate() - daySpan + 1);
  previousStart.setHours(0, 0, 0, 0);
  return { start: previousStart, end: previousEnd };
}

function getChangePercent(currentValue, previousValue) {
  if (currentValue === 0 && previousValue === 0) return 0;
  if (previousValue === 0) return currentValue > 0 ? 100 : 0;
  return ((currentValue - previousValue) / previousValue) * 100;
}

function updateTrendElement(element, currentValue, previousValue, previousRangeLabel) {
  if (!element) return;

  const changePercent = getChangePercent(currentValue, previousValue);
  const trendClass = changePercent > 0 ? 'trend-up' : changePercent < 0 ? 'trend-down' : 'trend-neutral';
  const signedPercent = `${changePercent > 0 ? '+' : ''}${changePercent.toFixed(1)}%`;

  element.className = `rep-stat-trend ${trendClass}`;
  element.innerHTML = `
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline>
      <polyline points="17 6 23 6 23 12"></polyline>
    </svg>
    ${signedPercent} <span class="trend-sub">vs ${previousRangeLabel}</span>
  `;
}

function updateReportsContext(range) {
  const summaryEl = document.getElementById('rep-range-summary');
  const badgeEl = document.getElementById('rep-generated-badge');

  if (summaryEl) {
    summaryEl.textContent = formatReportRangeLabel(range.start, range.end);
  }

  if (badgeEl) {
    badgeEl.textContent = `Live data as of ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  }
}

function resolveTransactionItemCategory(item) {
  if (item.category) return item.category;
  const product = products.find(p =>
    String(p.id) === String(item.id) ||
    String(p._pbId) === String(item.id) ||
    String(p.id) === String(item.productId) ||
    String(p._pbId) === String(item.productId) ||
    (item.name && p.name === item.name)
  );
  return product?.category || 'Uncategorized';
}

function buildCategorySalesRows(sourceTransactions) {
  const colors = ['#2563eb', '#16a34a', '#eab308', '#8b5cf6', '#ef4444', '#0f766e', '#64748b'];
  const totals = new Map();

  sourceTransactions.forEach(transaction => {
    const items = transaction.items || [];
    const itemNetTotal = items.reduce((sum, item) => sum + getReportItemNetSales(item), 0);
    const transactionTotal = getTransactionMerchandiseNet(transaction);
    const allocationFactor = itemNetTotal > 0 ? transactionTotal / itemNetTotal : 1;
    items.forEach(item => {
      const category = resolveTransactionItemCategory(item);
      const sales = getReportItemNetSales(item) * allocationFactor;
      totals.set(category, (totals.get(category) || 0) + sales);
    });
    const deliveryFee = getTransactionDeliveryFee(transaction);
    if (deliveryFee > 0) {
      totals.set('Delivery Fee', (totals.get('Delivery Fee') || 0) + deliveryFee);
    }
  });

  const grandTotal = Array.from(totals.values()).reduce((sum, value) => sum + value, 0);
  return Array.from(totals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, sales], index) => ({
      category,
      sales,
      percent: grandTotal ? (sales / grandTotal) * 100 : 0,
      color: colors[index % colors.length]
    }));
}

function buildSalesTrendData(period = 'daily', sourceTransactions = getReportsActiveTransactions(), range = getReportsDateRange()) {
  const buckets = [];

  if (period === 'monthly') {
    const cursor = new Date(range.start.getFullYear(), range.start.getMonth(), 1);
    const endMonth = new Date(range.end.getFullYear(), range.end.getMonth(), 1);
    while (cursor <= endMonth) {
      buckets.push({
        key: getMonthKey(cursor),
        date: cursor.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        sales: 0,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  } else if (period === 'weekly') {
    const cursor = getWeekStart(range.start);
    const endWeek = getWeekStart(range.end);
    while (cursor <= endWeek) {
      buckets.push({
        key: getDateKey(cursor),
        date: cursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        sales: 0,
      });
      cursor.setDate(cursor.getDate() + 7);
    }
  } else {
    const cursor = new Date(range.start);
    cursor.setHours(0, 0, 0, 0);
    const endDate = new Date(range.end);
    endDate.setHours(0, 0, 0, 0);
    while (cursor <= endDate) {
      buckets.push({
        key: getDateKey(cursor),
        date: cursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        sales: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  sourceTransactions.forEach(transaction => {
    const transactionDate = getTransactionDate(transaction);
    if (!transactionDate) return;

    let key = getDateKey(transactionDate);
    if (period === 'monthly') {
      key = getMonthKey(transactionDate);
    } else if (period === 'weekly') {
      key = getDateKey(getWeekStart(transactionDate));
    }

    const bucket = buckets.find(item => item.key === key);
    if (bucket) bucket.sales += Number(transaction.total || 0);
  });

  return buckets.map(({ date, sales }) => ({ date, sales }));
}

function getTransactionsForCategoryPeriod(period) {
  const now = new Date();
  const activeRange = getReportsDateRange();
  
  let txs;
  if (period === 'period') {
    txs = filterTransactionsByDateRange(transactionsList, activeRange.start, activeRange.end);
  } else {
    txs = transactionsList.filter(transaction => {
      const date = getTransactionDate(transaction);
      if (!date) return false;
      if (period === 'today') {
        const todayRange = getLocalDayRange(now);
        return isDateInRange(date, todayRange.start, todayRange.end);
      }
      if (period === '30days') {
        const monthStart = new Date(now);
        monthStart.setDate(monthStart.getDate() - 29);
        monthStart.setHours(0, 0, 0, 0);
        return date >= monthStart && date <= now;
      }
      if (period === 'ytd') return date.getFullYear() === now.getFullYear();
      return true;
    });
  }
  
  return txs.filter(isCompletedReportTransaction);
}

function rebuildReportDatasets() {
  ensureReportsDateRangeDefaults();

  const range = getReportsDateRange();
  const activeTransactions = getReportsActiveTransactions();
  const trendPeriod = document.getElementById('rep-trend-period')?.value || 'daily';

  salesTrendData = buildSalesTrendData(trendPeriod, activeTransactions, range);
  categorySalesData = buildCategorySalesRows(activeTransactions);

  return { activeTransactions, range };
}

function updateReportsStats() {
  const { activeTransactions, range } = rebuildReportDatasets();
  const metrics = getReportsFinancialMetrics(activeTransactions);

  const totalSalesEl = document.getElementById('rep-total-sales');
  const transactionsEl = document.getElementById('rep-total-transactions');
  const bestProductEl = document.getElementById('rep-best-product');
  const bestProductDetailsEl = document.getElementById('rep-best-product-details');
  const inventoryValEl = document.getElementById('rep-inventory-val');
  const inventoryDateEl = document.getElementById('rep-inventory-date');
  const salesTrendEl = document.getElementById('rep-sales-trend');

  // Calculate total transactions and sales from the selected report range
  const totalSalesSum = metrics.grossSales;

  if (totalSalesEl) {
    totalSalesEl.textContent = formatCurrency(totalSalesSum);
  }
  if (transactionsEl) {
    transactionsEl.textContent = activeTransactions.length.toString();
  }

  // Calculate best selling product
  const productSales = {};
  activeTransactions.forEach(t => {
    if (t.items) {
      const itemNetTotal = t.items.reduce((sum, item) => sum + getReportItemNetSales(item), 0);
      const allocationFactor = itemNetTotal > 0
        ? getTransactionMerchandiseNet(t) / itemNetTotal
        : 1;
      t.items.forEach(item => {
        const productKey = String(item.id || item.productId || item.name || 'unknown');
        if (!productSales[productKey]) {
          productSales[productKey] = { name: item.name || item.productName || 'Unknown Product', qty: 0, sales: 0 };
        }
        productSales[productKey].qty += Number(item.qty || 0);
        productSales[productKey].sales += getReportItemNetSales(item) * allocationFactor;
      });
    }
  });

  let bestProd = null;
  for (const id in productSales) {
    if (!bestProd || productSales[id].sales > bestProd.sales) {
      bestProd = productSales[id];
    }
  }

  const previousRange = getPreviousPeriodRange(range.start, range.end);
  let previousTransactions = filterTransactionsByDateRange(transactionsList, previousRange.start, previousRange.end)
    .filter(isCompletedReportTransaction);
  const previousSales = previousTransactions.reduce((acc, transaction) => acc + Number(transaction.total || 0), 0);
  const previousRangeLabel = formatReportRangeLabel(previousRange.start, previousRange.end, false);

  if (bestProductEl) {
    bestProductEl.textContent = bestProd ? bestProd.name : '-';
  }
  if (bestProductDetailsEl) {
    bestProductDetailsEl.textContent = bestProd ? `${formatCurrency(bestProd.sales)} • ${bestProd.qty} Sold` : '-';
  }

  if (inventoryValEl) {
    inventoryValEl.textContent = formatCurrency(metrics.inventoryRetail);
  }

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  if (inventoryDateEl) {
    inventoryDateEl.textContent = `As of ${dateStr}`;
  }

  const setReportText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };

  setReportText('rep-gross-profit', formatCurrency(metrics.grossProfit));
  const costCoverageLabel = metrics.costCoverage == null
    ? 'No sold units to cost'
    : `${metrics.costCoverage.toFixed(0)}% cost coverage`;
  setReportText('rep-gross-margin', `${metrics.grossMargin.toFixed(1)}% margin | ${costCoverageLabel}`);
  setReportText('rep-expenses-total', formatCurrency(metrics.expenses));
  setReportText('rep-expenses-count', `${metrics.activeExpenses.length} recorded expense${metrics.activeExpenses.length === 1 ? '' : 's'}`);
  setReportText('rep-net-profit', formatCurrency(metrics.netProfit));
  setReportText('rep-net-margin', `${metrics.netMargin.toFixed(1)}% net margin`);
  setReportText('rep-ar-outstanding', formatCurrency(metrics.arOutstanding));
  setReportText('rep-ar-overdue', `${formatCurrency(metrics.arOverdue)} overdue`);
  setReportText('rep-ap-outstanding', formatCurrency(metrics.apOutstanding));
  setReportText('rep-ap-overdue', `${formatCurrency(metrics.apOverdue)} overdue`);
  setReportText('rep-purchases-total', formatCurrency(metrics.purchases));
  setReportText('rep-inventory-cost', formatCurrency(metrics.inventoryCost));
  setReportText('rep-inventory-cost-detail', formatCurrency(metrics.inventoryCost));
  setReportText('rep-inventory-retail', `${formatCurrency(metrics.inventoryRetail)} retail value`);
  setReportText('rep-inventory-margin', formatCurrency(metrics.inventoryRetail - metrics.inventoryCost));
  setReportText('rep-low-stock-count', String(metrics.lowStockProducts.length));
  setReportText('rep-out-stock-count', `${metrics.outOfStockProducts.length} out of stock`);
  setReportText('rep-units-on-hand', Number(metrics.unitsOnHand).toLocaleString());

  const profitCard = document.getElementById('rep-net-profit')?.closest('.rep-kpi-card');
  if (profitCard) profitCard.classList.toggle('rep-kpi-card--negative', metrics.netProfit < 0);

  updateTrendElement(salesTrendEl, totalSalesSum, previousSales, previousRangeLabel);
  updateReportsContext(range);
}

/**
 * Render both Reports charts (Line & Donut)
 */
function renderReportsCharts() {
  rebuildReportDatasets();
  renderDailySalesTrend();
  renderCategoryDonut();
}

/**
 * Render dynamic, interactive SVG line chart for daily sales trend
 */
function renderDailySalesTrend() {
  const container = document.getElementById('rep-trend-chart-container');
  const headerEl = document.querySelector('#view-reports .rep-chart-header h3');
  if (!container) return;

  const period = document.getElementById('rep-trend-period') ? document.getElementById('rep-trend-period').value : 'daily';
  
  // Update header to show current period
  if (headerEl) {
    const periodLabel = period.charAt(0).toUpperCase() + period.slice(1);
    headerEl.textContent = `Sales Trend (${periodLabel})`;
  }

  const data = buildSalesTrendData(period);
  const highestSales = Math.max(0, ...data.map(item => Number(item.sales || 0)));
  const maxVal = getNiceDashboardSalesMax(highestSales);
  const yAxisStep = maxVal / 5;

  const svgWidth = 600;
  const svgHeight = 220;
  const margin = { top: 20, right: 20, bottom: 35, left: 50 };
  const chartWidth = svgWidth - margin.left - margin.right;
  const chartHeight = svgHeight - margin.top - margin.bottom;

  let gridLinesHtml = '';
  // Draw horizontal grid lines and Y-axis text
  for (let val = 0; val <= maxVal; val += yAxisStep) {
    const y = margin.top + chartHeight - (val / maxVal) * chartHeight;
    const formattedY = val >= 1000000
      ? `${Number((val / 1000000).toFixed(1))}M`
      : val >= 1000
        ? `${Number((val / 1000).toFixed(1))}K`
        : Math.round(val).toLocaleString('en-PH');
    gridLinesHtml += `
      <line x1="${margin.left}" y1="${y}" x2="${svgWidth - margin.right}" y2="${y}" class="chart-grid-line" />
      <text x="${margin.left - 10}" y="${y + 3}" text-anchor="end" class="chart-axis-text">${getCurrencySymbol()} ${formattedY}</text>
    `;
  }

  const barWidth = Math.min(28, Math.max(2, (chartWidth / Math.max(1, data.length)) * 0.58));
  const xStep = chartWidth / (data.length || 1);

  // Draw bars, labels, hit zones
  let barsHtml = '';
  let xAxisHtml = '';
  let defaultIndex = data.length - 1;

  data.forEach((item, idx) => {
    const x = margin.left + idx * xStep + xStep / 2; // center
    const barHeight = item.sales > 0 ? Math.max(3, (item.sales / maxVal) * chartHeight) : 0;
    const barX = x - barWidth / 2;
    const barY = margin.top + chartHeight - barHeight;

    // X axis label
    const labelEvery = Math.max(1, Math.ceil(data.length / 7));
    const showLabel = idx === 0 || idx === data.length - 1 || idx % labelEvery === 0;
    if (showLabel) {
      xAxisHtml += `<text x="${x}" y="${svgHeight - 8}" text-anchor="middle" class="chart-axis-text">${item.date}</text>`;
    }

    // Draw bar
    barsHtml += `<rect class="rep-chart-bar" data-idx="${idx}" x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="3" fill="url(#rep-bar-gradient)"></rect>`;
    // Draw hit zone for interaction
    const hitWidth = Math.max(8, xStep);
    barsHtml += `<rect class="rep-chart-hit" tabindex="0" role="button" aria-label="${escapeHtml(item.date)} sales ${escapeHtml(formatCurrency(item.sales))}" x="${x - hitWidth / 2}" y="${margin.top}" width="${hitWidth}" height="${chartHeight}" fill="transparent" data-idx="${idx}" data-x="${x}" data-bar-y="${barY}" data-date="${item.date}" data-sales="${item.sales}"></rect>`;
  });

  // Default tooltip
  let defaultX = margin.left + defaultIndex * xStep + xStep / 2;
  let defaultBarY = margin.top + chartHeight;
  let defaultSalesVal = 0;
  let defaultDateStr = '';
  if (data[defaultIndex]) {
    const last = data[defaultIndex];
    defaultSalesVal = last.sales;
    defaultDateStr = last.date;
    defaultBarY = last.sales > 0 ? margin.top + chartHeight - Math.max(3, (last.sales / maxVal) * chartHeight) : margin.top + chartHeight;
  }

  container.innerHTML = `
    <svg viewBox="0 0 ${svgWidth} ${svgHeight}" class="rep-chart-svg" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="rep-bar-gradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2563eb"/>
          <stop offset="100%" stop-color="#1d4ed8"/>
        </linearGradient>
      </defs>
      
      ${gridLinesHtml}
      ${barsHtml}
      ${xAxisHtml}
      <g id="rep-trend-tooltip-card" transform="translate(${Math.max(4, Math.min(svgWidth - 134, defaultX - 65))}, ${Math.max(8, defaultBarY - 50)})">
        <rect width="130" height="42" class="chart-tooltip-box" />
        <text id="rep-trend-tooltip-date" class="chart-tooltip-text-label" x="8" y="16">${defaultDateStr}</text>
        <text id="rep-trend-tooltip-val" class="chart-tooltip-text" x="8" y="32">Sales: ${formatCurrency(defaultSalesVal, { maximumFractionDigits: 0 })}</text>
      </g>
    </svg>
  `;

  // Attach mouse hover and click interactions
  const hits = container.querySelectorAll('.rep-chart-hit');
  const tooltipCard = container.querySelector('#rep-trend-tooltip-card');
  const tooltipDate = container.querySelector('#rep-trend-tooltip-date');
  const tooltipVal = container.querySelector('#rep-trend-tooltip-val');

  hits.forEach((hit, index) => {
    hit.style.cursor = 'pointer';
    hit.addEventListener('mouseover', (e) => {
      const cx = parseFloat(hit.getAttribute('data-x'));
      const barY = parseFloat(hit.getAttribute('data-bar-y'));
      const date = hit.getAttribute('data-date');
      const sales = parseFloat(hit.getAttribute('data-sales'));
      if (tooltipCard) {
        const tx = Math.max(4, Math.min(svgWidth - 134, cx - 65));
        const ty = Math.max(8, barY - 50);
        tooltipCard.setAttribute('transform', `translate(${tx}, ${ty})`);
        tooltipCard.style.display = 'block';
      }
      if (tooltipDate) tooltipDate.textContent = date;
      if (tooltipVal) tooltipVal.textContent = `Sales: ${formatCurrency(sales)}`;
    });

    hit.addEventListener('mouseleave', () => {
      if (tooltipCard) {
        tooltipCard.style.display = 'none';
      }
    });

    hit.addEventListener('click', (e) => {
      const dataItem = data[index];
      const period = document.getElementById('rep-trend-period') ? document.getElementById('rep-trend-period').value : 'daily';
      if (period === 'daily' && dataItem && dataItem.date) {
        const activeRange = getReportsDateRange();
        const cursor = new Date(activeRange.start);
        cursor.setHours(0,0,0,0);
        const endDate = new Date(activeRange.end);
        endDate.setHours(0,0,0,0);
        let targetDateStr = null;
        while (cursor <= endDate) {
          if (cursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) === dataItem.date) {
            targetDateStr = cursor.toLocaleDateString();
            break;
          }
          cursor.setDate(cursor.getDate() + 1);
        }
        if (targetDateStr) {
          if (typeof window.showTransactionsForDate === 'function') {
            window.showTransactionsForDate(targetDateStr);
          } else {
            showNotice(`Viewing transactions for ${targetDateStr}.`, 'info');
          }
        } else {
          showNotice('Could not find transactions for this date.', 'info');
        }
      } else if (period === 'weekly' || period === 'monthly') {
        showNotice(`Transaction details for ${period} periods are not available in this view.`, 'info');
      }
    });
    hit.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        hit.click();
      }
    });
  });
}

/**
 * Render dynamic, responsive SVG donut chart and matching color legends
 */
function renderCategoryDonut() {
  const chartContainer = document.getElementById('rep-donut-chart-container');
  const legendContainer = document.getElementById('rep-donut-legend');
  if (!chartContainer || !legendContainer) return;

  const period = document.getElementById('rep-cat-period') ? document.getElementById('rep-cat-period').value : 'period';

  const data = period === 'period'
    ? categorySalesData
    : buildCategorySalesRows(getTransactionsForCategoryPeriod(period));

  const totalSales = data.reduce((acc, item) => acc + item.sales, 0);

  // SVG dimensions
  const svgWidth = 170;
  const svgHeight = 170;
  const center = 85;
  const radius = 50;
  const circumference = 2 * Math.PI * radius; // ~314.16

  if (totalSales <= 0) {
    chartContainer.innerHTML = `
      <svg viewBox="0 0 ${svgWidth} ${svgHeight}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
        <circle cx="${center}" cy="${center}" r="${radius}" class="donut-center-bg" />
        <text x="${center}" y="80" class="donut-center-title">TOTAL</text>
        <text x="${center}" y="95" class="donut-center-value">${formatCurrency(0, { maximumFractionDigits: 0 })}</text>
      </svg>
    `;
    legendContainer.innerHTML = `<div class="rep-legend-item"><span>No category sales yet</span><span class="rep-legend-val">${formatCurrency(0)}</span></div>`;
    return;
  }

  let cumulativeOffset = 0;
  let slicesHtml = '';

  data.forEach((item) => {
    const slicePercent = item.sales / totalSales;
    const dashSize = slicePercent * circumference;
    const dashOffset = cumulativeOffset;

    slicesHtml += `
      <circle cx="${center}" cy="${center}" r="${radius}" 
              class="donut-slice" 
              stroke="${item.color}" 
              stroke-dasharray="${dashSize} ${circumference}" 
              stroke-dashoffset="${-dashOffset}" 
              transform="rotate(-90 ${center} ${center})" />
    `;
    cumulativeOffset += dashSize;
  });

  chartContainer.innerHTML = `
    <svg viewBox="0 0 ${svgWidth} ${svgHeight}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
      <!-- Donut Sectors -->
      ${slicesHtml}
      
      <!-- Inner punch cutout -->
      <circle cx="${center}" cy="${center}" r="38" class="donut-center-bg" />
      
      <!-- Central text labels -->
      <text x="${center}" y="80" class="donut-center-title">TOTAL</text>
      <text x="${center}" y="95" class="donut-center-value">${formatCurrency(totalSales, { maximumFractionDigits: 0 })}</text>
    </svg>
  `;

  // Render legend grid
  legendContainer.innerHTML = '';
  data.forEach((item) => {
    const percentage = ((item.sales / totalSales) * 100).toFixed(1);
    const legendRow = document.createElement('div');
    legendRow.className = 'rep-legend-item';
    legendRow.innerHTML = `
      <div class="rep-legend-left">
        <span class="rep-legend-dot" style="background-color: ${item.color};"></span>
        <span>${escapeHtml(item.category)}</span>
      </div>
      <span class="rep-legend-val">${formatCurrency(item.sales)} (${percentage}%)</span>
    `;
    legendContainer.appendChild(legendRow);
  });
}

function renderPaymentBreakdown(transactions) {
  const listEl = document.getElementById('rep-payment-list');
  const totalEl = document.getElementById('rep-payment-total');
  if (!listEl || !totalEl) return;

  const rows = buildReportPaymentRows(transactions);

  totalEl.textContent = `${rows.length} ${rows.length === 1 ? 'method' : 'methods'}`;

  if (!rows.length) {
    listEl.innerHTML = '<div class="rep-payment-empty">No payments recorded in this date range.</div>';
    return;
  }

  const totalSales = rows.reduce((sum, row) => sum + row.sales, 0);
  listEl.innerHTML = rows.map(row => {
    const percent = totalSales ? (row.sales / totalSales) * 100 : 0;
    return `
      <div class="rep-payment-row">
        <div class="rep-payment-meta">
          <span><strong>${escapeHtml(row.method)}</strong> &middot; ${row.count} ${row.count === 1 ? 'entry' : 'entries'}</span>
          <span>${formatCurrency(row.sales)} (${percent.toFixed(1)}%)</span>
        </div>
        <div class="rep-payment-bar"><span style="width: ${Math.max(percent, percent ? 6 : 0)}%;"></span></div>
      </div>
    `;
  }).join('');
}

/**
 * Render report insights cards under the charts
 */
function renderReportsInsights() {
  const { activeTransactions, range } = rebuildReportDatasets();
  const aovValueEl = document.getElementById('rep-aov-value');
  const aovBadgeEl = document.getElementById('rep-aov-badge');
  const aovSubEl = document.getElementById('rep-aov-sub');
  const peakDayBadgeEl = document.getElementById('rep-peak-day-badge');
  const peakDayValueEl = document.getElementById('rep-peak-day-value');
  const peakDaySubEl = document.getElementById('rep-peak-day-sub');

  const orderCount = activeTransactions.length;
  const totalSales = activeTransactions.reduce((sum, transaction) => sum + Number(transaction.total || 0), 0);
  const averageOrderValue = orderCount ? totalSales / orderCount : 0;

  if (aovValueEl) aovValueEl.textContent = formatCurrency(averageOrderValue);
  if (aovBadgeEl) aovBadgeEl.textContent = `${orderCount} ${orderCount === 1 ? 'order' : 'orders'}`;
  if (aovSubEl) aovSubEl.textContent = `Across ${formatReportRangeLabel(range.start, range.end, false)}.`;

  const dayTotals = new Map();
  activeTransactions.forEach(transaction => {
    const date = getTransactionDate(transaction);
    if (!date) return;
    const key = getDateKey(date);
    dayTotals.set(key, (dayTotals.get(key) || 0) + Number(transaction.total || 0));
  });

  let peakDay = null;
  dayTotals.forEach((sales, key) => {
    if (!peakDay || sales > peakDay.sales) {
      peakDay = { key, sales };
    }
  });

  if (peakDay) {
    const peakDate = new Date(`${peakDay.key}T00:00:00`);
    if (peakDayBadgeEl) peakDayBadgeEl.textContent = formatCurrency(peakDay.sales, { maximumFractionDigits: 0 });
    if (peakDayValueEl) peakDayValueEl.textContent = peakDate.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    if (peakDaySubEl) peakDaySubEl.textContent = 'Highest gross sales day inside the selected report.';
  } else {
    if (peakDayBadgeEl) peakDayBadgeEl.textContent = 'No activity';
    if (peakDayValueEl) peakDayValueEl.textContent = '-';
    if (peakDaySubEl) peakDaySubEl.textContent = 'Add transactions to see your strongest sales day.';
  }

  renderPaymentBreakdown(activeTransactions);
  updateReportsContext(range);
}

function renderReportsTable() {
  const tbody = document.getElementById('rep-table-body');
  const info = document.getElementById('rep-entries-info');
  if (!tbody) return;

  reportsPageSize = getConfiguredItemsPerPage(reportsPageSize);

  const searchQuery = normalizeLookup(document.getElementById('rep-record-search')?.value);
  const filtered = [...getReportsActiveTransactions()].filter(transaction => {
    if (!searchQuery) return true;
    return normalizeLookup([
      transaction.id,
      getInvoiceNo(transaction),
      transaction.customer,
      transaction.method,
      transaction.cashier,
      ...(transaction.items || []).map(item => item.name || item.productName),
    ].join(' ')).includes(searchQuery);
  }).sort((left, right) => {
    const leftDate = getTransactionDate(left);
    const rightDate = getTransactionDate(right);
    return (rightDate?.getTime() || 0) - (leftDate?.getTime() || 0);
  });

  const totalEntries = filtered.length;
  const salesSummary = document.getElementById('rep-sales-summary');
  if (salesSummary) {
    const salesTotal = filtered.reduce((sum, transaction) => sum + Number(transaction.total || 0), 0);
    salesSummary.textContent = `${totalEntries} transaction${totalEntries === 1 ? '' : 's'} | ${formatCurrency(salesTotal)}`;
  }
  const totalPages = Math.ceil(totalEntries / reportsPageSize) || 1;
  if (reportsCurrentPage > totalPages) reportsCurrentPage = totalPages;

  const startIndex = (reportsCurrentPage - 1) * reportsPageSize;
  const endIndex = Math.min(startIndex + reportsPageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  tbody.innerHTML = '';

  if (!paginated.length) {
    tbody.innerHTML = `
      <tr>
        <td class="rep-table-empty" colspan="8">No transactions found for the current report filters.</td>
      </tr>
    `;
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    renderReportsPagination(1, 1);
    return;
  }

  paginated.forEach((transaction, index) => {
    const row = document.createElement('tr');
    const itemsCount = (transaction.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0);

    row.innerHTML = `
      <td>${startIndex + index + 1}</td>
      <td><strong>${escapeHtml(getInvoiceNo(transaction))}</strong></td>
      <td>${escapeHtml(transaction.customer || 'Walk-in Customer')}</td>
      <td>${escapeHtml(transaction.method || 'Cash')}</td>
      <td style="text-align: center;">${itemsCount || Number(transaction.itemsCount || 0)}</td>
      <td style="text-align: right;"><strong>${formatCurrency(transaction.total || 0)}</strong></td>
      <td class="rep-table-date">${escapeHtml(getTransactionDateTimeText(transaction))}</td>
      <td style="text-align: center;">
        <button class="rep-table-action-btn" data-id="${escapeHtml(transaction.id)}" type="button">Receipt</button>
      </td>
    `;

    tbody.appendChild(row);
  });

  tbody.querySelectorAll('.rep-table-action-btn').forEach(button => {
    button.addEventListener('click', () => {
      const transaction = filtered.find(item => String(item.id) === String(button.dataset.id));
      if (!transaction) {
        showNotice('Transaction not found.', 'error');
        return;
      }
      showReceiptModal(
        transaction.id,
        getTransactionDateTimeText(transaction),
        transaction.cashier || '',
        formatCurrency(transaction.total || 0),
        null
      );
    });
  });

  if (info) {
    info.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderReportsPagination(reportsCurrentPage, totalPages);
}

function renderReportPaginationControls(containerId, currentPage, totalPages, onSelect) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';

  const addButton = (label, page, disabled = false, active = false) => {
    const button = document.createElement('button');
    button.className = `page-btn${active ? ' page-btn--active' : ''}`;
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener('click', () => onSelect(page));
    container.appendChild(button);
  };

  addButton('<', Math.max(1, currentPage - 1), currentPage === 1);
  getReportPaginationTokens(currentPage, totalPages).forEach(token => {
    if (token === '...') {
      const ellipsis = document.createElement('span');
      ellipsis.className = 'page-ellipsis';
      ellipsis.textContent = token;
      container.appendChild(ellipsis);
    } else {
      addButton(String(token), token, false, token === currentPage);
    }
  });
  addButton('>', Math.min(totalPages, currentPage + 1), currentPage === totalPages);
}

function renderReportsPagination(currentPage, totalPages) {
  renderReportPaginationControls('rep-pagination', currentPage, totalPages, page => {
    reportsCurrentPage = page;
    renderReportsTable();
  });
}

let reportsPurchasesCurrentPage = 1;
let reportsArCurrentPage = 1;
let reportsApCurrentPage = 1;
let reportsExpensesCurrentPage = 1;

function getReportsActiveReceiving() {
  return getReportMovementsByType(REPORT_MOVEMENT_TYPES.RECEIVING);
}

function isAccountsReceivableMovement(transaction) {
  const items = Array.isArray(transaction?.items) ? transaction.items : [];
  const itemMeta = items[0] && typeof items[0] === 'object' ? items[0] : {};
  const paymentStatus = String(transaction?.paymentStatus || itemMeta.paymentStatus || '').toLowerCase();

  return Number(transaction?.payment || 0) < Number(transaction?.total || 0)
    || paymentStatus === 'unpaid'
    || Boolean(transaction?.dueDate || itemMeta.dueDate);
}

function getReportsActiveAccountsReceivable() {
  return getReportMovementsByType(REPORT_MOVEMENT_TYPES.RECEIVABLE);
}

function getReportsActiveAccountsPayable() {
  return getReportMovementsByType(REPORT_MOVEMENT_TYPES.PAYABLE);
}

function formatReportMovementDateTime(record) {
  const date = getReportMovementDate(record);
  if (!date) return '-';
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function reportMovementMatchesSearch(record, query = normalizeLookup(document.getElementById('rep-record-search')?.value)) {
  if (!query) return true;
  return normalizeLookup([
    record.action,
    record.reference,
    record.relatedReference,
    record.party,
    record.method,
    record.details,
    record.status,
    record.source,
  ].join(' ')).includes(query);
}

function renderReportsPurchasesTable() {
  const tbody = document.getElementById('rep-purchases-table-body');
  const info = document.getElementById('rep-purchases-entries-info');
  if (!tbody) return;

  const pageSize = getConfiguredItemsPerPage(reportsPageSize);

  const filtered = [...getReportsActiveReceiving()].filter(record => reportMovementMatchesSearch(record)).sort((left, right) => {
    const leftDate = getReportMovementDate(left);
    const rightDate = getReportMovementDate(right);
    return (rightDate?.getTime() || 0) - (leftDate?.getTime() || 0);
  });

  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  if (reportsPurchasesCurrentPage > totalPages) reportsPurchasesCurrentPage = totalPages;

  const startIndex = (reportsPurchasesCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  tbody.innerHTML = '';

  if (!paginated.length) {
    tbody.innerHTML = `
      <tr>
        <td class="rep-table-empty" colspan="9">No receiving movements found for the current report filters.</td>
      </tr>
    `;
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    const summary = document.getElementById('rep-receiving-summary');
    if (summary) summary.textContent = `0 movements | ${formatCurrency(getReportsFinancialMetrics().purchases)} current purchases`;
    renderReportsPurchasesPagination(1, 1);
    return;
  }

  paginated.forEach((record, index) => {
    const row = document.createElement('tr');

    row.innerHTML = `
      <td>${startIndex + index + 1}</td>
      <td class="rep-table-date">${escapeHtml(formatReportMovementDateTime(record))}</td>
      <td><span class="rep-movement-pill">${escapeHtml(record.action)}</span></td>
      <td><strong>${escapeHtml(record.reference || '')}</strong></td>
      <td>${escapeHtml(record.party || '')}</td>
      <td>${escapeHtml(record.details || (record.quantity ? `${record.quantity} units` : '-'))}</td>
      <td style="text-align: right;"><strong>${formatCurrency(record.amount || 0)}</strong></td>
      <td style="text-align: right;">${formatCurrency(record.balance || 0)}</td>
      <td>${escapeHtml(record.status || '-')}</td>
    `;
    tbody.appendChild(row);
  });

  if (info) {
    info.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }
  const summary = document.getElementById('rep-receiving-summary');
  if (summary) {
    const currentPurchases = getReportsFinancialMetrics().purchases;
    summary.textContent = `${totalEntries} movement${totalEntries === 1 ? '' : 's'} | ${formatCurrency(currentPurchases)} current purchases`;
  }

  renderReportsPurchasesPagination(reportsPurchasesCurrentPage, totalPages);
}

function renderReportsPurchasesPagination(currentPage, totalPages) {
  renderReportPaginationControls('rep-purchases-pagination', currentPage, totalPages, page => {
    reportsPurchasesCurrentPage = page;
    renderReportsPurchasesTable();
  });
}

function renderReportsAccountsReceivableTable() {
  const tbody = document.getElementById('rep-ar-table-body');
  const info = document.getElementById('rep-ar-entries-info');
  if (!tbody) return;

  const pageSize = getConfiguredItemsPerPage(reportsPageSize);
  const filtered = [...getReportsActiveAccountsReceivable()].filter(record => reportMovementMatchesSearch(record)).sort((left, right) =>
    (getReportMovementDate(right)?.getTime() || 0) - (getReportMovementDate(left)?.getTime() || 0));

  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  if (reportsArCurrentPage > totalPages) reportsArCurrentPage = totalPages;

  const startIndex = (reportsArCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);
  tbody.innerHTML = '';

  if (!paginated.length) {
    tbody.innerHTML = `
      <tr>
        <td class="rep-table-empty" colspan="9">No Accounts Receivable movements found for the current report filters.</td>
      </tr>
    `;
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    const summary = document.getElementById('rep-ar-summary');
    if (summary) summary.textContent = '0 movements | ' + formatCurrency(0) + ' collected';
    renderReportsAccountsReceivablePagination(1, 1);
    return;
  }

  paginated.forEach((transaction, index) => {
    const record = transaction;
    const statusClass = record.status === 'Overdue'
      ? 'ar-pill ar-pill--overdue'
      : record.status === 'Paid'
        ? 'ar-pill ar-pill--paid'
        : 'ar-pill ar-pill--unpaid';
    const row = document.createElement('tr');

    row.innerHTML = `
      <td>${startIndex + index + 1}</td>
      <td class="rep-table-date">${escapeHtml(formatReportMovementDateTime(record))}</td>
      <td><span class="rep-movement-pill">${escapeHtml(record.action)}</span></td>
      <td><strong>${escapeHtml(record.reference)}</strong></td>
      <td>${escapeHtml(record.party)}</td>
      <td>${escapeHtml(record.method || '-')}</td>
      <td style="text-align: right;"><strong>${formatCurrency(record.amount)}</strong></td>
      <td style="text-align: right;"><strong>${formatCurrency(record.balance)}</strong></td>
      <td style="text-align: center;"><span class="${statusClass}">${escapeHtml(record.status || '-')}</span></td>
    `;
    tbody.appendChild(row);
  });

  if (info) info.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  const summary = document.getElementById('rep-ar-summary');
  if (summary) {
    const collections = filtered
      .filter(record => record.action === 'Customer Payment')
      .reduce((sum, record) => sum + Number(record.amount || 0), 0);
    summary.textContent = `${totalEntries} movement${totalEntries === 1 ? '' : 's'} | ${formatCurrency(collections)} collected`;
  }
  renderReportsAccountsReceivablePagination(reportsArCurrentPage, totalPages);
}

function renderReportsAccountsReceivablePagination(currentPage, totalPages) {
  renderReportPaginationControls('rep-ar-pagination', currentPage, totalPages, page => {
    reportsArCurrentPage = page;
    renderReportsAccountsReceivableTable();
  });
}

function renderReportsAccountsPayableTable() {
  const tbody = document.getElementById('rep-ap-table-body');
  const info = document.getElementById('rep-ap-entries-info');
  if (!tbody) return;

  const pageSize = getConfiguredItemsPerPage(reportsPageSize);
  const filtered = [...getReportsActiveAccountsPayable()].filter(record => reportMovementMatchesSearch(record)).sort((left, right) =>
    (getReportMovementDate(right)?.getTime() || 0) - (getReportMovementDate(left)?.getTime() || 0));

  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  if (reportsApCurrentPage > totalPages) reportsApCurrentPage = totalPages;

  const startIndex = (reportsApCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);
  tbody.innerHTML = '';

  if (!paginated.length) {
    tbody.innerHTML = `
      <tr>
        <td class="rep-table-empty" colspan="10">No Accounts Payable movements found for the current report filters.</td>
      </tr>
    `;
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    const summary = document.getElementById('rep-ap-summary');
    if (summary) summary.textContent = '0 movements | ' + formatCurrency(0) + ' paid';
    renderReportsAccountsPayablePagination(1, 1);
    return;
  }

  paginated.forEach((record, index) => {
    const row = document.createElement('tr');

    row.innerHTML = `
      <td>${startIndex + index + 1}</td>
      <td class="rep-table-date">${escapeHtml(formatReportMovementDateTime(record))}</td>
      <td><span class="rep-movement-pill">${escapeHtml(record.action)}</span></td>
      <td><strong>${escapeHtml(record.reference || '')}</strong></td>
      <td>${escapeHtml(record.relatedReference || '')}</td>
      <td>${escapeHtml(record.party || '')}</td>
      <td>${escapeHtml(record.method || '-')}</td>
      <td style="text-align: right;"><strong>${formatCurrency(record.amount || 0)}</strong></td>
      <td style="text-align: right;">${formatCurrency(record.balance || 0)}</td>
      <td>${escapeHtml(record.status || '-')}</td>
    `;
    tbody.appendChild(row);
  });

  if (info) info.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  const summary = document.getElementById('rep-ap-summary');
  if (summary) {
    const payments = filtered
      .filter(record =>
        record.action === 'Supplier Payment'
        || record.action === 'Supplier Payment Reversed')
      .reduce((sum, record) => sum + Number(record.amount || 0), 0);
    summary.textContent = `${totalEntries} movement${totalEntries === 1 ? '' : 's'} | ${formatCurrency(payments)} paid`;
  }
  renderReportsAccountsPayablePagination(reportsApCurrentPage, totalPages);
}

function renderReportsAccountsPayablePagination(currentPage, totalPages) {
  renderReportPaginationControls('rep-ap-pagination', currentPage, totalPages, page => {
    reportsApCurrentPage = page;
    renderReportsAccountsPayableTable();
  });
}

function setReportElementText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function renderReportsLedgerSummaries() {
  const transactions = getReportsActiveTransactions();
  const metrics = getReportsFinancialMetrics(transactions);
  const arMovements = getReportsActiveAccountsReceivable();
  const apMovements = getReportsActiveAccountsPayable();
  const arCredit = arMovements
    .filter(record => record.action === 'Credit Sale' || record.action === 'Balance Reopened')
    .reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const arCollections = arMovements
    .filter(record => record.action === 'Customer Payment')
    .reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const apCreated = apMovements
    .filter(record => record.action === 'Payable Created')
    .reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const apPayments = apMovements
    .filter(record =>
      record.action === 'Supplier Payment'
      || record.action === 'Supplier Payment Reversed')
    .reduce((sum, record) => sum + Number(record.amount || 0), 0);

  setReportElementText('rep-ar-credit-total', formatCurrency(arCredit));
  setReportElementText('rep-ar-collections-total', formatCurrency(arCollections));
  setReportElementText('rep-ar-open-total', formatCurrency(metrics.arOutstanding));
  setReportElementText('rep-ar-overdue-count', String(metrics.arOverdueRows.length));
  setReportElementText('rep-ap-created-total', formatCurrency(apCreated));
  setReportElementText('rep-ap-payments-total', formatCurrency(apPayments));
  setReportElementText('rep-ap-open-total', formatCurrency(metrics.apOutstanding));
  setReportElementText('rep-ap-overdue-count', String(metrics.apOverdueRows.length));

  const categoryTotals = new Map();
  metrics.activeExpenses.forEach(expense => {
    const category = expense.category || 'Miscellaneous';
    categoryTotals.set(category, (categoryTotals.get(category) || 0) + Number(expense.amount || 0));
  });
  const topCategory = [...categoryTotals.entries()].sort((left, right) => right[1] - left[1])[0];
  const largestExpense = metrics.activeExpenses.reduce((largest, expense) =>
    Number(expense.amount || 0) > Number(largest?.amount || 0) ? expense : largest, null);

  setReportElementText('rep-expense-ledger-total', formatCurrency(metrics.expenses));
  setReportElementText('rep-expense-ledger-count', String(metrics.activeExpenses.length));
  setReportElementText('rep-expense-top-category', topCategory ? topCategory[0] : '-');
  setReportElementText('rep-expense-largest', formatCurrency(largestExpense?.amount || 0));
}

function renderReportsLowStockTable() {
  const tbody = document.getElementById('rep-low-stock-table-body');
  if (!tbody) return;

  const metrics = getReportsFinancialMetrics(getReportsActiveTransactions());
  const searchQuery = normalizeLookup(document.getElementById('rep-record-search')?.value);
  const rows = metrics.lowStockProducts
    .filter(product => !searchQuery || normalizeLookup([product.name, product.category, product.brand, product.code].join(' ')).includes(searchQuery))
    .sort((left, right) => Number(left.stock || 0) - Number(right.stock || 0));

  setReportElementText('rep-stock-summary', `${rows.length} item${rows.length === 1 ? '' : 's'} need attention`);
  tbody.innerHTML = '';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td class="rep-table-empty" colspan="5">No low-stock products match the current report search.</td></tr>';
    return;
  }

  rows.forEach(product => {
    const stock = Number(product.stock || 0);
    const reorderLevel = Number(product.reorderLevel ?? getInventoryProductMeta(product)?.reorderLevel ?? window.globalLowStockThreshold ?? 0);
    const status = stock <= 0 ? 'Out of Stock' : 'Low Stock';
    const statusClass = stock <= 0 ? 'rep-status-pill rep-status-pill--danger' : 'rep-status-pill rep-status-pill--warning';
    const row = document.createElement('tr');
    row.innerHTML = `
      <td><strong>${escapeHtml(product.name || 'Unnamed Product')}</strong></td>
      <td>${escapeHtml(product.category || 'Uncategorized')}</td>
      <td class="rep-align-right"><strong>${stock.toLocaleString()}</strong></td>
      <td class="rep-align-right">${reorderLevel.toLocaleString()}</td>
      <td><span class="${statusClass}">${status}</span></td>
    `;
    tbody.appendChild(row);
  });
}

function getReportsFilteredExpenses() {
  const query = normalizeLookup(document.getElementById('rep-record-search')?.value);
  return getReportsActiveExpenses().filter(expense => {
    if (!query) return true;
    return normalizeLookup([
      expense.category,
      expense.description,
      expense.paymentMethod,
      expense.reference,
      expense.notes,
      expense.status,
      expense.createdBy,
    ].join(' ')).includes(query);
  }).sort((left, right) =>
    (parseAppDate(right.date || right.createdAt)?.getTime() || 0)
    - (parseAppDate(left.date || left.createdAt)?.getTime() || 0));
}

function renderReportsExpensesPagination(currentPage, totalPages) {
  renderReportPaginationControls('rep-expenses-pagination', currentPage, totalPages, page => {
    reportsExpensesCurrentPage = page;
    renderReportsExpensesTable();
  });
}

function renderReportsExpensesTable() {
  const tbody = document.getElementById('rep-expenses-table-body');
  const info = document.getElementById('rep-expenses-entries-info');
  if (!tbody) return;

  const rows = getReportsFilteredExpenses();
  const pageSize = getConfiguredItemsPerPage(reportsPageSize);
  const totalEntries = rows.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  if (reportsExpensesCurrentPage > totalPages) reportsExpensesCurrentPage = totalPages;
  const startIndex = (reportsExpensesCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalEntries);
  const paginated = rows.slice(startIndex, endIndex);
  const total = rows.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);

  setReportElementText('rep-expenses-summary', `${totalEntries} expense${totalEntries === 1 ? '' : 's'} | ${formatCurrency(total)}`);
  tbody.innerHTML = '';
  if (!paginated.length) {
    tbody.innerHTML = '<tr><td class="rep-table-empty" colspan="8">No expenses found for the current report filters.</td></tr>';
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    renderReportsExpensesPagination(1, 1);
    return;
  }

  paginated.forEach((expense, index) => {
    const status = String(expense.status || 'Recorded');
    const statusClass = status.toLowerCase() === 'paid'
      ? 'rep-status-pill rep-status-pill--good'
      : 'rep-status-pill rep-status-pill--warning';
    const row = document.createElement('tr');
    row.innerHTML = `
      <td>${startIndex + index + 1}</td>
      <td class="rep-table-date">${escapeHtml(formatShortDate(parseAppDate(expense.date || expense.createdAt)))}</td>
      <td><strong>${escapeHtml(expense.category || 'Miscellaneous')}</strong></td>
      <td>${escapeHtml(expense.description || '-')}</td>
      <td>${escapeHtml(expense.paymentMethod || '-')}</td>
      <td>${escapeHtml(expense.reference || '-')}</td>
      <td><span class="${statusClass}">${escapeHtml(status)}</span></td>
      <td class="rep-align-right"><strong>${formatCurrency(expense.amount || 0)}</strong></td>
    `;
    tbody.appendChild(row);
  });

  if (info) info.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  renderReportsExpensesPagination(reportsExpensesCurrentPage, totalPages);
}

function getReportPaginationTokens(currentPage, totalPages) {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const ordered = [...pages].filter(page => page >= 1 && page <= totalPages).sort((left, right) => left - right);
  const tokens = [];
  ordered.forEach((page, index) => {
    if (index > 0 && page - ordered[index - 1] > 1) tokens.push('...');
    tokens.push(page);
  });
  return tokens;
}

function refreshReportsView() {
  updateReportsStats();
  renderReportsInsights();
  renderReportsCharts();
  renderReportsTable();
  renderReportsPurchasesTable();
  renderReportsAccountsReceivableTable();
  renderReportsAccountsPayableTable();
  renderReportsLedgerSummaries();
  renderReportsLowStockTable();
  renderReportsExpensesTable();
}

/**
 * Parsing dates with range check support */
function parseReportDate(dateStr) {
  if (dateStr.includes('-')) {
    // take the first date from a range "May 13, 2024 - May 19, 2024"
    return Date.parse(dateStr.split('-')[0].trim());
  }
  return Date.parse(dateStr);
}

function getReportsAllTimeRange() {
  const dates = [];
  transactionsList.forEach(transaction => {
    const date = getTransactionDate(transaction);
    if (date) dates.push(date);
  });
  expensesList.forEach(expense => {
    const date = parseAppDate(expense.date || expense.createdAt);
    if (date) dates.push(date);
  });
  receivingInventoryData.forEach(record => {
    const date = parseAppDate(record.purchaseDate || record.date || record.created);
    if (date) dates.push(date);
  });
  reportMovementRecords.forEach(record => {
    const date = getReportMovementDate(record);
    if (date) dates.push(date);
  });

  const today = new Date();
  today.setHours(23, 59, 59, 999);
  if (!dates.length) return { start: new Date(today.getFullYear(), today.getMonth(), 1), end: today };
  const earliest = new Date(Math.min(...dates.map(date => date.getTime())));
  const latest = new Date(Math.max(today.getTime(), ...dates.map(date => date.getTime())));
  earliest.setHours(0, 0, 0, 0);
  latest.setHours(23, 59, 59, 999);
  return { start: earliest, end: latest };
}

function setReportTrendGroupingForRange(start, end) {
  const trendSelect = document.getElementById('rep-trend-period');
  if (!trendSelect || !start || !end) return;
  const daySpan = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
  trendSelect.value = daySpan > 180 ? 'monthly' : daySpan > 45 ? 'weekly' : 'daily';
}

function applyReportsDatePreset(preset) {
  const now = new Date();
  let start = new Date(now);
  let end = new Date(now);
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);

  if (preset === 'week') start = getWeekStart(now);
  if (preset === 'month') start = new Date(now.getFullYear(), now.getMonth(), 1);
  if (preset === 'year') start = new Date(now.getFullYear(), 0, 1);
  if (preset === 'all') ({ start, end } = getReportsAllTimeRange());

  const startInput = document.getElementById('rep-start-date');
  const endInput = document.getElementById('rep-end-date');
  if (startInput) startInput.value = formatDateInputValue(start);
  if (endInput) endInput.value = formatDateInputValue(end);
  setReportTrendGroupingForRange(start, end);
  document.querySelectorAll('[data-rep-range]').forEach(button => {
    button.classList.toggle('rep-range-btn--active', button.dataset.repRange === preset);
  });
}

function setActiveReportSection(section = 'overview') {
  const validSection = document.querySelector(`[data-report-panel="${section}"]`) ? section : 'overview';
  document.querySelectorAll('[data-report-section]').forEach(button => {
    const active = button.dataset.reportSection === validSection;
    button.classList.toggle('rep-tab--active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('[data-report-panel]').forEach(panel => {
    panel.hidden = panel.dataset.reportPanel !== validSection;
  });
  const searchInput = document.getElementById('rep-record-search');
  if (searchInput) {
    const placeholders = {
      overview: 'Search visible report...',
      sales: 'Search invoice, customer, product...',
      inventory: 'Search product or receiving...',
      receivables: 'Search invoice or customer...',
      payables: 'Search supplier or reference...',
      expenses: 'Search expense records...',
    };
    searchInput.placeholder = validSection === 'overview'
      ? 'Open a detail section to search...'
      : (placeholders[validSection] || placeholders.overview);
    searchInput.disabled = validSection === 'overview';
  }
}

/**
 * Register change events for reports controls and actions
 */
function setupReportsEvents() {
  const startDateInput = document.getElementById('rep-start-date');
  const endDateInput = document.getElementById('rep-end-date');
  const pdfBtn = document.getElementById('rep-pdf-btn');
  const excelBtn = document.getElementById('rep-excel-btn');
  const refreshBtn = document.getElementById('rep-refresh-btn');
  const searchInput = document.getElementById('rep-record-search');

  const trendPeriod = document.getElementById('rep-trend-period');
  const catPeriod = document.getElementById('rep-cat-period');

  const triggerChange = () => {
    reportsCurrentPage = 1;
    reportsPurchasesCurrentPage = 1;
    reportsArCurrentPage = 1;
    reportsApCurrentPage = 1;
    reportsExpensesCurrentPage = 1;
    refreshReportsView();
  };

  const handleCustomDateChange = () => {
    document.querySelectorAll('[data-rep-range]').forEach(button => button.classList.remove('rep-range-btn--active'));
    const range = getReportsDateRange();
    setReportTrendGroupingForRange(range.start, range.end);
    triggerChange();
  };

  if (startDateInput) startDateInput.addEventListener('change', handleCustomDateChange);
  if (endDateInput) endDateInput.addEventListener('change', handleCustomDateChange);

  document.querySelectorAll('[data-rep-range]').forEach(button => {
    button.addEventListener('click', () => {
      applyReportsDatePreset(button.dataset.repRange);
      triggerChange();
    });
  });

  document.querySelectorAll('[data-report-section]').forEach(button => {
    button.addEventListener('click', () => {
      setActiveReportSection(button.dataset.reportSection);
      if (searchInput?.value) {
        searchInput.value = '';
        reportsCurrentPage = 1;
        reportsPurchasesCurrentPage = 1;
        reportsArCurrentPage = 1;
        reportsApCurrentPage = 1;
        reportsExpensesCurrentPage = 1;
        renderReportsTable();
        renderReportsPurchasesTable();
        renderReportsAccountsReceivableTable();
        renderReportsAccountsPayableTable();
        renderReportsLowStockTable();
        renderReportsExpensesTable();
      }
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      reportsCurrentPage = 1;
      reportsPurchasesCurrentPage = 1;
      reportsArCurrentPage = 1;
      reportsApCurrentPage = 1;
      reportsExpensesCurrentPage = 1;
      renderReportsTable();
      renderReportsPurchasesTable();
      renderReportsAccountsReceivableTable();
      renderReportsAccountsPayableTable();
      renderReportsLowStockTable();
      renderReportsExpensesTable();
    });
  }

  if (trendPeriod) {
    trendPeriod.addEventListener('change', () => {
      renderDailySalesTrend();
    });
  }

  if (catPeriod) {
    catPeriod.addEventListener('change', () => {
      renderCategoryDonut();
    });
  }

  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      const originalHtml = refreshBtn.innerHTML;
      refreshBtn.textContent = 'Refreshing...';
      try {
        if (dbReady) await Promise.all([loadProductsFromDB(), loadTransactionsFromDB()]);
        loadExpensesFromStorage();
        syncReportMovementsFromSources();
        triggerChange();
        showNotice('Reports refreshed with the latest available data.', 'success');
      } catch (err) {
        console.error('[reports] Refresh failed:', err);
        showNotice('Reports could not be fully refreshed. Current loaded data is still shown.', 'error');
      } finally {
        refreshBtn.innerHTML = originalHtml;
        refreshBtn.disabled = false;
      }
    });
  }

  if (pdfBtn) {
    pdfBtn.addEventListener('click', async () => {
      try {
        showNotice('Preparing PDF operations report...', 'info');
        await exportDesignedPdfReport();
      } catch (err) {
        console.error('[reports] PDF export failed:', err);
        showNotice(err.message || 'PDF report could not be exported.', 'error');
      }
    });
  }

  if (excelBtn) {
    excelBtn.addEventListener('click', () => {
      try {
        exportDesignedExcelReport();
      } catch (err) {
        console.error('[reports] Excel export failed:', err);
        showNotice(err.message || 'Excel report could not be exported.', 'error');
      }
    });
  }

  setActiveReportSection('overview');
}

// ─── USERS PAGE LOGIC ───────────────────────────────────────────────────────

/**
 * Update the statistic cards in the Users view
 */
function updateUsersStats() {
  const totalEl = document.getElementById('usr-total-count');
  const adminEl = document.getElementById('usr-admin-count');
  const cashierEl = document.getElementById('usr-cashier-count');
  const activeEl = document.getElementById('usr-active-count');

  const total = mockUsers.length;
  const admins = mockUsers.filter(u => u.role === 'Admin').length;
  const cashiers = mockUsers.filter(u => u.role === 'Cashier').length;
  const active = mockUsers.filter(u => u.status === 'Active').length;

  if (totalEl) totalEl.textContent = total;
  if (adminEl) adminEl.textContent = admins;
  if (cashierEl) cashierEl.textContent = cashiers;
  if (activeEl) activeEl.textContent = active;
}

/**
 * Filter users array based on current UI states
 */
function getFilteredUsers() {
  const roleFilter = document.getElementById('usr-role-filter');
  const statusFilter = document.getElementById('usr-status-filter');
  const searchInput = document.getElementById('usr-search');

  let filtered = [...mockUsers];

  if (roleFilter && roleFilter.value) {
    filtered = filtered.filter(u => u.role === roleFilter.value);
  }
  if (statusFilter && statusFilter.value) {
    filtered = filtered.filter(u => u.status === statusFilter.value);
  }
  if (searchInput && searchInput.value) {
    const q = searchInput.value.toLowerCase();
    filtered = filtered.filter(u =>
      u.fullname.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      u.contact.toLowerCase().includes(q)
    );
  }

  return filtered;
}

/**
 * Render the main users list table with pagination
 */
function renderUsersTable() {
  const tbody = document.getElementById('usr-table-body');
  const info = document.getElementById('usr-entries-info');
  if (!tbody) return;

  const filtered = getFilteredUsers();

  const totalPages = Math.ceil(filtered.length / usersPageSize) || 1;
  if (usersCurrentPage > totalPages) usersCurrentPage = totalPages;

  const startIdx = (usersCurrentPage - 1) * usersPageSize;
  const paginated = filtered.slice(startIdx, startIdx + usersPageSize);

  tbody.innerHTML = '';

  if (paginated.length === 0) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="9" style="text-align:center; padding: 20px;">No users found matching the filters.</td>`;
    tbody.appendChild(tr);
    if (info) info.textContent = 'Showing 0 entries';
  } else {
    paginated.forEach((u, idx) => {
      const globalIdx = startIdx + idx + 1;

      let roleClass = 'role-badge--staff';
      if (u.role === 'Admin') roleClass = 'role-badge--admin';
      else if (u.role === 'Cashier') roleClass = 'role-badge--cashier';

      let statusClass = 'status-badge--active';
      if (u.status === 'Inactive') statusClass = 'status-badge--inactive';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${globalIdx}</td>
        <td style="font-weight: 600; color: var(--color-primary);">${escapeHtml(u.userId)}</td>
        <td style="font-weight: 500;">${escapeHtml(u.fullname)}</td>
        <td>@${escapeHtml(u.username)}</td>
        <td><span class="role-badge ${roleClass}">${escapeHtml(u.role)}</span></td>
        <td>${escapeHtml(u.contact)}</td>
        <td><span class="status-badge ${statusClass}">${escapeHtml(u.status)}</span></td>
        <td style="font-size: 11px; color: #64748b;">${escapeHtml(u.lastLogin)}</td>
        <td style="text-align: center;">
          <div class="usr-action-cell-btns">
            <button class="usr-row-btn usr-row-btn--edit" data-id="${escapeHtml(u.id)}" aria-label="Edit User" title="Edit User">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            </button>
            <button class="usr-row-btn usr-row-btn--delete" data-id="${escapeHtml(u.id)}" aria-label="Delete User" title="Delete User">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
            </button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });

    const endIdx = startIdx + paginated.length;
    if (info) info.textContent = `Showing ${startIdx + 1} to ${endIdx} of ${filtered.length} entries`;
  }

  renderUsersPagination(usersCurrentPage, totalPages);
  attachUsersRowEvents();
}

function renderLoginHistoryTable() {
  const tbody = document.getElementById('login-history-table-body');
  const entriesInfo = document.getElementById('login-history-entries-info');
  const paginationContainer = document.getElementById('login-history-pagination');
  if (!tbody) return;
  
  // Get filter values
  const searchInput = document.getElementById('usr-search');
  const roleFilter = document.getElementById('usr-role-filter');
  const eventFilter = document.getElementById('login-event-filter');
  
  const searchTerm = searchInput ? searchInput.value.toLowerCase() : '';
  const roleValue = roleFilter ? roleFilter.value : '';
  const eventValue = eventFilter ? eventFilter.value : '';
  
  // Filter login history
  let filtered = loginHistory.filter(entry => {
    const matchesSearch = entry.username.toLowerCase().includes(searchTerm);
    const matchesRole = !roleValue || entry.role === roleValue;
    const matchesEvent = !eventValue || entry.eventType === eventValue;
    return matchesSearch && matchesRole && matchesEvent;
  });
  
  // Calculate pagination
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / loginHistoryPageSize));
  
  // Ensure current page is valid
  if (loginHistoryCurrentPage > totalPages) loginHistoryCurrentPage = totalPages;
  if (loginHistoryCurrentPage < 1) loginHistoryCurrentPage = 1;
  
  const startIdx = (loginHistoryCurrentPage - 1) * loginHistoryPageSize;
  const endIdx = startIdx + loginHistoryPageSize;
  const paginated = filtered.slice(startIdx, endIdx);
  
  // Render table body
  tbody.innerHTML = '';
  
  if (paginated.length === 0) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="5" style="text-align:center; padding: 20px;">No login/logout history found.</td>`;
    tbody.appendChild(tr);
  } else {
    paginated.forEach((entry, idx) => {
      const tr = document.createElement('tr');
      
      let eventClass = 'status-badge--active';
      let eventText = entry.eventType === 'login' ? 'Login' : 'Logout';
      if (entry.eventType === 'logout') eventClass = 'status-badge--inactive';
      
      let roleClass = 'role-badge--staff';
      if (entry.role === 'Admin') roleClass = 'role-badge--admin';
      else if (entry.role === 'Cashier') roleClass = 'role-badge--cashier';
      
      const timestamp = new Date(entry.timestamp).toLocaleString();
      const globalIdx = startIdx + idx + 1;
      
      tr.innerHTML = `
        <td>${globalIdx}</td>
        <td style="font-weight: 500;">@${escapeHtml(entry.username)}</td>
        <td><span class="role-badge ${roleClass}">${escapeHtml(entry.role)}</span></td>
        <td><span class="status-badge ${eventClass}">${escapeHtml(eventText)}</span></td>
        <td style="font-size: 11px; color: #64748b;">${escapeHtml(timestamp)}</td>
      `;
      tbody.appendChild(tr);
    });
  }
  
  // Update entries info
  if (entriesInfo) {
    if (totalItems === 0) {
      entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    } else {
      const start = startIdx + 1;
      const end = Math.min(endIdx, totalItems);
      entriesInfo.textContent = `Showing ${start} to ${end} of ${totalItems} entries`;
    }
  }
  
  // Render pagination
  renderLoginHistoryPagination(loginHistoryCurrentPage, totalPages);
}

function renderLoginHistoryPagination(currentPage, totalPages) {
  const container = document.getElementById('login-history-pagination');
  if (!container) return;
  container.innerHTML = '';

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (currentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (loginHistoryCurrentPage > 1) {
      loginHistoryCurrentPage--;
      renderLoginHistoryTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      loginHistoryCurrentPage = i;
      renderLoginHistoryTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (currentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (loginHistoryCurrentPage < totalPages) {
      loginHistoryCurrentPage++;
      renderLoginHistoryTable();
    }
  });
  container.appendChild(next);
}

/**
 * Render pagination controls for users
 */
function renderUsersPagination(currentPage, totalPages) {
  const container = document.getElementById('usr-pagination');
  if (!container) return;
  container.innerHTML = '';

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (currentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (usersCurrentPage > 1) {
      usersCurrentPage--;
      renderUsersTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      usersCurrentPage = i;
      renderUsersTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (currentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (usersCurrentPage < totalPages) {
      usersCurrentPage++;
      renderUsersTable();
    }
  });
  container.appendChild(next);
}

/**
 * Attach action listener events to dynamically rendered table rows
 */
function attachUsersRowEvents() {
  const editBtns = document.querySelectorAll('.usr-row-btn--edit');
  const deleteBtns = document.querySelectorAll('.usr-row-btn--delete');

  editBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const user = mockUsers.find(u => String(u.id) === String(id));
      if (user) {
        openUserModal(user);
      }
    });
  });

  deleteBtns.forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const user = mockUsers.find(u => String(u.id) === String(id));
      if (!user) {
        showNotice('User record was not found.', 'error');
        return;
      }

      if (
        String(user._pbId) === String(currentUser?.id)
        || String(user.username || '').toLowerCase() === String(currentUser?.username || '').toLowerCase()
      ) {
        showNotice('You cannot delete your own account while logged in.', 'error');
        return;
      }

      if (String(user.role || '').toLowerCase() === 'admin') {
        const activeAdmins = mockUsers.filter(u =>
          String(u.role || '').toLowerCase() === 'admin'
          && String(u.status || 'Active').toLowerCase() === 'active'
        );
        if (activeAdmins.length <= 1) {
          showNotice('Cannot delete the last remaining active Administrator.', 'error');
          return;
        }
      }

      if (confirm(`Are you sure you want to delete user "${user.username}"?`)) {
        if (!dbReady || !db.isAuthenticated() || !user._pbId) {
          showNotice('PocketBase is not connected. The user was not deleted.', 'error');
          return;
        }
        try {
          await db.adminDeleteUser(user._pbId);
        } catch (err) {
          console.error('[app] User delete failed:', err);
          showNotice('Failed to delete user from database.', 'error');
          return;
        }
        mockUsers = mockUsers.filter(u => String(u.id) !== String(id));
        syncUsersDirectoryView(`Showing ${mockUsers.length} saved account ${mockUsers.length === 1 ? 'record' : 'records'} after deletion.`, 'warning', true);
        showNotice('User deleted successfully.', 'success');
      }
    });
  });
}

/**
 * Open User Modal for Add / Edit
 */
function openUserModal(user = null) {
  const modal = document.getElementById('user-modal');
  const title = document.getElementById('user-modal-title');
  const form = document.getElementById('user-form');

  if (!modal || !form) return;

  form.reset();
  resetPasswordVisibility('user-modal-password');

  const idField = document.getElementById('user-edit-id');
  const nameField = document.getElementById('user-modal-fullname');
  const userField = document.getElementById('user-modal-username');
  const roleField = document.getElementById('user-modal-role');
  const contactField = document.getElementById('user-modal-contact');
  const statusField = document.getElementById('user-modal-status');
  const passField = document.getElementById('user-modal-password');

  if (user) {
    title.textContent = 'Edit User';
    idField.value = user.id;
    nameField.value = user.fullname;
    userField.value = user.email || (user.username ? `${user.username}@pos.local` : '');
    roleField.value = user.role;
    contactField.value = user.contact;
    statusField.value = user.status;
    passField.value = '';
    passField.required = false;
    passField.placeholder = "Leave blank to keep unchanged";
  } else {
    title.textContent = 'Add New User';
    idField.value = '';
    statusField.value = 'Active';
    passField.value = '';
    passField.required = true;
    passField.placeholder = "Enter initial password";
  }

  modal.classList.remove('hidden');
}

/**
 * Close User Modal
 */
function closeUserModal() {
  const modal = document.getElementById('user-modal');
  resetPasswordVisibility('user-modal-password');
  if (modal) modal.classList.add('hidden');
}

function deriveAvailableUsername(email, excludedUserId = '') {
  const localPart = String(email || '').split('@')[0].toLowerCase();
  const base = (localPart.replace(/[^a-z0-9._-]/g, '_').replace(/^[-.]+|[-.]+$/g, '') || 'user').slice(0, 140);
  let candidate = base;
  let suffix = 2;

  while (mockUsers.some(user => (
    String(user.id) !== String(excludedUserId)
    && String(user.username || '').toLowerCase() === candidate.toLowerCase()
  ))) {
    const suffixText = `_${suffix}`;
    candidate = `${base.slice(0, 150 - suffixText.length)}${suffixText}`;
    suffix += 1;
  }

  return candidate;
}

/**
 * Register global events for users panel (filters, search, modals)
 */
function setupUsersEvents() {
  const roleFilter = document.getElementById('usr-role-filter');
  const eventFilter = document.getElementById('login-event-filter');
  const searchInput = document.getElementById('usr-search');
  const searchClear = document.getElementById('usr-search-clear-btn');
  const refreshBtn = document.getElementById('usr-refresh-btn');
  const addBtn = document.getElementById('usr-add-btn');

  const toggleSearchClear = () => {
    if (searchClear) searchClear.hidden = !searchInput || !searchInput.value.trim();
  };

  const triggerChange = () => {
    loginHistoryCurrentPage = 1;
    renderLoginHistoryTable();
    toggleSearchClear();
  };

  if (roleFilter) roleFilter.addEventListener('change', triggerChange);
  if (eventFilter) eventFilter.addEventListener('change', triggerChange);
  if (searchInput) {
    searchInput.addEventListener('input', triggerChange);
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      if (searchInput) {
        searchInput.value = '';
        triggerChange();
      }
    });
  }
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      try {
        await refreshUsersDirectory({ preservePage: false });
        if (dbReady && db.isAuthenticated()) {
          await loadLoginHistoryFromDB();
        }
        showNotice('User directory and login history refreshed.', 'success');
      } catch (err) {
        console.error('[app] Refresh failed:', err);
        showNotice(err.message || 'Failed to refresh.', 'error');
      }
    });
  }

  if (addBtn) {
    addBtn.addEventListener('click', () => {
      openUserModal(null);
    });
  }

  toggleSearchClear();

  // User Modal Logic
  const modalCloseBtn = document.getElementById('user-modal-close');
  const modalCancelBtn = document.getElementById('user-modal-cancel');
  const modalForm = document.getElementById('user-form');

  if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeUserModal);
  if (modalCancelBtn) modalCancelBtn.addEventListener('click', closeUserModal);

  if (modalForm) {
    modalForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const idField = document.getElementById('user-edit-id').value;
      const fullname = document.getElementById('user-modal-fullname').value.trim();
      const email = document.getElementById('user-modal-username').value.trim().toLowerCase();
      const role = document.getElementById('user-modal-role').value;
      const contact = document.getElementById('user-modal-contact').value.trim();
      const status = document.getElementById('user-modal-status').value;
      const password = document.getElementById('user-modal-password').value;
      if (password && password.length < 8) {
        showNotice('Passwords must contain at least 8 characters.', 'error');
        return;
      }

      if (!fullname || !email) {
        showNotice('Full Name and Email Address are required.', 'error');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showNotice('Enter a valid email address.', 'error');
        return;
      }
      if (contact && !/^\d{11}$/.test(contact)) {
        showNotice('Contact Number must contain exactly 11 digits.', 'error');
        return;
      }
      if (!dbReady || !db.isAuthenticated()) {
        showNotice('PocketBase is not connected. The user was not saved.', 'error');
        return;
      }

      const isEdit = !!idField;
      const conflictingUser = mockUsers.find(u =>
        String(u.email || '').toLowerCase() === email &&
        String(u.id) !== String(idField)
      );

      if (conflictingUser) {
        showNotice('Email Address already exists in User Management.', 'error');
        return;
      }

      if (isEdit) {
        const targetUser = mockUsers.find(u => String(u.id) === String(idField));
        if (!targetUser) return;

        const isSelf = String(targetUser._pbId) === String(currentUser?.id)
          || String(targetUser.username || '').toLowerCase() === String(currentUser?.username || '').toLowerCase();
        if (isSelf && status === 'Inactive') {
          showNotice('You cannot deactivate your own active account while logged in.', 'error');
          return;
        }
        if (isSelf && role !== 'Admin') {
          showNotice('You cannot remove the Admin role from your own active account.', 'error');
          return;
        }

        if (String(targetUser.role || '').toLowerCase() === 'admin' && (role !== 'Admin' || status === 'Inactive')) {
          const otherActiveAdmins = mockUsers.filter(u =>
            String(u.id) !== String(idField)
            && String(u.role || '').toLowerCase() === 'admin'
            && String(u.status || 'Active').toLowerCase() === 'active'
          );
          if (otherActiveAdmins.length === 0) {
            showNotice('Cannot demote or deactivate the last remaining active Administrator.', 'error');
            return;
          }
        }

        const username = targetUser.username || deriveAvailableUsername(email, idField);
        let updatedDirectoryRecord = normalizeUserRecord({
          ...targetUser,
          fullname,
          username,
          email,
          role,
          contact,
          status,
        }, 0);
        updatedDirectoryRecord.userId = targetUser.userId;

        if (targetUser._pbId) {
          try {
            const updated = await db.adminUpdateUser(targetUser._pbId, {
              username, email, fullname, role, phone: contact, status,
              ...(password ? { password, passwordConfirm: password } : {}),
            });
            updatedDirectoryRecord = normalizeUserRecord({
              ...targetUser,
              ...updated,
              contact,
              userId: targetUser.userId,
            }, 0);
            updatedDirectoryRecord.userId = targetUser.userId;
            Object.assign(targetUser, updatedDirectoryRecord);
            syncUsersDirectoryView(`Showing ${mockUsers.length} saved account ${mockUsers.length === 1 ? 'record' : 'records'} from the database.`, 'success');
            showNotice('User updated successfully.', 'success');
          } catch (err) {
            console.error('[app] User update failed:', err);
            showNotice(err.message || 'Failed to update user in DB.', 'error');
            return;
          }
        } else {
          showNotice('This user is not linked to PocketBase. Refresh users and try again.', 'error');
          return;
        }

        if (
          String(currentUser.id) === String(targetUser.id) ||
          String(currentUser.id) === String(targetUser._pbId) ||
          currentUser.username === targetUser.username
        ) {
          updateCurrentUserLocally({
            fullname: targetUser.fullname,
            phone: targetUser.contact,
            email: targetUser.email || currentUser.email || '',
            status: targetUser.status,
            role: targetUser.role.toLowerCase(),
          });
          currentUser.username = targetUser.username;
          renderProfilePage();
          updateDashboardGreeting();
        }
      } else {
        // Add new
        if (password.length < 8) {
          showNotice('Password must be at least 8 characters.', 'error');
          return;
        }

        const newUserId = getNextUserRecordId();
        const username = deriveAvailableUsername(email);

        try {
          const created = await db.adminCreateUser({
            username, email, password, passwordConfirm: password,
            fullname, phone: contact, role, status
          });
          mockUsers.unshift(normalizeUserRecord({
            ...created,
            userId: newUserId,
            fullname,
            username,
            email,
            role,
            contact,
            status,
            lastLogin: created.lastLogin || 'Never',
          }, 0));
          syncUsersDirectoryView(`Showing ${mockUsers.length} saved account ${mockUsers.length === 1 ? 'record' : 'records'} from the database.`, 'success', true);
          showNotice('New user added successfully.', 'success');
        } catch (err) {
          console.error('[app] User create failed:', err);
          showNotice(err.message || 'Failed to create user in DB.', 'error');
          return;
        }
      }

      closeUserModal();
    });
  }
}

window.viewDummyReceipt = function (btn) {
  const row = btn.closest('tr');
  const targetId = btn.dataset.trxId || String(row?.cells?.[1]?.textContent || '').trim();
  const normalizedTargetId = normalizeLookup(targetId);
  const transaction = transactionsList.find(t =>
    normalizeLookup(t.id) === normalizedTargetId ||
    normalizeLookup(t._pbId) === normalizedTargetId ||
    normalizeLookup(t.transactionNo) === normalizedTargetId
  );
  const fallbackAmount = Number(
    String(row?.cells?.[4]?.textContent || '0').replace(/[^0-9.-]/g, ''),
  ) || 0;
  const fallbackTransaction = {
    id: targetId || '-',
    customer: String(row?.cells?.[3]?.textContent || 'Walk-in Customer').trim(),
    cashier: currentUser?.username || 'Admin',
    method: 'Cash',
    subtotal: fallbackAmount,
    deliveryFee: 0,
    total: fallbackAmount,
    payment: fallbackAmount,
    change: 0,
    items: [],
  };
  const receiptHtml = buildSalesReceiptHtml(transaction || fallbackTransaction, {
    receiptNo: transaction?.id || targetId || '-',
    date: transaction
      ? getTransactionDateTimeText(transaction)
      : String(row?.cells?.[5]?.textContent || '-').trim(),
  });

  document.getElementById('receipt-content').innerHTML = sanitizeReceiptHtml(receiptHtml);
  const modal = document.getElementById('receipt-modal');
  modal.classList.remove('hidden');
  document.getElementById('receipt-modal-close').onclick = () => modal.classList.add('hidden');
  document.getElementById('receipt-modal-cancel').onclick = () => modal.classList.add('hidden');
};

document.addEventListener('click', (event) => {
  const receiptButton = event.target.closest('button[data-view-dummy-receipt]');
  if (!receiptButton) return;
  window.viewDummyReceipt(receiptButton);
});

window.showTransactionsForDate = function (dateStr) {
  // Find all transactions for the given dateStr (toLocaleDateString())
  const filteredTransactions = transactionsList.filter(t => {
    const transactionDate = getTransactionDate(t, true);
    return transactionDate && transactionDate.toLocaleDateString() === dateStr;
  });

  // Get the modal elements
  const modal = document.getElementById('all-transactions-modal');
  const modalBody = document.getElementById('all-transactions-modal-body');
  
  // Update modal title
  const titleEl = modal.querySelector('h3');
  if (titleEl) {
    titleEl.textContent = `Transactions for ${dateStr}`;
  }

  // Build the HTML for the transactions
  if (filteredTransactions.length === 0) {
    modalBody.innerHTML = '<p style="text-align: center; color: #94a3b8; padding: 40px;">No transactions found for this date.</p>';
  } else {
    modalBody.innerHTML = `
      <table class="grid-table" style="width: 100%;">
        <thead>
          <tr>
            <th style="width: 40px;">#</th>
            <th>Transaction No.</th>
            <th>Type</th>
            <th>Customer</th>
            <th>Amount</th>
            <th>Date</th>
            <th style="width: 70px; text-align: center;">Action</th>
          </tr>
        </thead>
        <tbody>
          ${filteredTransactions.map((tx, index) => `
            <tr>
              <td>${index + 1}</td>
              <td><strong>${escapeHtml(tx.id)}</strong></td>
              <td><span class="category-pill">Sale</span></td>
              <td>${escapeHtml(tx.customer || 'Walk-in')}</td>
              <td><strong>${formatCurrency(tx.total)}</strong></td>
              <td style="color: #64748b;">${escapeHtml(getTransactionDateTimeText(tx))}</td>
              <td style="text-align: center;">
                <button class="table-action-btn" type="button" data-view-dummy-receipt data-trx-id="${escapeHtml(tx.id || tx.transactionNo || tx._pbId || '')}">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                </button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  modal.classList.remove('hidden');
};

window.openAllTransactionsModal = function (e) {
  if (e) e.preventDefault();
  const modal = document.getElementById('all-transactions-modal');
  const body = document.getElementById('all-transactions-modal-body');

  body.innerHTML = '';
  if (transactionsList.length === 0) {
    body.innerHTML = '<div style="text-align: center; color: #64748b; padding: 20px;">No transactions found</div>';
  } else {
    body.innerHTML = `
      <table class="grid-table">
        <thead>
          <tr>
            <th style="width: 25px;">#</th>
            <th>Transaction No.</th>
            <th>Type</th>
            <th>Customer</th>
            <th>Amount</th>
            <th>Date</th>
            <th style="width: 70px; text-align: center;">Action</th>
          </tr>
        </thead>
        <tbody>
          ${transactionsList.map((tx, idx) => {
      const displayDate = getTransactionDateTimeText(tx);
      return `
              <tr>
                <td>${idx + 1}</td>
                <td><strong>${escapeHtml(tx.id)}</strong></td>
                <td><span class="category-pill">Sale</span></td>
                <td>${escapeHtml(tx.customer || 'Walk-in')}</td>
                <td><strong>${formatCurrency(tx.total)}</strong></td>
                <td style="color: #64748b;">${escapeHtml(displayDate)}</td>
                <td style="text-align: center;">
                  <button class="table-action-btn" type="button" data-view-dummy-receipt data-trx-id="${escapeHtml(tx.id || tx.transactionNo || tx._pbId || '')}">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                  </button>
                </td>
              </tr>
            `;
    }).join('')}
        </tbody>
      </table>
    `;
  }
  modal.classList.remove('hidden');
};

window.openLowStockModal = function (e) {
  if (e) e.preventDefault();
  const modal = document.getElementById('all-low-stock-modal');
  const body = document.getElementById('all-low-stock-modal-body');

  const allCriticalItems = [];
  const tempHeap = new StockAlertHeap();
  products.forEach(p => {
    p.reorderLevel = p.reorderLevel ?? window.globalLowStockThreshold ?? 10;
    if (p.stock > 0 && p.stock <= p.reorderLevel) {
      tempHeap.insert(p);
    }
  });
  while (!tempHeap.isEmpty()) {
    allCriticalItems.push(tempHeap.extractMin());
  }

  body.innerHTML = '';
  if (allCriticalItems.length === 0) {
    body.innerHTML = '<div style="text-align: center; color: #64748b; padding: 20px;">No low stock items</div>';
  } else {
    body.innerHTML = `
      <table class="grid-table">
        <thead>
          <tr>
            <th style="width: 30px;">#</th>
            <th>Product</th>
            <th>Category</th>
            <th>Stock</th>
            <th>Unit</th>
            <th style="text-align: right;">Reorder Level</th>
          </tr>
        </thead>
        <tbody>
          ${allCriticalItems.map((p, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td><strong>${escapeHtml(p.name)}</strong></td>
              <td><span class="category-pill">${escapeHtml(p.category || 'General')}</span></td>
              <td style="color: #f59e0b; font-weight: bold;">${p.stock}</td>
              <td>${escapeHtml(p.unit || 'pcs')}</td>
              <td style="text-align: right;">${p.reorderLevel}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }
  modal.classList.remove('hidden');
};

window.openAllMovementsModal = function (e) {
  if (e) e.preventDefault();
  const modal = document.getElementById('all-movements-modal');
  const body = document.getElementById('all-movements-modal-body');
  if (!modal || !body) return;
  body.innerHTML = '';

  const movements = Array.isArray(stockMovements) ? stockMovements : [];
  if (movements.length === 0) {
    body.innerHTML = '<div class="empty-state" style="padding: 36px 20px; text-align: center; color: #94a3b8; font-size: 13px;">No stock activity recorded in the system yet.</div>';
  } else {
    const listWrap = document.createElement('div');
    listWrap.className = 'inv-audit-list';
    listWrap.style.maxHeight = '65vh';
    listWrap.style.overflowY = 'auto';

    movements.forEach(m => {
      const isIn = m.type === 'in';
      const isAdjust = m.type === 'adjust';
      const entry = document.createElement('div');
      entry.className = 'inv-movement-entry';
      entry.innerHTML = `
        <div class="inv-movement-icon inv-movement-icon--${isIn ? 'in' : (isAdjust ? 'adjust' : 'out')}">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            ${isIn
              ? '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>'
              : (isAdjust
                ? '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
                : '<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>')}
          </svg>
        </div>
        <div class="inv-movement-info">
          <span class="inv-movement-type">${getStockMovementLabel(m)}</span>
          <span class="inv-movement-product">${escapeHtml(m.product)}</span>
          <span class="inv-movement-time">${escapeHtml(m.time)}</span>
          <span class="inv-movement-by">By: ${escapeHtml(m.by)}</span>
        </div>
        <span class="inv-movement-qty ${isIn ? 'inv-movement-qty--in' : (isAdjust ? 'inv-movement-qty--adjust' : 'inv-movement-qty--out')}">${isIn ? '+' : (isAdjust ? '±' : '-')}${escapeHtml(m.qty)} ${escapeHtml(m.unit)}</span>
      `;
      listWrap.appendChild(entry);
    });
    body.appendChild(listWrap);
  }
  modal.classList.remove('hidden');
};

window.openAllReportsModal = function (e) {
  if (e) e.preventDefault();
  const modal = document.getElementById('all-reports-modal');
  const body = document.getElementById('all-reports-modal-body');
  const tableWrap = document.querySelector('.rep-table-scroll');
  if (tableWrap) {
    body.innerHTML = '';
    const clone = tableWrap.cloneNode(true);
    body.appendChild(clone);
  }
  modal.classList.remove('hidden');
};

window.initCustomDropdowns = function () {
  const wrappers = document.querySelectorAll('.rep-input-wrap, .rep-date-range-wrap, .products-select-wrap, .inv-cat-select-wrap, .rep-chart-select-wrap, .payment-select-wrap');
  wrappers.forEach(wrap => {
    const select = wrap.querySelector('select');
    if (!select || wrap.classList.contains('customized')) return;
    if (select.classList.contains('hidden-select')) return;
    wrap.classList.add('customized');
    select.style.display = 'none';
    const selectedDiv = document.createElement('div');
    selectedDiv.className = 'custom-dropdown-selected';
    const selectedText = document.createElement('span');
    selectedText.className = 'custom-dropdown-text';
    selectedText.textContent = select.options[select.selectedIndex]?.text || '';
    selectedDiv.appendChild(selectedText);
    let chevron = wrap.querySelector('.select-chevron');
    if (chevron) {
      selectedDiv.appendChild(chevron);
    } else {
      chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chevron.setAttribute('class', 'select-chevron');
      chevron.setAttribute('viewBox', '0 0 24 24');
      chevron.setAttribute('aria-hidden', 'true');
      chevron.innerHTML = '<path d=\"m6 9 6 6 6-6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>';
      chevron.style.width = '14px';
      chevron.style.height = '14px';
      selectedDiv.appendChild(chevron);
    }
    const optionsDiv = document.createElement('div');
    optionsDiv.className = 'custom-dropdown-options';
    const renderOptions = () => {
      selectedText.textContent = select.options[select.selectedIndex]?.text || '';
      optionsDiv.innerHTML = '';
      Array.from(select.options).forEach((option, index) => {
        const item = document.createElement('div');
        item.className = 'custom-dropdown-item' + (index === select.selectedIndex ? ' selected' : '');
        item.textContent = option.text;
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          selectedText.textContent = option.text;
          select.selectedIndex = index;
          Array.from(optionsDiv.children).forEach(c => c.classList.remove('selected'));
          item.classList.add('selected');
          const event = new Event('change');
          select.dispatchEvent(event);
          optionsDiv.classList.remove('show');
          wrap.classList.remove('open');
          selectedDiv.setAttribute('aria-expanded', 'false');
          selectedDiv.removeAttribute('aria-activedescendant');
        });
        optionsDiv.appendChild(item);
      });
    };
    renderOptions();
    select.addEventListener('change', () => {
      selectedText.textContent = select.options[select.selectedIndex]?.text || '';
      Array.from(optionsDiv.children).forEach((c, i) => {
        if (i === select.selectedIndex) c.classList.add('selected');
        else c.classList.remove('selected');
      });
    });
    select.updateCustomDropdown = renderOptions;
    selectedDiv.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelectorAll('.custom-dropdown-options.show').forEach(el => {
        if (el !== optionsDiv) el.classList.remove('show');
      });
      document.querySelectorAll('.open').forEach(el => {
        if (el !== wrap) el.classList.remove('open');
      });
      const willShow = !optionsDiv.classList.contains('show');
      optionsDiv.classList.toggle('show');
      wrap.classList.toggle('open');
      selectedDiv.setAttribute('aria-expanded', String(willShow));

      if (willShow && select.id === 'transactions-method-filter') {
        const rect = selectedDiv.getBoundingClientRect();
        const gap = 4, padding = 8;
        const width = Math.min(Math.max(rect.width, 190), window.innerWidth - padding * 2);
        const below = Math.max(0, window.innerHeight - rect.bottom - gap - padding);
        const above = Math.max(0, rect.top - gap - padding);
        const height = Math.min(optionsDiv.scrollHeight, 250);
        const opensAbove = below < height && above > below;
        const available = opensAbove ? above : below;
        Object.assign(optionsDiv.style, {
          position: 'fixed', right: 'auto', marginTop: '0',
          width: width + 'px', maxHeight: Math.min(250, available) + 'px',
          left: Math.max(padding, Math.min(rect.left, window.innerWidth - width - padding)) + 'px',
          top: (opensAbove ? rect.top - Math.min(height, available) - gap : rect.bottom + gap) + 'px',
        });
      }
      if (willShow && wrap.classList.contains('payment-select-wrap')) {
        const rect = selectedDiv.getBoundingClientRect();
        const gap = 4;
        const width = Math.max(rect.width, 130);
        optionsDiv.style.position = 'fixed';
        optionsDiv.style.width = width + 'px';
        optionsDiv.style.left = rect.left + 'px';

        const estH = Math.min(optionsDiv.scrollHeight || 105, 200);
        const spaceBelow = window.innerHeight - rect.bottom - gap;
        const spaceAbove = rect.top - gap;

        if (spaceBelow < estH && spaceAbove > spaceBelow) {
          optionsDiv.style.top = Math.max(4, rect.top - estH - gap) + 'px';
        } else {
          optionsDiv.style.top = (rect.bottom + gap) + 'px';
        }
      }
    });
    const closeDropdown = () => {
      optionsDiv.classList.remove('show');
      wrap.classList.remove('open');
      selectedDiv.setAttribute('aria-expanded', 'false');
      selectedDiv.removeAttribute('aria-activedescendant');
    };
    document.addEventListener('click', closeDropdown);
    window.addEventListener('resize', closeDropdown);
    window.addEventListener('scroll', event => {
      if (!optionsDiv.contains(event.target)) closeDropdown();
    }, true);
    setupDropdownKeyboardNavigation(select, selectedDiv, optionsDiv);
    wrap.appendChild(selectedDiv);
    wrap.appendChild(optionsDiv);
  });
};
document.addEventListener('DOMContentLoaded', () => { setTimeout(window.initCustomDropdowns, 500); });

function getFilteredTransactionsFromControls() {
  const searchInput = document.getElementById('transactions-search');
  const methodFilter = document.getElementById('transactions-method-filter');
  const startInput = document.getElementById('trans-start-date');
  const endInput = document.getElementById('trans-end-date');

  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : '';
  const methodTerm = methodFilter ? methodFilter.value : '';
  const startDate = startInput && startInput.value ? new Date(`${startInput.value}T00:00:00`) : null;
  const endDate = endInput && endInput.value ? new Date(`${endInput.value}T23:59:59`) : null;
  const baseTransactions = methodTerm ? transactionIndex.getGroup('method', methodTerm) : transactionsList;

  return baseTransactions.filter(t => {
    const transactionDate = getTransactionDate(t, true);
    const matchSearch = !searchTerm ||
      String(t.id || '').toLowerCase().includes(searchTerm) ||
      String(t.cashier || '').toLowerCase().includes(searchTerm) ||
      String(t.customer || '').toLowerCase().includes(searchTerm) ||
      getInvoiceNo(t).toLowerCase().includes(searchTerm) ||
      (Array.isArray(t.items) && t.items.some(item =>
        String(item?.name || item?.productName || '').toLowerCase().includes(searchTerm)));
    const matchMethod = methodTerm === '' || t.method === methodTerm;
    const matchStart = !startDate || transactionDate >= startDate;
    const matchEnd = !endDate || transactionDate <= endDate;
    return matchSearch && matchMethod && matchStart && matchEnd;
  });
}

function exportTransactionsExcel() {
  const rows = getFilteredTransactionsFromControls();
  const dataRows = rows.map(t => excelRow([
    [t.id, 'Text'],
    [getInvoiceNo(t), 'Text'],
    [getTransactionDateTimeText(t), 'Text'],
    [t.customer || 'Walk-in Customer', 'Text'],
    [t.cashier || '', 'Text'],
    [t.method || '', 'Text'],
    [Number(t.itemsCount || 0), 'Number', 'Number'],
    [Number(t.total || 0), 'Currency', 'Number'],
    [Number(t.payment || 0), 'Currency', 'Number'],
    [Number(t.change || 0), 'Currency', 'Number'],
    [t.status || '', 'Text'],
    [t.recordedAt ? new Date(t.recordedAt).toLocaleString() : '', 'Text'],
    [(t.paymentReceivedAt || t.items?.[0]?.paymentReceivedAt) ? new Date(t.paymentReceivedAt || t.items[0].paymentReceivedAt).toLocaleString() : '', 'Text'],
  ]));

  const dataStartRow = 6;
  const dataEndRow = rows.length + 5;
  const worksheetRows = [
    excelRow([['Hardware Store Transactions Export', 'Title']]),
    excelRow([[`Generated: ${new Date().toLocaleString()}`, 'Subtitle']]),
    excelRow([[`Filtered Rows: ${rows.length}`, 'Blue'], ['', 'Text'], ['Total Amount', 'Blue'], [rows.reduce((sum, t) => sum + Number(t.total || 0), 0), 'Currency', 'Number', rows.length ? `=SUM(R${dataStartRow}C8:R${dataEndRow}C8)` : '']]),
    excelRow(['']),
    excelRow([
      ['Transaction No.', 'Header'],
      ['Invoice No.', 'Header'],
      ['Sale Date & Time', 'Header'],
      ['Customer', 'Header'],
      ['Cashier', 'Header'],
      ['Payment Method', 'Header'],
      ['Items', 'Header'],
      ['Total Amount', 'Header'],
      ['Payment', 'Header'],
      ['Change', 'Header'],
      ['Status', 'Header'],
      ['Recorded On', 'Header'],
      ['Initial Payment Received', 'Header'],
    ]),
    ...dataRows,
    excelRow([
      ['Total', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      ['', 'Total'],
      [rows.reduce((sum, t) => sum + Number(t.itemsCount || 0), 0), 'Number', 'Number', rows.length ? `=SUM(R${dataStartRow}C7:R${dataEndRow}C7)` : ''],
      [rows.reduce((sum, t) => sum + Number(t.total || 0), 0), 'Currency', 'Number', rows.length ? `=SUM(R${dataStartRow}C8:R${dataEndRow}C8)` : ''],
      [rows.reduce((sum, t) => sum + Number(t.payment || 0), 0), 'Currency', 'Number', rows.length ? `=SUM(R${dataStartRow}C9:R${dataEndRow}C9)` : ''],
      [rows.reduce((sum, t) => sum + Number(t.change || 0), 0), 'Currency', 'Number', rows.length ? `=SUM(R${dataStartRow}C10:R${dataEndRow}C10)` : ''],
      ['', 'Total'],
    ]),
  ];

  const xml = buildExcelWorkbookXml([{
    name: 'Transactions',
    columns: [145, 145, 180, 165, 120, 140, 70, 120, 120, 120, 110, 180, 180],
    rows: worksheetRows,
  }]);
  downloadTextFile(`transactions-${new Date().toISOString().slice(0, 10)}.xls`, `\ufeff${xml}`, 'application/vnd.ms-excel;charset=utf-8');
  showNotice(`Exported ${rows.length} transaction${rows.length === 1 ? '' : 's'} to Excel.`, 'success');
}

const AR_META_STORAGE_KEY = BUSINESS_DATASET_KEYS.RECEIVABLE_META;
let arCurrentPage = 1;
let arPageSize = 10;

function readAccountsReceivableOverrides() {
  const overrides = readBusinessDataset(AR_META_STORAGE_KEY, {});
  return overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : {};
}

function writeAccountsReceivableOverrides(overrides) {
  persistBusinessDataset(AR_META_STORAGE_KEY, overrides || {});
}

function formatShortDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit' });
}

function getAccountsReceivableMeta(transaction) {
  const txId = String(transaction?.id || '');
  const items = Array.isArray(transaction?.items) ? transaction.items : [];
  const itemMeta = items.length > 0 && items[0] && typeof items[0] === 'object' ? items[0] : {};
  const overrides = readAccountsReceivableOverrides();
  const override = overrides[txId] && typeof overrides[txId] === 'object' ? overrides[txId] : {};

  const rawDueDate = override.dueDate ?? transaction?.dueDate ?? itemMeta.dueDate ?? '';
  const dueDate = rawDueDate ? new Date(rawDueDate) : null;
  const posted = Boolean(override.posted ?? transaction?.posted ?? itemMeta.posted ?? false);

  return {
    dueDate,
    posted,
    postedAt: override.postedAt ?? transaction?.postedAt ?? itemMeta.postedAt ?? '',
  };
}

function getAccountsReceivableRow(transaction) {
  const txDate = getTransactionDate(transaction, true);
  const total = Number(transaction?.total || 0);
  const payment = Number(transaction?.payment || 0);
  const netDue = Math.max(0, total - payment);
  const meta = getAccountsReceivableMeta(transaction);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = meta.dueDate instanceof Date && !Number.isNaN(meta.dueDate.getTime()) ? meta.dueDate : null;
  const overdue = !!due && due < today && netDue > 0;
  const accountStatus = overdue ? 'Overdue' : (netDue > 0) ? 'Unpaid' : 'Paid';

  return {
    id: String(transaction?.id || ''),
    pbId: transaction?._pbId || '',
    dateTime: getTransactionDateTimeText(transaction),
    invoiceNo: getInvoiceNo(transaction),
    customer: String(transaction?.customer || 'Walk-in Customer'),
    cashier: String(transaction?.cashier || ''),
    method: String(transaction?.method || ''),
    dueDate: due,
    total,
    payment,
    netDue,
    paymentStatus: String(transaction?.paymentStatus || 'Paid'),
    accountStatus,
    posted: meta.posted,
    overdue,
  };
}

function getFilteredAccountsReceivableTransactions() {
  const customerInput = document.getElementById('ar-customer-search');
  const statusFilter = document.getElementById('ar-status-filter');
  const methodFilter = document.getElementById('ar-method-filter');
  const startInput = document.getElementById('ar-start-date');
  const endInput = document.getElementById('ar-end-date');

  const searchTerm = String(customerInput?.value || '').toLowerCase().trim();
  const statusTerm = String(statusFilter?.value || '');
  const methodTerm = String(methodFilter?.value || '');
  const startDate = startInput?.value ? new Date(`${startInput.value}T00:00:00`) : null;
  const endDate = endInput?.value ? new Date(`${endInput.value}T23:59:59`) : null;

  return transactionsList.filter(t => {
    if (!isAccountsReceivableMovement(t)) return false;

    const row = getAccountsReceivableRow(t);
    const txDate = getTransactionDate(t, true);

    const matchSearch = !searchTerm
      || row.customer.toLowerCase().includes(searchTerm)
      || row.invoiceNo.toLowerCase().includes(searchTerm)
      || row.id.toLowerCase().includes(searchTerm);
    const matchStatus = statusTerm === '' || row.accountStatus === statusTerm || (statusTerm === 'Unpaid' && row.accountStatus === 'Overdue');
    const matchMethod = methodTerm === '' || String(row.method || '').toLowerCase() === methodTerm.toLowerCase();
    const matchStart = !startDate || (txDate && txDate >= startDate);
    const matchEnd = !endDate || (txDate && txDate <= endDate);

    return matchSearch && matchStatus && matchMethod && matchStart && matchEnd;
  });
}

function renderAccountsReceivablePagination(currentPage, totalPages) {
  const container = document.getElementById('ar-pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  prevBtn.disabled = currentPage === 1;
  prevBtn.addEventListener('click', () => {
    if (arCurrentPage > 1) {
      arCurrentPage -= 1;
      renderAccountsReceivableTable();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i += 1) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    pageBtn.textContent = String(i);
    pageBtn.addEventListener('click', () => {
      arCurrentPage = i;
      renderAccountsReceivableTable();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.addEventListener('click', () => {
    if (arCurrentPage < totalPages) {
      arCurrentPage += 1;
      renderAccountsReceivableTable();
    }
  });
  container.appendChild(nextBtn);
}

function renderAccountsReceivableTable() {
  const listBody = document.getElementById('ar-list-body');
  if (!listBody) return;

  arPageSize = getConfiguredItemsPerPage(arPageSize);

  const filtered = getFilteredAccountsReceivableTransactions();
  const totalEntries = filtered.length;
  const totalPages = Math.ceil(totalEntries / arPageSize) || 1;

  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
  const arPill = document.getElementById('ar-view-mode-pill');
  if (arPill) {
    arPill.style.display = isCashier ? 'inline-block' : 'none';
  }

  if (arCurrentPage > totalPages) arCurrentPage = totalPages;

  const startIndex = (arCurrentPage - 1) * arPageSize;
  const endIndex = Math.min(startIndex + arPageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  const summaryRecords = document.getElementById('ar-summary-records');
  const summaryNetDue = document.getElementById('ar-summary-netdue');
  const summaryOverdue = document.getElementById('ar-summary-overdue');

  const allRows = filtered.map(getAccountsReceivableRow);
  const netDueTotal = allRows.reduce((sum, r) => sum + Number(r.netDue || 0), 0);
  const overdueTotal = allRows.filter(r => r.overdue).reduce((sum, r) => sum + Number(r.netDue || 0), 0);

  if (summaryRecords) summaryRecords.textContent = totalEntries.toLocaleString();
  if (summaryNetDue) summaryNetDue.textContent = formatCurrency(netDueTotal);
  if (summaryOverdue) summaryOverdue.textContent = formatCurrency(overdueTotal);

  listBody.innerHTML = '';

  if (paginated.length === 0) {
    listBody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; color: #94a3b8; padding: 36px;">
          No account receivable records match your current filters.
        </td>
      </tr>
    `;
    const entriesInfo = document.getElementById('ar-entries-info');
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderAccountsReceivablePagination(1, 1);
    return;
  }

  paginated.forEach((transaction, idx) => {
    const row = getAccountsReceivableRow(transaction);
    const statusClass = row.accountStatus === 'Overdue' ? 'ar-pill ar-pill--overdue' : row.accountStatus === 'Paid' ? 'ar-pill ar-pill--paid' : 'ar-pill ar-pill--unpaid';
    const statusLabel = row.accountStatus;
    const paidBtnDisabled = row.netDue <= 0;

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(row.dateTime)}</td>
      <td style="font-family: monospace; font-weight: 700;">${escapeHtml(row.invoiceNo)}</td>
      <td>${escapeHtml(row.customer)}</td>
      <td>${escapeHtml(row.method)}</td>
      <td>${escapeHtml(formatShortDate(row.dueDate))}</td>
      <td style="text-align: right;">${escapeHtml(formatCurrency(row.total))}</td>
      <td style="text-align: right; font-weight: 800; color: ${row.netDue > 0 ? '#9a3412' : '#047857'};">${escapeHtml(formatCurrency(row.netDue))}</td>
      <td style="text-align: center;"><span class="${statusClass}">${escapeHtml(statusLabel)}</span></td>
      <td style="text-align: center;" class="ar-row-actions">
        ${isCashier ? `
        <button class="ar-action-btn ar-action-btn--icon" type="button" data-ar-action="print" data-ar-id="${escapeHtml(row.id)}" aria-label="Print receipt" title="Print receipt">
          <svg aria-hidden="true" viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect height="8" width="12" x="6" y="14"></rect></svg>
        </button>
        <span style="color:#94a3b8; font-size:11px; font-weight:600; margin-left:6px;">View Only</span>
        ` : `
        <button class="ar-action-btn ar-action-btn--primary" type="button" data-ar-action="pay" data-ar-id="${escapeHtml(row.id)}" ${paidBtnDisabled ? 'disabled' : ''} title="Record payment">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"></path><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"></path></svg>
          ${row.netDue > 0 ? 'Mark Paid' : 'Paid'}
        </button>
        <button class="ar-action-btn ar-action-btn--icon" type="button" data-ar-action="print" data-ar-id="${escapeHtml(row.id)}" aria-label="Print receipt" title="Print receipt">
          <svg aria-hidden="true" viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect height="8" width="12" x="6" y="14"></rect></svg>
        </button>
        <button class="ar-action-btn ar-action-btn--icon ar-action-btn--edit" type="button" data-ar-action="edit" data-ar-id="${escapeHtml(row.id)}" aria-label="Edit invoice" title="Edit invoice details">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>
        </button>
        <button class="ar-action-btn ar-action-btn--icon ar-action-btn--delete" type="button" data-ar-action="delete" data-ar-id="${escapeHtml(row.id)}" aria-label="Delete invoice" title="Delete transaction">
          <svg aria-hidden="true" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4h6v2"></path></svg>
        </button>
        `}
      </td>
    `;

    listBody.appendChild(tr);
  });

  const entriesInfo = document.getElementById('ar-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderAccountsReceivablePagination(arCurrentPage, totalPages);
  if (typeof soloPos.updateVoidedTransactionsBadge === 'function') {
    soloPos.updateVoidedTransactionsBadge();
  }
}

function exportAccountsReceivableExcel() {
  const rows = getFilteredAccountsReceivableTransactions().map(getAccountsReceivableRow);
  const dataRows = rows.map(r => excelRow([
    [r.invoiceNo, 'Text'],
    [r.dateTime, 'Text'],
    [r.customer, 'Text'],
    [r.method, 'Text'],
    [formatShortDate(r.dueDate), 'Text'],
    [Number(r.total || 0), 'Currency', 'Number'],
    [Number(r.netDue || 0), 'Currency', 'Number'],
    [r.accountStatus, 'Text'],
  ]));

  const dataStartRow = 6;
  const dataEndRow = rows.length + 5;
  const netDueSum = rows.reduce((sum, r) => sum + Number(r.netDue || 0), 0);

  const worksheetRows = [
    excelRow([['Accounts Receivable Export', 'Title']]),
    excelRow([[`Generated: ${new Date().toLocaleString()}`, 'Subtitle']]),
    excelRow([[`Filtered Rows: ${rows.length}`, 'Blue'], ['', 'Text'], ['Total Net Due', 'Blue'], [netDueSum, 'Currency', 'Number', rows.length ? `=SUM(R${dataStartRow}C6:R${dataEndRow}C6)` : '']]),
    excelRow(['']),
    excelRow([
      ['Invoice No.', 'Header'],
      ['Date & Time', 'Header'],
      ['Customer', 'Header'],
      ['Method', 'Header'],
      ['Due Date', 'Header'],
      ['Total', 'Header'],
      ['Net Due', 'Header'],
      ['Status', 'Header'],
    ]),
    ...dataRows,
  ];

  const xml = buildExcelWorkbookXml([{
    name: 'Accounts Receivable',
    columns: [145, 180, 220, 110, 120, 110, 110, 100],
    rows: worksheetRows,
  }]);

  downloadTextFile(`accounts-receivable-${new Date().toISOString().slice(0, 10)}.xls`, `\ufeff${xml}`, 'application/vnd.ms-excel;charset=utf-8');
  showNotice(`Exported ${rows.length} record${rows.length === 1 ? '' : 's'} to Excel.`, 'success');
}

function printAccountsReceivableStatement() {
  const rows = getFilteredAccountsReceivableTransactions().map(getAccountsReceivableRow);
  const netDueSum = rows.reduce((sum, r) => sum + Number(r.netDue || 0), 0);

  const customerInput = document.getElementById('ar-customer-search');
  const customerTerm = String(customerInput?.value || '').trim();

  const title = customerTerm ? `Statement of Account - ${customerTerm}` : 'Statement of Account';

  const html = `<!doctype html>
  <html>
    <head>
      <meta charset="utf-8" />
      <title>${xmlEscape(title)}</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 18px; color: #0f172a; }
        h1 { font-size: 18px; margin: 0 0 4px; }
        .meta { font-size: 12px; color: #475569; margin-bottom: 12px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        th, td { border: 1px solid #e2e8f0; padding: 8px; }
        th { background: #f1f5f9; text-align: left; }
        td.num { text-align: right; }
        .totals { margin-top: 12px; font-size: 13px; font-weight: 700; display: flex; justify-content: flex-end; gap: 10px; }
      </style>
    </head>
    <body>
      <h1>${xmlEscape(title)}</h1>
      <div class="meta">Generated: ${xmlEscape(new Date().toLocaleString())} &nbsp;&middot;&nbsp; Records: ${xmlEscape(rows.length)}</div>
      <table>
        <thead>
          <tr>
            <th>Date &amp; Time</th>
            <th>Invoice No.</th>
            <th>Customer</th>
            <th>Method</th>
            <th>Due Date</th>
            <th style="text-align:right;">Total</th>
            <th style="text-align:right;">Net Due</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td>${xmlEscape(r.dateTime)}</td>
              <td>${xmlEscape(r.invoiceNo)}</td>
              <td>${xmlEscape(r.customer)}</td>
              <td>${xmlEscape(r.method)}</td>
              <td>${xmlEscape(formatShortDate(r.dueDate))}</td>
              <td class="num">${xmlEscape(formatCurrency(r.total))}</td>
              <td class="num">${xmlEscape(formatCurrency(r.netDue))}</td>
              <td>${xmlEscape(r.accountStatus)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      <div class="totals"><span>Total Net Due:</span><span>${xmlEscape(formatCurrency(netDueSum))}</span></div>
    </body>
  </html>`;

  openHtmlPrintPreview(title, html, 'Unable to open print window.');
}

async function setAccountsReceivablePosted(transactionId, posted) {
  const finishWorkflow = beginDataWorkflow();
  try {
  const txId = String(transactionId || '');
  const tx = transactionsList.find(t => String(t.id) === txId);
  if (!tx) {
    showNotice('Transaction not found.', 'error');
    return;
  }

  const txItems = Array.isArray(tx.items) ? tx.items : [];
  const nextItems = [...txItems];
  if (nextItems.length === 0) {
    nextItems.push({ name: '', qty: 0, price: 0 });
  }
  const first = nextItems[0] && typeof nextItems[0] === 'object' ? nextItems[0] : {};
  nextItems[0] = {
    ...first,
    posted: Boolean(posted),
    postedAt: posted ? new Date().toISOString() : '',
  };

  if (dbReady && db.isAuthenticated() && tx._pbId) {
    try {
      await db.updateTransaction(tx._pbId, {
        items: nextItems,
        posted: Boolean(posted),
        postedAt: nextItems[0].postedAt,
      });
      tx.items = nextItems;
      tx.posted = Boolean(posted);
      tx.postedAt = nextItems[0].postedAt;
      const overrides = readAccountsReceivableOverrides();
      overrides[txId] = { ...(overrides[txId] || {}), posted: Boolean(posted), postedAt: nextItems[0].postedAt };
      writeAccountsReceivableOverrides(overrides);
      showNotice(`Invoice ${txId} marked as posted.`, 'success');
      return;
    } catch (err) {
      console.error('[app] Posting update failed:', err);
      showNotice(`Unable to post invoice: ${err.message}`, 'error');
      return;
    }
  }

  showNotice('PocketBase is not connected. Invoice posting was not changed.', 'error');
  } finally {
    finishWorkflow();
  }
}

function openArCollectionModal(transactionId) {
  if (currentUser?.role === 'cashier') {
    showNotice('Action restricted: Accounts Receivable is in View Mode for Cashiers.', 'error');
    return;
  }
  const txId = String(transactionId || '');
  const tx = transactionsList.find(t => String(t.id) === txId);
  if (!tx) {
    showNotice('Transaction not found.', 'error');
    return;
  }

  const total = Number(tx.total || 0);
  const currentPayment = Number(tx.payment || 0);
  const netDue = roundMoney(Math.max(0, total - currentPayment));
  if (total <= 0 || netDue <= 0) {
    showNotice('This invoice is already fully paid.', 'info');
    return;
  }

  const modal = document.getElementById('ar-collection-modal');
  const txIdInput = document.getElementById('ar-collection-tx-id');
  const custEl = document.getElementById('ar-collection-customer');
  const invEl = document.getElementById('ar-collection-invoice');
  const balEl = document.getElementById('ar-collection-balance');
  const amountInput = document.getElementById('ar-collection-amount');
  const notesInput = document.getElementById('ar-collection-notes');

  if (!modal) return;
  if (txIdInput) txIdInput.value = tx.id;
  if (custEl) custEl.textContent = tx.customer || 'Walk-in Customer';
  if (invEl) invEl.textContent = getInvoiceNo(tx);
  if (balEl) balEl.textContent = formatCurrency(netDue);
  if (amountInput) {
    amountInput.value = netDue.toFixed(2);
    amountInput.max = netDue.toFixed(2);
  }
  const methodSelect = document.getElementById('ar-collection-method');
  if (methodSelect) {
    methodSelect.value = tx.method || 'Cash';
  }
  if (notesInput) notesInput.value = '';

  modal.classList.remove('hidden');
}

function closeArCollectionModal() {
  const modal = document.getElementById('ar-collection-modal');
  if (modal) modal.classList.add('hidden');
}

function openArEditModal(transactionId) {
  if (currentUser?.role === 'cashier') {
    showNotice('Action restricted: Accounts Receivable is in View Mode for Cashiers.', 'error');
    return;
  }
  const txId = String(transactionId || '');
  const tx = transactionsList.find(t => String(t.id) === txId);
  if (!tx) {
    showNotice('Transaction not found.', 'error');
    return;
  }

  const modal = document.getElementById('ar-edit-modal');
  const txIdInput = document.getElementById('ar-edit-tx-id');
  const invEl = document.getElementById('ar-edit-invoice');
  const totalEl = document.getElementById('ar-edit-total');
  const balEl = document.getElementById('ar-edit-balance');
  const custInput = document.getElementById('ar-edit-customer');
  const dueInput = document.getElementById('ar-edit-due-date');
  const methodSelect = document.getElementById('ar-edit-method');
  const notesInput = document.getElementById('ar-edit-notes');

  if (!modal) return;
  const total = Number(tx.total || 0);
  const payment = Number(tx.payment || 0);
  const netDue = Math.max(0, total - payment);
  const meta = getAccountsReceivableMeta(tx);

  if (txIdInput) txIdInput.value = tx.id;
  if (invEl) invEl.textContent = getInvoiceNo(tx);
  if (totalEl) totalEl.textContent = formatCurrency(total);
  if (balEl) balEl.textContent = formatCurrency(netDue);
  if (custInput) custInput.value = tx.customer || '';
  const paymentInput = document.getElementById('ar-edit-payment');
  if (paymentInput) {
    paymentInput.value = payment.toFixed(2);
    paymentInput.max = total.toFixed(2);
    paymentInput.oninput = () => {
      const p = Math.min(total, Math.max(0, parseFloat(paymentInput.value) || 0));
      if (balEl) balEl.textContent = formatCurrency(Math.max(0, total - p));
    };
  }
  if (dueInput) {
    dueInput.value = meta.dueDate ? formatInputDate(meta.dueDate) : formatInputDate(new Date());
  }
  if (methodSelect) {
    methodSelect.value = tx.method || 'Cash';
  }
  if (notesInput) {
    notesInput.value = tx.referenceNo || tx.notes || '';
  }

  modal.classList.remove('hidden');
}

function closeArEditModal() {
  const modal = document.getElementById('ar-edit-modal');
  if (modal) modal.classList.add('hidden');
}

function findAccountsReceivableCustomer(records, transaction, name = transaction?.customer) {
  const customerId = transaction?.customerId || transaction?.items?.[0]?.customerId
    || (transaction?.id ? readAccountsReceivableOverrides()[transaction.id]?.customerId : '');
  const activeCustomers = records.filter(customer => !customer.deletedAt);
  if (customerId) {
    const linked = activeCustomers.find(customer => String(customer.id) === String(customerId));
    if (linked) return linked;
  }
  const normalizedName = String(name || '').trim().toLowerCase();
  if (!normalizedName) return undefined;
  return activeCustomers.find(customer =>
    [customer.name, ...(customer.previousNames || [])].some(value => String(value || '').trim().toLowerCase() === normalizedName));
}

function getAccountsReceivablePaymentEntries(transaction, movements = reportMovementRecords) {
  const total = Math.max(0, Number(transaction.total || 0));
  const tendered = Math.max(0, Number(transaction.payment || 0));
  const collected = Math.min(total, String(transaction.paymentStatus || '').toLowerCase() === 'paid' && tendered <= 0 ? total : tendered);
  const invoiceNo = getInvoiceNo(transaction);
  const payments = (movements || []).filter(record => record.type === REPORT_MOVEMENT_TYPES.RECEIVABLE
    && record.action === 'Customer Payment' && String(record.reference || '') === String(invoiceNo));
  const ledgerTotal = payments.reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const initial = roundMoney(Math.max(0, collected - ledgerTotal));
  const initialMethod = transaction.method || 'Cash';
  return [{ method: initialMethod, amount: initial, initial: true },
    ...payments.map(record => ({ method: record.method || transaction.method || 'Cash', amount: Number(record.amount || 0) }))];
}

function planAccountsReceivablePaymentChange(transaction, newPayment, method, notes, source) {
  const previousEntries = getAccountsReceivablePaymentEntries(transaction);
  const previousPayment = previousEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const delta = roundMoney(newPayment - previousPayment);
  const additions = [];
  const addMovement = (amount, paymentMethod) => additions.push(normalizeReportMovement({
    eventKey: `ar:${transaction._pbId || transaction.id}:payment:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    type: REPORT_MOVEMENT_TYPES.RECEIVABLE, action: 'Customer Payment', date: new Date(), source,
    reference: getInvoiceNo(transaction), relatedReference: transaction.id,
    party: transaction.customer || '', method: paymentMethod, amount,
    notes, details: notes || (amount < 0 ? 'Collected payment correction' : 'Customer payment collected'),
    balance: Math.max(0, Number(transaction.total || 0) - newPayment),
    status: newPayment >= Number(transaction.total || 0) ? 'Paid' : 'Unpaid',
  }));
  if (delta > 0) addMovement(delta, method);
  if (delta < 0) {
    const outstandingEntries = [];
    for (const entry of previousEntries) {
      if (entry.amount > 0) outstandingEntries.push({ ...entry });
      else {
        let correction = -entry.amount;
        for (const paidEntry of [...outstandingEntries].reverse()) {
          if (paidEntry.method !== entry.method || correction <= 0) continue;
          const amount = Math.min(correction, paidEntry.amount);
          paidEntry.amount = roundMoney(paidEntry.amount - amount);
          correction = roundMoney(correction - amount);
        }
      }
    }
    let remaining = -delta;
    for (const entry of outstandingEntries.reverse()) {
      if (entry.amount <= 0 || remaining <= 0) continue;
      const amount = Math.min(remaining, entry.amount);
      addMovement(-amount, entry.method);
      remaining = roundMoney(remaining - amount);
    }
  }
  const movements = [...cloneJsonValue(reportMovementRecords, []), ...additions];
  const nextEntries = getAccountsReceivablePaymentEntries({ ...transaction, payment: newPayment,
    paymentStatus: newPayment >= Number(transaction.total || 0) ? 'Paid' : 'Unpaid' }, movements);
  return { movements, additions, previousEntries, nextEntries };
}

function planAccountsReceivableCashAdjustment(transaction, paymentPlan, source, notes = '') {
  const cashTotal = entries => entries.reduce((sum, entry) => sum + (isCashPaymentMethod(entry.method) ? entry.amount : 0), 0);
  const change = roundMoney(cashTotal(paymentPlan.nextEntries) - cashTotal(paymentPlan.previousEntries));
  if (!change) return null;
  const activeShift = activeCashierShift || (typeof soloPos.getActiveShift === 'function' ? soloPos.getActiveShift() : null);
  if (!activeShift || activeShift.status !== 'Open') return null;
  if (typeof soloPos.planDrawerFloatEvent !== 'function') throw new Error('The cash drawer is unavailable.');
  return soloPos.planDrawerFloatEvent(change > 0 ? 'Pay In' : 'Pay Out', Math.abs(change),
    `AR ${change > 0 ? 'Payment' : 'Correction'}: ${getInvoiceNo(transaction)}`,
    currentUser?.fullname || currentUser?.username || 'Admin', notes,
    { source, transactionId: transaction.id, invoiceNo: getInvoiceNo(transaction),
      paymentEventKey: paymentPlan.additions[0]?.eventKey || '' });
}

async function collectAccountsReceivablePayment(transactionId, amount, paymentMethod, notes) {
  const finishWorkflow = beginDataWorkflow();
  let result;
  try {
    result = await runSerializedInventoryWorkflow(async () => {
      const tx = transactionsList.find(t => String(t.id) === String(transactionId));
      if (!tx) throw new Error('Transaction not found.');
      if (['voided', 'void', 'refunded', 'refund', 'cancelled', 'canceled'].includes(String(tx.status || '').toLowerCase())) throw new Error('This invoice is no longer available for collection.');
      const total = Number(tx.total || 0);
      const currentPayment = Number(tx.payment || 0);
      const netDue = roundMoney(Math.max(0, total - currentPayment));
      const collectAmount = roundMoney(Number(amount));
      if (!Number.isFinite(collectAmount) || collectAmount <= 0) throw new Error('Payment amount must be greater than zero.');
      if (collectAmount > netDue) throw new Error(`Payment amount cannot exceed the outstanding balance of ${formatCurrency(netDue)}.`);
      if (!tx._pbId || !dbReady || !db.isAuthenticated()) throw new Error('PocketBase is not connected. The payment was not recorded.');
      const newTotalPaid = roundMoney(currentPayment + collectAmount);
      const newNetDue = roundMoney(Math.max(0, total - newTotalPaid));
      const nextTx = { ...tx, payment: newTotalPaid, paymentStatus: newNetDue <= 0 ? 'Paid' : 'Unpaid' };
      const nextCustomers = cloneJsonValue(customerRecords, []);
      const customer = findAccountsReceivableCustomer(nextCustomers, tx);
      if (customer) customer.currentBalance = roundMoney(Math.max(0, Number(customer.currentBalance || 0) - collectAmount));
      const paymentPlan = planAccountsReceivablePaymentChange(tx, newTotalPaid, paymentMethod, notes, 'Accounts Receivable');
      const drawerPlan = planAccountsReceivableCashAdjustment(tx, paymentPlan, 'AR Collection', notes);
      const overrides = readAccountsReceivableOverrides();
      overrides[tx.id] = { ...(overrides[tx.id] || {}),
        initialPayment: overrides[tx.id]?.initialPayment ?? paymentPlan.previousEntries[0].amount,
        initialMethod: overrides[tx.id]?.initialMethod || tx.method || 'Cash' };
      await commitBusinessWorkflow({ requests: [{ method: 'PATCH',
        url: `/api/collections/transactions/records/${tx._pbId}`,
        body: { payment: nextTx.payment, paymentStatus: nextTx.paymentStatus },
      }], datasets: [
        [BUSINESS_DATASET_KEYS.CUSTOMERS, nextCustomers],
        [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, paymentPlan.movements],
        [BUSINESS_DATASET_KEYS.RECEIVABLE_META, overrides], ...(drawerPlan?.datasets || []),
      ] });
      Object.assign(tx, nextTx);
      customerRecords = nextCustomers;
      reportMovementRecords = paymentPlan.movements;
      if (drawerPlan) soloPos.applyDrawerFloatPlan(drawerPlan);
      return { tx, collectAmount, newNetDue };
    });
  } finally { finishWorkflow(); }
  closeArCollectionModal(); renderAccountsReceivableTable();
  if (typeof soloPos.renderCustomersTable === 'function') soloPos.renderCustomersTable();
  if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
  if (typeof updateDashboardStats === 'function') updateDashboardStats();
  if (typeof refreshReportsView === 'function') refreshReportsView();
  showNotice(`Collected ${formatCurrency(result.collectAmount)} for ${getInvoiceNo(result.tx)}. Remaining balance: ${formatCurrency(result.newNetDue)}.`, 'success');
}

async function setAccountsReceivablePaid(transactionId) {
  openArCollectionModal(transactionId);
}

function setupAccountsReceivableEvents() {
  const customerInput = document.getElementById('ar-customer-search');
  const statusFilter = document.getElementById('ar-status-filter');
  const methodFilter = document.getElementById('ar-method-filter');
  const startInput = document.getElementById('ar-start-date');
  const endInput = document.getElementById('ar-end-date');
  const findBtn = document.getElementById('ar-find-btn');
  const exportBtn = document.getElementById('ar-export-btn');
  const printBtn = document.getElementById('ar-print-btn');
  const customerClear = document.getElementById('ar-customer-clear-btn');
  const listBody = document.getElementById('ar-list-body');

  const collectionModal = document.getElementById('ar-collection-modal');
  const collectionCloseBtn = document.getElementById('ar-collection-modal-close');
  const collectionCancelBtn = document.getElementById('ar-collection-cancel');
  const collectionForm = document.getElementById('ar-collection-form');

  if (collectionCloseBtn) collectionCloseBtn.addEventListener('click', closeArCollectionModal);
  if (collectionCancelBtn) collectionCancelBtn.addEventListener('click', closeArCollectionModal);
  if (collectionModal) {
    collectionModal.addEventListener('click', (e) => {
      if (e.target === collectionModal) closeArCollectionModal();
    });
  }

  if (collectionForm) {
    collectionForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = collectionForm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.textContent : 'Confirm Collection';
      try {
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Processing...';
        }
        const txId = document.getElementById('ar-collection-tx-id')?.value;
        const amount = parseFloat(document.getElementById('ar-collection-amount')?.value || '0');
        const method = document.getElementById('ar-collection-method')?.value || 'Cash';
        const notes = document.getElementById('ar-collection-notes')?.value.trim() || '';
        if (txId) {
          await collectAccountsReceivablePayment(txId, amount, method, notes);
        }
      } catch (err) {
        console.error('[AR] Payment collection error:', err);
        showNotice(err.message || 'Failed to collect payment.', 'error');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      }
    });
  }

  const editModal = document.getElementById('ar-edit-modal');
  const editCloseBtn = document.getElementById('ar-edit-modal-close');
  const editCancelBtn = document.getElementById('ar-edit-cancel');
  const editForm = document.getElementById('ar-edit-form');

  if (editCloseBtn) editCloseBtn.addEventListener('click', closeArEditModal);
  if (editCancelBtn) editCancelBtn.addEventListener('click', closeArEditModal);
  if (editModal) {
    editModal.addEventListener('click', (e) => {
      // Keep AR edits open until the user explicitly closes the form.
    });
  }

  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = editForm.querySelector('button[type="submit"]');
      if (submitBtn?.disabled) return;
      const txId = document.getElementById('ar-edit-tx-id')?.value;
      const customer = document.getElementById('ar-edit-customer')?.value.trim() || '';
      const dueDateVal = document.getElementById('ar-edit-due-date')?.value || '';
      const method = document.getElementById('ar-edit-method')?.value || 'Cash';
      const notes = document.getElementById('ar-edit-notes')?.value.trim() || '';
      const paymentInputVal = document.getElementById('ar-edit-payment')?.value;
      if (!customer || !dueDateVal) { showNotice('Customer name and due date are required.', 'error'); return; }
      const newDueDate = new Date(`${dueDateVal}T00:00:00`);
      if (Number.isNaN(newDueDate.getTime())) { showNotice('Enter a valid due date.', 'error'); return; }
      if (submitBtn) submitBtn.disabled = true;
      const finishWorkflow = beginDataWorkflow();
      try {
        await runSerializedInventoryWorkflow(async () => {
          const tx = transactionsList.find(t => String(t.id) === String(txId));
          if (!tx) throw new Error('Transaction not found.');
          if (['voided', 'void', 'refunded', 'refund', 'cancelled', 'canceled'].includes(String(tx.status || '').toLowerCase())) throw new Error('This invoice can no longer be edited.');
          if (!tx._pbId || !dbReady || !db.isAuthenticated()) throw new Error('PocketBase is not connected. The invoice was not saved.');
          const total = Number(tx.total || 0);
          const oldPayment = Number(tx.payment || 0);
          const rawPayment = paymentInputVal !== undefined && paymentInputVal !== '' ? Number(paymentInputVal) : oldPayment;
          if (!Number.isFinite(rawPayment) || rawPayment < 0) throw new Error('Collected payment cannot be negative.');
          if (rawPayment > total + 0.0001) throw new Error(`Collected payment cannot exceed invoice total of ${formatCurrency(total)}.`);
          const newPayment = roundMoney(Math.min(total, rawPayment));
          const oldBalance = roundMoney(Math.max(0, total - oldPayment));
          const newBalance = roundMoney(Math.max(0, total - newPayment));
          const nextCustomers = cloneJsonValue(customerRecords, []);
          const oldCustomer = findAccountsReceivableCustomer(nextCustomers, tx);
          const newCustomer = findAccountsReceivableCustomer(nextCustomers, null, customer);
          if (oldCustomer) oldCustomer.currentBalance = roundMoney(Math.max(0, Number(oldCustomer.currentBalance || 0) - oldBalance));
          if (newCustomer) newCustomer.currentBalance = roundMoney(Math.max(0, Number(newCustomer.currentBalance || 0) + newBalance));
          const nextItems = cloneJsonValue(tx.items, []);
          if (!nextItems.length) nextItems.push({});
          nextItems[0] = { ...nextItems[0], customerId: newCustomer?.id || '', initialPayment: nextItems[0].initialPayment ?? getAccountsReceivablePaymentEntries(tx)[0].amount, initialMethod: nextItems[0].initialMethod || tx.method || 'Cash' };
          const nextTx = { ...tx, customer, customerId: newCustomer?.id || '', method, items: nextItems,
            dueDate: newDueDate.toISOString(), payment: newPayment,
            paymentStatus: newBalance <= 0 ? 'Paid' : 'Unpaid', referenceNo: notes };
          const overrides = readAccountsReceivableOverrides();
          const customerChanged = String(tx.customer || '').trim().toLowerCase() !== customer.toLowerCase();
          const paymentPlan = planAccountsReceivablePaymentChange(tx, newPayment, method, notes, 'AR Edit');
          // A method edit changes the original tender; later collections retain their recorded methods.
          paymentPlan.nextEntries = getAccountsReceivablePaymentEntries(nextTx, paymentPlan.movements);
          const drawerPlan = planAccountsReceivableCashAdjustment(tx, paymentPlan, 'AR Edit', notes);
          overrides[tx.id] = { ...(overrides[tx.id] || {}), dueDate: nextTx.dueDate,
            initialPayment: overrides[tx.id]?.initialPayment ?? paymentPlan.previousEntries[0].amount, initialMethod: overrides[tx.id]?.initialMethod || tx.items?.[0]?.initialMethod || tx.method || 'Cash',
            ...(newCustomer ? { customerId: newCustomer.id } : customerChanged ? { customerId: '' } : {}) };
          await commitBusinessWorkflow({ requests: [{ method: 'PATCH',
            url: `/api/collections/transactions/records/${tx._pbId}`,
            body: { customer, method, items: nextTx.items, dueDate: nextTx.dueDate, referenceNo: notes,
              payment: nextTx.payment, paymentStatus: nextTx.paymentStatus },
          }], datasets: [
            [BUSINESS_DATASET_KEYS.CUSTOMERS, nextCustomers],
            [BUSINESS_DATASET_KEYS.RECEIVABLE_META, overrides],
            [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, paymentPlan.movements], ...(drawerPlan?.datasets || []),
          ] });
          Object.assign(tx, nextTx);
          customerRecords = nextCustomers; reportMovementRecords = paymentPlan.movements;
          if (drawerPlan) soloPos.applyDrawerFloatPlan(drawerPlan);
        });
        closeArEditModal(); renderAccountsReceivableTable();
        if (typeof soloPos.renderCustomersTable === 'function') soloPos.renderCustomersTable();
        if (typeof renderTransactionsTable === 'function') renderTransactionsTable();
        if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
        if (typeof updateDashboardStats === 'function') updateDashboardStats();
        if (typeof refreshReportsView === 'function') refreshReportsView();
        showNotice('Account Receivable invoice updated successfully.', 'success');
      } catch (error) {
        console.error('[AR] Invoice update failed:', error);
        showNotice(error.message || 'The invoice was not saved.', 'error');
      } finally { if (submitBtn) submitBtn.disabled = false; finishWorkflow(); }
    });
  }

  if (statusFilter) statusFilter.value = '';

  const syncClearButtons = () => {
    if (customerClear) customerClear.hidden = !(customerInput && customerInput.value);
  };

  const triggerRender = () => {
    arCurrentPage = 1;
    syncClearButtons();
    renderAccountsReceivableTable();
  };

  if (customerInput) customerInput.addEventListener('input', triggerRender);
  if (statusFilter) statusFilter.addEventListener('change', triggerRender);
  if (methodFilter) methodFilter.addEventListener('change', triggerRender);
  if (startInput) startInput.addEventListener('change', triggerRender);
  if (endInput) endInput.addEventListener('change', triggerRender);

  if (findBtn) findBtn.addEventListener('click', triggerRender);

  if (customerClear && customerInput) {
    customerClear.addEventListener('click', () => {
      customerInput.value = '';
      triggerRender();
    });
  }

  if (exportBtn) exportBtn.addEventListener('click', exportAccountsReceivableExcel);
  if (printBtn) printBtn.addEventListener('click', printAccountsReceivableStatement);
  const arVoidHistoryBtn = document.getElementById('ar-void-history-btn');
  if (arVoidHistoryBtn) {
    arVoidHistoryBtn.addEventListener('click', () => {
      if (typeof soloPos.openVoidedTransactionsModal === 'function') {
        soloPos.openVoidedTransactionsModal();
      }
    });
  }

  if (listBody) {
    listBody.addEventListener('click', async (e) => {
      const button = e.target.closest('button[data-ar-action]');
      if (!button) return;
      const action = button.dataset.arAction;
      const txId = button.dataset.arId;
      if (!txId) return;

      if (action === 'pay') {
        if (currentUser?.role === 'cashier') {
          showNotice('Action restricted: Accounts Receivable is in View Mode for Cashiers.', 'error');
          return;
        }
        openArCollectionModal(txId);
      } else if (action === 'print') {
        const tx = transactionsList.find(t => String(t.id) === String(txId));
        if (!tx) {
          showNotice('Transaction not found.', 'error');
          return;
        }
        showReceiptModal(tx.id, getTransactionDateTimeText(tx), tx.cashier || '', formatCurrency(tx.total || 0));
      } else if (action === 'edit') {
        if (currentUser?.role === 'cashier') {
          showNotice('Action restricted: Accounts Receivable is in View Mode for Cashiers.', 'error');
          return;
        }
        openArEditModal(txId);
      } else if (action === 'delete') {
        if (currentUser?.role === 'cashier') {
          showNotice('Action restricted: Accounts Receivable is in View Mode for Cashiers.', 'error');
          return;
        }
        const tx = transactionsList.find(t => String(t.id) === String(txId));
        if (!tx) {
          showNotice('Transaction not found.', 'error');
          return;
        }
        const success = await deleteTransactionRecord(tx, button);
        if (success !== false) {
          renderAccountsReceivableTable();
        }
      }
    });
  }

  syncClearButtons();
}

async function deleteTransactionRecord(transaction, deleteButton = null, voidReason = null, voidDetails = null) {
  const transactionNo = String(transaction?.id || transaction?.transactionNo || '').trim();
  if (!transaction?._pbId || !transactionNo) {
    showNotice('This transaction is not linked to PocketBase. Refresh Transactions and try again.', 'error');
    return false;
  }
  if (String(db.getAuthUser()?.role || '').toLowerCase() !== 'admin') {
    showNotice('Only an Admin can delete a transaction.', 'error');
    return false;
  }
  if (!voidReason && typeof soloPos.openVoidTransactionModal === 'function') {
    soloPos.openVoidTransactionModal(transaction);
    return false;
  }
  let deletionCommitted = false;
  const finishWorkflow = beginDataWorkflow();
  if (deleteButton) deleteButton.disabled = true;
  try {
    const restoredQuantity = await runSerializedInventoryWorkflow(async () => {
      const datasetKeys = [BUSINESS_DATASET_KEYS.RECEIVABLE_META, BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
        BUSINESS_DATASET_KEYS.CASH_SHIFTS, BUSINESS_DATASET_KEYS.DRAWER_EVENTS, BUSINESS_DATASET_KEYS.CUSTOMERS,
        BUSINESS_DATASET_KEYS.VOIDED_TRANSACTIONS];
      assertBusinessDatasetsWritable(datasetKeys);
      const freshRecord = await db.getTransaction(transaction._pbId);
      if (String(freshRecord.transactionNo || freshRecord.id) !== transactionNo) throw new Error('The transaction changed. Refresh Transactions before deleting it.');
      if (['voided', 'void', 'refunded', 'refund'].includes(String(freshRecord.status || '').toLowerCase())) throw new Error('This transaction was already voided or refunded.');
      const items = Array.isArray(freshRecord.items) ? freshRecord.items : JSON.parse(freshRecord.items || '[]');
      transaction = { ...transaction, ...buildLocalTransaction({ ...freshRecord, items }, freshRecord) };
      const requests = [];
      const restorationPlans = new Map();
      const performedBy = String(db.getAuthUser()?.fullname || db.getAuthUser()?.username || currentUser?.name || 'Admin');
      const now = new Date().toISOString();
      if (/^TRX-\d{4}-[A-Z0-9-]{5,40}$/i.test(transactionNo) && items[0]?.stockDeducted !== false) {
        if (!items.length) throw new Error('The transaction has no saved product lines, so inventory cannot be restored safely.');
        for (const item of items) {
          const productId = String(item?._pbId || item?.id || '').trim();
          const savedStockQty = Number(item?.stockQty);
          const quantity = Number.isFinite(savedStockQty) && savedStockQty > 0 ? savedStockQty : Number(item?.qty);
          if (!/^[a-z0-9]{15}$/.test(productId) || !Number.isFinite(quantity) || quantity <= 0) throw new Error('A product line cannot be restored safely. The transaction was not deleted.');
          restorationPlans.set(productId, Math.round(((restorationPlans.get(productId) || 0) + quantity) * 1000000) / 1000000);
        }
      }
      for (const [productId, quantity] of restorationPlans) {
        const product = await db.getProduct(productId);
        const oldStock = Number(product.stock || 0);
        const newStock = Math.round((oldStock + quantity) * 1000000) / 1000000;
        if (!Number.isFinite(oldStock) || !Number.isFinite(newStock) || newStock < 0) throw new Error('Inventory for ' + (product.name || productId) + ' could not be restored safely.');
        requests.push({ method: 'PATCH', url: '/api/collections/products/records/' + productId, body: { stock: newStock } });
        requests.push({ method: 'POST', url: '/api/collections/stock_movements/records', body: {
          type: 'in', productId, productName: String(product.name || '').slice(0, 200), qty: quantity,
          unit: String(product.unit || 'piece').slice(0, 40), performedBy: (performedBy + ' (Voided ' + transactionNo + ' [' + voidReason + '])').slice(0, 120), occurredAt: now,
        } });
      }
      requests.push({ method: 'DELETE', url: '/api/collections/transactions/records/' + transaction._pbId });
      const nextReceivableOverrides = readAccountsReceivableOverrides();
      delete nextReceivableOverrides[transactionNo]; delete nextReceivableOverrides[String(transaction._pbId || '')];
      const invoiceNo = getInvoiceNo(transaction) || transactionNo;
      const normalizedInvoiceNo = normalizeLookup(invoiceNo);
      const transactionKeys = [transactionNo, transaction._pbId].map(value => String(value || '').trim().toLowerCase()).filter(Boolean);
      const isLinkedMovement = movement => {
        const eventKey = String(movement?.eventKey || '').toLowerCase();
        return transactionKeys.some(key => eventKey.startsWith('ar:' + key + ':'))
          || (movement?.type === REPORT_MOVEMENT_TYPES.RECEIVABLE && normalizeLookup(movement?.reference) === normalizedInvoiceNo);
      };
      const linkedPayments = reportMovementRecords.filter(movement => isLinkedMovement(movement) && movement.action === 'Customer Payment'
        && !String(movement.details || '').toLowerCase().includes('backfilled'));
      const nextReportMovements = reportMovementRecords.filter(movement => !isLinkedMovement(movement));

      // 1. Reconcile Cash Drawer Shift
      const nextShifts = (cashShiftRecords || []).map(shift => ({ ...shift }));
      const nextDrawerEvents = [...(cashDrawerEventRecords || [])];
      const txShiftId = String(transaction.shiftId || transaction.items?.[0]?.shiftId || '').trim();
      const txDate = getTransactionDate(transaction, true) || new Date(transaction.createdAt || 0);
      const paymentMetadata = transaction.items?.[0] || {};
      const initialPaymentDate = parseAppDate(transaction.paymentReceivedAt || paymentMetadata.paymentReceivedAt)
        || (!paymentMetadata.saleDate ? txDate : null);
      const initialShift = nextShifts.find(shift => txShiftId ? shift.id === txShiftId
        : paymentMetadata.paymentReceivedToday !== false && initialPaymentDate
          && shift.id === activeCashierShift?.id && shift.status === 'Open'
          && initialPaymentDate >= new Date(shift.openedAt || 0)
          && saleDates.getStoreDate(initialPaymentDate) === saleDates.getStoreDate(shift.openedAt));
      const linkedDrawerEvents = (cashDrawerEventRecords || []).filter(event => {
        const linkedId = transactionKeys.includes(String(event.transactionId || '').toLowerCase());
        const linkedInvoice = normalizeLookup(event.invoiceNo) === normalizedInvoiceNo;
        const legacyReason = normalizeLookup(event.reason) === normalizeLookup('AR Payment: ' + invoiceNo);
        return !event.reversalOf && ((['AR Collection', 'AR Edit'].includes(event.source) && (linkedId || linkedInvoice)) || legacyReason);
      });
      const collectionTotal = roundMoney(linkedPayments.reduce((sum, entry) => sum + Number(entry.amount || 0), 0));
      const initialSnapshot = Number(transaction.items?.[0]?.initialPayment);
      const paidAmount = Math.max(0, Math.min(Number(transaction.payment || 0), Number(transaction.total || 0)));
      const initialCollected = Number.isFinite(initialSnapshot) ? initialSnapshot : Math.max(0, roundMoney(paidAmount - collectionTotal));
      const initialMethod = String(transaction.items?.[0]?.initialMethod || transaction.method || transaction.paymentMethod || '').toLowerCase();
      if (initialShift && initialCollected > 0) {
        const field = isCashPaymentMethod(initialMethod) ? 'cashSalesTotal' : 'nonCashSalesTotal';
        initialShift[field] = Math.max(0, roundMoney(Number(initialShift[field] || 0) - initialCollected));
      }
      for (const event of linkedDrawerEvents) {
        const shift = nextShifts.find(candidate => candidate.id === event.shiftId);
        if (!shift) throw new Error('A linked AR collection shift is unavailable. Refresh shifts before voiding this invoice.');
        const type = event.type === 'Pay In' ? 'Pay Out' : 'Pay In';
        const amount = Number(event.amount || 0);
        if (!(amount > 0)) continue;
        const field = type === 'Pay Out' ? 'payOutTotal' : 'payInTotal';
        shift[field] = roundMoney(Number(shift[field] || 0) + amount);
        nextDrawerEvents.unshift({ id: 'FLT-VOID-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
          shiftId: shift.id, type, amount, reason: 'Void AR Collection: ' + invoiceNo,
          authorizedBy: performedBy, timestamp: now, notes: String(voidReason || 'Admin Void'),
          source: 'Transaction Void', transactionId: transactionNo, invoiceNo, reversalOf: event.id,
        });
      }
      nextShifts.forEach(shift => {
        shift.expectedCash = roundMoney(Number(shift.startingFloat || 0) + Number(shift.cashSalesTotal || 0)
          + Number(shift.payInTotal || 0) - Number(shift.payOutTotal || 0));
        if (shift.status === 'Closed') shift.variance = roundMoney(Number(shift.countedCash || 0) - shift.expectedCash);
      });

      // 2. Reconcile Customer AR Balance & Points
      const nextCustomers = (customerRecords || []).map(customer => ({ ...customer }));
      const custName = String(transaction.customer || '').trim().toLowerCase();
      const customerId = String(transaction.customerId || transaction.items?.[0]?.customerId || '');
      const targetCustomer = nextCustomers.find(customer => !customer.deletedAt && ((customerId && String(customer.id) === customerId)
        || String(customer.name || '').toLowerCase() === custName || [...(customer.previousNames || []), ...(customer.aliases || [])].some(alias => String(alias).toLowerCase() === custName)));
      if (targetCustomer) {
        const unpaidAmount = Math.max(0, roundMoney(Number(transaction.total || 0) - Number(transaction.payment || 0)));
        targetCustomer.currentBalance = Math.max(0, roundMoney(Number(targetCustomer.currentBalance || 0) - unpaidAmount));
        const earnedPoints = Math.floor(Number(transaction.total || 0) / 200);
        const redeemedPoints = Math.max(0, Number(transaction.loyaltyRedeemed ?? transaction.items?.[0]?.loyaltyRedeemed) || 0);
        targetCustomer.loyaltyPoints = Math.max(0, Number(targetCustomer.loyaltyPoints || 0) - earnedPoints + redeemedPoints);
        targetCustomer.totalSpent = Math.max(0, roundMoney(Number(targetCustomer.totalSpent || 0) - Number(transaction.total || 0)));
      }

      // 3. Record in Voided Transactions History Log
      const newVoidRecord = {
        id: 'VOID-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase(), transactionNo, invoiceNo,
        customer: String(transaction.customer || 'Walk-in Customer'), total: Number(transaction.total || 0),
        subtotal: Number(transaction.subtotal || transaction.total || 0), discount: Number(transaction.discountAmount || transaction.discount || 0),
        deliveryFee: Number(transaction.deliveryFee || 0), paymentMethod: String(transaction.method || transaction.paymentMethod || 'Cash'),
        itemsCount: items.length, items: items.map(item => ({ ...item })), reason: voidDetails?.reason || voidReason || 'Admin Void',
        remarks: voidDetails?.notes || '', fullReason: voidReason || 'Admin Void', voidedAt: now, voidedBy: performedBy,
        shiftId: txShiftId || initialShift?.id || null,
      };
      const nextVoidedRecords = [newVoidRecord, ...(voidedTransactionRecords || [])];
      await commitBusinessWorkflow({ requests, datasets: [
        [BUSINESS_DATASET_KEYS.RECEIVABLE_META, nextReceivableOverrides], [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, nextReportMovements],
        [BUSINESS_DATASET_KEYS.CASH_SHIFTS, nextShifts], [BUSINESS_DATASET_KEYS.DRAWER_EVENTS, nextDrawerEvents],
        [BUSINESS_DATASET_KEYS.CUSTOMERS, nextCustomers], [BUSINESS_DATASET_KEYS.VOIDED_TRANSACTIONS, nextVoidedRecords],
      ] });
      deletionCommitted = true;
      cashShiftRecords = nextShifts; cashDrawerEventRecords = nextDrawerEvents; customerRecords = nextCustomers;
      reportMovementRecords = nextReportMovements; voidedTransactionRecords = nextVoidedRecords;
      activeCashierShift = activeCashierShift ? nextShifts.find(shift => shift.id === activeCashierShift.id && shift.status === 'Open') || null : null;
      window.selectedTransactionId = '';
      transactionsList = transactionsList.filter(candidate => candidate._pbId !== transaction._pbId);
      rebuildTransactionIndex();
      return [...restorationPlans.values()].reduce((sum, qty) => sum + qty, 0);
    });
    await Promise.all([loadProductsFromDB({ critical: true }), loadTransactionsFromDB({ critical: true }), loadStockMovementsFromDB({ critical: true })]);
    renderTransactionsTable(); renderTransactionDetail(null); renderProductsList(); updateInventoryStats(); renderInventoryTable(); renderInventoryMovements();
    renderAccountsReceivableTable(); updateTransactionsSummary(); updateDashboardStats(); refreshReportsView();
    soloPos.updateVoidedTransactionsBadge?.(); soloPos.renderVoidedTransactionsTable?.(); soloPos.updatePosShiftIndicator?.();
    soloPos.updateActiveShiftBanner?.(); soloPos.renderShiftsTable?.(); soloPos.renderCustomersTable?.(); soloPos.populatePosCustomerDatalist?.();
    showNotice('Transaction ' + transactionNo + ' deleted.' + (restoredQuantity > 0 ? ' ' + formatQuantityValue(restoredQuantity) + ' unit(s) were returned to inventory.' : ''), 'success');
    return true;
  } catch (error) {
    console.error('[app] Transaction deletion failed:', error);
    showNotice(deletionCommitted ? 'Transaction ' + transactionNo + ' was deleted, but the screen could not fully refresh. Reload the app.'
      : 'Transaction was not deleted: ' + (error.message || error), 'error');
    return false;
  } finally {
    if (deleteButton) deleteButton.disabled = false;
    finishWorkflow();
  }
}

window.renderTransactionsTable = function () {
  const listBody = document.getElementById('transactions-list-body');
  if (!listBody) return;
  setupTransactionKeyboardNavigation(listBody);
  const search = document.getElementById('transactions-search');
  if (search && !search.dataset.tableKeyboardBound) {
    search.dataset.tableKeyboardBound = 'true';
    search.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') {
        const row = listBody.querySelector('tr[tabindex="0"]');
        if (row) { event.preventDefault(); row.focus(); }
      }
    });
  }
  if (!listBody.dataset.transactionActionsBound) {
    listBody.dataset.transactionActionsBound = 'true';
    listBody.addEventListener('click', async (event) => {
      const dateButton = event.target.closest('.trx-date-btn[data-id]');
      if (dateButton) {
        event.stopPropagation();
        openSaleDateCorrection(transactionsList.find(item => String(item.id) === dateButton.dataset.id));
        return;
      }
      const deleteButton = event.target.closest('.trx-delete-btn[data-id]');
      if (deleteButton) {
        event.stopPropagation();
        const transaction = transactionsList.find(
          item => String(item.id) === String(deleteButton.dataset.id),
        );
        if (!transaction) {
          showNotice('Transaction not found.', 'error');
          return;
        }
        await deleteTransactionRecord(transaction, deleteButton);
        return;
      }

      const printButton = event.target.closest('.trx-print-btn[data-id]');
      if (!printButton) return;
      event.stopPropagation();
      const transaction = transactionsList.find(
        item => String(item.id) === String(printButton.dataset.id),
      );
      if (!transaction) {
        showNotice('Transaction not found.', 'error');
        return;
      }
      showReceiptModal(
        transaction.id,
        getTransactionDateTimeText(transaction),
        transaction.cashier || '',
        transaction.total || 0,
      );
    });
  }

  const filtered = getFilteredTransactionsFromControls();
  const totalEntries = filtered.length;
  const pageSize = 20;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;

  if (window.transactionsCurrentPage === undefined) window.transactionsCurrentPage = 1;
  if (window.transactionsCurrentPage > totalPages) {
    window.transactionsCurrentPage = totalPages;
  }

  const startIndex = (window.transactionsCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalEntries);
  const paginated = filtered.slice(startIndex, endIndex);

  listBody.innerHTML = '';

  if (paginated.length === 0) {
    listBody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align: center; color: #94a3b8; padding: 36px;">
          No transactions found matching the current filters
        </td>
      </tr>
    `;
    const entriesInfo = document.getElementById('transactions-entries-info');
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderTransactionsPagination(1, 1);
    renderTransactionDetail(null);
    return;
  }

  // Resolve selected transaction upfront so the active row is highlighted on render
  if (paginated.length > 0) {
    if (!window.selectedTransactionId || !paginated.some(t => String(t.id) === String(window.selectedTransactionId))) {
      window.selectedTransactionId = paginated[0].id;
    }
  } else {
    window.selectedTransactionId = null;
  }

  const selectedTransaction = paginated.find(t => String(t.id) === String(window.selectedTransactionId)) || (paginated.length > 0 ? paginated[0] : null);
  renderTransactionDetail(selectedTransaction);
  if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut(filtered);

  paginated.forEach((transaction) => {
    const row = document.createElement('tr');
    row.style.cursor = 'pointer';
    row.classList.add('transaction-row');
    row.dataset.id = transaction.id;
    row.tabIndex = String(window.selectedTransactionId) === String(transaction.id) ? 0 : -1;
    row.setAttribute('aria-label', `Transaction ${transaction.id}. Press Enter to view receipt.`);

    if (String(window.selectedTransactionId) === String(transaction.id)) {
      row.classList.add('transaction-row--selected');
      row.style.backgroundColor = '#f1f5f9';
    }

    const itemPrice = transaction.total || 0;
    const paymentStatus = String(transaction.paymentStatus || '').toLowerCase() === 'paid'
      ? 'Paid'
      : 'Unpaid';
    const statusClass = paymentStatus === 'Paid'
      ? 'ar-pill ar-pill--paid'
      : 'ar-pill ar-pill--unpaid';
    const refNumber = transaction.referenceNo || transaction.items?.[0]?.referenceNo || '';
    const discountVal = Number(transaction.discountAmount || 0);

    row.innerHTML = `
      <td style="white-space: nowrap;">${escapeHtml(transaction.id)}</td>
      <td style="white-space: nowrap;">${escapeHtml(getInvoiceNo(transaction))}</td>
      <td style="white-space: nowrap;">${escapeHtml(getTransactionDateTimeText(transaction))}
        <div style="font-size:10px;color:#64748b;">Recorded: ${escapeHtml(transaction.recordedAt ? new Date(transaction.recordedAt).toLocaleString() : 'Not recorded')}</div></td>
      <td>${escapeHtml(transaction.customer || 'Walk-in Customer')}</td>
      <td>
        <span class="ar-pill ${isCashPaymentMethod(transaction.method) ? 'ar-pill--paid' : 'ar-pill--unpaid'}">
          ${escapeHtml(transaction.method || 'Cash')}
        </span>
        ${refNumber ? `<div style="font-size: 11px; color: #0284c7; font-weight: 600; margin-top: 3px; font-family: monospace;">Ref: ${escapeHtml(refNumber)}</div>` : ''}
      </td>
      <td style="text-align: center;">${Number(transaction.itemsCount || 0)}</td>
      <td style="text-align: right; white-space: nowrap; color: ${discountVal > 0 ? '#ea580c' : '#64748b'}; font-weight: 600;">
        ${discountVal > 0 ? formatCurrency(discountVal) : '—'}
      </td>
      <td style="text-align: right; font-weight: 600; white-space: nowrap;">${formatCurrency(itemPrice)}</td>
      <td style="text-align: center;">
        <span class="${statusClass}" aria-label="Transaction payment status">
          ${paymentStatus}
        </span>
      </td>
      <td style="text-align: center; white-space: nowrap;">
        <div class="product-actions-cell" style="justify-content: center;">
          <button class="product-action-btn product-action-btn--edit trx-print-btn" data-id="${escapeHtml(transaction.id)}" aria-label="Print receipt" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
          </button>
          ${String(db.getAuthUser()?.role || '').toLowerCase() === 'admin' ? `<button type="button" class="product-action-btn product-action-btn--edit trx-date-btn" data-id="${escapeHtml(transaction.id)}" aria-label="Correct sale date" title="Correct sale date" style="width:auto;padding:0 8px;font-size:11px;">Date</button>` : ''}
          <button class="product-action-btn product-action-btn--delete trx-delete-btn" data-id="${escapeHtml(transaction.id)}" aria-label="Delete transaction" title="Delete transaction" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4h6v2"></path></svg>
          </button>
        </div>
      </td>
    `;
    
    row.addEventListener('click', (event) => {
      if (event.target.closest('.trx-print-btn, .trx-delete-btn')) return;
      document.querySelectorAll('.transaction-row').forEach(r => {
        r.style.backgroundColor = '';
        r.classList.remove('transaction-row--selected');
      });
      row.style.backgroundColor = '#f1f5f9';
      row.classList.add('transaction-row--selected');
      window.selectedTransactionId = transaction.id;
      renderTransactionDetail(transaction);
      if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut();
    });

    listBody.appendChild(row);
  });

  const entriesInfo = document.getElementById('transactions-entries-info');
  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalEntries} entries`;
  }

  renderTransactionsPagination(window.transactionsCurrentPage, totalPages);
};

function renderTransactionsPagination(currentPage, totalPages) {
  const container = document.getElementById('transactions-pagination');
  if (!container) return;
  container.innerHTML = '';
  
  if (totalPages <= 1) return;

  const maxVisiblePages = 5;
  let startPage = Math.max(1, currentPage - Math.floor(maxVisiblePages / 2));
  let endPage = startPage + maxVisiblePages - 1;

  if (endPage > totalPages) {
    endPage = totalPages;
    startPage = Math.max(1, endPage - maxVisiblePages + 1);
  }

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m15 18-6-6 6-6"></path></svg>';
  prevBtn.disabled = currentPage === 1;
  prevBtn.title = 'Previous Page';
  prevBtn.onclick = () => {
    if (currentPage > 1) {
      window.transactionsCurrentPage = currentPage - 1;
      renderTransactionsTable();
    }
  };
  container.appendChild(prevBtn);

  for (let i = startPage; i <= endPage; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === currentPage ? ' page-btn--active active' : ''}`;
    btn.textContent = i;
    btn.onclick = () => {
      window.transactionsCurrentPage = i;
      renderTransactionsTable();
    };
    container.appendChild(btn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m9 18 6-6-6-6"></path></svg>';
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.title = 'Next Page';
  nextBtn.onclick = () => {
    if (currentPage < totalPages) {
      window.transactionsCurrentPage = currentPage + 1;
      renderTransactionsTable();
    }
  };
  container.appendChild(nextBtn);
}

function buildDailySoldItems(sourceTransactions, dateKey) {
  const sales = sourceTransactions.filter(transaction => {
    const date = getTransactionDate(transaction);
    return date && isCompletedReportTransaction(transaction) && getDateKey(date) === dateKey;
  });
  const groups = new Map();
  let totalSales = 0;
  let deliveryTotal = 0;
  for (const transaction of sales) {
    totalSales = roundMoney(totalSales + Number(transaction.total || 0));
    deliveryTotal = roundMoney(deliveryTotal + getTransactionDeliveryFee(transaction));
    const items = Array.isArray(transaction.items) ? transaction.items : [];
    const itemNetTotal = items.reduce((sum, item) => sum + getReportItemNetSales(item), 0);
    const merchandiseCents = Math.round(getTransactionMerchandiseNet(transaction) * 100);
    let cumulativeNet = 0;
    let allocatedCents = 0;
    for (const item of items) {
      const name = String(item.name || item.productName || 'Unknown Item');
      const unit = String(item.saleUnit || item.unit || 'piece');
      const key = JSON.stringify([String(item.id || item.productId || name), unit]);
      const row = groups.get(key) || { name, unit, quantity: 0, amount: 0 };
      row.quantity = Math.round((row.quantity + Number(item.qty || 0)) * 1e6) / 1e6;
      cumulativeNet += getReportItemNetSales(item);
      const nextCents = itemNetTotal > 0 ? Math.round(merchandiseCents * cumulativeNet / itemNetTotal) : 0;
      row.amount = roundMoney(row.amount + (nextCents - allocatedCents) / 100);
      allocatedCents = nextCents;
      groups.set(key, row);
    }
  }
  return { rows: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit)),
    transactionCount: sales.length, totalSales, deliveryTotal };
}

function renderDailySoldItems() {
  const date = document.getElementById('transactions-daily-date')?.value;
  const body = document.getElementById('transactions-daily-items-body');
  const summary = document.getElementById('transactions-daily-summary');
  if (!body || !summary) return;
  const result = buildDailySoldItems(transactionsList, date);
  summary.innerHTML = `<span><strong>${result.transactionCount}</strong> transactions</span>
    <span>Merchandise: <strong>${formatCurrency(result.totalSales - result.deliveryTotal)}</strong></span>
    <span>Delivery: <strong>${formatCurrency(result.deliveryTotal)}</strong></span>
    <span>Total sales: <strong>${formatCurrency(result.totalSales)}</strong></span>`;
  body.innerHTML = result.rows.length ? result.rows.map(row => `<tr>
    <td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.unit)}</td>
    <td>${row.quantity.toLocaleString('en-PH', { maximumFractionDigits: 6 })}</td>
    <td>${formatCurrency(row.amount)}</td></tr>`).join('')
    : '<tr><td colspan="4">No completed sales for this date.</td></tr>';
}

function setupTransactionReviewEvents() {
  const expanded = document.getElementById('transaction-expanded-dialog');
  const daily = document.getElementById('transactions-daily-dialog');
  document.getElementById('transaction-expand-btn')?.addEventListener('click', () => {
    const body = document.getElementById('transaction-expanded-body');
    if (!expanded || !body) return;
    body.innerHTML = document.getElementById('trx-detail-body')?.innerHTML || '';
    expanded.showModal();
  });
  document.getElementById('transactions-daily-items-btn')?.addEventListener('click', () => {
    const date = document.getElementById('transactions-daily-date');
    if (!daily || !date) return;
    date.value = getDateKey(new Date());
    renderDailySoldItems();
    daily.showModal();
  });
  document.getElementById('transactions-daily-date')?.addEventListener('change', renderDailySoldItems);
  [expanded, daily].filter(Boolean).forEach(dialog => {
    dialog.querySelector('[data-close-review]')?.addEventListener('click', () => dialog.close());
  });
}

function renderTransactionDetail(transaction) {
  const trxDetailBody = document.getElementById('trx-detail-body');
  if (!trxDetailBody) return;
  const expandButton = document.getElementById('transaction-expand-btn');
  if (expandButton) expandButton.disabled = !transaction;

  if (!transaction) {
    // Empty state
    trxDetailBody.innerHTML = `
      <div style="text-align: center; padding: 40px 20px; color: #64748b;">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="width: 64px; height: 64px; opacity: 0.3; margin-bottom: 16px;">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
        </svg>
        <p style="font-weight: 600; margin-bottom: 4px;">No Transaction Selected</p>
        <p style="font-size: 12px;">Click a transaction row to see more information</p>
      </div>
    `;
    return;
  }

  // Validate transaction data
  const safeTransaction = {
    id: transaction.id || '-',
    invoiceNo: getInvoiceNo(transaction),
    date: getTransactionDateTimeText(transaction),
    customer: transaction.customer || 'Walk-in Customer',
    method: transaction.method || 'Cash',
    itemsCount: Number(transaction.itemsCount || 0),
    subtotal: Number(transaction.subtotal || transaction.total || 0),
    discountAmount: Number(transaction.discountAmount || 0),
    deliveryFee: Number(transaction.deliveryFee || 0),
    total: transaction.total || 0
  };

  // Get transaction items and compute item-level gross, line discounts, and net totals
  const transactionItems = transaction.items || [];
  let computedGrossItemsTotal = 0;
  let computedLineDiscountsTotal = 0;

  const itemDetails = transactionItems.map(item => {
    const qty = Number(item.qty || 0);
    const unitPrice = Number(item.price || 0);
    const grossTotal = roundMoney(unitPrice * qty);

    let lineDiscount = Number(item.lineDiscountTotal || 0);
    if (!lineDiscount && item.discountType === 'percent' && Number(item.discountValue) > 0) {
      lineDiscount = roundMoney(grossTotal * (Number(item.discountValue) / 100));
    } else if (!lineDiscount && item.discountType === 'amount' && Number(item.discountValue) > 0) {
      lineDiscount = roundMoney(Number(item.discountValue) * qty);
    } else if (!lineDiscount && Number(item.discount) > 0) {
      lineDiscount = roundMoney(grossTotal * (Number(item.discount) / 100));
    }

    const netTotal = Math.max(0, roundMoney(grossTotal - lineDiscount));
    computedGrossItemsTotal = roundMoney(computedGrossItemsTotal + grossTotal);
    computedLineDiscountsTotal = roundMoney(computedLineDiscountsTotal + lineDiscount);

    return {
      name: item.name || 'Unknown Item',
      qty,
      unitPrice,
      grossTotal,
      lineDiscount,
      netTotal,
      overrideReason: item.isPriceOverridden ? String(item.overrideReason || '') : '',
      authorizedBy: item.authorizedBy || transaction.cashier || '',
      originalPrice: item.originalPrice,
    };
  });

  const cartDiscount = Number(safeTransaction.discountAmount || 0);
  const totalDiscount = roundMoney(computedLineDiscountsTotal + cartDiscount);
  const grossSubtotal = Math.max(
    computedGrossItemsTotal,
    roundMoney(Number(safeTransaction.subtotal || 0) + computedLineDiscountsTotal)
  );

  // Render detailed view
  trxDetailBody.innerHTML = `
    <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
      <span style="color: #64748b;">Transaction No.</span>
      <strong style="font-family: monospace;">${escapeHtml(safeTransaction.id)}</strong>
    </div>
    <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
      <span style="color: #64748b;">Invoice No.</span>
      <strong style="color: #64748b;">${escapeHtml(safeTransaction.invoiceNo)}</strong>
    </div>
    <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
      <span style="color: #64748b;">Date &amp; Time</span>
      <strong>${escapeHtml(safeTransaction.date)}</strong>
    </div>
    <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
      <span style="color: #64748b;">Customer</span>
      <strong>${escapeHtml(safeTransaction.customer)}</strong>
    </div>
    <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
      <span style="color: #64748b;">Payment Method</span>
      <span>${escapeHtml(safeTransaction.method)}</span>
    </div>
    ${(transaction.referenceNo || transaction.items?.[0]?.referenceNo) ? `
    <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
      <span style="color: #0284c7; font-weight: 600;">Reference #</span>
      <strong style="color: #0284c7; font-family: monospace;">${escapeHtml(transaction.referenceNo || transaction.items?.[0]?.referenceNo)}</strong>
    </div>` : ''}
    <div style="border-top: 1px dashed #cbd5e1; margin-bottom: 10px; padding-top: 10px;">
      <div style="display:flex; justify-content: space-between; margin-bottom: 6px;">
        <span style="color: #64748b;">Items</span>
        <strong>${safeTransaction.itemsCount}</strong>
      </div>
      <div class="transaction-items-list">
        ${itemDetails.map(item => `
          <div style="display: flex; justify-content: space-between; align-items: center; padding: 6px 0; border-bottom: 1px solid #f1f5f9;">
            <div style="flex: 1;">
              <div style="font-weight: 600; font-size: 13px;">${escapeHtml(item.name)}</div>
              <div style="font-size: 12px; color: #94a3b8; display: flex; align-items: center; gap: 6px; margin-top: 2px;">
                <span>Qty: ${item.qty}${item.unitPrice > 0 ? ` × ${formatCurrency(item.unitPrice)}` : ''}</span>
                ${item.lineDiscount > 0 ? `<span style="background: #fee2e2; color: #dc2626; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 600;">-${formatCurrency(item.lineDiscount)}</span>` : ''}
              </div>
              ${item.overrideReason ? `<div class="transaction-item-audit">Price override: ${formatCurrency(item.originalPrice)} → ${formatCurrency(item.unitPrice)} · ${escapeHtml(item.overrideReason)} · ${escapeHtml(item.authorizedBy)}</div>` : ''}
            </div>
            <div style="text-align: right; font-weight: 600; font-size: 13px;">
              ${item.lineDiscount > 0
                ? `<span style="text-decoration: line-through; color: #94a3b8; font-size: 11px; font-weight: 400; margin-right: 4px;">${formatCurrency(item.grossTotal)}</span>${formatCurrency(item.netTotal)}`
                : formatCurrency(item.grossTotal)}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
    <div style="border-top:1px solid #e2e8f0; margin-top:8px; padding-top:8px;">
      <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
        <span style="color:#64748b;">Subtotal</span>
        <span>${formatCurrency(grossSubtotal)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
        <span style="color:#64748b;">Discount</span>
        <span style="${totalDiscount > 0 ? 'color: #dc2626; font-weight: 600;' : ''}">-${formatCurrency(totalDiscount)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:7px;">
        <span style="color:#64748b;">Delivery Fee</span>
        <span>${formatCurrency(safeTransaction.deliveryFee)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:flex-end;">
        <span style="color:#64748b;">Total Amount</span>
        <strong style="color:#1e40af; font-size:16px;">${formatCurrency(safeTransaction.total)}</strong>
      </div>
    </div>
  `;
}

function showReceiptModal(trxNo, date, cashier, amount, customTransaction = null) {
  const trx = customTransaction || transactionIndex.get(trxNo);
  const fallbackTotal = Number(String(amount || '0').replace(/[^0-9.-]/g, '')) || 0;
  const receiptTransaction = trx || {
    id: trxNo,
    customer: 'Walk-in Customer',
    cashier: cashier || currentUser?.username || 'Admin',
    method: 'Cash',
    subtotal: fallbackTotal,
    deliveryFee: 0,
    total: fallbackTotal,
    payment: fallbackTotal,
    change: 0,
    items: [],
  };
  const receiptHtml = buildSalesReceiptHtml(receiptTransaction, {
    receiptNo: trxNo,
    date,
    cashier,
    totalLabel: customTransaction ? 'FILTERED TOTAL' : 'GRAND TOTAL',
  });
  const receiptContent = document.getElementById('receipt-content') || document.getElementById('checkout-receipt-content');
  if (receiptContent) {
    receiptContent.innerHTML = sanitizeReceiptHtml(receiptHtml);
  }
  const modal = document.getElementById('receipt-modal') || document.getElementById('checkout-modal');
  if (modal) {
    modal.classList.remove('hidden');
  }
  const closeBtn = document.getElementById('receipt-modal-close');
  const cancelBtn = document.getElementById('receipt-modal-cancel');
  if (closeBtn) closeBtn.onclick = () => modal.classList.add('hidden');
  if (cancelBtn) cancelBtn.onclick = () => modal.classList.add('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
  const tSearch = document.getElementById('transactions-search');
  setupTransactionReviewEvents();
  const tMethod = document.getElementById('transactions-method-filter');
  const tStartDate = document.getElementById('trans-start-date');
  const tEndDate = document.getElementById('trans-end-date');
  const tRefresh = document.getElementById('transactions-refresh-btn');
  const tExport = document.getElementById('transactions-export-btn');

  if (tSearch) {
    tSearch.addEventListener('input', () => {
      transactionsCurrentPage = 1;
      renderTransactionsTable();
    });
  }
  if (tMethod) {
    tMethod.addEventListener('change', () => {
      transactionsCurrentPage = 1;
      renderTransactionsTable();
    });
  }
  if (tStartDate) {
    tStartDate.addEventListener('change', () => {
      transactionsCurrentPage = 1;
      renderTransactionsTable();
    });
  }
  if (tEndDate) {
    tEndDate.addEventListener('change', () => {
      transactionsCurrentPage = 1;
      renderTransactionsTable();
    });
  }
  if (tRefresh) {
    tRefresh.addEventListener('click', async () => {
      transactionsCurrentPage = 1;
      if (tSearch) tSearch.value = '';
      if (tStartDate) tStartDate.value = '';
      if (tEndDate) tEndDate.value = '';
      if (tMethod) {
        tMethod.value = '';
        const selectedDiv = tMethod.closest('.products-select-wrap')?.querySelector('.custom-dropdown-text');
        if (selectedDiv) selectedDiv.textContent = 'All Payment Methods';
      }
      if (dbReady) await loadTransactionsFromDB();
      if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();
      refreshReportsView();
      renderTransactionsTable();
    });
  }
  if (tExport) {
    tExport.addEventListener('click', exportTransactionsExcel);
  }
});

window.renderTransactionsPaymentDonut = function (customTransactions = null) {
  const chartContainer = document.getElementById('trx-payment-chart-container');
  const legendContainer = document.getElementById('trx-payment-legend');
  if (!chartContainer || !legendContainer) return;

  const sourceTransactions = customTransactions || (typeof getFilteredTransactionsFromControls === 'function' ? getFilteredTransactionsFromControls() : transactionsList);
  const colors = ['#22c55e', '#3b82f6', '#f59e0b', '#8b5cf6', '#ef4444', '#14b8a6', '#64748b'];
  const methodTotals = new Map();
  sourceTransactions.forEach(transaction => {
    if (typeof isCompletedReportTransaction === 'function' && !isCompletedReportTransaction(transaction)) return;
    const method = transaction.method || 'Cash';
    methodTotals.set(method, roundMoney((methodTotals.get(method) || 0) + Number(transaction.total || 0)));
  });

  const data = [...methodTotals.entries()]
    .filter(([, value]) => value > 0)
    .map(([label, value], index) => ({
      label,
      value,
      color: colors[index % colors.length],
    }));
  const total = data.reduce((sum, item) => sum + item.value, 0);

  if (total === 0) {
    chartContainer.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#94a3b8;">No data</div>';
    legendContainer.innerHTML = '';
    return;
  }

  // SVG dimensions scaled to fit without clipping
  const svgWidth = 140;
  const svgHeight = 140;
  const center = 70;
  const radius = 42;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;
  let slicesHtml = '';

  data.forEach((item) => {
    const slicePercent = item.value / total;
    const dashSize = slicePercent * circumference;
    const dashOffset = cumulativeOffset;

    slicesHtml += `
      <circle cx="${center}" cy="${center}" r="${radius}" 
              class="donut-slice" 
              stroke="${item.color}" 
              stroke-dasharray="${dashSize} ${circumference}" 
              stroke-dashoffset="${-dashOffset}" 
              transform="rotate(-90 ${center} ${center})" />
    `;
    cumulativeOffset += dashSize;
  });

  chartContainer.innerHTML = `
    <svg viewBox="0 0 ${svgWidth} ${svgHeight}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" style="max-height: 130px; display: block; margin: 0 auto;">
      ${slicesHtml}
      <circle cx="${center}" cy="${center}" r="32" class="donut-center-bg" />
      <text x="${center}" y="66" class="donut-center-title" style="font-size: 8.5px;">TOTAL</text>
      <text x="${center}" y="80" class="donut-center-value" style="font-size: 11.5px;">${formatCurrency(total, { maximumFractionDigits: 0 })}</text>
    </svg>
  `;

  let legendHtml = '';
  data.forEach((item) => {
    const pct = ((item.value / total) * 100).toFixed(1);
    legendHtml += `
      <div style="display:flex; align-items:center; margin-bottom: 6px; font-size: 11px;">
        <div style="width:8px; height:8px; border-radius:50%; background-color:${item.color}; margin-right:6px; flex-shrink:0;"></div>
        <div style="flex:1; overflow:hidden;">
          <div style="color:#0f172a; font-weight:600; white-space:nowrap; text-overflow:ellipsis; overflow:hidden;">${escapeHtml(item.label)}</div>
          <div style="color:#64748b; font-size:10px; white-space:nowrap;">${formatCurrency(item.value, { maximumFractionDigits: 0 })} (${pct}%)</div>
        </div>
      </div>
    `;
  });
  legendContainer.innerHTML = legendHtml;
};

function getReceiptBranding() {
  const businessSettings = {
    ...DEFAULT_BUSINESS_SETTINGS,
    ...(readLocalSetting('businessInfo', {}) || {}),
  };
  const receiptSettings = {
    header: '',
    footer: 'No returns without receipt.\nGoods sold are not refundable.',
    ...(readLocalSetting('receiptSettings', {}) || {}),
  };
  const displayName = String(
    businessSettings.systemName
      || businessSettings.storeName
      || DEFAULT_SYSTEM_NAME,
  ).trim() || DEFAULT_SYSTEM_NAME;
  const constructionMatch = displayName.match(/^(.*?)(?:\s+)(Construction\s+Suppl(?:y|ies))$/i);
  const primaryName = constructionMatch?.[1]?.trim() || displayName;
  const subtitle = constructionMatch?.[2]?.trim()
    || (
      businessSettings.storeName
      && normalizeLookup(businessSettings.storeName) !== normalizeLookup(displayName)
        ? businessSettings.storeName
        : DEFAULT_SYSTEM_SUBTITLE
    );

  return {
    primaryName,
    subtitle,
    address: String(businessSettings.storeAddress || '').trim(),
    phone: String(businessSettings.storePhone || '').trim(),
    tin: String(businessSettings.storeTin || '').trim(),
    email: String(businessSettings.storeEmail || '').trim(),
    social: String(businessSettings.storeSocial || '').trim(),
    logoUrl: currentSystemLogoUrl || businessSettings.logoDataUrl || brandLogoUrl,
    headerMessage: String(receiptSettings.header || '').trim(),
    footerMessage: String(receiptSettings.footer || '').trim(),
  };
}

function buildSalesReceiptHtml(transaction = {}, options = {}) {
  const branding = getReceiptBranding();
  const logoUrl = options.logoUrl || options.logoDataUrl || branding.logoUrl || '';
  const logoHtml = logoUrl
    ? `<img class="sales-receipt__logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(branding.primaryName || 'Logo')}">`
    : `<img class="sales-receipt__logo" src="" alt="${escapeHtml(branding.primaryName || 'Logo')}" style="display: none;">`;

  const receiptNo = options.receiptNo
    || transaction.transactionNo
    || transaction.id
    || transaction.receiptNo
    || '-';

  const rawDateText = options.date
    || options.receiptDate
    || (transaction ? getTransactionDateTimeText(transaction) : '');
  const receiptDate = (!rawDateText || rawDateText === '-')
    ? new Date().toLocaleString()
    : rawDateText;

  const recordedAt = transaction.recordedAt || transaction.items?.[0]?.recordedAt || '';
  const recordedDateText = recordedAt ? new Date(recordedAt).toLocaleString() : '';
  const paymentReceivedAt = transaction.paymentReceivedAt || transaction.items?.[0]?.paymentReceivedAt || '';
  const paymentDateText = paymentReceivedAt ? new Date(paymentReceivedAt).toLocaleString() : '';
  const paymentMethod = options.paymentMethod
    || options.method
    || transaction.paymentMethod
    || transaction.method
    || 'Cash';

  const referenceNo = String(
    options.referenceNo
    || transaction.referenceNo
    || transaction.items?.[0]?.referenceNo
    || ''
  ).trim();
  const isOnlinePayment = ['gcash', 'bank transfer'].includes(String(paymentMethod || '').toLowerCase().trim());

  const customer = options.customer
    || transaction.customer
    || transaction.customerName
    || 'Walk-in Customer';

  const cashier = options.cashier
    || transaction.cashier
    || transaction.cashierName
    || (currentUser?.username || currentUser?.fullname || 'Cashier');

  const totalLabel = options.totalLabel || 'GRAND TOTAL';
  const dueDate = options.dueDate || transaction.dueDate || null;
  const formattedDueDate = dueDate
    ? (() => {
        const d = dueDate instanceof Date ? dueDate : (parseAppDate(dueDate) || new Date(dueDate));
        return (d instanceof Date && !Number.isNaN(d.getTime())) ? formatShortDate(d) : String(dueDate);
      })()
    : '';

  const items = Array.isArray(transaction.items) ? transaction.items : [];
  let itemSubtotal = 0;
  let totalLineDiscounts = 0;

  const itemRows = items.length > 0
    ? items.map((item) => {
      const quantity = formatQuantityValue(Number(item.qty || 0));
      const unit = getProductUnitLabel(item.saleUnit || item.unit || 'piece');
      const code = normalizeProductCode(item.code || item.productCode || item.barcode || '');
      const grossAmount = roundMoney(Number(item.price || 0) * Number(item.qty || 0));

      let lineDiscount = Number(item.lineDiscountTotal || 0);
      if (!lineDiscount && item.discountType === 'percent' && Number(item.discountValue) > 0) {
        lineDiscount = roundMoney(grossAmount * (Number(item.discountValue) / 100));
      } else if (!lineDiscount && item.discountType === 'amount' && Number(item.discountValue) > 0) {
        lineDiscount = roundMoney(Number(item.discountValue) * Number(item.qty || 0));
      } else if (!lineDiscount && Number(item.discount) > 0) {
        lineDiscount = roundMoney(grossAmount * (Number(item.discount) / 100));
      }

      itemSubtotal = roundMoney(itemSubtotal + grossAmount);
      totalLineDiscounts = roundMoney(totalLineDiscounts + lineDiscount);
      const netAmount = Math.max(0, roundMoney(grossAmount - lineDiscount));

      return `
        <tr>
          <td class="sales-receipt__qty">
            <strong class="sales-receipt__qty-value">${escapeHtml(quantity)}</strong>
            <span class="sales-receipt__unit-label">${escapeHtml(unit)}</span>
          </td>
          <td class="sales-receipt__description">
            <strong>${escapeHtml(item.name || 'Item')}</strong>
            ${code ? `<span class="sales-receipt__item-code">Code: ${escapeHtml(code)}</span>` : ''}
            ${lineDiscount > 0 ? `<div style="color: #dc2626; font-size: 11px; margin-top: 2px;">Line Disc: -${escapeHtml(formatCurrency(lineDiscount))}</div>` : ''}
          </td>
          <td class="sales-receipt__money">${escapeHtml(formatCurrency(item.price || 0))}</td>
          <td class="sales-receipt__money">${escapeHtml(formatCurrency(lineDiscount > 0 ? netAmount : grossAmount))}</td>
        </tr>`;
    }).join('')
    : `
      <tr>
        <td class="sales-receipt__description" colspan="4">Item details are not available for this record.</td>
      </tr>`;
  const rawSubtotal = Number(transaction.subtotal);
  const subtotal = Math.max(
    itemSubtotal,
    Number.isFinite(rawSubtotal) ? roundMoney(rawSubtotal + totalLineDiscounts) : itemSubtotal
  );
  const discountPercent = Math.min(100, Math.max(0, Number(transaction.discountPercent || 0)));
  const rawDiscountAmount = Number(transaction.discountAmount);
  const cartDiscountAmount = Number.isFinite(rawDiscountAmount)
    ? roundMoney(Math.max(0, rawDiscountAmount))
    : roundMoney(Number(transaction.subtotal || 0) * discountPercent / 100);
  const discountAmount = roundMoney(totalLineDiscounts + cartDiscountAmount);
  const deliveryFee = roundMoney(Math.max(0, Number(transaction.deliveryFee || 0)));
  const calculatedTotal = roundMoney(Math.max(0, subtotal - discountAmount) + deliveryFee);
  const rawTotal = Number(transaction.total);
  const total = Number.isFinite(rawTotal) ? roundMoney(rawTotal) : calculatedTotal;
  const rawPayment = Number(transaction.payment);
  const payment = Number.isFinite(rawPayment) ? roundMoney(Math.max(0, rawPayment)) : total;
  const rawChange = Number(transaction.change);
  const change = Number.isFinite(rawChange)
    ? roundMoney(Math.max(0, rawChange))
    : roundMoney(Math.max(0, payment - total));
  const balanceDue = roundMoney(Math.max(0, total - payment));
  const contactRows = [
    branding.email
      ? `<p><span class="sales-receipt__contact-label">Email</span><br>${escapeHtml(branding.email)}</p>`
      : '',
    branding.social
      ? `<p><span class="sales-receipt__contact-label">Facebook</span><br>${escapeHtml(branding.social)}</p>`
      : '',
  ].filter(Boolean).join('');
  const businessDetailRows = [
    branding.address ? `<p>${escapeHtml(branding.address)}</p>` : '',
    branding.phone ? `<p>${escapeHtml(branding.phone)}</p>` : '',
    branding.tin ? `<p>TIN: ${escapeHtml(branding.tin)}</p>` : '',
  ].filter(Boolean).join('');
  const discountLabel = 'DISCOUNT';

  return `
    <article class="sales-receipt" data-receipt-version="2">
      <header class="sales-receipt__header">
        <div class="sales-receipt__logo-wrap">${logoHtml}</div>
        <div class="sales-receipt__identity">
          <h1 class="sales-receipt__business-name">${escapeHtml(branding.primaryName)}</h1>
          <p class="sales-receipt__business-subtitle">${escapeHtml(branding.subtitle)}</p>
          <div class="sales-receipt__business-details">${businessDetailRows}</div>
        </div>
        <div class="sales-receipt__contact">${contactRows}</div>
      </header>

      <section class="sales-receipt__meta">
        <p class="sales-receipt__receipt-number">
          <span class="sales-receipt__receipt-number-label">Receipt No.</span>
          ${escapeHtml(receiptNo)}
        </p>
        <div class="sales-receipt__meta-grid">
          <div class="sales-receipt__meta-item">
            <span class="sales-receipt__meta-label">Sale Date:</span>
            <span class="sales-receipt__meta-value">${escapeHtml(receiptDate)}</span>
          </div>
          ${recordedDateText ? `<div class="sales-receipt__meta-item"><span class="sales-receipt__meta-label">Recorded On:</span><span class="sales-receipt__meta-value">${escapeHtml(recordedDateText)}</span></div>` : ''}
          ${paymentDateText ? `<div class="sales-receipt__meta-item"><span class="sales-receipt__meta-label">Initial Payment Received:</span><span class="sales-receipt__meta-value">${escapeHtml(paymentDateText)}</span></div>` : ''}
          <div class="sales-receipt__meta-item">
            <span class="sales-receipt__meta-label">Method:</span>
            <span class="sales-receipt__meta-value">
              ${escapeHtml(paymentMethod)}
              ${(isOnlinePayment || referenceNo) ? `
              <div style="margin-top: 2px; font-size: 11.5px; line-height: 1.3;">
                <span style="color: #64748b; font-weight: 700;">Ref #:</span>
                <strong style="color: #0284c7; font-family: monospace; letter-spacing: 0.5px;">${referenceNo ? escapeHtml(referenceNo) : '<span style="color: #94a3b8; font-weight: 400; font-style: italic;">N/A</span>'}</strong>
              </div>` : ''}
            </span>
          </div>
          <div class="sales-receipt__meta-item">
            <span class="sales-receipt__meta-label">Customer:</span>
            <span class="sales-receipt__meta-value">${escapeHtml(customer)}</span>
          </div>
          <div class="sales-receipt__meta-item">
            <span class="sales-receipt__meta-label">Cashier:</span>
            <span class="sales-receipt__meta-value">${escapeHtml(cashier)}</span>
          </div>
        </div>
      </section>

      ${branding.headerMessage
        ? `<p class="sales-receipt__message">${escapeHtml(branding.headerMessage)}</p>`
        : ''}

      <table class="sales-receipt__items">
        <thead>
          <tr>
            <th class="sales-receipt__qty" scope="col">Qty / Unit</th>
            <th class="sales-receipt__description" scope="col">Description</th>
            <th class="sales-receipt__money" scope="col">Unit Price</th>
            <th class="sales-receipt__money" scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>

      <section class="sales-receipt__totals">
        <div class="sales-receipt__total-row"><span>SUBTOTAL</span><strong>${escapeHtml(formatCurrency(subtotal))}</strong></div>
        <div class="sales-receipt__total-row"><span>${escapeHtml(discountLabel)}</span><strong>-${escapeHtml(formatCurrency(discountAmount))}</strong></div>
        <div class="sales-receipt__total-row"><span>DELIVERY FEE</span><strong>${escapeHtml(formatCurrency(deliveryFee))}</strong></div>
        <div class="sales-receipt__total-row sales-receipt__total-row--grand"><span>${escapeHtml(totalLabel)}</span><strong>${escapeHtml(formatCurrency(total))}</strong></div>
        <div class="sales-receipt__total-row"><span>PAYMENT (${escapeHtml(paymentMethod)}${referenceNo ? ` • Ref #${escapeHtml(referenceNo)}` : ''})</span><strong>${escapeHtml(formatCurrency(payment))}</strong></div>
        ${balanceDue > 0
          ? `<div class="sales-receipt__total-row"><span>BALANCE DUE</span><strong>${escapeHtml(formatCurrency(balanceDue))}</strong></div>`
          : `<div class="sales-receipt__total-row"><span>CHANGE</span><strong>${escapeHtml(formatCurrency(change))}</strong></div>`}
        ${balanceDue > 0 && dueDate
          ? `<div class="sales-receipt__total-row"><span>DUE DATE</span><strong>${escapeHtml(formattedDueDate)}</strong></div>`
          : ''}
      </section>

      ${branding.footerMessage
        ? `<footer class="sales-receipt__footer">${escapeHtml(branding.footerMessage)}</footer>`
        : ''}

      <section class="sales-receipt__signatures">
        <div class="sales-receipt__signature">
          <div class="sales-receipt__signature-line">${escapeHtml(cashier)}</div>
          <span class="sales-receipt__signature-label">Cashier Signature / Printed Name</span>
        </div>
        <div class="sales-receipt__signature">
          <div class="sales-receipt__signature-line">${escapeHtml(customer)}</div>
          <span class="sales-receipt__signature-label">Customer Signature / Printed Name</span>
        </div>
      </section>
    </article>`;
}

function sanitizeReceiptHtml(receiptHtml) {
  const template = document.createElement('template');
  template.innerHTML = String(receiptHtml || '');
  const generatedReceipt = template.content.querySelector('.sales-receipt[data-receipt-version="2"]');
  if (!generatedReceipt) {
    const text = template.content.textContent || '';
    return `<pre class="receipt-legacy">${escapeHtml(text)}</pre>`;
  }

  const cleanReceipt = generatedReceipt.cloneNode(true);
  const allowedTags = new Set([
    'ARTICLE', 'HEADER', 'SECTION', 'FOOTER', 'DIV', 'H1', 'P', 'SPAN',
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'STRONG', 'SMALL', 'IMG', 'BR',
  ]);
  [...cleanReceipt.querySelectorAll('*')].forEach((element) => {
    if (!allowedTags.has(element.tagName)) {
      element.replaceWith(document.createTextNode(element.textContent || ''));
      return;
    }

    [...element.attributes].forEach((attribute) => {
      const attributeName = attribute.name.toLowerCase();
      const keepAttribute = (
        attributeName === 'class'
        || attributeName === 'scope'
        || attributeName === 'colspan'
        || (element.tagName === 'ARTICLE' && attributeName === 'data-receipt-version')
        || (element.tagName === 'IMG' && ['src', 'alt'].includes(attributeName))
      );
      if (!keepAttribute) element.removeAttribute(attribute.name);
    });

    if (element.tagName === 'IMG') {
      const imageSource = String(element.getAttribute('src') || '');
      if (!/^(?:data:image\/|blob:|file:|hardware-pos:|https?:\/\/|[./])/i.test(imageSource)) {
        element.removeAttribute('src');
      }
    }
  });
  return cleanReceipt.outerHTML;
}

async function saveSettingToStores(key, value) {
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected. Sign in again before saving settings.');
  }
  await db.saveSetting(key, value);
  if (key === 'businessInfo') {
    applyBusinessSettings(value);
  }
  if (key === 'receiptSettings') {
    applyReceiptSettings(value);
  }
  if (key === 'generalSettings') {
    applyGeneralSettings(value);
  }
  if (key === 'expenseCategories') {
    applyExpenseCategories(value);
  }
}

async function saveSystemLogoToDatabase(logoDataUrl = '') {
  const safeLogoDataUrl = logoDataUrl === ''
    ? ''
    : (isValidSystemLogoDataUrl(logoDataUrl) ? logoDataUrl : null);
  if (safeLogoDataUrl === null) {
    throw new Error('Choose a valid PNG, JPG, or WebP logo.');
  }
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected. Sign in again before saving the logo.');
  }

  const existing = await db.getSetting('businessInfo');
  const existingValue = existing?.value
    && typeof existing.value === 'object'
    && !Array.isArray(existing.value)
    ? existing.value
    : (readLocalSetting('businessInfo', {}) || {});
  const nextBusinessSettings = {
    ...DEFAULT_BUSINESS_SETTINGS,
    ...existingValue,
    logoDataUrl: safeLogoDataUrl,
  };

  await db.saveSetting('businessInfo', nextBusinessSettings);
  writeLocalSetting('businessInfo', nextBusinessSettings);
  applySystemLogo(safeLogoDataUrl);
  return nextBusinessSettings;
}

function getBusinessSettingsFromForm() {
  return {
    systemName: document.getElementById('setting-system-name')?.value?.trim() || DEFAULT_SYSTEM_NAME,
    systemTagline: document.getElementById('setting-system-tagline')?.value || DEFAULT_BUSINESS_SETTINGS.systemTagline,
    logoDataUrl: isValidSystemLogoDataUrl(document.getElementById('setting-system-logo-data')?.value)
      ? document.getElementById('setting-system-logo-data').value
      : '',
    storeName: document.getElementById('setting-store-name')?.value?.trim() || DEFAULT_BUSINESS_SETTINGS.storeName,
    storeAddress: document.getElementById('setting-store-address')?.value?.trim() || DEFAULT_BUSINESS_SETTINGS.storeAddress,
    storePhone: document.getElementById('setting-store-phone')?.value?.trim() || DEFAULT_BUSINESS_SETTINGS.storePhone,
    storeTin: document.getElementById('setting-store-tin')?.value?.trim() || DEFAULT_BUSINESS_SETTINGS.storeTin,
    storeEmail: document.getElementById('setting-store-email')?.value?.trim() || DEFAULT_BUSINESS_SETTINGS.storeEmail,
    storeSocial: document.getElementById('setting-store-social')?.value?.trim() || DEFAULT_BUSINESS_SETTINGS.storeSocial,
  };
}

function getReceiptSettingsFromForm() {
  return {
    header: document.getElementById('setting-receipt-header')?.value || '',
    footer: document.getElementById('setting-receipt-footer')?.value || '',
  };
}

function getGeneralSettingsFromForm() {
  const currencySymbol = getCurrencySymbol();
  const lowStockThreshold = parseInt(document.getElementById('global-low-stock-threshold')?.value, 10) || 10;
  const itemsPerPage = parseInt(document.getElementById('setting-items-per-page')?.value, 10) || 10;
  return { currencySymbol, lowStockThreshold, itemsPerPage };
}

function captureStorageSnapshot(storage, { excludeAuth = false } = {}) {
  const snapshot = {};
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key || (excludeAuth && key === 'posAuthSessionV1')) continue;
    const value = storage.getItem(key);
    if (value !== null) snapshot[key] = value;
  }
  return snapshot;
}

function replaceStorageSnapshot(storage, snapshot, { excludeAuth = false } = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('The restored browser data is invalid.');
  }
  const entries = Object.entries(snapshot);
  if (entries.some(([key, value]) =>
    typeof key !== 'string'
    || typeof value !== 'string'
    || (excludeAuth && key === 'posAuthSessionV1'))) {
    throw new Error('The restored browser data contains an invalid entry.');
  }
  storage.clear();
  entries.forEach(([key, value]) => storage.setItem(key, value));
}

function getLocalStorageBackupSnapshot() {
  return captureStorageSnapshot(localStorage, { excludeAuth: true });
}

function applyLocalStorageBackupSnapshot(snapshot) {
  const previousSnapshot = captureStorageSnapshot(localStorage, { excludeAuth: true });
  try {
    replaceStorageSnapshot(localStorage, snapshot, { excludeAuth: true });
    return true;
  } catch (error) {
    try {
      replaceStorageSnapshot(localStorage, previousSnapshot, { excludeAuth: true });
    } catch (rollbackError) {
      console.error('[app] Browser data rollback failed:', rollbackError);
    }
    throw error;
  }
}

async function applyPendingRendererRecoveryIfNeeded() {
  if (!window.electronAPI?.getPendingRendererRecovery) return false;
  const pending = await window.electronAPI.getPendingRendererRecovery();
  if (!pending?.pending) return false;
  if (pending.error || !pending.data) {
    throw new Error(pending.error || 'Pending browser-data recovery could not be read.');
  }
  try {
    replaceStorageSnapshot(localStorage, pending.data.localStorage || {}, { excludeAuth: true });
    replaceStorageSnapshot(sessionStorage, pending.data.sessionStorage || {}, { excludeAuth: true });
    const ack = await window.electronAPI.rendererRecoveryApplied?.({ success: true });
    if (ack && ack.success === false) {
      throw new Error(ack.error || 'Browser-data recovery could not be finalized.');
    }
    return true;
  } catch (error) {
    await window.electronAPI.rendererRecoveryApplied?.({
      success: false,
      error: error.message || String(error),
    });
    throw error;
  }
}

function setDataActionBusy(button, busy, busyLabel) {
  if (!button) return;
  if (!button.dataset.defaultHtml) button.dataset.defaultHtml = button.innerHTML;
  button.disabled = busy;
  button.innerHTML = busy ? busyLabel : button.dataset.defaultHtml;
}

function formatBackupDateTime(value, fallback = 'Never') {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toLocaleString();
}

function setDataOperationOverlay(operationName = '') {
  const active = Boolean(operationName);
  const wasActive = backupDataOperationInProgress;
  backupDataOperationInProgress = active;

  let overlay = document.getElementById('data-operation-overlay');
  if (active && !overlay) {
    overlay = document.createElement('div');
    overlay.id = 'data-operation-overlay';
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483000',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'background:rgba(15,23,42,.58)',
      'backdrop-filter:blur(2px)',
      'color:#fff',
      'font:600 15px/1.4 Arial,sans-serif',
    ].join(';');
    document.body.appendChild(overlay);
  }
  if (active && overlay) {
    overlay.innerHTML = `
      <div style="background:#0f172a;border:1px solid rgba(255,255,255,.18);border-radius:12px;padding:18px 24px;box-shadow:0 18px 45px rgba(0,0,0,.35);text-align:center;">
        Securing application data…<br>
        <small style="display:block;margin-top:6px;color:#cbd5e1;font-weight:400;">Please keep the app open until this operation finishes.</small>
      </div>
    `;
  } else if (overlay) {
    overlay.remove();
  }

  if (wasActive && !active && businessDataDirtyKeys.size > 0) {
    flushBusinessDataWrites().catch((err) => {
      console.error('[app] Deferred business data could not be saved after backup:', err);
      showNotice(err.message || 'A pending business change could not be saved after backup.', 'error');
    });
  }
}

function renderBackupPreferences(preferences = {}, { remind = false } = {}) {
  const directoryInput = document.getElementById('settings-backup-directory');
  const locationWarning = document.getElementById('settings-backup-location-warning');
  const enabledInput = document.getElementById('settings-auto-backup-enabled');
  const frequencySelect = document.getElementById('settings-auto-backup-frequency');
  const retentionSelect = document.getElementById('settings-backup-retention-count');
  const statusLabel = document.getElementById('settings-backup-status-label');
  const nextRun = document.getElementById('settings-backup-next-run');
  const lastSuccess = document.getElementById('settings-backup-last-success');
  const lastPath = document.getElementById('settings-backup-last-path');
  const lastError = document.getElementById('settings-backup-last-error');
  setDataOperationOverlay(preferences.operationInProgress || '');

  if (directoryInput) {
    directoryInput.value = preferences.destinationPath || '';
    directoryInput.title = preferences.destinationPath || '';
  }
  if (enabledInput) enabledInput.checked = preferences.enabled === true;
  if (frequencySelect) frequencySelect.value = preferences.frequency || 'daily';
  if (retentionSelect) retentionSelect.value = String(preferences.retentionCount || 7);

  let status = 'Automatic backups off';
  if (preferences.operationInProgress) {
    status = 'Backup in progress';
  } else if (preferences.enabled && !preferences.destinationPath) {
    status = 'Choose a backup location';
  } else if (preferences.enabled && !preferences.destinationAvailable) {
    status = 'Backup location unavailable';
  } else if (preferences.enabled && preferences.due) {
    status = 'Backup due now';
  } else if (preferences.enabled) {
    status = 'Automatic protection active';
  }
  if (statusLabel) statusLabel.textContent = status;

  if (nextRun) {
    nextRun.textContent = preferences.enabled
      ? (preferences.due ? 'Due now' : formatBackupDateTime(preferences.nextDueAt, 'Pending'))
      : 'Disabled';
  }
  if (lastSuccess) lastSuccess.textContent = formatBackupDateTime(preferences.lastSuccessAt);
  if (lastPath) {
    lastPath.textContent = preferences.lastBackupPath || '—';
    lastPath.title = preferences.lastBackupPath || '';
  }
  if (lastError) {
    lastError.textContent = preferences.lastError || '';
    lastError.hidden = !preferences.lastError;
  }

  if (locationWarning) {
    if (preferences.destinationPath && !preferences.destinationAvailable) {
      locationWarning.textContent = 'The selected backup folder is unavailable. Reconnect the drive or choose another folder.';
    } else if (preferences.destinationOnSameDrive) {
      locationWarning.textContent = 'For protection from drive failure, use a USB drive or a OneDrive/Google Drive-synced folder on another drive.';
    } else if (preferences.destinationPath) {
      locationWarning.textContent = 'Location is ready. A cloud-synced or external drive gives the strongest protection.';
    } else {
      locationWarning.textContent = 'Choose an external drive or cloud-synced folder before turning on automatic backups.';
    }
  }

  if (remind && preferences.enabled && (preferences.due || preferences.lastError)) {
    const reminderKey = `${preferences.due}:${preferences.lastError || ''}:${preferences.lastSuccessAt || ''}`;
    if (reminderKey !== backupReminderKey) {
      backupReminderKey = reminderKey;
      showNotice(
        preferences.lastError
          ? `Backup needs attention: ${preferences.lastError}`
          : 'Your automatic data backup is due. Keep the backup drive or cloud folder available.',
        preferences.lastError ? 'error' : 'info',
      );
    }
  }
}

async function refreshBackupPreferences(options = {}) {
  if (!window.electronAPI?.getBackupPreferences) return null;
  if (!db.isAuthenticated() || String(db.getAuthUser()?.role || '').toLowerCase() !== 'admin') {
    return null;
  }
  try {
    const preferences = await window.electronAPI.getBackupPreferences(db.getAuthToken());
    renderBackupPreferences(preferences, options);
    return preferences;
  } catch (err) {
    console.error('[app] Backup preferences could not be loaded:', err);
    return null;
  }
}

function registerBackupRendererBridge() {
  if (backupBridgeRegistered || !window.electronAPI) return;
  backupBridgeRegistered = true;
  window.electronAPI.onBackupSnapshotRequested?.(async () => {
    await prepareForDataOperation('Automatic backup');
    return getLocalStorageBackupSnapshot();
  });
  window.electronAPI.onBackupPreferencesChanged?.(() => {
    // This event is intentionally non-sensitive and is also the completion
    // signal for scheduled backups, including while logged out or as Cashier.
    setDataOperationOverlay('');
    refreshBackupPreferences({ remind: true });
  });
  window.electronAPI.onPrepareAppClose?.(async () => {
    try {
      await prepareForDataOperation('Finishing data saves');
    } catch (err) {
      setDataOperationOverlay('');
      showNotice(
        err.message || 'The app cannot close until pending data is safely saved.',
        'error',
      );
      throw err;
    }
  });
}

function refreshMoneyAndThresholdViews() {
  // Reset all current pages to 1 when items per page changes
  productsCurrentPage = 1;
  inventoryCurrentPage = 1;
  transactionsCurrentPage = 1;
  
  usersCurrentPage = 1;
  dashboardLowStockCurrentPage = 1;
  dashboardTransactionsCurrentPage = 1;
  
  renderPosProducts(document.getElementById('pos-search')?.value || '');
  renderCart();
  updateTotals();
  renderProductsList();
  updateInventoryStats();
  renderInventoryTable();
  refreshReportsView();
  renderUsersTable();
  if (typeof renderTransactionsTable === 'function') renderTransactionsTable();
  if (typeof renderTransactionsPaymentDonut === 'function') renderTransactionsPaymentDonut();
  if (typeof updateTransactionsSummary === 'function') updateTransactionsSummary();
  if (typeof updateDashboardStats === 'function') updateDashboardStats();
}

function requestDeleteAllDataConfirmation() {
  const requiredText = 'DELETE ALL DATA';
  const modal = document.getElementById('delete-data-confirm-modal');
  const form = document.getElementById('delete-data-confirm-form');
  const input = document.getElementById('delete-data-confirm-input');
  const submitBtn = document.getElementById('delete-data-confirm-submit');
  const cancelBtn = document.getElementById('delete-data-confirm-cancel');
  const closeBtn = document.getElementById('delete-data-confirm-close');
  if (!modal || !form || !input || !submitBtn || !cancelBtn || !closeBtn) {
    return Promise.reject(new Error('The delete confirmation dialog could not be opened.'));
  }

  return new Promise((resolve) => {
    let settled = false;
    const updateSubmitState = () => {
      submitBtn.disabled = input.value !== requiredText;
    };
    const cleanup = () => {
      input.removeEventListener('input', updateSubmitState);
      form.removeEventListener('submit', handleSubmit);
      cancelBtn.removeEventListener('click', handleCancel);
      closeBtn.removeEventListener('click', handleCancel);
      modal.removeEventListener('click', handleBackdropClick);
      document.removeEventListener('keydown', handleKeydown);
    };
    const finish = (confirmation = '') => {
      if (settled) return;
      settled = true;
      cleanup();
      modal.classList.add('hidden');
      modal.setAttribute('aria-hidden', 'true');
      input.value = '';
      submitBtn.disabled = true;
      resolve(confirmation);
    };
    function handleSubmit(event) {
      event.preventDefault();
      if (input.value !== requiredText) {
        updateSubmitState();
        input.focus();
        return;
      }
      finish(requiredText);
    }
    function handleCancel() {
      finish('');
    }
    function handleBackdropClick(event) {
      if (event.target === modal) finish('');
    }
    function handleKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish('');
      }
    }

    input.value = '';
    updateSubmitState();
    input.addEventListener('input', updateSubmitState);
    form.addEventListener('submit', handleSubmit);
    cancelBtn.addEventListener('click', handleCancel);
    closeBtn.addEventListener('click', handleCancel);
    modal.addEventListener('click', handleBackdropClick);
    document.addEventListener('keydown', handleKeydown);
    modal.setAttribute('aria-hidden', 'false');
    modal.classList.remove('hidden');
    setTimeout(() => input.focus(), 0);
  });
}

function setupSettingsEvents() {
  const businessSaveBtn = document.getElementById('settings-business-save-btn');
  const systemLogoFileInput = document.getElementById('setting-system-logo-file');
  const systemLogoChooseBtn = document.getElementById('setting-system-logo-choose-btn');
  const systemLogoRemoveBtn = document.getElementById('setting-system-logo-remove-btn');
  const receiptSaveBtn = document.getElementById('settings-receipt-save-btn');
  const generalSaveBtn = document.getElementById('settings-general-save-btn');
  const backupBtn = document.getElementById('settings-backup-btn');
  const restoreBtn = document.getElementById('settings-restore-btn');
  const dataBackupBtn = document.getElementById('settings-data-backup-btn');
  const dataRestoreBtn = document.getElementById('settings-data-restore-btn');
  const deleteAllDataBtn = document.getElementById('settings-delete-all-data-btn');
  const backupDirectoryBtn = document.getElementById('settings-backup-directory-btn');
  const autoBackupEnabled = document.getElementById('settings-auto-backup-enabled');
  const autoBackupFrequency = document.getElementById('settings-auto-backup-frequency');
  const backupRetentionCount = document.getElementById('settings-backup-retention-count');
  const autoBackupNowBtn = document.getElementById('settings-auto-backup-now-btn');
  const licenseImportBtn = document.getElementById('settings-license-import-btn');
  const changePasswordBtn = document.getElementById('settings-change-password-btn') || document.getElementById('profile-change-password-btn');
  const resetBtn = document.getElementById('settings-reset-btn');
  const thresholdInput = document.getElementById('global-low-stock-threshold');

  registerBackupRendererBridge();
  refreshBackupPreferences({ remind: true });
  renderLicenseSettings();

  if (systemLogoChooseBtn && systemLogoFileInput) {
    systemLogoChooseBtn.addEventListener('click', () => {
      systemLogoFileInput.value = '';
      systemLogoFileInput.click();
    });
    systemLogoFileInput.addEventListener('change', async () => {
      const file = systemLogoFileInput.files?.[0];
      if (!file) return;
      const originalText = systemLogoChooseBtn.textContent;
      const previousLogoDataUrl = isValidSystemLogoDataUrl(currentSystemLogoUrl)
        ? currentSystemLogoUrl
        : '';
      systemLogoChooseBtn.disabled = true;
      if (systemLogoRemoveBtn) systemLogoRemoveBtn.disabled = true;
      systemLogoChooseBtn.textContent = 'Saving...';
      try {
        const logoDataUrl = await resizeSystemLogoFileToDataUrl(file);
        setSystemLogoPreview(logoDataUrl);
        await saveSystemLogoToDatabase(logoDataUrl);
        showNotice('System logo saved to PocketBase.', 'success');
      } catch (error) {
        console.error('[app] System logo could not be prepared:', error);
        setSystemLogoPreview(previousLogoDataUrl);
        showNotice(error.message || 'The system logo could not be saved.', 'error');
      } finally {
        systemLogoChooseBtn.disabled = false;
        if (systemLogoRemoveBtn) systemLogoRemoveBtn.disabled = false;
        systemLogoChooseBtn.textContent = originalText;
        systemLogoFileInput.value = '';
      }
    });
  }

  if (systemLogoRemoveBtn) {
    systemLogoRemoveBtn.addEventListener('click', async () => {
      const previousLogoDataUrl = isValidSystemLogoDataUrl(currentSystemLogoUrl)
        ? currentSystemLogoUrl
        : '';
      const originalText = systemLogoRemoveBtn.textContent;
      systemLogoRemoveBtn.disabled = true;
      if (systemLogoChooseBtn) systemLogoChooseBtn.disabled = true;
      systemLogoRemoveBtn.textContent = 'Saving...';
      setSystemLogoPreview('');
      try {
        await saveSystemLogoToDatabase('');
        showNotice('Default logo saved to PocketBase.', 'success');
      } catch (error) {
        console.error('[app] Default system logo could not be saved:', error);
        setSystemLogoPreview(previousLogoDataUrl);
        showNotice(error.message || 'The default logo could not be saved.', 'error');
      } finally {
        systemLogoRemoveBtn.disabled = false;
        if (systemLogoChooseBtn) systemLogoChooseBtn.disabled = false;
        systemLogoRemoveBtn.textContent = originalText;
      }
    });
  }

  if (licenseImportBtn) {
    licenseImportBtn.addEventListener('click', async () => {
      const activated = await importOfflineLicenseFromUi(licenseImportBtn);
      if (activated) showNotice('Offline license updated successfully.', 'success');
    });
  }

  if (backupDirectoryBtn) {
    backupDirectoryBtn.addEventListener('click', async () => {
      setDataActionBusy(backupDirectoryBtn, true, 'Choosing...');
      try {
        const result = await window.electronAPI?.chooseBackupDirectory?.(db.getAuthToken());
        if (result?.preferences) renderBackupPreferences(result.preferences);
        if (result?.success) {
          showNotice('Automatic backup location saved.', 'success');
        } else if (!result?.canceled) {
          showNotice(result?.error || 'Backup location could not be saved.', 'error');
        }
      } catch (err) {
        showNotice(err.message || 'Backup location could not be selected.', 'error');
      } finally {
        setDataActionBusy(backupDirectoryBtn, false);
      }
    });
  }

  const saveAutomaticBackupOptions = async () => {
    if (!window.electronAPI?.updateBackupPreferences) return;
    const enabled = autoBackupEnabled?.checked === true;
    // Capture the user's selections before any asynchronous IPC call. Loading
    // the saved preferences here used to re-render the form and replace a new
    // Weekly/30 selection with the previous value before it could be saved.
    const requestedFrequency = autoBackupFrequency?.value || 'daily';
    const requestedRetentionCount = Number(backupRetentionCount?.value || 7);
    let preferences = await window.electronAPI.getBackupPreferences(db.getAuthToken());

    if (enabled && !preferences?.destinationPath) {
      const directoryResult = await window.electronAPI.chooseBackupDirectory(db.getAuthToken());
      if (!directoryResult?.success) {
        if (autoBackupEnabled) autoBackupEnabled.checked = false;
        renderBackupPreferences(directoryResult?.preferences || preferences || {});
        if (!directoryResult?.canceled) {
          showNotice(directoryResult?.error || 'Choose a backup location before enabling automatic backups.', 'error');
        }
        return;
      }
      preferences = directoryResult.preferences;
    }

    const result = await window.electronAPI.updateBackupPreferences(
      {
        enabled,
        frequency: requestedFrequency,
        retentionCount: requestedRetentionCount,
      },
      db.getAuthToken(),
    );
    renderBackupPreferences(result?.preferences || preferences || {});
    const savedFrequency = result?.preferences?.frequency || requestedFrequency;
    const savedRetentionCount = Number(
      result?.preferences?.retentionCount || requestedRetentionCount,
    );
    showNotice(
      `Backup preferences saved: ${savedFrequency === 'weekly' ? 'Weekly' : 'Daily'}, keep latest ${savedRetentionCount}.`
        + (enabled ? '' : ' Automatic backups are currently off.'),
      enabled ? 'success' : 'info',
    );
  };

  if (autoBackupEnabled) {
    autoBackupEnabled.addEventListener('change', () => {
      saveAutomaticBackupOptions().catch((err) => {
        console.error('[app] Automatic backup settings failed:', err);
        showNotice(err.message || 'Automatic backup settings could not be saved.', 'error');
      });
    });
  }
  [autoBackupFrequency, backupRetentionCount].forEach(select => {
    if (!select) return;
    select.addEventListener('change', () => {
      saveAutomaticBackupOptions().catch((err) => {
        console.error('[app] Automatic backup settings failed:', err);
        showNotice(err.message || 'Automatic backup settings could not be saved.', 'error');
      });
    });
  });

  if (autoBackupNowBtn) {
    autoBackupNowBtn.addEventListener('click', async () => {
      if (!window.electronAPI?.runAutomaticBackupNow) {
        showNotice('Automatic backup is only available in the desktop app.', 'error');
        return;
      }
      setDataActionBusy(autoBackupNowBtn, true, 'Backing Up...');
      try {
        await prepareForDataOperation('Automatic backup');
        const result = await window.electronAPI.runAutomaticBackupNow(
          getLocalStorageBackupSnapshot(),
          db.getAuthToken(),
        );
        if (result?.preferences) renderBackupPreferences(result.preferences);
        if (result?.success) {
          showNotice(
            result.warning
              ? `Backup saved, with a warning: ${result.warning}`
              : `Backup saved to ${result.backupPath}`,
            result.warning ? 'info' : 'success',
          );
        } else {
          showNotice(result?.error || 'Automatic backup could not be created.', 'error');
        }
      } catch (err) {
        console.error('[app] Automatic backup failed:', err);
        showNotice(err.message || 'Automatic backup could not be created.', 'error');
      } finally {
        setDataOperationOverlay('');
        setDataActionBusy(autoBackupNowBtn, false);
      }
    });
  }

  if (businessSaveBtn) {
    businessSaveBtn.addEventListener('click', async () => {
      try {
        await saveSettingToStores('businessInfo', getBusinessSettingsFromForm());
        showNotice('Business information saved.', 'success');
      } catch (err) {
        console.error('[app] Save business settings failed:', err);
        showNotice(err.message || 'Business information could not be saved.', 'error');
      }
    });
  }

  if (receiptSaveBtn) {
    receiptSaveBtn.addEventListener('click', async () => {
      try {
        await saveSettingToStores('receiptSettings', getReceiptSettingsFromForm());
        showNotice('Receipt settings saved.', 'success');
      } catch (err) {
        console.error('[app] Save receipt settings failed:', err);
        showNotice(err.message || 'Receipt settings could not be saved.', 'error');
      }
    });
  }

  const saveGeneralSettings = async () => {
    const settings = getGeneralSettingsFromForm();
    try {
      await saveSettingToStores('generalSettings', settings);
      refreshMoneyAndThresholdViews();
      showNotice('General settings saved.', 'success');
    } catch (err) {
      console.error('[app] Save general settings failed:', err);
      showNotice(err.message || 'General settings could not be saved.', 'error');
    }
  };

  if (generalSaveBtn) generalSaveBtn.addEventListener('click', saveGeneralSettings);
  if (thresholdInput) thresholdInput.addEventListener('change', saveGeneralSettings);

  if (backupBtn) {
    backupBtn.addEventListener('click', () => {
      const backup = {
        createdAt: new Date().toISOString(),
        businessInfo: getBusinessSettingsFromForm(),
        receiptSettings: getReceiptSettingsFromForm(),
        generalSettings: getGeneralSettingsFromForm(),
        categories: currentCategories,
        expenseCategories: currentExpenseCategories,
        paymentMethods: window.paymentMethods,
      };
      downloadTextFile(`hardware-pos-settings-${Date.now()}.json`, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      showNotice('Settings backup created.', 'success');
    });
  }

  if (restoreBtn) {
    restoreBtn.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        try {
          const backup = JSON.parse(await file.text());
          if (backup.businessInfo) {
            await saveSettingToStores('businessInfo', backup.businessInfo);
          }
          if (backup.receiptSettings) {
            await saveSettingToStores('receiptSettings', backup.receiptSettings);
          }
          if (backup.generalSettings) {
            await saveSettingToStores('generalSettings', backup.generalSettings);
          }
          if (Array.isArray(backup.expenseCategories)) {
            await saveSettingToStores(
              'expenseCategories',
              normalizeExpenseCategories(backup.expenseCategories),
            );
          }
          for (const category of Array.isArray(backup.categories) ? backup.categories : []) {
            const name = String(category || '').trim();
            if (!name || currentCategories.some(item => item.toLowerCase() === name.toLowerCase())) continue;
            const record = await db.createCategory(name);
            currentCategories.push(name);
            window._categoryRecords = [...(window._categoryRecords || []), record];
          }
          for (const method of Array.isArray(backup.paymentMethods) ? backup.paymentMethods : []) {
            const name = String(method || '').trim();
            if (!name || window.paymentMethods.some(item => item.toLowerCase() === name.toLowerCase())) continue;
            const record = await db.createPaymentMethod(name);
            window.paymentMethods = normalizePaymentMethods([...window.paymentMethods, name]);
            window._paymentMethodRecords = [...(window._paymentMethodRecords || []), record];
          }
          renderCategories();
          updateCategoryDropdowns();
          renderPaymentMethodsUI();
          updatePaymentDropdowns();
          refreshMoneyAndThresholdViews();
          showNotice('Settings restored into PocketBase.', 'success');
        } catch (err) {
          console.error('[app] Restore settings failed:', err);
          showNotice('Backup file could not be restored.', 'error');
        }
      });
      input.click();
    });
  }

  if (dataBackupBtn) {
    dataBackupBtn.addEventListener('click', async () => {
      if (!window.electronAPI?.backupApplicationData) {
        showNotice('Data backup is only available in the desktop app.', 'error');
        return;
      }

      setDataActionBusy(dataBackupBtn, true, 'Creating...');
      try {
        await prepareForDataOperation('Manual backup');
        const result = await window.electronAPI.backupApplicationData(
          getLocalStorageBackupSnapshot(),
          db.getAuthToken(),
        );
        if (result?.canceled) {
          showNotice('Data backup canceled.', 'info');
        } else if (result?.success) {
          showNotice(`Complete data backup saved to ${result.backupPath}`, 'success');
        } else {
          showNotice(result?.error || 'Data backup could not be created.', 'error');
        }
      } catch (err) {
        console.error('[app] Full data backup failed:', err);
        showNotice(err.message || 'Data backup could not be created.', 'error');
      } finally {
        setDataOperationOverlay('');
        setDataActionBusy(dataBackupBtn, false);
      }
    });
  }

  if (dataRestoreBtn) {
    dataRestoreBtn.addEventListener('click', async () => {
      const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
      if (role !== 'admin') {
        showNotice('Access denied: Only an Admin can restore business data.', 'error');
        return;
      }

      if (!window.electronAPI?.restoreApplicationData) {
        showNotice('Data restore is only available in the desktop app.', 'error');
        return;
      }

      setDataActionBusy(dataRestoreBtn, true, 'Restoring...');
      let restoredDataNeedsAck = false;
      let previousLocalStorage = null;
      let previousSessionStorage = null;
      try {
        await prepareForDataOperation('Data restore');
        previousLocalStorage = captureStorageSnapshot(localStorage, { excludeAuth: true });
        previousSessionStorage = captureStorageSnapshot(sessionStorage, { excludeAuth: true });
        const result = await window.electronAPI.restoreApplicationData(
          {
            localStorage: previousLocalStorage,
            sessionStorage: previousSessionStorage,
          },
          db.getAuthToken(),
        );
        if (result?.canceled) {
          showNotice('Data restore canceled.', 'info');
          return;
        }
        if (!result?.success) {
          showNotice(result?.error || 'Data could not be restored.', 'error');
          return;
        }

        restoredDataNeedsAck = true;
        if (result.rendererData) {
          applyLocalStorageBackupSnapshot(result.rendererData);
        }
        sessionStorage.clear();
        localStorage.removeItem('posAuthSessionV1');
        await saveRememberedAuthPreference(false);
        const ack = await window.electronAPI.restoreRendererApplied?.({ success: true });
        if (ack && ack.success === false) {
          throw new Error('The restore could not be finalized safely.');
        }
        restoredDataNeedsAck = false;
        alert('Data restored successfully. The app will reload and return to the login screen.');
        window.location.reload();
      } catch (err) {
        if (previousLocalStorage) {
          try {
            replaceStorageSnapshot(localStorage, previousLocalStorage, { excludeAuth: true });
            replaceStorageSnapshot(sessionStorage, previousSessionStorage || {}, { excludeAuth: true });
          } catch (storageRollbackError) {
            console.error('[app] Previous browser data could not be restored:', storageRollbackError);
          }
        }
        let rollbackResult = null;
        if (restoredDataNeedsAck) {
          try {
            rollbackResult = await window.electronAPI.restoreRendererApplied?.({
              success: false,
              error: err.message || String(err),
            });
          } catch (rollbackError) {
            rollbackResult = { rollbackFailed: true, error: rollbackError.message || String(rollbackError) };
          }
        }
        if (rollbackResult?.rolledBack && rollbackResult.rendererRecoveryData) {
          try {
            replaceStorageSnapshot(
              localStorage,
              rollbackResult.rendererRecoveryData.localStorage || {},
              { excludeAuth: true },
            );
            replaceStorageSnapshot(
              sessionStorage,
              rollbackResult.rendererRecoveryData.sessionStorage || {},
              { excludeAuth: true },
            );
            await window.electronAPI.rendererRecoveryApplied?.({ success: true });
          } catch (storageRecoveryError) {
            console.error('[app] Durable browser-data recovery failed:', storageRecoveryError);
          }
        }
        console.error('[app] Full data restore failed:', err);
        const rollbackDetail = rollbackResult?.rolledBack
          ? ' The previous database was restored.'
          : (rollbackResult?.rollbackFailed ? ` Recovery also failed: ${rollbackResult.error}` : '');
        showNotice(`${err.message || 'Data could not be restored.'}${rollbackDetail}`, 'error');
      } finally {
        setDataOperationOverlay('');
        setDataActionBusy(dataRestoreBtn, false);
      }
    });
  }

  if (deleteAllDataBtn) {
    deleteAllDataBtn.addEventListener('click', async () => {
      const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
      if (role !== 'admin') {
        showNotice('Access denied: Only an Admin can delete all business data.', 'error');
        return;
      }

      if (!window.electronAPI?.deleteAllBusinessData) {
        showNotice('Data deletion is only available in the desktop app.', 'error');
        return;
      }

      let confirmation = '';
      try {
        confirmation = await requestDeleteAllDataConfirmation();
      } catch (err) {
        showNotice(err.message || 'The delete confirmation dialog could not be opened.', 'error');
        return;
      }
      if (confirmation !== 'DELETE ALL DATA') return;

      setDataActionBusy(deleteAllDataBtn, true, 'Deleting...');
      try {
        await prepareForDataOperation('Deleting business data');
        const result = await window.electronAPI.deleteAllBusinessData({
          authToken: db.getAuthToken(),
          confirmation,
          rendererData: getLocalStorageBackupSnapshot(),
        });
        if (!result?.success) {
          const recoveryNote = result?.backupPath
            ? ` A recovery backup is available at ${result.backupPath}.`
            : '';
          showNotice(
            (result?.error || 'Business data could not be deleted.') + recoveryNote,
            'error',
          );
          return;
        }

        Object.values(BUSINESS_DATASET_KEYS).forEach((storageKey) => {
          localStorage.removeItem(storageKey);
          sessionStorage.removeItem(storageKey);
        });
        alert(
          `All business data was deleted successfully.\n\n`
          + `Deleted database records: ${Number(result.deletedCount || 0)}\n`
          + `Recovery backup: ${result.backupPath}\n\n`
          + 'The app will now reload.',
        );
        window.location.reload();
      } catch (err) {
        console.error('[app] Delete all business data failed:', err);
        showNotice(err.message || 'Business data could not be deleted.', 'error');
      } finally {
        setDataOperationOverlay('');
        setDataActionBusy(deleteAllDataBtn, false);
      }
    });
  }

  if (changePasswordBtn) {
    changePasswordBtn.addEventListener('click', () => {
      navigateToView('profile');
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', async () => {
      if (!confirm('Reset settings to defaults?')) return;
      const defaults = {
        businessInfo: {
          ...DEFAULT_BUSINESS_SETTINGS,
        },
        receiptSettings: {
          header: 'Thank you for your purchase!\nVisit us again.',
          footer: 'No returns without receipt.\nGoods sold are not refundable.',
        },
        generalSettings: {
          currencySymbol: '\u20b1',
          lowStockThreshold: 10,
          itemsPerPage: 10
        },
        expenseCategories: [...DEFAULT_EXPENSE_CATEGORIES],
      };
      try {
        await Promise.all([
          saveSettingToStores('businessInfo', defaults.businessInfo),
          saveSettingToStores('receiptSettings', defaults.receiptSettings),
          saveSettingToStores('generalSettings', defaults.generalSettings),
          saveSettingToStores('expenseCategories', defaults.expenseCategories),
        ]);
        refreshMoneyAndThresholdViews();
        showNotice('Settings reset to defaults in PocketBase.', 'success');
      } catch (err) {
        console.error('[app] Reset settings failed:', err);
        showNotice(err.message || 'Settings could not be reset.', 'error');
      }
    });
  }


}

function setupPaymentMethods() {
  const addBtn = document.getElementById('add-payment-method-btn');
  const input = document.getElementById('new-payment-method-input');
  const list = document.getElementById('settings-payment-methods-list');

  if (addBtn && input) {
    addBtn.addEventListener('click', async () => {
      const val = input.value.trim();
      if (!val) return;
      window.paymentMethods = normalizePaymentMethods(window.paymentMethods);
      if (window.paymentMethods.some(method => method.toLowerCase() === val.toLowerCase())) {
        showNotice('Payment method already exists.', 'error');
        return;
      }

      if (!dbReady || !db.isAuthenticated()) {
        showNotice('PocketBase is not connected. The payment method was not added.', 'error');
        return;
      }
      try {
        const rec = await db.createPaymentMethod(val);
        if (!window._paymentMethodRecords) window._paymentMethodRecords = [];
        window._paymentMethodRecords.push(rec);
      } catch (err) {
        console.error('[app] Create payment method failed:', err);
        showNotice('Failed to add payment method to DB.', 'error');
        return;
      }

      window.paymentMethods = normalizePaymentMethods([...window.paymentMethods, val]);
      input.value = '';
      renderPaymentMethodsUI();
      updatePaymentDropdowns();
      showNotice('Payment method added.', 'success');
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addBtn.click();
      }
    });
  }

  window.deletePaymentMethod = async function (method) {
    if (window.paymentMethods.length <= 1) {
      showNotice('At least one payment method is required.', 'error');
      return;
    }

    if (!dbReady || !db.isAuthenticated()) {
      showNotice('PocketBase is not connected. The payment method was not deleted.', 'error');
      return;
    }
    if (window._paymentMethodRecords) {
      const matchingRecords = window._paymentMethodRecords.filter(
        record => normalizeLookup(record.name) === normalizeLookup(method),
      );
      if (matchingRecords.length > 0) {
        try {
          await db.executeBatch(matchingRecords.map(record => ({
            method: 'DELETE',
            url: `/api/collections/payment_methods/records/${record.id}`,
          })));
          const removedIds = new Set(matchingRecords.map(record => record.id));
          window._paymentMethodRecords = window._paymentMethodRecords.filter(
            record => !removedIds.has(record.id),
          );
        } catch (err) {
          console.error('[app] Delete payment method failed:', err);
          showNotice('Failed to delete payment method from DB.', 'error');
          return;
        }
      }
    }

    window.paymentMethods = normalizePaymentMethods(window.paymentMethods.filter(m => m !== method));
    renderPaymentMethodsUI();
    updatePaymentDropdowns();
    showNotice('Payment method deleted.', 'success');
  };

  if (list && !list.dataset.paymentActionsBound) {
    list.dataset.paymentActionsBound = 'true';
    list.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-payment-method]');
      if (!button) return;
      window.deletePaymentMethod(button.dataset.paymentMethod);
    });
  }

  renderPaymentMethodsUI();
  updatePaymentDropdowns();
}

function renderPaymentMethodsUI() {
  const list = document.getElementById('settings-payment-methods-list');
  if (!list) return;

  window.paymentMethods = normalizePaymentMethods(window.paymentMethods);
  list.replaceChildren();
  window.paymentMethods.forEach(method => {
    const item = document.createElement('div');
    item.style.cssText = 'display:flex;justify-content:space-between;align-items:center;background:white;padding:8px 12px;border:1px solid #cbd5e1;border-radius:6px;';

    const label = document.createElement('span');
    label.style.cssText = 'font-size:13px;font-weight:600;color:#0f172a;';
    label.textContent = method;

    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.paymentMethod = method;
    button.setAttribute('aria-label', `Delete ${method}`);
    button.style.cssText = 'background:none;border:none;color:#ef4444;cursor:pointer;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:4px;';
    button.innerHTML = '<svg style="width:16px;height:16px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

    item.append(label, button);
    list.appendChild(item);
  });
}

window.updatePaymentMethodRefVisibility = function () {
  const cartMethod = document.getElementById('cart-payment-method');
  const refWrap = document.getElementById('cart-payment-ref-wrap');
  if (!cartMethod || !refWrap) return;
  const isOnline = ['gcash', 'bank transfer'].includes(String(cartMethod.value || '').toLowerCase().trim());
  refWrap.style.display = isOnline ? 'flex' : 'none';
  if (!isOnline) {
    const refInput = document.getElementById('cart-payment-ref-input');
    if (refInput) refInput.value = '';
  }
};

function updatePaymentDropdowns() {
  window.paymentMethods = normalizePaymentMethods(window.paymentMethods);
  const cartMethod = document.getElementById('cart-payment-method');
  if (cartMethod) {
    const currentVal = cartMethod.value;
    // Tear down existing custom dropdown
    const wrap = cartMethod.closest('.payment-select-wrap');
    if (wrap && wrap.classList.contains('customized')) {
      wrap.classList.remove('customized');
      cartMethod.style.display = '';
      wrap.querySelectorAll('.custom-dropdown-selected, .custom-dropdown-options').forEach(e => e.remove());
    }
    // Update native select options
    cartMethod.innerHTML = window.paymentMethods.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    cartMethod.value = window.paymentMethods.includes(currentVal) ? currentVal
      : window.paymentMethods.find(isCashPaymentMethod) || window.paymentMethods[0];
    if (!cartMethod.dataset.refBound) {
      cartMethod.dataset.refBound = 'true';
      cartMethod.addEventListener('change', () => {
        if (typeof window.updatePaymentMethodRefVisibility === 'function') {
          window.updatePaymentMethodRefVisibility();
        }
      });
    }
    window.updatePaymentMethodRefVisibility();
  }

  const trxMethodFilter = document.getElementById('transactions-method-filter');
  if (trxMethodFilter) {
    const currentFilterVal = trxMethodFilter.value;
    // Tear down existing custom dropdown
    const wrap = trxMethodFilter.closest('.products-select-wrap');
    if (wrap && wrap.classList.contains('customized')) {
      wrap.classList.remove('customized');
      trxMethodFilter.style.display = '';
      wrap.querySelectorAll('.custom-dropdown-selected, .custom-dropdown-options').forEach(e => e.remove());
    }
    // Update native select options
    trxMethodFilter.innerHTML = '<option value="">All Payment Methods</option>' + window.paymentMethods.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    if (currentFilterVal === '' || window.paymentMethods.includes(currentFilterVal)) {
      trxMethodFilter.value = currentFilterVal;
    } else {
      trxMethodFilter.value = '';
    }
  }

  const arMethodFilter = document.getElementById('ar-method-filter');
  if (arMethodFilter) {
    const currentFilterVal = arMethodFilter.value;
    const wrap = arMethodFilter.closest('.products-select-wrap');
    if (wrap && wrap.classList.contains('customized')) {
      wrap.classList.remove('customized');
      arMethodFilter.style.display = '';
      wrap.querySelectorAll('.custom-dropdown-selected, .custom-dropdown-options').forEach(e => e.remove());
    }
    arMethodFilter.innerHTML = '<option value="">All Payment Methods</option>' + window.paymentMethods.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    if (currentFilterVal === '' || window.paymentMethods.includes(currentFilterVal)) {
      arMethodFilter.value = currentFilterVal;
    } else {
      arMethodFilter.value = '';
    }
  }

  populateExpensePaymentOptions();

  // Rebuild custom dropdowns from scratch
  if (typeof window.initCustomDropdowns === 'function') {
    window.initCustomDropdowns();
  }
}

function renderExpenseCategoriesSettings() {
  const list = document.getElementById('settings-expense-category-list');
  if (!list) return;

  list.replaceChildren();
  currentExpenseCategories.forEach(category => {
    const item = document.createElement('div');
    item.style.cssText = 'display:flex;justify-content:space-between;align-items:center;background:#f8fafc;padding:8px 12px;border-radius:6px;font-size:13px;color:#334155;font-weight:500;';

    const label = document.createElement('span');
    label.textContent = category;

    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.expenseCategory = category;
    button.setAttribute('aria-label', `Delete expense category ${category}`);
    button.style.cssText = 'background:transparent;border:none;color:#ef4444;cursor:pointer;padding:4px;display:flex;align-items:center;justify-content:center;border-radius:4px;';
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';

    item.append(label, button);
    list.appendChild(item);
  });
}

async function saveExpenseCategories(categories) {
  const normalized = normalizeExpenseCategories(categories);
  await saveSettingToStores('expenseCategories', normalized);
  return normalized;
}

function setupExpenseCategorySettings() {
  const input = document.getElementById('new-expense-category-input');
  const addButton = document.getElementById('add-expense-category-btn');
  const list = document.getElementById('settings-expense-category-list');

  if (addButton && input) {
    addButton.addEventListener('click', async () => {
      const category = input.value.trim();
      if (!category) return;
      if (currentExpenseCategories.some(item => normalizeLookup(item) === normalizeLookup(category))) {
        showNotice('Expense category already exists.', 'error');
        return;
      }

      addButton.disabled = true;
      try {
        await saveExpenseCategories([...currentExpenseCategories, category]);
        input.value = '';
        showNotice('Expense category added.', 'success');
      } catch (error) {
        console.error('[app] Add expense category failed:', error);
        showNotice(error.message || 'Expense category could not be added.', 'error');
      } finally {
        addButton.disabled = false;
      }
    });

    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addButton.click();
      }
    });
  }

  if (list && !list.dataset.expenseCategoryActionsBound) {
    list.dataset.expenseCategoryActionsBound = 'true';
    list.addEventListener('click', async event => {
      const button = event.target.closest('button[data-expense-category]');
      if (!button) return;
      const category = button.dataset.expenseCategory;

      if (currentExpenseCategories.length <= 1) {
        showNotice('At least one expense category is required.', 'error');
        return;
      }

      const useCount = expensesList.filter(
        expense => normalizeLookup(expense.category) === normalizeLookup(category),
      ).length;
      const historyMessage = useCount > 0
        ? ` ${useCount} existing expense record${useCount === 1 ? '' : 's'} will keep this category in their history.`
        : '';
      if (!confirm(`Remove "${category}" from the expense category choices?${historyMessage}`)) {
        return;
      }

      button.disabled = true;
      try {
        await saveExpenseCategories(
          currentExpenseCategories.filter(item => normalizeLookup(item) !== normalizeLookup(category)),
        );
        showNotice('Expense category removed. Existing expense records were preserved.', 'success');
      } catch (error) {
        console.error('[app] Delete expense category failed:', error);
        showNotice(error.message || 'Expense category could not be removed.', 'error');
        button.disabled = false;
      }
    });
  }

  renderExpenseCategoriesSettings();
}


// Initialize categories
let currentCategories = [...DEFAULT_PRODUCT_CATEGORIES];

function renderCategories() {
  const categoryListContainer = document.getElementById('settings-category-list');
  if (!categoryListContainer) return;
  categoryListContainer.innerHTML = '';
  currentCategories.forEach((cat, index) => {
    const item = document.createElement('div');
    item.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; background: #f8fafc; border-radius: 6px; font-size: 13px; color: #334155; font-weight: 500;';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = cat;

    const delBtn = document.createElement('button');
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
    delBtn.style.cssText = 'background: transparent; border: none; color: #ef4444; cursor: pointer; padding: 4px; display: flex; align-items: center; justify-content: center; border-radius: 4px;';
    delBtn.onclick = async () => {
      // Check if any product is using this category
      const isUsed = products.some(p => p.category === cat);
      if (isUsed) {
        showNotice(`Cannot delete "${cat}". It is currently assigned to one or more products.`, 'error');
        return;
      }

      if (!dbReady || !db.isAuthenticated()) {
        showNotice('PocketBase is not connected. The category was not deleted.', 'error');
        return;
      }
      if (window._categoryRecords) {
        const rec = window._categoryRecords.find(r => r.name === cat);
        if (rec) {
          try {
            await db.deleteCategory(rec.id);
            window._categoryRecords = window._categoryRecords.filter(r => r.id !== rec.id);
          } catch (err) {
            console.error('[app] Delete category failed:', err);
            showNotice('Failed to delete category from DB.', 'error');
            return;
          }
        }
      }
      currentCategories.splice(index, 1);
      renderCategories();
      if (typeof updateCategoryDropdowns === 'function') updateCategoryDropdowns();
      showNotice('Category deleted.', 'success');
    };

    item.appendChild(nameSpan);
    item.appendChild(delBtn);
    categoryListContainer.appendChild(item);
  });
}

function updateCategoryDropdowns() {
  const modalCategorySelect = document.getElementById('product-modal-category');
  const productsCategoryFilter = document.getElementById('products-category-filter');
  const invCategoryFilter = document.getElementById('inv-category-filter');

  if (modalCategorySelect) {
    const currentVal = modalCategorySelect.value;
    modalCategorySelect.innerHTML = '<option disabled="" hidden="" selected="" value="">Select Category</option>';
    currentCategories.forEach(cat => {
      const option = document.createElement('option');
      option.value = cat;
      option.textContent = cat;
      modalCategorySelect.appendChild(option);
    });
    if (currentCategories.includes(currentVal)) {
      modalCategorySelect.value = currentVal;
    }
  }

  if (productsCategoryFilter) {
    const currentVal = productsCategoryFilter.value;
    productsCategoryFilter.innerHTML = '<option value="">All Categories</option>';
    currentCategories.forEach(cat => {
      const option = document.createElement('option');
      option.value = cat;
      option.textContent = cat;
      productsCategoryFilter.appendChild(option);
    });
    if (currentCategories.includes(currentVal)) {
      productsCategoryFilter.value = currentVal;
    }
  }

  if (invCategoryFilter) {
    const currentVal = invCategoryFilter.value;
    invCategoryFilter.innerHTML = '<option value="">All Categories</option>';
    currentCategories.forEach(cat => {
      const option = document.createElement('option');
      option.value = cat;
      option.textContent = cat;
      invCategoryFilter.appendChild(option);
    });
    if (currentCategories.includes(currentVal)) {
      invCategoryFilter.value = currentVal;
    }
  }
}

function setupCategorySettings() {
  const newCategoryInput = document.getElementById('new-category-input');
  const addCategoryBtn = document.getElementById('add-category-btn');

  if (!addCategoryBtn || !newCategoryInput) return;

  addCategoryBtn.addEventListener('click', async () => {
    const newCat = newCategoryInput.value.trim();
    if (newCat) {
      const exists = currentCategories.some(cat => cat.toLowerCase() === newCat.toLowerCase());
      if (exists) {
        showNotice('Category already exists.', 'error');
        return;
      }

      if (!dbReady || !db.isAuthenticated()) {
        showNotice('PocketBase is not connected. The category was not added.', 'error');
        return;
      }
      try {
        const rec = await db.createCategory(newCat);
        if (!window._categoryRecords) window._categoryRecords = [];
        window._categoryRecords.push(rec);
      } catch (err) {
        console.error('[app] Create category failed:', err);
        showNotice('Failed to add category to DB.', 'error');
        return;
      }
      currentCategories.push(newCat);
      newCategoryInput.value = '';
      renderCategories();
      if (typeof updateCategoryDropdowns === 'function') updateCategoryDropdowns();
      showNotice('Category added.', 'success');
    }
  });

  newCategoryInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addCategoryBtn.click();
  });

  renderCategories();
  if (typeof updateCategoryDropdowns === 'function') updateCategoryDropdowns();
}

/**
 * Background Job Processor (Queue)
 * Processes jobs async in the background to keep UI responsive.
 */
async function processNextPosJob({ allowDuringDataOperation = false } = {}) {
  if (backupDataOperationInProgress && !allowDuringDataOperation) return false;
  if (posJobProcessingPromise) return posJobProcessingPromise;
  if (!window.posJobQueue || window.posJobQueue.isEmpty()) return true;
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected, so a pending checkout cannot be saved.');
  }

  const job = window.posJobQueue.peek();
  if (!job || job.type !== 'checkout') {
    throw new Error('An unsupported pending POS job must be resolved before continuing.');
  }

  posJobProcessingPromise = (async () => {
    const finishWorkflow = beginDataWorkflow();
    try {
      return await runSerializedInventoryWorkflow(async () => {
      assertOperationalDataReady();
      if (job.transactionData._pbId) {
        throw new Error('A legacy partial checkout was detected. Refresh the application before retrying it.');
      }

      const requests = [{
        method: 'POST',
        url: '/api/collections/transactions/records',
        body: job.transactionData,
      }];
      for (const item of job.cart || []) {
        const prod = products.find(p => String(p.id) === String(item.id));
        if (!prod?._pbId) {
          throw new Error(`Queued product "${item.name || item.id}" is not linked to PocketBase.`);
        }
        requests.push({
          method: 'PATCH',
          url: `/api/collections/products/records/${prod._pbId}`,
          body: { stock: prod.stock },
        });
        requests.push({
          method: 'POST',
          url: '/api/collections/stock_movements/records',
          body: {
            type: 'out',
            productId: prod._pbId,
            productName: prod.name,
            qty: item.qty,
            unit: prod.unit,
            performedBy: job.transactionData.performedBy || 'Admin',
            occurredAt: new Date().toISOString(),
          },
        });
      }
      const result = await db.executeBatch(requests);
      job.transactionData._pbId = result?.[0]?.body?.id || '';
      if (!job.transactionData._pbId) throw new Error('PocketBase did not confirm the queued checkout.');

      if (window.posJobQueue.peek() === job) window.posJobQueue.dequeue();
      showNotice(`Transaction ${job.transactionData.transactionNo} synced.`, 'success');
      return true;
      });
    } finally {
      finishWorkflow();
    }
  })();

  try {
    return await posJobProcessingPromise;
  } finally {
    posJobProcessingPromise = null;
  }
}

async function drainPosJobQueue({ timeoutMs = 30000 } = {}) {
  const startedAt = Date.now();
  while (posJobProcessingPromise || (window.posJobQueue && !window.posJobQueue.isEmpty())) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('A pending checkout is taking too long to save.');
    }
    try {
      await processNextPosJob({ allowDuringDataOperation: true });
    } catch (err) {
      console.error('[JobQueue] Pending checkout persistence failed:', err);
      throw new Error(`A pending checkout could not be saved: ${err.message || err}`);
    }
  }
}

setInterval(() => {
  if (backupDataOperationInProgress) return;
  processNextPosJob().catch((err) => {
    console.error('[JobQueue] Checkout persistence failed:', err);
  });
}, 2000);

/**
 * Update Dashboard Stats & Low Stock Widget using Priority Queue (Min-Heap)
 */
function getNiceDashboardSalesMax(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount) || amount <= 0) return 1000;

  const magnitude = 10 ** Math.floor(Math.log10(amount));
  const normalized = amount / magnitude;
  const niceNormalized = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return niceNormalized * magnitude;
}

function formatDashboardAxisValue(value) {
  const amount = Number(value || 0);
  if (amount >= 1000000) return `${(amount / 1000000).toFixed(amount % 1000000 === 0 ? 0 : 1)}M`;
  if (amount >= 1000) return `${(amount / 1000).toFixed(amount % 1000 === 0 ? 0 : 1)}K`;
  return amount.toFixed(0);
}

function bindDashboardSalesChartHover(svg) {
  const dots = svg.querySelectorAll('.chart-dot');
  const tooltip = svg.querySelector('.chart-tooltip');
  if (!dots.length || !tooltip) return;

  const showTooltip = (dot) => {
    dots.forEach(item => item.classList.remove('chart-dot--active'));
    dot.classList.add('chart-dot--active');

    const cx = Number(dot.getAttribute('cx') || 0);
    const cy = Number(dot.getAttribute('cy') || 0);
    const tooltipX = Math.max(52, Math.min(436, cx - 56));
    const tooltipY = Math.max(8, cy - 45);
    tooltip.setAttribute('transform', `translate(${tooltipX}, ${tooltipY})`);

    const texts = tooltip.querySelectorAll('text');
    if (texts.length >= 2) {
      texts[0].textContent = dot.dataset.date || '';
      texts[1].textContent = `Sales: ${dot.dataset.sales || formatCurrency(0)}`;
    }
  };

  dots.forEach((dot) => {
    dot.addEventListener('mouseenter', () => showTooltip(dot));
    dot.addEventListener('focus', () => showTooltip(dot));
  });

  showTooltip(dots[dots.length - 1]);
}

function renderDashboardSalesSummaryLineChartLegacy() {
  const svg = document.querySelector('#view-dashboard .sales-chart-svg');
  const titleEl = document.getElementById('sales-summary-title');
  const periodSelect = document.getElementById('sales-summary-period');
  if (!svg || !titleEl || !periodSelect) return;

  const period = periodSelect.value;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let startDate, endDate, xLabels, labelFormat;

  if (period === 'day') {
    // Today: show hours
    startDate = new Date(today);
    endDate = new Date(today);
    endDate.setHours(23, 59, 59, 999);
    xLabels = [];
    for (let i = 0; i < 24; i += 4) {
      const hour = i === 0 ? 12 : i > 12 ? i - 12 : i;
      xLabels.push(`${hour}${i < 12 ? 'AM' : 'PM'}`);
    }
    labelFormat = 'hour';
    titleEl.textContent = 'Sales Summary (Today)';
  } else if (period === 'week') {
    // This week: show days
    const day = today.getDay(); // 0 = Sunday
    startDate = new Date(today);
    startDate.setDate(today.getDate() - day);
    startDate.setHours(0, 0, 0, 0);
    endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6);
    endDate.setHours(23, 59, 59, 999);
    xLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    labelFormat = 'weekday';
    titleEl.textContent = 'Sales Summary (This Week)';
  } else if (period === 'month') {
    // This month: show weeks
    startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    startDate.setHours(0, 0, 0, 0);
    endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    endDate.setHours(23, 59, 59, 999);
    const weeksInMonth = Math.ceil(endDate.getDate() / 7);
    xLabels = [];
    for (let i = 1; i <= weeksInMonth; i++) {
      xLabels.push(`Week ${i}`);
    }
    labelFormat = 'week';
    titleEl.textContent = 'Sales Summary (This Month)';
  }

  // Aggregate sales data
  const salesData = new Map();
  transactionsList.forEach(tx => {
    const txDate = getTransactionDate(tx);
    if (txDate && txDate >= startDate && txDate <= endDate) {
      let key;
      if (labelFormat === 'hour') {
        key = Math.floor(txDate.getHours() / 4); // Group by 4-hour blocks
      } else if (labelFormat === 'weekday') {
        key = txDate.getDay();
      } else if (labelFormat === 'week') {
        key = Math.floor((txDate.getDate() - 1) / 7);
      }
      if (!salesData.has(key)) {
        salesData.set(key, 0);
      }
      salesData.set(key, salesData.get(key) + Number(tx.total || 0));
    }
  });

  // Prepare data points
  const numPoints = xLabels.length;
  const points = [];
  let maxSales = 0;
  for (let i = 0; i < numPoints; i++) {
    const sales = salesData.get(i) || 0;
    points.push(sales);
    if (sales > maxSales) {
      maxSales = sales;
    }
  }

  const scaleMax = getNiceDashboardSalesMax(maxSales);

  // Calculate coordinates
  const width = 600;
  const height = 220;
  const padding = { top: 30, right: 30, bottom: 40, left: 50 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;

  const xStep = numPoints > 1 ? chartWidth / (numPoints - 1) : 0;
  const coords = points.map((sales, i) => ({
    x: padding.left + i * xStep,
    y: padding.top + chartHeight - (sales / scaleMax) * chartHeight,
    sales
  }));

  // Generate SVG
  let svgContent = `
    <defs>
      <lineargradient id="chart-fill" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.22"></stop>
        <stop offset="100%" stop-color="#3b82f6" stop-opacity="0.00"></stop>
      </lineargradient>
    </defs>
  `;

  // Y axis gridlines and labels
  const numGridLines = 5;
  const yStep = chartHeight / numGridLines;
  for (let i = 0; i <= numGridLines; i++) {
    const y = padding.top + i * yStep;
    const isBottom = i === numGridLines;
    svgContent += `<line stroke="${isBottom ? '#cbd5e1' : '#f1f5f9'}" stroke-width="1.5" x1="${padding.left}" x2="${width - padding.right}" y1="${y}" y2="${y}"></line>`;
    const labelValue = scaleMax - (i / numGridLines) * scaleMax;
    svgContent += `<text class="chart-axis-text" text-anchor="end" x="${padding.left - 10}" y="${y + 4}">${getCurrencySymbol()} ${formatDashboardAxisValue(labelValue)}</text>`;
  }

  // Area path
  let areaPath = `M ${coords[0].x},${padding.top + chartHeight}`;
  coords.forEach(coord => {
    areaPath += ` L ${coord.x},${coord.y}`;
  });
  areaPath += ` L ${coords[coords.length - 1].x},${padding.top + chartHeight} Z`;
  svgContent += `<path d="${areaPath}" fill="url(#chart-fill)"></path>`;

  // Line path
  let linePath = `M ${coords[0].x},${coords[0].y}`;
  coords.slice(1).forEach(coord => {
    linePath += ` L ${coord.x},${coord.y}`;
  });
  svgContent += `<path d="${linePath}" fill="none" stroke="#2563eb" stroke-linecap="round" stroke-linejoin="round" stroke-width="3"></path>`;

  // Dots
  coords.forEach((coord, i) => {
    const isActive = i === coords.length - 1;
    svgContent += `<circle class="chart-dot ${isActive ? 'chart-dot--active' : ''}" tabindex="0" cx="${coord.x}" cy="${coord.y}" fill="#ffffff" r="5" stroke="#2563eb" stroke-width="2.5" data-date="${xLabels[i]}" data-sales="${formatCurrency(coord.sales)}"></circle>`;
  });

  // X axis labels
  const xLabelStep = Math.ceil(numPoints / 6);
  for (let i = 0; i < numPoints; i += xLabelStep) {
    const coord = coords[i];
    svgContent += `<text class="chart-axis-text" text-anchor="middle" x="${coord.x}" y="${height - 18}">${xLabels[i]}</text>`;
  }

  const lastCoord = coords[coords.length - 1];
  svgContent += `
    <g class="chart-tooltip" transform="translate(${Math.max(52, Math.min(436, lastCoord.x - 56))}, ${Math.max(8, lastCoord.y - 45)})">
      <rect fill="#0f172a" height="34" rx="4" width="112"></rect>
      <text fill="#94a3b8" font-size="8.5" font-weight="600" x="8" y="14">${xLabels[xLabels.length - 1]}</text>
      <text fill="#ffffff" font-size="9.5" font-weight="700" x="8" y="26">Sales: ${formatCurrency(points[points.length - 1])}</text>
    </g>
  `;

  svg.innerHTML = svgContent;
  bindDashboardSalesChartHover(svg);
}

function getDashboardBarScaleMax(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount) || amount <= 0) return 600;

  const rawStep = amount / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const stepMultiplier = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const niceStep = stepMultiplier * magnitude;

  return niceStep * (Math.ceil(amount / niceStep) + 1);
}

function getDashboardSalesBuckets(period) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (period === 'day') {
    const startDate = new Date(today);
    const endDate = new Date(today);
    endDate.setHours(23, 59, 59, 999);
    return {
      title: 'Sales Summary (Today)',
      startDate,
      endDate,
      labels: ['12AM', '4AM', '8AM', '12PM', '4PM', '8PM'],
      getIndex: date => Math.floor(date.getHours() / 4),
    };
  }

  if (period === 'month') {
    const startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    const endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59, 999);
    const weeksInMonth = Math.ceil(endDate.getDate() / 7);
    return {
      title: 'Sales Summary (This Month)',
      startDate,
      endDate,
      labels: Array.from({ length: weeksInMonth }, (_, index) => `Week ${index + 1}`),
      getIndex: date => Math.floor((date.getDate() - 1) / 7),
    };
  }

  const day = today.getDay();
  const startDate = new Date(today);
  startDate.setDate(today.getDate() - day);
  startDate.setHours(0, 0, 0, 0);
  const endDate = new Date(startDate);
  endDate.setDate(startDate.getDate() + 6);
  endDate.setHours(23, 59, 59, 999);

  return {
    title: 'Sales Summary (This Week)',
    startDate,
    endDate,
    labels: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    getIndex: date => date.getDay(),
  };
}

function bindDashboardSalesBarHover(svg) {
  const hitAreas = svg.querySelectorAll('.chart-bar-hit');
  const tooltip = svg.querySelector('.chart-tooltip');
  if (!hitAreas.length || !tooltip) return;

  const showTooltip = (hitArea) => {
    const cx = Number(hitArea.dataset.cx || 0);
    const topY = Number(hitArea.dataset.topY || 0);
    const tooltipX = Math.max(56, Math.min(436, cx - 58));
    const tooltipY = Math.max(8, topY - 56);
    tooltip.setAttribute('transform', `translate(${tooltipX}, ${tooltipY})`);

    const texts = tooltip.querySelectorAll('text');
    if (texts.length >= 2) {
      texts[0].textContent = hitArea.dataset.label || '';
      texts[1].textContent = `Sales: ${hitArea.dataset.sales || formatCurrency(0)}`;
    }
    
    tooltip.style.display = 'block';
  };
  
  const hideTooltip = () => {
    tooltip.style.display = 'none';
  };

  hitAreas.forEach((hitArea) => {
    hitArea.addEventListener('mouseenter', () => showTooltip(hitArea));
    hitArea.addEventListener('mouseleave', () => hideTooltip());
    hitArea.addEventListener('focus', () => showTooltip(hitArea));
    hitArea.addEventListener('blur', () => hideTooltip());
  });
}

function renderDashboardSalesSummaryChart() {
  const svg = document.querySelector('#view-dashboard .sales-chart-svg');
  const titleEl = document.getElementById('sales-summary-title');
  const periodSelect = document.getElementById('sales-summary-period');
  
  if (!svg || !titleEl || !periodSelect) {
    return;
  }

  const bucketConfig = getDashboardSalesBuckets(periodSelect.value);
  titleEl.textContent = bucketConfig.title;

  const points = bucketConfig.labels.map(() => 0);
  transactionsList.forEach((tx) => {
    const txDate = getTransactionDate(tx);
    if (!txDate || txDate < bucketConfig.startDate || txDate > bucketConfig.endDate) return;

    const index = bucketConfig.getIndex(txDate);
    if (index >= 0 && index < points.length) {
      points[index] += Number(tx.total || 0);
    }
  });

  const maxSales = Math.max(0, ...points);
  const scaleMax = getDashboardBarScaleMax(maxSales);

  const width = 600;
  const height = 230;
  const padding = { top: 18, right: 26, bottom: 38, left: 56 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const bottomY = padding.top + chartHeight;
  const xStep = points.length > 1 ? chartWidth / (points.length - 1) : chartWidth;
  const barWidth = Math.min(24, Math.max(12, chartWidth / (points.length * 4)));

  let svgContent = `
    <defs>
      <linearGradient id="dashboard-bar-gradient" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stop-color="#3b82f6"></stop>
        <stop offset="100%" stop-color="#1d4ed8"></stop>
      </linearGradient>
      <filter id="dashboard-bar-shadow" x="-30%" y="-30%" width="160%" height="180%">
        <feDropShadow dx="0" dy="7" stdDeviation="7" flood-color="#2563eb" flood-opacity="0.16"></feDropShadow>
      </filter>
    </defs>
  `;

  const numGridLines = 6;
  for (let i = 0; i <= numGridLines; i++) {
    const y = padding.top + (chartHeight / numGridLines) * i;
    const value = scaleMax - (scaleMax / numGridLines) * i;
    const isBottom = i === numGridLines;
    svgContent += `<line x1="${padding.left}" x2="${width - padding.right}" y1="${y}" y2="${y}" stroke="${isBottom ? '#cbd5e1' : '#e2e8f0'}" stroke-width="${isBottom ? 1.2 : 1}" stroke-dasharray="${isBottom ? '0' : '2 3'}"></line>`;
    svgContent += `<text class="chart-axis-text" text-anchor="end" x="${padding.left - 12}" y="${y + 3}">${getCurrencySymbol()} ${formatDashboardAxisValue(value)}</text>`;
  }

  points.forEach((sales, index) => {
    const cx = padding.left + index * xStep;
    const barHeight = sales > 0 ? Math.max(3, (sales / scaleMax) * chartHeight) : 0;
    const barX = cx - barWidth / 2;
    const barY = bottomY - barHeight;
    const valueY = sales > 0 ? Math.max(padding.top + 8, barY - 16) : bottomY - 10;

    svgContent += `<text class="dashboard-chart-value" text-anchor="middle" x="${cx}" y="${valueY}" font-size="8.5px" font-weight="600">${formatCurrency(sales, { maximumFractionDigits: 0 })}</text>`;
    if (sales > 0) {
      svgContent += `<rect class="dashboard-chart-bar" data-bar-index="${index}" x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="3" fill="url(#dashboard-bar-gradient)" filter="url(#dashboard-bar-shadow)"></rect>`;
    }
    svgContent += `<rect class="chart-bar-hit" tabindex="0" x="${cx - Math.max(26, barWidth)}" y="${padding.top}" width="${Math.max(52, barWidth * 2)}" height="${chartHeight}" fill="transparent" data-index="${index}" data-cx="${cx}" data-top-y="${sales > 0 ? barY : bottomY - 4}" data-label="${bucketConfig.labels[index]}" data-sales="${formatCurrency(sales)}" data-raw-sales="${sales}"></rect>`;
    svgContent += `<text class="chart-axis-text chart-x-label" text-anchor="middle" x="${cx}" y="${height - 14}" font-size="9px">${bucketConfig.labels[index]}</text>`;
  });

  svgContent += `
    <g class="chart-tooltip" style="display: none;" transform="translate(0,0)">
      <rect fill="#0f172a" height="36" rx="4" width="116"></rect>
      <path d="M112 15 L120 21 L112 27 Z" fill="#0f172a"></path>
      <text fill="#94a3b8" font-size="8.5" font-weight="600" x="8" y="14"></text>
      <text fill="#ffffff" font-size="9.5" font-weight="800" x="8" y="27"></text>
    </g>
  `;

  svg.innerHTML = svgContent;
  bindDashboardSalesBarHover(svg);
}

function updateDashboardStats() {
  const lowStockListEl = document.getElementById('low-stock-list');
  if (!lowStockListEl) return;

  // 1. Stock calculations
  window.globalStockHeap = new StockAlertHeap();
  let totalStockValue = 0;
  let outOfStockCount = 0;
  let inStockCount = 0;
  let lowStockCount = 0;

  products.forEach(p => {
    totalStockValue += (p.price * p.stock);
    p.reorderLevel = p.reorderLevel ?? window.globalLowStockThreshold ?? 10;

    if (p.stock <= 0) {
      outOfStockCount++;
    } else if (p.stock <= p.reorderLevel) {
      lowStockCount++;
      window.globalStockHeap.insert(p);
    } else {
      inStockCount++;
    }
  });

  // Extract all critical items to paginate
  const allCriticalItems = [];
  while (!window.globalStockHeap.isEmpty()) {
    allCriticalItems.push(window.globalStockHeap.extractMin());
  }
  // Re-insert into globalStockHeap so other parts of the application can still use it
  allCriticalItems.forEach(item => window.globalStockHeap.insert(item));

  // Paginated Low Stock rendering
  const totalLowStockPages = Math.ceil(allCriticalItems.length / dashboardLowStockPageSize) || 1;
  if (dashboardLowStockCurrentPage > totalLowStockPages) {
    dashboardLowStockCurrentPage = totalLowStockPages;
  }
  const lowStockStartIdx = (dashboardLowStockCurrentPage - 1) * dashboardLowStockPageSize;
  const lowStockEndIdx = Math.min(lowStockStartIdx + dashboardLowStockPageSize, allCriticalItems.length);
  const lowStockPageItems = allCriticalItems.slice(lowStockStartIdx, lowStockEndIdx);

  lowStockListEl.innerHTML = '';
  if (allCriticalItems.length === 0) {
    lowStockListEl.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px;">No low stock items</td></tr>`;
  } else {
    lowStockPageItems.forEach((p, index) => {
      const row = document.createElement('tr');
      row.innerHTML = `
        <td>${lowStockStartIdx + index + 1}</td>
        <td><strong>${escapeHtml(p.name)}</strong></td>
        <td><span class="category-pill">${escapeHtml(p.category || 'General')}</span></td>
        <td style="color: #f59e0b; font-weight: bold;">${p.stock}</td>
        <td>${escapeHtml(p.unit || 'pcs')}</td>
        <td style="text-align: right;">${p.reorderLevel}</td>
      `;
      lowStockListEl.appendChild(row);
    });
  }

  const lowStockFooter = document.querySelector('.low-stock-panel .table-footer span');
  if (lowStockFooter) {
    if (allCriticalItems.length === 0) {
      lowStockFooter.textContent = 'Showing 0 to 0 of 0 entries';
    } else {
      lowStockFooter.textContent = `Showing ${lowStockStartIdx + 1} to ${lowStockEndIdx} of ${allCriticalItems.length} entries`;
    }
  }

  renderDashboardLowStockPagination(dashboardLowStockCurrentPage, totalLowStockPages);

  // 2. Sales and Transaction stats
  const todayRange = getLocalDayRange();
  const yesterdayRange = getPreviousLocalDayRange();
  let salesToday = 0;
  let salesYesterday = 0;

  transactionsList.forEach(t => {
    const transactionDate = getTransactionDate(t, true);
    if (isDateInRange(transactionDate, todayRange.start, todayRange.end)) {
      salesToday += t.total;
    } else if (isDateInRange(transactionDate, yesterdayRange.start, yesterdayRange.end)) {
      salesYesterday += t.total;
    }
  });

  // 3. Update Stat Cards
  const statValues = document.querySelectorAll('#view-dashboard .stat-card__value');
  if (statValues.length >= 4) {
    statValues[0].textContent = formatCurrency(salesToday);
    statValues[1].textContent = products.length.toString();
    statValues[2].textContent = lowStockCount.toString();
    statValues[3].textContent = formatCurrency(totalStockValue);
  }

  // 3.1 Update Sales Delta
  const statDeltaEl = document.querySelector('#view-dashboard .stat-card__delta');
  if (statDeltaEl) {
    let deltaText = '+0% vs yesterday';
    let deltaClass = 'stat-card__delta--up';
    let arrowPath = 'm18 15-6-6-6 6'; // up arrow
    
    if (salesYesterday > 0) {
      const pctChange = ((salesToday - salesYesterday) / salesYesterday * 100);
      deltaText = (pctChange >= 0 ? '+' : '') + pctChange.toFixed(1) + '% vs yesterday';
      deltaClass = pctChange >= 0 ? 'stat-card__delta--up' : 'stat-card__delta--down';
      if (pctChange < 0) {
        arrowPath = 'm18 9-6 6-6-6'; // down arrow
      }
    } else if (salesToday > 0) {
      deltaText = '+100% vs yesterday';
      deltaClass = 'stat-card__delta--up';
    }
    
    statDeltaEl.textContent = '';
    statDeltaEl.classList.remove('stat-card__delta--up', 'stat-card__delta--down');
    statDeltaEl.classList.add(deltaClass);
    // Re-add the SVG and text
    statDeltaEl.innerHTML = `
      <svg aria-hidden="true" viewbox="0 0 24 24">
        <path d="${arrowPath}"></path>
      </svg>
      ${deltaText}
    `;
  }

  // 4. Recent Transactions
  const recentTxEl = document.getElementById('dashboard-recent-transactions');
  if (recentTxEl) {
    const totalTxPages = Math.ceil(transactionsList.length / dashboardTransactionsPageSize) || 1;
    if (dashboardTransactionsCurrentPage > totalTxPages) {
      dashboardTransactionsCurrentPage = totalTxPages;
    }
    const txStartIdx = (dashboardTransactionsCurrentPage - 1) * dashboardTransactionsPageSize;
    const txEndIdx = Math.min(txStartIdx + dashboardTransactionsPageSize, transactionsList.length);
    const txPageItems = transactionsList.slice(txStartIdx, txEndIdx);

    recentTxEl.innerHTML = '';
    if (transactionsList.length === 0) {
      recentTxEl.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #94a3b8;">No recent transactions</td></tr>`;
    } else {
      txPageItems.forEach((tx, idx) => {
        const row = document.createElement('tr');
        const displayDate = getTransactionDateTimeText(tx);
        row.innerHTML = `
          <td>${txStartIdx + idx + 1}</td>
          <td><strong>${escapeHtml(tx.id)}</strong></td>
          <td><span class="category-pill">Sale</span></td>
          <td>${escapeHtml(tx.customer || 'Walk-in')}</td>
          <td><strong>${formatCurrency(tx.total)}</strong></td>
          <td style="color: #64748b;">${escapeHtml(displayDate)}</td>
          <td style="text-align: center;">
            <button class="table-action-btn" type="button" data-view-dummy-receipt data-trx-id="${escapeHtml(tx.id || tx.transactionNo || tx._pbId || '')}">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
            </button>
          </td>
        `;
        recentTxEl.appendChild(row);
      });
    }

    const txFooter = document.querySelector('.transactions-panel .table-footer span');
    if (txFooter) {
      if (transactionsList.length === 0) {
        txFooter.textContent = 'Showing 0 to 0 of 0 entries';
      } else {
        txFooter.textContent = `Showing ${txStartIdx + 1} to ${txEndIdx} of ${transactionsList.length} entries`;
      }
    }

    renderDashboardTransactionsPagination(dashboardTransactionsCurrentPage, totalTxPages);
  }

  if (typeof renderDashboardSalesSummaryChart === 'function') {
    renderDashboardSalesSummaryChart();
  }

  // 5. Stock Status Donut Chart
  const totalItems = products.length;
  if (totalItems > 0) {
    const donutSvg = document.querySelector('#view-dashboard .donut-chart-container svg');
    const donutLegend = document.querySelector('#view-dashboard .donut-legend');

    if (donutSvg && donutLegend) {
      const inStockPct = totalItems ? (inStockCount / totalItems) * 100 : 0;
      const lowStockPct = totalItems ? (lowStockCount / totalItems) * 100 : 0;
      const outStockPct = totalItems ? (outOfStockCount / totalItems) * 100 : 0;

      const circumference = 377; // 2 * pi * 60
      const inStockSize = (inStockPct / 100) * circumference;
      const lowStockSize = (lowStockPct / 100) * circumference;
      const outStockSize = (outStockPct / 100) * circumference;

      const circles = donutSvg.querySelectorAll('circle');
      if (circles.length >= 4) {
        circles[1].setAttribute('stroke-dasharray', `${inStockSize} ${circumference}`);
        circles[1].setAttribute('stroke-dashoffset', '0');

        circles[2].setAttribute('stroke-dasharray', `${lowStockSize} ${circumference}`);
        circles[2].setAttribute('stroke-dashoffset', `-${inStockSize}`);

        circles[3].setAttribute('stroke-dasharray', `${outStockSize} ${circumference}`);
        circles[3].setAttribute('stroke-dashoffset', `-${inStockSize + lowStockSize}`);
      }

      const texts = donutSvg.querySelectorAll('text');
      if (texts.length >= 3) {
        texts[1].textContent = totalItems.toString();
      }

      const listItems = donutLegend.querySelectorAll('li strong.val');
      if (listItems.length >= 3) {
        listItems[0].textContent = `${inStockCount} (${inStockPct.toFixed(1)}%)`;
        listItems[1].textContent = `${lowStockCount} (${lowStockPct.toFixed(1)}%)`;
        listItems[2].textContent = `${outOfStockCount} (${outStockPct.toFixed(1)}%)`;
      }
    }
  }

  // 6. Recent Activity
  const activityListEl = document.getElementById('recent-activity-list');
  if (activityListEl) {
    activityListEl.innerHTML = '';
    
    // Combine transactions and login history
    const combinedActivity = [];
    
    // Add transactions
    transactionsList.forEach(tx => {
      const date = getTransactionDate(tx, true);
      combinedActivity.push({
        type: 'transaction',
        data: tx,
        date: date
      });
    });
    
    // Add login history
    loginHistory.forEach(entry => {
      combinedActivity.push({
        type: 'loginHistory',
        data: entry,
        date: new Date(entry.timestamp)
      });
    });
    
    // Sort by date descending (newest first)
    combinedActivity.sort((a, b) => b.date.getTime() - a.date.getTime());
    
    // Take top 5
    const recentActivity = combinedActivity.slice(0, 5);
    
    if (recentActivity.length === 0) {
      activityListEl.innerHTML = `<div class="empty-state" style="padding: 20px; text-align: center; color: #94a3b8;">No recent activity</div>`;
    } else {
      recentActivity.forEach(item => {
        const div = document.createElement('div');
        div.className = 'activity-entry';
        
        if (item.type === 'transaction') {
          const tx = item.data;
          const displayDate = getTransactionDateTimeText(tx);
          div.innerHTML = `
            <span class="activity-entry__dot" aria-hidden="true"></span>
            <div class="activity-entry__body">
              <div class="activity-entry__title">Sale Completed - ${escapeHtml(tx.id)}</div>
              <div class="activity-entry__meta">Amount: ${formatCurrency(tx.total)} | Customer: ${escapeHtml(tx.customer || 'Walk-in')}</div>
              <div class="activity-entry__time">${escapeHtml(displayDate)}</div>
            </div>
          `;
        } else if (item.type === 'loginHistory') {
          const entry = item.data;
          const displayDate = item.date.toLocaleString();
          const eventType = entry.eventType === 'login' ? 'Logged In' : 'Logged Out';
          const eventColor = entry.eventType === 'login' ? '#10b981' : '#f59e0b';
          div.innerHTML = `
            <span class="activity-entry__dot" aria-hidden="true" style="background-color: ${eventColor};"></span>
            <div class="activity-entry__body">
              <div class="activity-entry__title">${escapeHtml(eventType)} - ${escapeHtml(entry.username)}</div>
              <div class="activity-entry__meta">Role: ${escapeHtml(entry.role)}</div>
              <div class="activity-entry__time">${escapeHtml(displayDate)}</div>
            </div>
          `;
        }
        
        activityListEl.appendChild(div);
      });
    }
  }

  // 7. Update Last Updated time for Donut chart
  const lastUpdatedEl = document.getElementById('stock-last-updated');
  if (lastUpdatedEl) {
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    lastUpdatedEl.textContent = `Last Updated: ${dateStr} ${hours}:${minutes} ${ampm}`;
  }
}

function renderDashboardLowStockPagination(currentPage, totalPages) {
  const container = document.getElementById('dashboard-low-stock-pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  if (currentPage === 1) prevBtn.disabled = true;
  prevBtn.addEventListener('click', () => {
    if (dashboardLowStockCurrentPage > 1) {
      dashboardLowStockCurrentPage--;
      updateDashboardStats();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i++) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn ${i === currentPage ? 'page-btn--active' : ''}`;
    pageBtn.textContent = i;
    pageBtn.addEventListener('click', () => {
      dashboardLowStockCurrentPage = i;
      updateDashboardStats();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  if (currentPage === totalPages) nextBtn.disabled = true;
  nextBtn.addEventListener('click', () => {
    if (dashboardLowStockCurrentPage < totalPages) {
      dashboardLowStockCurrentPage++;
      updateDashboardStats();
    }
  });
  container.appendChild(nextBtn);
}

function renderDashboardTransactionsPagination(currentPage, totalPages) {
  const container = document.getElementById('dashboard-transactions-pagination');
  if (!container) return;

  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  if (currentPage === 1) prevBtn.disabled = true;
  prevBtn.addEventListener('click', () => {
    if (dashboardTransactionsCurrentPage > 1) {
      dashboardTransactionsCurrentPage--;
      updateDashboardStats();
    }
  });
  container.appendChild(prevBtn);

  for (let i = 1; i <= totalPages; i++) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn ${i === currentPage ? 'page-btn--active' : ''}`;
    pageBtn.textContent = i;
    pageBtn.addEventListener('click', () => {
      dashboardTransactionsCurrentPage = i;
      updateDashboardStats();
    });
    container.appendChild(pageBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  if (currentPage === totalPages) nextBtn.disabled = true;
  nextBtn.addEventListener('click', () => {
    if (dashboardTransactionsCurrentPage < totalPages) {
      dashboardTransactionsCurrentPage++;
      updateDashboardStats();
    }
  });
  container.appendChild(nextBtn);
}

/**
 * Setup Dashboard specific events
 */
function setupDashboardEvents() {
  const refreshBtn = document.getElementById('dashboard-refresh-btn');
  const periodSelect = document.getElementById('sales-summary-period');
  
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.style.opacity = '0.5';
      try {
        if (dbReady) {
          await loadProductsFromDB();
          await loadTransactionsFromDB();
        }
        if (typeof updateDashboardStats === 'function') updateDashboardStats();
        showNotice('Dashboard refreshed successfully.', 'success');
      } catch (err) {
        console.error('Error refreshing dashboard:', err);
        showNotice('Failed to refresh dashboard.', 'error');
      } finally {
        refreshBtn.style.opacity = '1';
      }
    });
  }

  if (periodSelect) {
    periodSelect.addEventListener('change', () => {
      renderDashboardSalesSummaryChart();
    });
  }
}

/**
 * Setup Manual Sale Input Events
 */
function setupManualSaleEvents() {
  const addBtn = document.getElementById('sales-listing-add-btn');
  const modal = document.getElementById('sale-input-modal');
  const closeBtn = document.getElementById('sale-input-modal-close');
  const cancelBtn = document.getElementById('sale-input-modal-cancel');
  const form = document.getElementById('sale-input-form');
  const productInput = document.getElementById('sale-input-product');
  const priceInput = document.getElementById('sale-input-price');

  if (!addBtn || !modal || !form) return;

  function closeModal() {
    modal.classList.add('hidden');
    form.reset();
    document.getElementById('sale-input-edit-id').value = '';
    document.getElementById('sale-input-title').textContent = 'Add Manual Sale';
  }

  addBtn.addEventListener('click', () => {
    // Set default date to now
    const now = new Date();
    const tzOffset = now.getTimezoneOffset() * 60000;
    const localISOTime = (new Date(now - tzOffset)).toISOString().slice(0, 16);
    document.getElementById('sale-input-date').value = localISOTime;
    
    document.getElementById('sale-input-edit-id').value = '';
    document.getElementById('sale-input-title').textContent = 'Add Manual Sale';
    
    modal.classList.remove('hidden');
  });

  closeBtn.addEventListener('click', closeModal);
  cancelBtn.addEventListener('click', closeModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const finishWorkflow = beginDataWorkflow();
    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    try {
      const dateVal = document.getElementById('sale-input-date').value;
      const productName = productInput.value.trim();
      const price = parseFloat(priceInput.value);
      const qty = parseFloat(document.getElementById('sale-input-qty').value);
      const discount = parseFloat(document.getElementById('sale-input-discount').value) || 0;
      const status = document.getElementById('sale-input-status').value;
      const editId = document.getElementById('sale-input-edit-id').value;

      if (!productName) throw new Error('Product/Service Name is required');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('Quantity must be a finite number greater than 0');
      if (!Number.isFinite(price) || price < 0) throw new Error('Price must be a finite non-negative number');
      if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw new Error('Discount must be from 0 to 100 percent');
      if (!dateVal || Number.isNaN(new Date(dateVal).getTime())) throw new Error('Enter a valid sale date.');
      assertBusinessDatasetsWritable([BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS]);

      const totalAmount = (price * qty) * (1 - discount / 100);

      await runSerializedInventoryWorkflow(async () => {
        let existingTx = null;
        let transactionMethod = 'POST';
        let transactionUrl = '/api/collections/transactions/records';
        let transactionPayload;
        let movement = null;

        if (editId) {
          existingTx = transactionsList.find(t => String(t.id) === String(editId));
          if (
            !existingTx?._pbId
            || !String(existingTx.transactionNo || existingTx.id || '').startsWith('TRX-MANUAL-')
          ) {
            throw new Error('Only manual sales can be edited.');
          }
          const recordedPayment = Number(existingTx.payment || 0);
          const totalChanged = Math.abs(Number(existingTx.total || 0) - totalAmount) > 0.000001;
          const statusChanged = String(existingTx.paymentStatus || '') !== String(status || '');
          if (recordedPayment > 0 && (totalChanged || statusChanged)) {
            throw new Error('A sale with a recorded payment cannot change its amount or payment status. Record a reversal or refund instead.');
          }
          const updatedItems = [...(existingTx.items || [])];
          const previousMetadata = updatedItems[0] || {};
          const nextOccurredAt = new Date(dateVal).toISOString();
          const previousSaleDate = saleDates.getTransactionSaleDate(existingTx);
          const nextSaleDate = saleDates.validateSaleDate(saleDates.getStoreDate(nextOccurredAt));
          const dueDate = saleDates.getStoreDate(getAccountsReceivableMeta(existingTx).dueDate);
          if (dueDate && dueDate < nextSaleDate) throw new Error('Sale date cannot be after the invoice due date.');
          const recordedAt = saleDates.getTransactionRecordedAt(existingTx);
          const initialPayment = Number(previousMetadata.initialPayment ?? recordedPayment);
          const previousPaymentDate = existingTx.paymentReceivedAt || previousMetadata.paymentReceivedAt
            || (initialPayment > 0 ? existingTx.occurredAt || existingTx.createdAt : '');
          const paymentReceivedAt = parseAppDate(previousPaymentDate)?.toISOString() || '';
          const previousHistory = Array.isArray(previousMetadata.dateCorrectionHistory)
            ? previousMetadata.dateCorrectionHistory : [];
          const editor = db.getAuthUser() || currentUser || {};
          const updatedItem = {
            ...previousMetadata,
            _pbId: 'manual-item',
            id: 'manual-item',
            name: productName,
            price,
            qty,
            discount,
            unit: 'unit',
            paymentStatus: status,
            saleDate: nextSaleDate,
            ...(recordedAt ? { recordedAt } : {}),
            ...(paymentReceivedAt ? { paymentReceivedAt } : {}),
            dateCorrectionHistory: previousSaleDate !== nextSaleDate ? [...previousHistory, {
              oldDate: previousSaleDate,
              newDate: nextSaleDate,
              changedAt: new Date().toISOString(),
              changedBy: String(editor.fullname || editor.username || editor.email || editor.id || 'Admin').slice(0, 120),
              changedById: editor.id || '',
              reason: 'Manual sale date edited',
            }] : previousHistory,
          };
          if (updatedItems.length) updatedItems[0] = updatedItem;
          else updatedItems.push(updatedItem);
          transactionPayload = {
            occurredAt: nextOccurredAt,
            ...(recordedAt ? { recordedAt } : {}),
            ...(paymentReceivedAt ? { paymentReceivedAt } : {}),
            receiptHtml: '',
            total: totalAmount,
            payment: status === 'Paid' ? totalAmount : recordedPayment,
            paymentStatus: status,
            change: 0,
            items: updatedItems,
          };
          if (existingTx.paymentStatus !== status) {
            movement = buildAccountsReceivableStatusMovement(
              { ...existingTx, ...transactionPayload },
              Number(existingTx.payment || 0),
              status,
            );
          } else if (
            status === 'Unpaid'
            && Number(existingTx.total || 0) !== Number(totalAmount)
          ) {
            movement = normalizeReportMovement({
              eventKey: `ar:${existingTx._pbId}:adjusted:${Date.now()}`,
              type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
              action: 'Receivable Adjusted',
              date: new Date(),
              source: 'Manual Sale',
              reference: getInvoiceNo(existingTx),
              party: existingTx.customer || 'Walk-in Customer',
              method: existingTx.method || 'Cash',
              details: `Manual sale total changed from ${formatCurrency(existingTx.total)} to ${formatCurrency(totalAmount)}`,
              amount: Math.abs(Number(totalAmount) - Number(existingTx.total || 0)),
              balance: totalAmount,
              status: 'Unpaid',
            });
          }
          transactionMethod = 'PATCH';
          transactionUrl = `/api/collections/transactions/records/${existingTx._pbId}`;
        } else {
          const transactionNo = `TRX-MANUAL-${Date.now()}`;
          transactionPayload = {
            transactionNo,
            customer: 'Walk-in Customer',
            cashier: currentUser ? currentUser.username : 'Admin',
            method: 'Cash',
            itemsCount: 1,
            status: 'Completed',
            paymentStatus: status,
            total: totalAmount,
            payment: status === 'Paid' ? totalAmount : 0,
            change: 0,
            occurredAt: new Date(dateVal).toISOString(),
            items: [{
              _pbId: 'manual-item',
              id: 'manual-item',
              name: productName,
              price,
              qty,
              discount,
              unit: 'unit',
              paymentStatus: status,
            }],
          };
          if (status === 'Unpaid') {
            movement = normalizeReportMovement({
              eventKey: `ar:${transactionNo}:created`,
              type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
              action: 'Credit Sale',
              date: new Date(dateVal),
              source: 'Manual Sale',
              reference: transactionNo,
              party: 'Walk-in Customer',
              method: 'Cash',
              details: 'Manual unpaid sale',
              amount: totalAmount,
              balance: totalAmount,
              status: 'Unpaid',
            });
          }
        }

        const nextReportMovements = cloneJsonValue(reportMovementRecords, []);
        if (movement) nextReportMovements.push(movement);
        const batchResults = await executeSerializedBusinessBatch([
          {
            method: transactionMethod,
            url: transactionUrl,
            body: transactionPayload,
          },
          makeBusinessDataBatchRequest(
            BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
            nextReportMovements,
          ),
        ]);
        if (!batchResults?.[0]?.body?.id) {
          throw new Error('PocketBase did not confirm the manual sale.');
        }
        if (existingTx) Object.assign(existingTx, transactionPayload);
        reportMovementRecords = nextReportMovements;
        acceptBatchSavedBusinessDataset(
          BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
          reportMovementRecords,
        );
      });

      closeModal();
      await loadTransactionsFromDB();
      salesListingCurrentPage = 1;
      updateSalesListingStats();
      renderSalesListingTable();
      if (typeof updateDashboardStats === 'function') updateDashboardStats();
      refreshReportsView();
      showNotice(editId ? 'Manual sale updated successfully!' : 'Manual sale added successfully!', 'success');
    } catch (err) {
      console.error('Manual sale error:', err);
      showNotice(err.message || 'Failed to add sale', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save Sale';
      finishWorkflow();
    }
  });
}

function openSalesListingEditModal(txId) {
  const tx = transactionsList.find(t => String(t.id) === String(txId));
  if (!tx || !tx.items || tx.items.length === 0) return;
  if (!String(tx.transactionNo || '').startsWith('TRX-MANUAL-')) {
    showNotice('Completed POS sales cannot be edited because that would bypass inventory history.', 'error');
    return;
  }
  
  const item = tx.items[0];
  
  const modal = document.getElementById('sale-input-modal');
  if (!modal) {
    showNotice('Sale editing modal is not available in this view.', 'info');
    return;
  }
  document.getElementById('sale-input-edit-id').value = tx.id;
  document.getElementById('sale-input-title').textContent = 'Edit Sale';
  
  const txDate = getTransactionDate(tx, true);
  const tzOffset = txDate.getTimezoneOffset() * 60000;
  const localISOTime = (new Date(txDate - tzOffset)).toISOString().slice(0, 16);
  document.getElementById('sale-input-date').value = localISOTime;
  
  document.getElementById('sale-input-product').value = item.name || '';
  document.getElementById('sale-input-price').value = item.price || 0;
  document.getElementById('sale-input-qty').value = item.qty || 1;
  document.getElementById('sale-input-discount').value = item.discount || 0;
}

const RECEIVING_INVENTORY_STORAGE_KEY = BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY;
const SUPPLIERS_STORAGE_KEY = BUSINESS_DATASET_KEYS.SUPPLIERS;
const APV_STORAGE_KEY = BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS;
const REPORT_MOVEMENTS_STORAGE_KEY = BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS;
const REPORT_MOVEMENT_TYPES = Object.freeze({
  RECEIVING: 'Receiving Inventory',
  RECEIVABLE: 'Accounts Receivable',
  PAYABLE: 'Accounts Payable',
});

function readJsonStorage(key, fallback) {
  return readBusinessDataset(key, fallback);
}

function writeJsonStorage(key, value) {
  return persistBusinessDataset(key, value);
}

function normalizeLookup(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function formatInputDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOffset).toISOString().slice(0, 10);
}

function parseDateValue(value) {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getSupplierDisplayName(sup = {}) {
  if (sup.type === 'Company') return String(sup.lastName || sup.firstName || '').trim();
  return String(`${sup.firstName || ''}, ${sup.lastName || ''}`).replace(/^,\s*|,\s*$/g, '').trim() || String(sup.lastName || sup.firstName || '').trim();
}

function getSupplierByName(name) {
  const target = normalizeLookup(name);
  if (!target) return null;
  return suppliersData.find(sup => normalizeLookup(getSupplierDisplayName(sup)) === target) || null;
}

function ensureSupplierRecord(name, terms = 0, { persist = true } = {}) {
  const supplierName = String(name || '').trim();
  const existing = getSupplierByName(supplierName);
  if (existing) {
    existing.terms = Number(terms || existing.terms || 0);
    return existing;
  }

  const newId = suppliersData.length ? Math.max(...suppliersData.map(s => Number(s.id) || 0)) + 1 : 1;
  const supplier = {
    id: newId,
    type: 'Company',
    firstName: '',
    lastName: supplierName,
    gender: '',
    terms: Number(terms || 0),
    phone: '',
    tel: '',
    email: '',
    address: '',
    city: '',
    notes: '',
    status: 'Open',
  };
  suppliersData.push(supplier);
  if (persist) persistSuppliers();
  return supplier;
}

function persistSuppliers({ save = true } = {}) {
  const unique = [];
  const seen = new Set();
  suppliersData.forEach(sup => {
    const key = normalizeLookup(getSupplierDisplayName(sup)) || String(sup.id);
    if (seen.has(key)) return;
    seen.add(key);
    unique.push(sup);
  });
  suppliersData = unique;
  return save ? writeJsonStorage(SUPPLIERS_STORAGE_KEY, suppliersData) : null;
}

function persistReceivingInventoryData({ save = true } = {}) {
  const byCtrl = new Map();
  receivingInventoryData.forEach(record => {
    const ctrlNo = String(record.ctrlNo || '').trim();
    if (!ctrlNo) return;
    byCtrl.set(normalizeLookup(ctrlNo), { ...record, ctrlNo });
  });
  receivingInventoryData = Array.from(byCtrl.values()).sort((a, b) => {
    const dateA = new Date(a.purchaseDate || a.date || a.created || 0).getTime() || 0;
    const dateB = new Date(b.purchaseDate || b.date || b.created || 0).getTime() || 0;
    return dateB - dateA;
  });
  return save ? writeJsonStorage(RECEIVING_INVENTORY_STORAGE_KEY, receivingInventoryData) : null;
}

function getReceivingStatus(record) {
  if (record.voided) return 'Voided';
  if (record.paid) return 'Paid';
  const due = parseDateValue(record.dueDate) || new Date(record.dueDate || '');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return due instanceof Date && !Number.isNaN(due.getTime()) && due < today ? 'Overdue' : 'Unpaid';
}

function getPurchaseNetDue(record) {
  return record.paid ? 0 : Number(record.netDue ?? record.total ?? 0);
}

function buildUnpaidPurchasesFromReceiving() {
  return receivingInventoryData
    .filter(record => !record.voided && !record.paid && getPurchaseNetDue(record) > 0)
    .map(record => ({
      id: record.ctrlNo,
      dueDate: record.dueDate || record.purchaseDate || record.date || '',
      supplier: record.supplier || '',
      status: getReceivingStatus(record),
      total: Number(record.total || 0),
      netDue: getPurchaseNetDue(record),
      sourceRecord: record,
    }));
}

function refreshAccountingViews() {
  unpaidPurchases = buildUnpaidPurchasesFromReceiving();
  renderReceivingListTable();
  renderSupplierListTable();
  if (selectedSupplierId) renderSupplierReceivingInventory(selectedSupplierId);
  renderUnpaidPurchases();
  renderApvListTable();
  if (typeof refreshReportsView === 'function') refreshReportsView();
}

let reportMovementRecords = readJsonStorage(REPORT_MOVEMENTS_STORAGE_KEY, []);
if (!Array.isArray(reportMovementRecords)) reportMovementRecords = [];

function persistReportMovementRecords({ save = true } = {}) {
  reportMovementRecords.sort((left, right) => {
    const leftDate = parseAppDate(left?.date || left?.createdAt)?.getTime() || 0;
    const rightDate = parseAppDate(right?.date || right?.createdAt)?.getTime() || 0;
    return rightDate - leftDate;
  });
  return save ? writeJsonStorage(REPORT_MOVEMENTS_STORAGE_KEY, reportMovementRecords) : null;
}

function normalizeReportMovement(payload = {}) {
  const now = new Date();
  const movementDate = parseAppDate(payload.date) || now;
  return {
    id: String(payload.id || `RM-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    eventKey: String(payload.eventKey || ''),
    type: String(payload.type || ''),
    action: String(payload.action || 'Movement'),
    date: movementDate.toISOString(),
    createdAt: String(payload.createdAt || now.toISOString()),
    source: String(payload.source || ''),
    reference: String(payload.reference || ''),
    relatedReference: String(payload.relatedReference || ''),
    party: String(payload.party || ''),
    method: String(payload.method || ''),
    details: String(payload.details || ''),
    quantity: Number(payload.quantity || 0),
    amount: Number(payload.amount || 0),
    balance: Math.max(0, Number(payload.balance || 0)),
    status: String(payload.status || ''),
    dueDate: String(payload.dueDate || ''),
    recordedBy: String(payload.recordedBy || currentUser?.username || 'System'),
  };
}

function buildAccountsReceivableStatusMovement(transaction, previousPayment, newStatus) {
  const total = Number(transaction?.total || 0);
  const nextPayment = Number(transaction?.payment || 0);
  if (newStatus === 'Paid' && previousPayment < total) {
    return normalizeReportMovement({
      eventKey: `ar:${transaction._pbId || transaction.id}:paid:${Date.now()}`,
      type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
      action: 'Customer Payment',
      date: new Date(),
      source: 'Sales Status',
      reference: getInvoiceNo(transaction),
      party: transaction.customer || 'Walk-in Customer',
      method: transaction.method || 'Payment',
      details: 'Invoice marked paid',
      amount: Math.max(0, total - Number(previousPayment || 0)),
      balance: 0,
      status: 'Paid',
    });
  } else if (newStatus === 'Unpaid') {
    return normalizeReportMovement({
      eventKey: `ar:${transaction._pbId || transaction.id}:reopened:${Date.now()}`,
      type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
      action: 'Balance Reopened',
      date: new Date(),
      source: 'Sales Status',
      reference: getInvoiceNo(transaction),
      party: transaction.customer || 'Walk-in Customer',
      method: transaction.method || '',
      details: 'Invoice status changed to unpaid',
      amount: Math.max(0, total - nextPayment),
      balance: Math.max(0, total - nextPayment),
      status: 'Unpaid',
    });
  }
  return null;
}

async function saveTransactionPaymentStatus(transaction, newStatus) {
  const transactionPbId = String(transaction?._pbId || '');
  const transactionDisplayId = String(transaction?.id || '');
  const finishWorkflow = beginDataWorkflow();
  try {
    return await runSerializedInventoryWorkflow(async () => {
      const liveTransaction = transactionsList.find(candidate =>
        (transactionPbId && String(candidate._pbId || '') === transactionPbId)
        || (!transactionPbId && String(candidate.id || '') === transactionDisplayId));
      if (!dbReady || !db.isAuthenticated() || !liveTransaction?._pbId) {
        throw new Error('PocketBase is not connected. The transaction status was not changed.');
      }
      assertBusinessDatasetsWritable([BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS]);
      const currentStatus = String(liveTransaction.paymentStatus || '').toLowerCase();
      const previousPayment = Number(liveTransaction.payment || 0);
      const total = Number(liveTransaction.total || 0);
      const normalizedNewStatus = String(newStatus || '').toLowerCase();
      const statusAlreadyConsistent = currentStatus === normalizedNewStatus;
      const balanceAlreadyConsistent = normalizedNewStatus === 'paid'
        ? previousPayment >= total
        : previousPayment < total;
      if (statusAlreadyConsistent && balanceAlreadyConsistent) return true;

      if (newStatus === 'Unpaid' && previousPayment > 0) {
        throw new Error('A transaction with a recorded payment cannot be reopened. Record a reversal or refund instead.');
      }
      const nextPayment = newStatus === 'Paid' ? total : previousPayment;
      const nextChange = newStatus === 'Paid' ? 0 : Number(liveTransaction.change || 0);
      const updatedItems = (liveTransaction.items || []).map((item, index) => (
        index === 0 ? { ...item, paymentStatus: newStatus } : { ...item }
      ));
      const payload = {
        paymentStatus: newStatus,
        payment: nextPayment,
        change: nextChange,
        items: updatedItems,
      };
      const previewTransaction = { ...liveTransaction, ...payload };
      const movement = buildAccountsReceivableStatusMovement(
        previewTransaction,
        previousPayment,
        newStatus,
      );
      const nextReportMovements = cloneJsonValue(reportMovementRecords, []);
      if (movement) nextReportMovements.push(movement);

      await executeSerializedBusinessBatch([
        {
          method: 'PATCH',
          url: `/api/collections/transactions/records/${liveTransaction._pbId}`,
          body: payload,
        },
        makeBusinessDataBatchRequest(
          BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
          nextReportMovements,
        ),
      ]);

      Object.assign(liveTransaction, payload);
      if (transaction !== liveTransaction) Object.assign(transaction, payload);
      reportMovementRecords = nextReportMovements;
      acceptBatchSavedBusinessDataset(
        BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
        reportMovementRecords,
      );
      transactionIndex.rebuild(transactionsList, ['method', 'status']);
      try {
        if (typeof refreshReportsView === 'function') refreshReportsView();
      } catch (renderError) {
        console.error('[app] Transaction status saved, but reports could not refresh:', renderError);
      }
      return true;
    });
  } catch (err) {
    console.error('[app] Transaction status update failed:', err);
    showNotice(err.message || 'The transaction status could not be saved.', 'error');
    return false;
  } finally {
    finishWorkflow();
  }
}

function addReportMovement(payload, { refresh = false, persist = true } = {}) {
  const movement = normalizeReportMovement(payload);
  if (movement.eventKey && reportMovementRecords.some(record => record.eventKey === movement.eventKey)) {
    return null;
  }
  reportMovementRecords.push(movement);
  persistReportMovementRecords({ save: persist });
  if (refresh && typeof refreshReportsView === 'function') refreshReportsView();
  return movement;
}

function addSeedReportMovement(payload) {
  const movement = normalizeReportMovement(payload);
  if (!movement.eventKey || reportMovementRecords.some(record => record.eventKey === movement.eventKey)) return false;
  reportMovementRecords.push(movement);
  return true;
}

function getReceivingMovementDetails(record = {}) {
  const items = Array.isArray(record.items) ? record.items : [];
  const quantity = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const linesLabel = `${items.length} product line${items.length === 1 ? '' : 's'}`;
  const quantityLabel = quantity ? `, ${quantity.toLocaleString()} unit${quantity === 1 ? '' : 's'}` : '';
  return `${linesLabel}${quantityLabel}${record.remarks ? ` - ${record.remarks}` : ''}`;
}

function syncReportMovementsFromSources() {
  // Whole-dataset accounting workflows stage changes in memory before their
  // PocketBase batch commits. Never backfill from those staged globals.
  if (
    activeDataWorkflowCount > 0
    || String(db.getAuthUser()?.role || '').toLowerCase() !== 'admin'
  ) return;
  let changed = false;
  const apvSource = Array.isArray(apvRecords) ? apvRecords : [];

  (Array.isArray(receivingInventoryData) ? receivingInventoryData : []).forEach(record => {
    const reference = String(record.ctrlNo || '');
    if (!reference) return;
    const date = record.created || record.purchaseDate || record.date || new Date().toISOString();
    const quantity = (record.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0);
    changed = addSeedReportMovement({
      eventKey: `receiving:${reference}:received`,
      type: REPORT_MOVEMENT_TYPES.RECEIVING,
      action: 'Inventory Received',
      date,
      source: 'Receiving',
      reference,
      party: record.supplier || '',
      method: record.paymentMode || '',
      details: getReceivingMovementDetails(record),
      quantity,
      amount: Number(record.total || 0),
      balance: getPurchaseNetDue(record),
      status: record.posted ? 'Posted' : 'Draft',
      dueDate: record.dueDate || '',
    }) || changed;

    const hasApv = apvSource.some(voucher => normalizeLookup(voucher.purchaseCtrl) === normalizeLookup(reference));
    const originatedAsPayable = !record.paid
      || Number(record.originalNetDue || 0) > 0
      || hasApv
      || /payable|apv|partial/i.test(String(record.paymentMode || ''));
    if (originatedAsPayable) {
      changed = addSeedReportMovement({
        eventKey: `ap:${reference}:created`,
        type: REPORT_MOVEMENT_TYPES.PAYABLE,
        action: 'Payable Created',
        date,
        source: 'Receiving',
        reference,
        relatedReference: reference,
        party: record.supplier || '',
        method: 'Accounts Payable',
        details: `Credit purchase from receiving ${reference}`,
        amount: Number(record.total || 0),
        balance: Number(record.total || 0),
        status: 'Open',
        dueDate: record.dueDate || '',
      }) || changed;
    }

    if (record.voided) {
      const hasReceivingVoid = reportMovementRecords.some(movement =>
        movement.type === REPORT_MOVEMENT_TYPES.RECEIVING
        && movement.action === 'Receiving Voided'
        && normalizeLookup(movement.reference) === normalizeLookup(reference));
      if (!hasReceivingVoid) {
        changed = addSeedReportMovement({
          eventKey: `receiving:${reference}:voided`,
          type: REPORT_MOVEMENT_TYPES.RECEIVING,
          action: 'Receiving Voided',
          date: record.voidedAt || record.updatedAt || date,
          source: 'Receiving',
          reference,
          party: record.supplier || '',
          method: record.paymentMode || '',
          details: `Inventory quantities reversed - ${getReceivingMovementDetails(record)}`,
          quantity: -quantity,
          amount: -Number(record.total || 0),
          balance: 0,
          status: 'Voided',
        }) || changed;
      }

      if (originatedAsPayable) {
        const hasPayableVoid = reportMovementRecords.some(movement =>
          movement.type === REPORT_MOVEMENT_TYPES.PAYABLE
          && movement.action === 'Payable Voided'
          && normalizeLookup(movement.relatedReference || movement.reference) === normalizeLookup(reference));
        if (!hasPayableVoid) {
          changed = addSeedReportMovement({
            eventKey: `ap:${reference}:voided`,
            type: REPORT_MOVEMENT_TYPES.PAYABLE,
            action: 'Payable Voided',
            date: record.voidedAt || record.updatedAt || date,
            source: 'Receiving',
            reference,
            relatedReference: reference,
            party: record.supplier || '',
            method: 'Accounts Payable',
            details: 'Outstanding supplier balance removed with voided receiving',
            amount: -Number(record.originalNetDue || record.total || 0),
            balance: 0,
            status: 'Voided',
          }) || changed;
        }
      }
    }
  });

  (Array.isArray(transactionsList) ? transactionsList : []).forEach(transaction => {
    if (!isAccountsReceivableMovement(transaction)) return;
    const row = getAccountsReceivableRow(transaction);
    changed = addSeedReportMovement({
      eventKey: `ar:${row.id}:created`,
      type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
      action: 'Credit Sale',
      date: getTransactionDate(transaction, true) || new Date(),
      source: 'POS',
      reference: row.invoiceNo,
      party: row.customer,
      method: row.method,
      details: `Due ${formatShortDate(row.dueDate)}`,
      amount: row.netDue > 0 ? row.netDue : row.total,
      balance: row.netDue,
      status: row.accountStatus,
      dueDate: row.dueDate?.toISOString?.() || '',
    }) || changed;

    const hasRecordedCollection = reportMovementRecords.some(record =>
      record.type === REPORT_MOVEMENT_TYPES.RECEIVABLE
      && record.action === 'Customer Payment'
      && normalizeLookup(record.reference) === normalizeLookup(row.invoiceNo));
    if (row.netDue <= 0 && !hasRecordedCollection) {
      changed = addSeedReportMovement({
        eventKey: `ar:${row.id}:paid`,
        type: REPORT_MOVEMENT_TYPES.RECEIVABLE,
        action: 'Customer Payment',
        date: transaction.updatedAt || getTransactionDate(transaction, true) || new Date(),
        source: 'Accounts Receivable',
        reference: row.invoiceNo,
        party: row.customer,
        method: row.method || 'Payment',
        details: 'Paid receivable backfilled from the existing invoice',
        amount: row.total,
        balance: 0,
        status: 'Paid',
      }) || changed;
    }
  });

  apvSource.forEach(record => {
    const reference = String(record.ctrlNo || '');
    if (!reference) return;
    changed = addSeedReportMovement({
      eventKey: `ap:${reference}:payment`,
      type: REPORT_MOVEMENT_TYPES.PAYABLE,
      action: 'Supplier Payment',
      date: record.createdAt || record.date || record.created || new Date(),
      source: 'AP Voucher',
      reference,
      relatedReference: record.purchaseCtrl || '',
      party: record.payee || '',
      method: record.paymentMethod || 'Payment',
      details: record.description || `Payment for ${record.purchaseCtrl || 'payable'}`,
      amount: Number(record.paymentTotal || 0),
      balance: Number(record.netDue || 0),
      status: record.paid ? 'Paid' : 'Partial',
    }) || changed;
  });

  if (changed) persistReportMovementRecords();
}

function getReportMovementDate(record) {
  if (record?.type === REPORT_MOVEMENT_TYPES.RECEIVABLE && record.action === 'Credit Sale') {
    const references = [record.reference, record.relatedReference].map(normalizeLookup).filter(Boolean);
    const transaction = transactionsList.find(candidate =>
      [candidate.id, candidate.transactionNo, candidate._pbId, getInvoiceNo(candidate)]
        .some(reference => references.includes(normalizeLookup(reference))));
    const saleDate = transaction && getTransactionDate(transaction);
    if (saleDate) return saleDate;
  }
  return parseAppDate(record?.date || record?.createdAt);
}

function getReportMovementsByType(type) {
  syncReportMovementsFromSources();
  const { start, end } = getReportsDateRange();
  return reportMovementRecords.filter(record => {
    const date = getReportMovementDate(record);
    return record.type === type && isDateInRange(date, start, end);
  });
}

let riEntryCurrentPage = 1;
const riEntryPageSize = 20;

function updateReceivingEntryPagination() {
  const tbody = document.getElementById('ri-items-body');
  const infoEl = document.getElementById('ri-entry-entries-info');
  const container = document.getElementById('ri-entry-pagination');
  if (!tbody) return;

  const rows = Array.from(tbody.querySelectorAll('tr'));
  const totalEntries = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / riEntryPageSize));

  if (riEntryCurrentPage > totalPages) riEntryCurrentPage = totalPages;
  if (riEntryCurrentPage < 1) riEntryCurrentPage = 1;

  const startIndex = (riEntryCurrentPage - 1) * riEntryPageSize;
  const endIndex = startIndex + riEntryPageSize;

  rows.forEach((row, idx) => {
    if (idx >= startIndex && idx < endIndex) {
      row.style.display = '';
    } else {
      row.style.display = 'none';
    }
  });

  if (infoEl) {
    if (totalEntries === 0) {
      infoEl.textContent = 'Showing 0 to 0 of 0 entries';
    } else {
      const showingTo = Math.min(endIndex, totalEntries);
      infoEl.textContent = `Showing ${startIndex + 1} to ${showingTo} of ${totalEntries} entries`;
    }
  }

  if (!container) return;
  container.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  prevBtn.disabled = riEntryCurrentPage === 1;
  prevBtn.addEventListener('click', () => {
    if (riEntryCurrentPage > 1) {
      riEntryCurrentPage -= 1;
      updateReceivingEntryPagination();
    }
  });
  container.appendChild(prevBtn);

  const maxButtons = 7;
  let startPage = Math.max(1, riEntryCurrentPage - Math.floor(maxButtons / 2));
  let endPage = Math.min(totalPages, startPage + maxButtons - 1);
  if (endPage - startPage + 1 < maxButtons) {
    startPage = Math.max(1, endPage - maxButtons + 1);
  }

  if (startPage > 1) {
    const firstBtn = document.createElement('button');
    firstBtn.className = 'page-btn';
    firstBtn.textContent = '1';
    firstBtn.addEventListener('click', () => {
      riEntryCurrentPage = 1;
      updateReceivingEntryPagination();
    });
    container.appendChild(firstBtn);

    if (startPage > 2) {
      const dots = document.createElement('span');
      dots.style.cssText = 'padding: 0 4px; display: flex; align-items: center; color: #94a3b8; font-size: 11px;';
      dots.textContent = '...';
      container.appendChild(dots);
    }
  }

  for (let i = startPage; i <= endPage; i += 1) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn${i === riEntryCurrentPage ? ' page-btn--active' : ''}`;
    pageBtn.textContent = String(i);
    pageBtn.addEventListener('click', () => {
      riEntryCurrentPage = i;
      updateReceivingEntryPagination();
    });
    container.appendChild(pageBtn);
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      const dots = document.createElement('span');
      dots.style.cssText = 'padding: 0 4px; display: flex; align-items: center; color: #94a3b8; font-size: 11px;';
      dots.textContent = '...';
      container.appendChild(dots);
    }
    const lastBtn = document.createElement('button');
    lastBtn.className = 'page-btn';
    lastBtn.textContent = String(totalPages);
    lastBtn.addEventListener('click', () => {
      riEntryCurrentPage = totalPages;
      updateReceivingEntryPagination();
    });
    container.appendChild(lastBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  nextBtn.disabled = riEntryCurrentPage === totalPages;
  nextBtn.addEventListener('click', () => {
    if (riEntryCurrentPage < totalPages) {
      riEntryCurrentPage += 1;
      updateReceivingEntryPagination();
    }
  });
  container.appendChild(nextBtn);
}

function updateReceivingInventoryTotals() {
  const tbody = document.getElementById('ri-items-body');
  
  let totalItems = 0;
  let totalAmount = 0;

  if (tbody) {
    const rows = tbody.querySelectorAll('tr');

    rows.forEach(row => {
      const productName = row.querySelector('.ri-input-product')?.value || '';
      const priceInput = row.querySelector('.ri-input-purchase-price');
      const qtyInput = row.querySelector('.ri-input-qty');
      const totalInput = row.querySelector('.ri-input-total');

      const price = parseFloat(priceInput?.value) || 0;
      const qty = parseFloat(qtyInput?.value) || 0;
      const rowTotal = Math.round(price * qty * 100) / 100;

      if (totalInput) {
        totalInput.value = rowTotal.toFixed(2);
      }

      if (String(productName).trim() || rowTotal > 0) totalItems += 1;
      totalAmount = roundMoney(totalAmount + rowTotal);
    });
  }

  const chargesInput = document.getElementById('ri-other-charges');
  const discountInput = document.getElementById('ri-other-discount');
  
  const charges = Math.max(0, parseFloat(chargesInput?.value) || 0);
  const discount = Math.max(0, parseFloat(discountInput?.value) || 0);

  const totalDue = Math.max(0, roundMoney(totalAmount + charges - discount));

  const countEl = document.getElementById('ri-item-count');
  const totalEl = document.getElementById('ri-total');
  const dueEl = document.getElementById('ri-total-due');

  if (countEl) countEl.value = totalItems;
  if (totalEl) totalEl.value = totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (dueEl) dueEl.value = totalDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getReceivingProductCandidates(item = {}) {
  const productId = String(item.productId || item._pbId || '').trim();
  if (productId) {
    const linked = products.find(product =>
      String(product._pbId || product.id || '') === productId);
    if (linked) return [linked];
  }
  const productCode = getProductCodeKey(item.productCode || item.code);
  if (productCode) {
    const byCode = products.find(product => getProductCodeKey(product.code) === productCode);
    if (byCode) return [byCode];
  }
  const name = normalizeLookup(item.product || item.name);
  const category = normalizeLookup(item.category);
  if (!name) return [];
  const byName = products.filter(product => normalizeLookup(product.name) === name);
  if (!category) return byName;
  const byCategory = byName.filter(product => normalizeLookup(product.category) === category);
  return byCategory.length ? byCategory : byName;
}

function resolveReceivingProduct(item = {}, { allowMissing = true } = {}) {
  const candidates = getReceivingProductCandidates(item);
  if (candidates.length > 1) {
    const productCode = getProductCodeKey(item.productCode || item.code);
    if (productCode) {
      const byCode = candidates.find(p => getProductCodeKey(p.code) === productCode);
      if (byCode) return byCode;
    }
    const category = normalizeLookup(item.category);
    if (category) {
      const byCat = candidates.filter(p => normalizeLookup(p.category) === category);
      if (byCat.length === 1) return byCat[0];
    }
    return candidates[0];
  }
  if (candidates.length === 1) return candidates[0];
  return null;
}

async function backfillLegacyReceivingProductIds() {
  if (String(db.getAuthUser()?.role || '').toLowerCase() !== 'admin') return;
  let changed = false;
  receivingInventoryData.forEach((record) => {
    (Array.isArray(record.items) ? record.items : []).forEach((item) => {
      if (String(item.productId || '').trim()) return;
      const candidates = getReceivingProductCandidates(item);
      if (candidates.length !== 1) return;
      item.productId = String(candidates[0]._pbId || candidates[0].id || '');
      changed = Boolean(item.productId) || changed;
    });
  });
  if (!changed) return;
  persistReceivingInventoryData({ save: false });
  await executeSerializedBusinessBatch([
    makeBusinessDataBatchRequest(
      BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY,
      receivingInventoryData,
    ),
  ]);
  acceptBatchSavedBusinessDataset(
    BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY,
    receivingInventoryData,
  );
}

function productHasUnresolvedReceivingLink(product) {
  return receivingInventoryData.some(record =>
    (Array.isArray(record.items) ? record.items : []).some(item =>
      !String(item.productId || '').trim()
      && normalizeLookup(item.product || item.name) === normalizeLookup(product.name)
      && (
        !normalizeLookup(item.category)
        || normalizeLookup(item.category) === normalizeLookup(product.category)
      )));
}

function addReceivingProductRow(item = {}) {
  const tbody = document.getElementById('ri-items-body');
  if (!tbody) return;

  const tr = document.createElement('tr');
  let existingProduct = null;
  try {
    existingProduct = resolveReceivingProduct(item);
  } catch (_) {
    existingProduct = null;
  }
  tr.dataset.productId = String(
    existingProduct?._pbId || existingProduct?.id || item.productId || item._pbId || '',
  );
  
  const datalistId = `ri-products-list-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const categoryDatalistId = `ri-categories-list-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const codeDatalistId = `ri-codes-list-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const uniqueCategories = [
    ...new Set([
      ...currentCategories,
      ...products.map(p => String(p.category || '').trim()).filter(c => c)
    ])
  ].sort((a, b) => a.localeCompare(b));
  
  tr.innerHTML = `
    <td>
      <input type="text" list="${codeDatalistId}" class="rl-input ri-input-code" maxlength="${PRODUCT_CODE_MAX_LENGTH}" placeholder="Product Code" style="width: 100%; box-sizing: border-box;" />
      <datalist id="${codeDatalistId}">
        ${products.map(p => `<option value="${escapeHtml(p.code || '')}">${escapeHtml(p.name || '')}</option>`).join('')}
      </datalist>
    </td>
    <td>
      <input type="text" list="${categoryDatalistId}" class="rl-input ri-input-category" placeholder="Category" style="width: 100%; box-sizing: border-box;" />
      <datalist id="${categoryDatalistId}">
        ${uniqueCategories.map(c => `<option value="${escapeHtml(c)}"></option>`).join('')}
      </datalist>
    </td>
    <td>
      <input type="text" list="${datalistId}" class="rl-input ri-input-product" placeholder="Product Name" style="width: 100%; box-sizing: border-box;" />
      <datalist id="${datalistId}">
        ${products.map(p => `<option value="${escapeHtml(p.name)}"></option>`).join('')}
      </datalist>
    </td>
    <td>
      <select class="rl-input ri-input-unit" style="width: 100%; box-sizing: border-box;">
        ${STANDARD_PRODUCT_UNITS.map(option => `<option value="${option.value}">${option.label}</option>`).join('')}
      </select>
    </td>
    <td><input type="number" class="rl-input ri-input-purchase-price" step="0.01" value="0.00" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
    <td><input type="number" class="rl-input ri-input-qty" min="0" step="0.01" value="1" style="width: 100%; box-sizing: border-box; text-align: center;" /></td>
    <td class="ri-stock-cell" style="text-align: center; vertical-align: middle;">${Number(existingProduct?.stock || 0)}</td>
    <td><input type="text" class="rl-input ri-input-total" value="0.00" readonly style="width: 100%; box-sizing: border-box; text-align: right; background-color: #f8fafc;" /></td>
    <td style="text-align: center;">
      <button type="button" class="ri-btn-delete" style="background: none; border: none; color: #ef4444; cursor: pointer; font-size: 16px;">
        <svg aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" style="width:18px; height:18px;">
          <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
        </svg>
      </button>
    </td>
    <td><input type="number" class="rl-input ri-input-new-purchase-price" step="0.01" value="0.00" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
    <td><input type="number" class="rl-input ri-input-markup" step="0.01" value="0" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
    <td><input type="number" class="rl-input ri-input-sales-price" step="0.01" value="0.00" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
    <td><input type="number" class="rl-input ri-input-wholesale-price" step="0.01" value="0.00" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
    <td class="ri-kilogram-cell"><input type="number" class="rl-input ri-input-piece-price" min="0" step="0.01" value="0.00" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
    <td class="ri-kilogram-cell"><input type="number" class="rl-input ri-input-kg-per-piece" min="0" step="0.001" value="0.00" style="width: 100%; box-sizing: border-box; text-align: right;" /></td>
  `;

  const priceInput = tr.querySelector('.ri-input-purchase-price');
  const qtyInput = tr.querySelector('.ri-input-qty');
  const totalInput = tr.querySelector('.ri-input-total');
  const deleteBtn = tr.querySelector('.ri-btn-delete');
  const newPriceInput = tr.querySelector('.ri-input-new-purchase-price');
  const markupInput = tr.querySelector('.ri-input-markup');
  const salesPriceInput = tr.querySelector('.ri-input-sales-price');
  const wholesalePriceInput = tr.querySelector('.ri-input-wholesale-price');
  const codeInput = tr.querySelector('.ri-input-code');
  const categoryInput = tr.querySelector('.ri-input-category');
  const productInput = tr.querySelector('.ri-input-product');
  const unitInput = tr.querySelector('.ri-input-unit');
  const piecePriceInput = tr.querySelector('.ri-input-piece-price');
  const kgPerPieceInput = tr.querySelector('.ri-input-kg-per-piece');
  const stockCell = tr.querySelector('.ri-stock-cell');

  if (codeInput) {
    codeInput.value = normalizeProductCode(
      item.productCode
      || item.code
      || existingProduct?.code
      || generateNextProductCode(
        Array.from(document.querySelectorAll('#ri-items-body .ri-input-code'))
          .map(input => input.value),
      ),
    );
  }
  if (categoryInput) categoryInput.value = item.category || existingProduct?.category || '';
  if (productInput) productInput.value = item.product || item.name || existingProduct?.name || '';
  if (unitInput) unitInput.value = normalizeProductUnit(item.unit || existingProduct?.unit || 'piece');
  if (priceInput) priceInput.value = Number(item.purchasePrice || item.price || 0).toFixed(2);
  if (qtyInput) qtyInput.value = Number(item.qty || 1);
  if (newPriceInput) newPriceInput.value = Number(item.newPurchasePrice || item.purchasePrice || item.price || 0).toFixed(2);
  if (markupInput) markupInput.value = Number(item.markup ?? existingProduct?.markupPercent ?? 0);
  if (salesPriceInput) {
    salesPriceInput.value = Number(item.salesPrice ?? existingProduct?.price ?? 0).toFixed(2);
  }
  if (wholesalePriceInput) {
    wholesalePriceInput.value = Number(item.wholesalePrice ?? existingProduct?.wholesalePrice ?? 0).toFixed(2);
  }
  if (piecePriceInput) {
    piecePriceInput.value = Number(item.piecePrice ?? existingProduct?.piecePrice ?? 0).toFixed(2);
  }
  if (kgPerPieceInput) {
    kgPerPieceInput.value = Number(item.kgPerPiece ?? existingProduct?.kgPerPiece ?? 0).toFixed(3);
  }
  const hasStoredSalesPrice = Object.prototype.hasOwnProperty.call(item, 'salesPrice')
    && Number.isFinite(Number(item.salesPrice));

  const setUnitValue = (value) => {
    if (!unitInput) return;
    const rawUnit = String(value || 'piece').trim() || 'piece';
    const normalizedUnit = normalizeProductUnit(rawUnit, rawUnit);
    if (![...unitInput.options].some(option => option.value === normalizedUnit)) {
      const legacyOption = document.createElement('option');
      legacyOption.value = rawUnit;
      legacyOption.textContent = `${rawUnit} (Legacy Unit)`;
      legacyOption.dataset.legacyUnit = 'true';
      unitInput.appendChild(legacyOption);
      unitInput.value = rawUnit;
    } else {
      unitInput.value = normalizedUnit;
    }
  };

  const syncUnitControls = ({ linked = Boolean(tr.dataset.productId) } = {}) => {
    const unit = normalizeProductUnit(unitInput?.value);
    const isKilogram = unit === 'kilogram';
    if (unitInput) {
      unitInput.disabled = linked;
      unitInput.title = linked
        ? 'Change this product’s inventory unit from Edit Product to avoid reinterpreting existing stock.'
        : '';
    }
    if (codeInput) {
      codeInput.readOnly = linked;
      codeInput.title = linked
        ? 'Change this code from Edit Product on the Products or Inventory page.'
        : '';
    }
    if (qtyInput) qtyInput.step = '0.001';
    if (piecePriceInput) {
      piecePriceInput.disabled = false;
    }
    if (kgPerPieceInput) {
      kgPerPieceInput.disabled = false;
    }
    tr.classList.toggle('ri-product-row--kilogram', isKilogram);
  };

  setUnitValue(item.unit || existingProduct?.unit || 'piece');
  syncUnitControls();

  const updateRowTotal = () => {
    const price = parseFloat(priceInput.value) || 0;
    const qty = parseFloat(qtyInput.value) || 0;
    const total = price * qty;
    totalInput.value = total.toFixed(2);
    updateReceivingInventoryTotals();
  };

  const updatePricing = () => {
    const price = parseFloat(newPriceInput.value) || 0;
    const markup = parseFloat(markupInput.value) || 0;
    if (price > 0 && markup >= 0) {
      const salesPrice = price + (price * (markup / 100));
      salesPriceInput.value = salesPrice.toFixed(2);
    }
  };

  const syncPricingFromPurchasePrice = () => {
    newPriceInput.value = priceInput.value;
    updatePricing();
    updateRowTotal();
  };

  const syncMarkupFromSalesPrice = () => {
    const purchasePrice = parseFloat(newPriceInput.value) || 0;
    const salesPrice = parseFloat(salesPriceInput.value) || 0;
    if (purchasePrice > 0) {
      markupInput.value = (((salesPrice - purchasePrice) / purchasePrice) * 100).toFixed(2);
    }
  };

  let lastMatchedProduct = existingProduct
    ? String(existingProduct._pbId || existingProduct.id || existingProduct.name)
    : null;
  const syncMatchedProduct = ({ preferCode = false } = {}) => {
    const candidates = getReceivingProductCandidates({
      productCode: preferCode ? codeInput.value : '',
      product: productInput.value,
      category: categoryInput.value,
    });
    const matched = candidates.length === 1 ? candidates[0] : null;
    if (matched) {
      tr.dataset.productId = String(matched._pbId || matched.id || '');
      if (lastMatchedProduct !== String(matched._pbId || matched.id || matched.name)) {
        lastMatchedProduct = String(matched._pbId || matched.id || matched.name);
        codeInput.value = matched.code || '';
        productInput.value = matched.name || productInput.value;
        categoryInput.value = matched.category || categoryInput.value;
        setUnitValue(matched.unit || 'piece');
        stockCell.textContent = Number(matched.stock || 0);
        
        // Find latest purchase price from history or product cost if available (do NOT default to retail selling price)
        const lastPurchase = receivingInventoryData
          .flatMap(r => r.items || [])
          .find(i =>
            String(i.productId || '') === String(matched._pbId || matched.id)
            || (
              !i.productId
              && normalizeLookup(i.product) === normalizeLookup(matched.name)
              && normalizeLookup(i.category) === normalizeLookup(matched.category)
            ));
        const pPrice = lastPurchase ? lastPurchase.purchasePrice : Number(matched.purchasePrice || 0);
        priceInput.value = Number(pPrice).toFixed(2);
        newPriceInput.value = priceInput.value;
        updateRowTotal();
        
        markupInput.value = Number(matched.markupPercent || 0).toFixed(2);
        salesPriceInput.value = Number(matched.price || 0).toFixed(2);
        wholesalePriceInput.value = Number(matched.wholesalePrice || 0).toFixed(2);
        piecePriceInput.value = Number(matched.piecePrice || 0).toFixed(2);
        kgPerPieceInput.value = Number(matched.kgPerPiece || 0).toFixed(3);
        syncUnitControls({ linked: true });
        syncMarkupFromSalesPrice();
      }
    } else {
      tr.dataset.productId = '';
      if (lastMatchedProduct && !preferCode) {
        codeInput.value = generateNextProductCode(
          Array.from(document.querySelectorAll('#ri-items-body .ri-input-code'))
            .filter(input => input !== codeInput)
            .map(input => input.value),
        );
      }
      lastMatchedProduct = null;
      stockCell.textContent = candidates.length > 1 ? 'Select category' : '0';
      syncUnitControls({ linked: false });
    }
  };
  productInput.addEventListener('input', () => syncMatchedProduct());
  categoryInput.addEventListener('input', () => syncMatchedProduct());
  codeInput.addEventListener('input', () => syncMatchedProduct({ preferCode: true }));
  unitInput.addEventListener('change', () => syncUnitControls({ linked: false }));

  const syncFromNewPurchasePrice = () => {
    priceInput.value = newPriceInput.value;
    updatePricing();
    updateRowTotal();
  };

  priceInput.addEventListener('input', syncPricingFromPurchasePrice);
  qtyInput.addEventListener('input', updateRowTotal);
  
  newPriceInput.addEventListener('input', syncFromNewPurchasePrice);
  markupInput.addEventListener('input', updatePricing);
  salesPriceInput.addEventListener('input', syncMarkupFromSalesPrice);

  deleteBtn.addEventListener('click', () => {
    tr.remove();
    updateReceivingInventoryTotals();
    updateReceivingEntryPagination();
  });

  tbody.appendChild(tr);
  updateRowTotal();
  if (hasStoredSalesPrice) {
    // The saved sales price is authoritative when an existing receiving
    // record is reopened. Derive its displayed markup without recalculating
    // and overwriting that price.
    syncMarkupFromSalesPrice();
  } else {
    updatePricing();
  }
  updateReceivingInventoryTotals();
  const allRows = tbody.querySelectorAll('tr');
  if (allRows.length > riEntryCurrentPage * riEntryPageSize) {
    riEntryCurrentPage = Math.ceil(allRows.length / riEntryPageSize);
  }
  updateReceivingEntryPagination();
}

function getReceivingFormItems() {
  const rows = Array.from(document.querySelectorAll('#ri-items-body tr'));
  return rows.map(row => {
    const purchasePrice = Number(row.querySelector('.ri-input-purchase-price')?.value || 0);
    const qty = Number(row.querySelector('.ri-input-qty')?.value || 0);
    return {
      productId: String(row.dataset.productId || '').trim(),
      productCode: normalizeProductCode(row.querySelector('.ri-input-code')?.value),
      category: String(row.querySelector('.ri-input-category')?.value || '').trim(),
      product: String(row.querySelector('.ri-input-product')?.value || '').trim(),
      unit: normalizeProductUnit(row.querySelector('.ri-input-unit')?.value || 'piece'),
      purchasePrice,
      qty,
      total: purchasePrice * qty,
      newPurchasePrice: Number(row.querySelector('.ri-input-new-purchase-price')?.value || purchasePrice),
      markup: Number(row.querySelector('.ri-input-markup')?.value || 0),
      salesPrice: Number(row.querySelector('.ri-input-sales-price')?.value || 0),
      wholesalePrice: Number(row.querySelector('.ri-input-wholesale-price')?.value || 0),
      piecePrice: Number(row.querySelector('.ri-input-piece-price')?.value || 0),
      kgPerPiece: Number(row.querySelector('.ri-input-kg-per-piece')?.value || 0),
    };
  }).filter(item => item.product || item.qty || item.purchasePrice);
}

function getReceivingItemsValidationError(items = []) {
  const seenCodes = new Map();
  for (const item of items) {
    const code = normalizeProductCode(item.productCode);
    const codeKey = getProductCodeKey(code);
    if (!code) return `Enter a Product Code for "${item.product || 'the receiving row'}".`;
    if (code.length > PRODUCT_CODE_MAX_LENGTH || /[\u0000-\u001f\u007f]/.test(code)) {
      return `Product Code "${code}" is invalid or longer than ${PRODUCT_CODE_MAX_LENGTH} characters.`;
    }
    if (seenCodes.has(codeKey)) {
      return `Product Code "${code}" appears more than once in this purchase entry. Combine it into one row.`;
    }
    seenCodes.set(codeKey, true);

    let linkedProduct = null;
    try {
      linkedProduct = resolveReceivingProduct(item);
    } catch (error) {
      return error.message;
    }
    if (linkedProduct) {
      if (
        item.product
        && normalizeLookup(item.product) !== normalizeLookup(linkedProduct.name)
      ) {
        return `Product Code "${code}" belongs to "${linkedProduct.name}", not "${item.product}".`;
      }
      if (normalizeProductUnit(item.unit) !== normalizeProductUnit(linkedProduct.unit)) {
        return `Change the inventory unit for "${linkedProduct.name}" from Edit Product before receiving stock.`;
      }
    } else {
      const codeError = getProductCodeValidationError(code);
      if (codeError) return codeError;
    }

    const unit = String(item.unit || '').trim();
    if (!unit) {
      return `Select or enter a valid Inventory Unit for "${item.product}".`;
    }
    const qty = Number(item.qty || 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      return `Enter a valid quantity for "${item.product}".`;
    }
  }
  return '';
}

function captureReceivingInventorySubmission() {
  const supplierName = String(document.getElementById('ri-supplier-name')?.value || '').trim();
  const purchaseDate = document.getElementById('ri-purchase-date')?.value || formatInputDate();
  const paid = Boolean(document.getElementById('ri-paid')?.checked);
  const dueDate = paid
    ? purchaseDate
    : (document.getElementById('ri-due-date')?.value || purchaseDate);
  const termsDays = paid ? 0 : Number(document.getElementById('ri-terms-days')?.value || 0);
  const ctrlNo = String(
    document.getElementById('ri-ctrl-no')?.value
    || document.getElementById('ri-doc-code')?.textContent
    || '',
  ).trim() || `RGPOS${Date.now()}`;
  const items = getReceivingFormItems();
  const charges = Math.max(0, Number(document.getElementById('ri-other-charges')?.value || 0));
  const discount = Math.max(0, Number(document.getElementById('ri-other-discount')?.value || 0));
  const itemTotal = items.reduce((sum, item) => sum + Number(item.total || 0), 0);
  return {
    activeCtrlNo: String(activeReceivingCtrlNo || ''),
    supplierName,
    purchaseDate,
    paid,
    dueDate,
    termsDays,
    ctrlNo,
    items: cloneJsonValue(items, []),
    otherCharges: charges,
    otherDiscount: discount,
    totalDue: Math.max(0, Math.round((itemTotal + charges - discount) * 100) / 100),
    remarks: String(document.getElementById('ri-remarks')?.value || '').trim(),
  };
}

function validateReceivingInventoryAdjustment(previousItems = [], nextItems = []) {
  const deltas = new Map();
  const addDelta = (item, amount) => {
    const key = item.productId
      ? `id:${item.productId}`
      : `name:${normalizeLookup(item.product)}|category:${normalizeLookup(item.category)}`;
    const entry = deltas.get(key) || { key, item, delta: 0 };
    entry.delta += amount;
    deltas.set(key, entry);
  };
  previousItems.forEach(item => addDelta(item, -Number(item.qty || 0)));
  nextItems.forEach(item => addDelta(item, Number(item.qty || 0)));

  for (const entry of deltas.values()) {
    const product = resolveReceivingProduct(entry.item);
    if (product && Number(product.stock || 0) + entry.delta < 0) {
      return {
        valid: false,
        product: product.name,
        available: Number(product.stock || 0),
        required: Math.abs(entry.delta),
      };
    }
  }
  return { valid: true };
}

function createPocketBaseRecordId() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(15);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, value => alphabet[value % alphabet.length]).join('');
}

function buildReceivingProductBatchPlan(oldItems = [], newItems = [], { reference = '', action = 'Receiving' } = {}) {
  const working = products.map(product => ({
    source: product,
    data: { ...product },
    isNew: false,
    requestIndex: -1,
  }));

  const findWorkingProduct = (item) => {
    const productId = String(item.productId || item._pbId || '').trim();
    if (productId) {
      const byId = working.find(entry =>
        String(entry.data._pbId || entry.data.id || '') === productId);
      if (byId) return byId;
    }
    const productCode = getProductCodeKey(item.productCode || item.code);
    if (productCode) {
      const byCode = working.find(entry => getProductCodeKey(entry.data.code) === productCode);
      if (byCode) return byCode;
    }
    const name = normalizeLookup(item.product || item.name);
    const category = normalizeLookup(item.category);
    const byName = working.filter(entry => normalizeLookup(entry.data.name) === name);
    const byCategory = category
      ? byName.filter(entry => normalizeLookup(entry.data.category) === category)
      : byName;
    const candidates = byCategory.length ? byCategory : byName;
    if (candidates.length > 1) {
      const productCode = getProductCodeKey(item.productCode || item.code);
      if (productCode) {
        const byCode = candidates.find(c => getProductCodeKey(c.data.code) === productCode);
        if (byCode) return byCode;
      }
      return candidates[0];
    }
    return candidates[0] || null;
  };

  for (const item of oldItems || []) {
    if (!item?.product || Number(item.qty || 0) <= 0) continue;
    const entry = findWorkingProduct(item);
    if (!entry || !entry.data._pbId) {
      console.warn(`[receiving] Historical product "${item.product}" no longer in database, skipping stock rollback.`);
      continue;
    }
    entry.data.stock = Number(entry.data.stock || 0) - Number(item.qty || 0);
  }

  for (const item of newItems || []) {
    const name = String(item?.product || '').trim();
    const quantity = Number(item?.qty || 0);
    if (!name || quantity <= 0) continue;
    let entry = findWorkingProduct(item);
    if (!entry) {
      const salesPrice = Number(item.salesPrice || item.purchasePrice || 0);
      const wholesalePrice = Number(item.wholesalePrice || item.newPurchasePrice || item.purchasePrice || 0);
      const metrics = calculateProductMetrics(salesPrice, wholesalePrice);
      const productId = createPocketBaseRecordId();
      const unit = normalizeProductUnit(item.unit || 'piece');
      const productCode = normalizeProductCode(item.productCode || item.code)
        || generateNextProductCode(working.map(candidate => candidate.data.code));
      entry = {
        source: null,
        isNew: true,
        requestIndex: -1,
        data: {
          id: productId,
          _pbId: productId,
          name,
          desc: '',
          brand: '',
          category: item.category || 'General',
          unit,
          price: salesPrice,
          piecePrice: Number(item.piecePrice || 0),
          kgPerPiece: Number(item.kgPerPiece || 0),
          wholesalePrice,
          markupPercent: metrics.markup,
          profitAmount: metrics.profit,
          stock: 0,
          barcode: '',
          reorderLevel: window.globalLowStockThreshold,
          code: productCode,
          image: '',
        },
      };
      working.push(entry);
    }
    item.productId = String(entry.data._pbId || entry.data.id || '');

    entry.data.stock = Number(entry.data.stock || 0) + quantity;
    if (item.category) entry.data.category = item.category;
    const salesPrice = Number(item.salesPrice || 0);
    const wholesalePrice = Number(item.wholesalePrice || item.newPurchasePrice || item.purchasePrice || 0);
    if (salesPrice > 0) entry.data.price = salesPrice;
    if (wholesalePrice > 0) entry.data.wholesalePrice = wholesalePrice;
    if (Number(item.piecePrice || 0) > 0) {
      entry.data.piecePrice = Number(item.piecePrice);
    }
    if (Number(item.kgPerPiece || 0) > 0) {
      entry.data.kgPerPiece = Number(item.kgPerPiece);
    }
    const metrics = calculateProductMetrics(entry.data.price, entry.data.wholesalePrice);
    entry.data.markupPercent = metrics.markup;
    entry.data.profitAmount = metrics.profit;
  }

  const requests = [];
  const changedEntries = working.filter(entry => {
    entry.data.stock = Number(Math.max(0, Number(entry.data.stock || 0)).toFixed(6));
    if (entry.isNew) return true;
    const original = entry.source;
    return Number(original.stock || 0) !== Number(entry.data.stock || 0)
      || String(original.category || '') !== String(entry.data.category || '')
      || Number(original.price || 0) !== Number(entry.data.price || 0)
      || Number(original.wholesalePrice || 0) !== Number(entry.data.wholesalePrice || 0)
      || Number(original.piecePrice || 0) !== Number(entry.data.piecePrice || 0)
      || Number(original.kgPerPiece || 0) !== Number(entry.data.kgPerPiece || 0);
  });

  changedEntries.forEach(entry => {
    entry.requestIndex = requests.length;
    const body = {
      ...(entry.isNew ? { id: entry.data._pbId } : {}),
      name: entry.data.name,
      description: entry.data.desc || entry.data.description || '',
      brand: entry.data.brand || '',
      category: entry.data.category || '',
      unit: entry.data.unit || 'piece',
      price: Number(entry.data.price || 0),
      piecePrice: Number(entry.data.piecePrice || 0),
      kgPerPiece: Number(entry.data.kgPerPiece || 0),
      wholesalePrice: Number(entry.data.wholesalePrice || 0),
      markupPercent: Number(entry.data.markupPercent || 0),
      profitAmount: Number(entry.data.profitAmount || 0),
      stock: Number(entry.data.stock || 0),
      barcode: entry.data.barcode || '',
      reorderLevel: Number(entry.data.reorderLevel ?? window.globalLowStockThreshold ?? 0),
      code: entry.data.code || '',
    };
    requests.push(entry.isNew
      ? { method: 'POST', url: '/api/collections/products/records', body }
      : { method: 'PATCH', url: `/api/collections/products/records/${entry.source._pbId}`, body });
  });

  const now = new Date();
  const movementEntries = [];
  for (const entry of changedEntries) {
    const delta = Number((entry.data.stock - Number(entry.source?.stock || 0)).toFixed(6));
    if (!delta) continue;
    const movement = {
      type: delta > 0 ? 'in' : 'out',
      productId: entry.data._pbId || entry.data.id,
      productName: entry.data.name,
      qty: Math.abs(delta),
      unit: entry.data.unit || 'piece',
      performedBy: (currentUser?.username || 'Admin') + ' (' + action + (reference ? ': ' + reference : '') + ')',
      occurredAt: now.toISOString(),
    };
    movementEntries.push(movement);
    requests.push({ method: 'POST', url: '/api/collections/stock_movements/records', body: movement });
  }

  return {
    requests,
    applyResults(batchResults, offset = 0) {
      changedEntries.forEach(entry => {
        const responseRecord = batchResults?.[offset + entry.requestIndex]?.body || {};
        if (entry.isNew) {
          if (!responseRecord.id || responseRecord.id !== entry.data._pbId) {
            throw new Error(`PocketBase did not return the new product "${entry.data.name}".`);
          }
          products.push(entry.data);
          inventoryMeta[entry.data.id] = {
            reorderLevel: entry.data.reorderLevel ?? window.globalLowStockThreshold,
            lastUpdated: new Date().toLocaleString(),
            code: entry.data.code || '',
          };
        } else {
          Object.assign(entry.source, entry.data);
          if (inventoryMeta[entry.source.id]) {
            inventoryMeta[entry.source.id].code = entry.source.code || '';
            inventoryMeta[entry.source.id].lastUpdated = new Date().toLocaleString();
          }
        }
      });
      for (const movement of movementEntries) {
        stockMovements.unshift({
          createdAt: movement.occurredAt, type: movement.type, productId: movement.productId,
          product: movement.productName, qty: movement.qty, unit: movement.unit,
          time: now.toLocaleString('en-US'), by: movement.performedBy,
        });
      }
    },
  };
}

function openReceivingDeleteModal(ctrlNo) {
  const normCtrl = normalizeLookup(ctrlNo);
  const record = receivingInventoryData.find(r => normalizeLookup(r.ctrlNo) === normCtrl);
  if (!record) {
    showNotice(`Receiving record ${ctrlNo} not found.`, 'error');
    return;
  }

  const checkRole = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
  if (checkRole !== 'admin') {
    showNotice('Only administrators can delete receiving records.', 'error');
    return;
  }

  const hasSupplierPayments = apvRecords.some(voucher =>
    normalizeLookup(voucher.purchaseCtrl) === normCtrl
    && String(voucher.docStatus || 'Active').toLowerCase() !== 'voided');
  if (hasSupplierPayments) {
    showNotice('This receiving record has AP voucher payments. Void or reverse those payments before deleting the purchase.', 'error');
    return;
  }

  const modal = document.getElementById('ri-delete-confirm-modal');
  if (!modal) {
    deleteReceivingRecordByCtrl(ctrlNo);
    return;
  }

  const titleEl = document.getElementById('ri-delete-confirm-title');
  const messageEl = document.getElementById('ri-delete-confirm-message');
  const ctrlEl = document.getElementById('ri-delete-confirm-ctrl');
  const warningBox = document.getElementById('ri-delete-warning-box');
  const warningText = document.getElementById('ri-delete-warning-text');
  const btnText = document.getElementById('ri-delete-confirm-btn-text');
  const submitBtn = document.getElementById('ri-delete-confirm-submit');

  if (submitBtn) {
    submitBtn.dataset.ctrl = ctrlNo;
    submitBtn.disabled = false;
  }
  if (ctrlEl) ctrlEl.textContent = ctrlNo;

  if (record.voided) {
    if (titleEl) titleEl.textContent = 'Delete Voided Record';
    if (messageEl) {
      messageEl.innerHTML = `Receiving record <strong style="color: #dc2626; font-family: monospace;">${escapeHtml(ctrlNo)}</strong> is already voided.<br>Do you want to permanently remove it from the database and receiving list?`;
    }
    if (btnText) btnText.textContent = 'Permanently Delete';
    if (warningBox) warningBox.style.display = 'none';
  } else {
    if (titleEl) titleEl.textContent = 'Delete Receiving Record';
    if (messageEl) {
      messageEl.innerHTML = `Are you sure you want to delete receiving record <strong style="color: #dc2626; font-family: monospace;">${escapeHtml(ctrlNo)}</strong>? This will reverse the inventory quantities.`;
    }
    if (btnText) btnText.textContent = 'Confirm Delete';

    const inventoryAdjustment = validateReceivingInventoryAdjustment(record.items || [], []);
    if (!inventoryAdjustment.valid) {
      if (warningBox && warningText) {
        warningText.textContent = `Current stock for "${inventoryAdjustment.product}" is ${inventoryAdjustment.available}, which is less than the received ${inventoryAdjustment.required} (some units may have been sold or adjusted). Deleting this purchase will reduce stock to 0.`;
        warningBox.style.display = 'block';
      }
    } else {
      if (warningBox) warningBox.style.display = 'none';
    }
  }

  modal.classList.remove('hidden');
}

function closeReceivingDeleteModal() {
  const modal = document.getElementById('ri-delete-confirm-modal');
  if (modal) modal.classList.add('hidden');
}

async function deleteReceivingRecordByCtrl(ctrlNo, { skipInitialConfirm = false, withinInventoryWorkflow = false } = {}) {
  const runWorkflow = withinInventoryWorkflow ? work => work() : runSerializedInventoryWorkflow;
  const normCtrl = normalizeLookup(ctrlNo);
  const index = receivingInventoryData.findIndex(r => normalizeLookup(r.ctrlNo) === normCtrl);
  if (index < 0) {
    showNotice(`Receiving record ${ctrlNo} not found.`, 'error');
    return false;
  }
  const record = receivingInventoryData[index];

  // If already voided, offer permanent deletion
  if (record.voided) {
    if (!skipInitialConfirm && !confirm(`Receiving record ${ctrlNo} is already voided.\n\nDo you want to permanently remove it from the database and list?`)) {
      return false;
    }
    const finishWorkflow = beginDataWorkflow();
    try {
      return await runWorkflow(async () => {
        assertOperationalDataReady();
        const curIndex = receivingInventoryData.findIndex(r => normalizeLookup(r.ctrlNo) === normCtrl);
        if (curIndex < 0) return false;
        const receivingBeforeDelete = cloneJsonValue(receivingInventoryData, []);
        receivingInventoryData.splice(curIndex, 1);
        persistReceivingInventoryData({ save: false });
        let committed = false;
        try {
          await commitBusinessWorkflow({ datasets: [[BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receivingInventoryData]] });
          committed = true;
          if (activeReceivingCtrlNo && normalizeLookup(activeReceivingCtrlNo) === normCtrl) {
            clearReceivingInventoryRecord();
          }
          renderReceivingListTable();
          refreshAccountingViews();
          showNotice(`Voided receiving record ${ctrlNo} has been permanently deleted.`, 'success');
          return true;
        } catch (err) {
          if (!committed) receivingInventoryData = receivingBeforeDelete;
          console.error('[app] Delete voided receiving failed:', err);
          showNotice(`Could not delete receiving record: ${err.message || err}`, 'error');
          return false;
        }
      });
    } finally {
      finishWorkflow();
    }
  }

  // Active record deletion
  if (!skipInitialConfirm) {
    if (!confirm(`Are you sure you want to delete receiving record ${ctrlNo}? This will reverse the inventory quantities.`)) {
      return false;
    }
  }

  const hasSupplierPayments = apvRecords.some(voucher =>
    normalizeLookup(voucher.purchaseCtrl) === normCtrl
    && String(voucher.docStatus || 'Active').toLowerCase() !== 'voided');
  if (hasSupplierPayments) {
    showNotice('This receiving record has AP voucher payments. Void or reverse those payments before deleting the purchase.', 'error');
    return false;
  }

  const inventoryAdjustment = validateReceivingInventoryAdjustment(record.items || [], []);
  if (!inventoryAdjustment.valid) {
    if (!skipInitialConfirm) {
      const confirmReduce = confirm(
        `Current stock for "${inventoryAdjustment.product}" is ${inventoryAdjustment.available}, which is less than the received ${inventoryAdjustment.required} (some units may have been sold or adjusted).\n\nDeleting this purchase will reduce stock to 0. Do you want to proceed?`
      );
      if (!confirmReduce) {
        return false;
      }
    }
  }

  const finishWorkflow = beginDataWorkflow();
  try {
    return await runWorkflow(async () => {
      assertOperationalDataReady();
      const curIndex = receivingInventoryData.findIndex(r => normalizeLookup(r.ctrlNo) === normCtrl);
      if (curIndex < 0) return false;
      const targetRecord = receivingInventoryData[curIndex];

      const receivingBeforeDelete = cloneJsonValue(receivingInventoryData, []);
      const movementsBeforeDelete = cloneJsonValue(reportMovementRecords, []);
      const productPlan = buildReceivingProductBatchPlan(targetRecord.items || [], [], { reference: targetRecord.ctrlNo || ctrlNo, action: 'Delete Receiving' });

      addReportMovement({
        eventKey: `receiving:${targetRecord.ctrlNo || ctrlNo}:voided`,
        type: REPORT_MOVEMENT_TYPES.RECEIVING,
        action: 'Receiving Deleted',
        date: new Date(),
        source: 'Receiving',
        reference: targetRecord.ctrlNo || ctrlNo,
        party: targetRecord.supplier || '',
        method: targetRecord.paymentMode || '',
        details: `Inventory quantities reversed - ${getReceivingMovementDetails(targetRecord)}`,
        quantity: -((targetRecord.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)),
        amount: -Number(targetRecord.total || 0),
        balance: 0,
        status: 'Voided',
      }, { persist: false });

      if (getPurchaseNetDue(targetRecord) > 0) {
        addReportMovement({
          eventKey: `ap:${targetRecord.ctrlNo || ctrlNo}:voided`,
          type: REPORT_MOVEMENT_TYPES.PAYABLE,
          action: 'Payable Voided',
          date: new Date(),
          source: 'Receiving',
          reference: targetRecord.ctrlNo || ctrlNo,
          relatedReference: targetRecord.ctrlNo || ctrlNo,
          party: targetRecord.supplier || '',
          method: 'Accounts Payable',
          details: 'Outstanding supplier balance removed with deleted receiving',
          amount: -getPurchaseNetDue(targetRecord),
          balance: 0,
          status: 'Voided',
        }, { persist: false });
      }

      receivingInventoryData.splice(curIndex, 1);
      persistReceivingInventoryData({ save: false });
      persistReportMovementRecords({ save: false });

      let databaseCommitted = false;
      try {
        const batchResults = await commitBusinessWorkflow({
          requests: productPlan.requests,
          datasets: [
            [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receivingInventoryData],
            [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, reportMovementRecords],
          ],
        });
        databaseCommitted = true;
        productPlan.applyResults(batchResults, 0);

        renderProductsList();
        renderInventoryTable();
        updateInventoryStats();
        renderPosProducts();
        if (typeof updateDashboardStats === 'function') updateDashboardStats();

        renderInventoryMovements();
      } catch (err) {
        if (!databaseCommitted) {
          receivingInventoryData = receivingBeforeDelete;
          reportMovementRecords = movementsBeforeDelete;
        }
        console.error('[app] Receiving delete failed:', err);
        if (databaseCommitted) {
          showNotice('Receiving was deleted. Reloading the view to confirm the committed data.', 'info');
          setTimeout(() => window.location.reload(), 0);
        } else {
          showNotice(`Receiving was not deleted: ${err.message || err}`, 'error');
        }
        return false;
      }

      if (activeReceivingCtrlNo && normalizeLookup(activeReceivingCtrlNo) === normCtrl) {
        clearReceivingInventoryRecord();
      }
      renderReceivingListTable();
      refreshAccountingViews();
      showNotice(`Receiving record ${ctrlNo} deleted and inventory quantities reversed.`, 'success');
      return true;
    });
  } finally {
    finishWorkflow();
  }
}

async function saveReceivingInventoryRecord(submission = captureReceivingInventorySubmission()) {
  const runWorkflow = runSerializedInventoryWorkflow;
  const finishWorkflow = beginDataWorkflow();
  let rollbackState = null;
  let databaseCommitted = false;
  try {
  return await runWorkflow(async () => {
  assertOperationalDataReady();
  if (!dbReady || !db.isAuthenticated()) {
    throw new Error('PocketBase is not connected. The receiving record was not saved.');
  }
  const {
    activeCtrlNo, supplierName, purchaseDate, paid, dueDate, termsDays,
    ctrlNo, items, otherCharges, otherDiscount, totalDue, remarks,
  } = submission;

  if (!supplierName) {
    showNotice('Please enter or select a supplier before saving.', 'error');
    return;
  }
  if (items.length === 0) {
    if (activeCtrlNo) {
      const existingIdx = receivingInventoryData.findIndex(r => normalizeLookup(r.ctrlNo) === normalizeLookup(activeCtrlNo));
      if (existingIdx >= 0) {
        const prevRec = receivingInventoryData[existingIdx];
        const confirmDelete = confirm(
          `All product rows have been removed from this purchase (${prevRec.ctrlNo}).\n\nDo you want to delete this receiving record and reverse its inventory quantities?`
        );
        if (confirmDelete) {
          await deleteReceivingRecordByCtrl(prevRec.ctrlNo, { skipInitialConfirm: true, withinInventoryWorkflow: true });
          return;
        }
      }
    }
    showNotice('Please add at least one product row.', 'error');
    return;
  }
  if (items.some(item => !item.product || Number(item.qty || 0) <= 0 || Number(item.purchasePrice || 0) < 0)) {
    showNotice('Each receiving row needs a product name, valid quantity, and valid price.', 'error');
    return;
  }
  const receivingItemsError = getReceivingItemsValidationError(items);
  if (receivingItemsError) {
    showNotice(receivingItemsError, 'error');
    return;
  }
  const existingSupplier = getSupplierByName(supplierName);
  if (existingSupplier && ['closed', 'inactive'].includes(String(existingSupplier.status || '').toLowerCase())) {
    showNotice('This supplier is inactive. Reactivate it in Supplier List before creating a purchase.', 'error');
    return;
  }
  if (!paid && (!dueDate || parseAppDate(dueDate) < parseAppDate(purchaseDate))) {
    showNotice('An unpaid purchase needs a due date on or after the purchase date.', 'error');
    return;
  }

  if (!Number.isFinite(totalDue) || totalDue < 0) {
    showNotice('Total amount due cannot be negative.', 'error');
    return;
  }
  rollbackState = {
    suppliers: cloneJsonValue(suppliersData, []),
    receiving: cloneJsonValue(receivingInventoryData, []),
    movements: cloneJsonValue(reportMovementRecords, []),
    products: cloneJsonValue(products, []),
  };
  const existingIndex = activeCtrlNo
    ? receivingInventoryData.findIndex(r => normalizeLookup(r.ctrlNo) === normalizeLookup(activeCtrlNo))
    : -1;
  const duplicateIndex = receivingInventoryData.findIndex(r => normalizeLookup(r.ctrlNo) === normalizeLookup(ctrlNo));
  if (duplicateIndex >= 0 && duplicateIndex !== existingIndex) {
    showNotice(`Receiving No. ${ctrlNo} already exists. Open it from Receiving List to edit it.`, 'error');
    return;
  }
  const isExistingRecord = existingIndex >= 0;
  const previousRecord = isExistingRecord
    ? { ...receivingInventoryData[existingIndex], items: [...(receivingInventoryData[existingIndex].items || [])] }
    : null;
  if (previousRecord?.voided) {
    showNotice('Voided receiving records cannot be edited.', 'error');
    return;
  }

  const appliedPayments = isExistingRecord
    ? apvRecords
      .filter(voucher =>
        normalizeLookup(voucher.purchaseCtrl) === normalizeLookup(previousRecord.ctrlNo)
        && String(voucher.docStatus || 'Active').toLowerCase() !== 'voided')
      .reduce((sum, voucher) => sum + Number(voucher.paymentTotal || 0), 0)
    : 0;
  if (
    isExistingRecord
    && appliedPayments > 0
    && normalizeLookup(previousRecord.supplier) !== normalizeLookup(supplierName)
  ) {
    showNotice('The supplier cannot be changed after an AP voucher has been recorded for this purchase.', 'error');
    return;
  }
  if (totalDue + 0.000001 < appliedPayments) {
    showNotice(
      `Purchase total cannot be lower than the ${formatCurrency(appliedPayments)} already paid through AP vouchers.`,
      'error',
    );
    return;
  }
  if (
    isExistingRecord
    && paid
    && appliedPayments > 0
    && totalDue - appliedPayments > 0.000001
  ) {
    showNotice(
      `This purchase still has ${formatCurrency(totalDue - appliedPayments)} not covered by AP vouchers. Record the remaining payment before marking it paid.`,
      'error',
    );
    return;
  }
  const remainingDue = paid ? 0 : Math.max(0, totalDue - appliedPayments);
  const isFullyPaid = paid || (appliedPayments > 0 && remainingDue <= 0);
  const paymentMode = isFullyPaid
    ? (appliedPayments > 0 ? 'Paid via APV' : 'Paid')
    : (appliedPayments > 0 ? 'Partial APV' : 'Accounts Payable');

  const inventoryAdjustment = validateReceivingInventoryAdjustment(previousRecord?.items || [], items);
  if (!inventoryAdjustment.valid) {
    const confirmReduce = confirm(
      `Current stock for "${inventoryAdjustment.product}" is ${inventoryAdjustment.available}, which is less than the required reduction of ${inventoryAdjustment.required} (some units may have been sold or adjusted).\n\nProceeding will adjust stock to 0. Do you want to continue?`
    );
    if (!confirmReduce) {
      return;
    }
  }

  // Supplier terms are updated only after every validation that can exit early.
  const supplier = ensureSupplierRecord(supplierName, termsDays, { persist: false });
  const record = {
    supplierId: supplier.id,
    supplier: getSupplierDisplayName(supplier),
    date: purchaseDate,
    purchaseDate,
    dueDate,
    ctrlNo,
    paymentMode,
    paid: isFullyPaid,
    total: totalDue,
    netDue: remainingDue,
    created: previousRecord?.created || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    termsDays,
    otherCharges: Number(otherCharges || 0),
    otherDiscount: Number(otherDiscount || 0),
    remarks,
    items,
    posted: true,
  };
  
  let oldItems = [];
  if (isExistingRecord) {
    oldItems = receivingInventoryData[existingIndex].items || [];
    receivingInventoryData[existingIndex] = { ...receivingInventoryData[existingIndex], ...record };
  } else {
    receivingInventoryData.push(record);
  }

  persistReceivingInventoryData({ save: false });

  const quantity = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  addReportMovement({
    eventKey: isExistingRecord ? '' : `receiving:${ctrlNo}:received`,
    type: REPORT_MOVEMENT_TYPES.RECEIVING,
    action: isExistingRecord ? 'Receiving Updated' : 'Inventory Received',
    date: isExistingRecord ? new Date() : purchaseDate,
    source: 'Receiving',
    reference: ctrlNo,
    party: record.supplier,
    method: record.paymentMode,
    details: getReceivingMovementDetails(record),
    quantity,
    amount: totalDue,
    balance: record.netDue,
    status: record.posted ? 'Posted' : 'Draft',
    dueDate,
  }, { persist: false });

  if (!isExistingRecord && !isFullyPaid) {
    addReportMovement({
      eventKey: `ap:${ctrlNo}:created`,
      type: REPORT_MOVEMENT_TYPES.PAYABLE,
      action: 'Payable Created',
      date: purchaseDate,
      source: 'Receiving',
      reference: ctrlNo,
      relatedReference: ctrlNo,
      party: record.supplier,
      method: 'Accounts Payable',
      details: `Credit purchase from receiving ${ctrlNo}`,
      amount: totalDue,
      balance: totalDue,
      status: 'Open',
      dueDate,
    }, { persist: false });
  } else if (isExistingRecord && previousRecord
    && (Number(previousRecord.netDue || 0) !== Number(record.netDue || 0) || Boolean(previousRecord.paid) !== Boolean(record.paid))) {
    addReportMovement({
      type: REPORT_MOVEMENT_TYPES.PAYABLE,
      action: 'Payable Adjusted',
      date: new Date(),
      source: 'Receiving',
      reference: ctrlNo,
      relatedReference: ctrlNo,
      party: record.supplier,
      method: record.paymentMode,
      details: `Payable changed from ${formatCurrency(getPurchaseNetDue(previousRecord))} to ${formatCurrency(getPurchaseNetDue(record))}`,
      amount: Math.abs(getPurchaseNetDue(previousRecord) - getPurchaseNetDue(record)),
      balance: getPurchaseNetDue(record),
      status: record.paid ? 'Paid' : 'Open',
      dueDate,
    }, { persist: false });
  }

  persistSuppliers({ save: false });
  persistReportMovementRecords({ save: false });
  const productPlan = buildReceivingProductBatchPlan(oldItems, items, { reference: ctrlNo });
  const drawerPlan = !isExistingRecord && record.paid && record.paymentMode === 'Paid' && totalDue > 0
    && activeCashierShift?.status === 'Open'
    ? soloPos.planDrawerFloatEvent('Pay Out', totalDue,
      'Receiving Direct Purchase: ' + record.supplier + ' (' + ctrlNo + ')', '',
      'Direct paid purchase for receiving ' + ctrlNo, { source: 'Receiving' })
    : null;
  const batchResults = await commitBusinessWorkflow({
    requests: productPlan.requests,
    datasets: [
      [BUSINESS_DATASET_KEYS.SUPPLIERS, suppliersData],
      [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receivingInventoryData],
      [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, reportMovementRecords],
      ...(drawerPlan?.datasets || []),
    ],
  });
  databaseCommitted = true;
  productPlan.applyResults(batchResults, 0);
  if (drawerPlan) soloPos.applyDrawerFloatPlan(drawerPlan);
  renderProductsList();
  renderInventoryTable();
  updateInventoryStats();
  renderPosProducts();

  renderInventoryMovements();
  refreshAccountingViews();
  clearReceivingInventoryRecord();
  showNotice(`Receiving purchase ${ctrlNo} saved.`, 'success');
  });
  } catch (err) {
    if (rollbackState && !databaseCommitted) {
      suppliersData = rollbackState.suppliers;
      receivingInventoryData = rollbackState.receiving;
      reportMovementRecords = rollbackState.movements;
      products = rollbackState.products;
    }
    if (databaseCommitted) {
      console.error('[app] Receiving saved, but the local view could not finish refreshing:', err);
      showNotice('Receiving was saved. Reloading the view to confirm the committed data.', 'info');
      setTimeout(() => window.location.reload(), 0);
      return true;
    }
    throw err;
  } finally {
    finishWorkflow();
  }
}

function loadReceivingRecord(record) {
  if (!record) return;
  activeReceivingCtrlNo = String(record.ctrlNo || '');
  const tbody = document.getElementById('ri-items-body');
  if (tbody) tbody.innerHTML = '';

  const docCode = document.getElementById('ri-doc-code');
  if (docCode) docCode.textContent = record.ctrlNo || '';
  const ctrlNo = document.getElementById('ri-ctrl-no');
  if (ctrlNo) {
    ctrlNo.value = record.ctrlNo || '';
    ctrlNo.readOnly = true;
  }
  const supplierName = document.getElementById('ri-supplier-name');
  if (supplierName) supplierName.value = record.supplier || '';
  const terms = document.getElementById('ri-terms-days');
  if (terms) terms.value = Number(record.termsDays || 0);
  const supplierTerms = document.getElementById('ri-supplier-terms-input');
  if (supplierTerms) supplierTerms.value = `${Number(record.termsDays || 0)} day(s)`;
  const purchaseDate = document.getElementById('ri-purchase-date');
  if (purchaseDate) purchaseDate.value = record.purchaseDate || record.date || formatInputDate();
  const dueDate = document.getElementById('ri-due-date');
  if (dueDate) dueDate.value = record.dueDate || record.purchaseDate || formatInputDate();
  const paid = document.getElementById('ri-paid');
  if (paid) {
    paid.checked = Boolean(record.paid);
    paid.dispatchEvent(new Event('change'));
  }
  const remarks = document.getElementById('ri-remarks');
  if (remarks) remarks.value = record.remarks || '';
  let legacyCharges = Number(record.otherCharges || 0);
  let legacyDiscount = Number(record.otherDiscount || 0);
  const hasStoredCharges = Object.prototype.hasOwnProperty.call(record, 'otherCharges');
  const hasStoredDiscount = Object.prototype.hasOwnProperty.call(record, 'otherDiscount');
  if (!hasStoredCharges && !hasStoredDiscount) {
    const itemSubtotal = (Array.isArray(record.items) ? record.items : [])
      .reduce((sum, item) => (
        sum + Number(item.total ?? (Number(item.purchasePrice || 0) * Number(item.qty || 0)))
      ), 0);
    const legacyDelta = Number(record.total || 0) - itemSubtotal;
    if (legacyDelta > 0) legacyCharges = legacyDelta;
    else if (legacyDelta < 0) legacyDiscount = Math.abs(legacyDelta);
  }
  const charges = document.getElementById('ri-other-charges');
  if (charges) charges.value = legacyCharges;
  const discount = document.getElementById('ri-other-discount');
  if (discount) discount.value = legacyDiscount;

  (record.items || []).forEach(item => addReceivingProductRow(item));
  if (!record.items || record.items.length === 0) addReceivingProductRow();
  const statusEl = document.getElementById('ri-entry-status');
  if (statusEl) {
    statusEl.textContent = record.voided ? `Voided: ${record.ctrlNo}` : `Editing: ${record.ctrlNo}`;
    statusEl.classList.add('ri-entry-status--editing');
  }
  const saveBtn = document.getElementById('ri-save-record-btn');
  if (saveBtn) {
    saveBtn.textContent = record.voided ? 'Voided Record' : 'Update Purchase';
    saveBtn.disabled = Boolean(record.voided);
  }
  const deleteBtn = document.getElementById('ri-delete-record-btn');
  if (deleteBtn) {
    deleteBtn.style.display = 'inline-flex';
    deleteBtn.dataset.ctrl = record.ctrlNo || '';
    deleteBtn.innerHTML = `
      <svg aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24" style="width: 14px; height: 14px; margin-right: 4px;">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6l-1 14H6L5 6"></path>
        <path d="M10 11v6M14 11v6"></path>
        <path d="M9 6V4h6v2"></path>
      </svg>
      ${record.voided ? 'Delete Voided Record' : 'Delete Purchase'}
    `;
  }
  updateReceivingInventoryTotals();
  riEntryCurrentPage = 1;
  updateReceivingEntryPagination();
}

function getFilteredReceivingRecords() {
  const ctrlSearch = normalizeLookup(document.getElementById('ri-list-search')?.value);
  const supplierSearch = normalizeLookup(document.getElementById('ri-list-supplier')?.value);
  const paidOnly = Boolean(document.getElementById('ri-list-paid-filter')?.checked);
  const overdueOnly = Boolean(document.getElementById('ri-list-overdue-filter')?.checked);
  const showVoided = Boolean(document.getElementById('ri-list-voided-filter')?.checked);
  const fromDate = parseDateValue(document.getElementById('ri-list-from')?.value);
  const untilDate = parseDateValue(document.getElementById('ri-list-until')?.value);
  
  const typeCompany = document.getElementById('ri-filter-type-company')?.checked;
  const typeIndividual = document.getElementById('ri-filter-type-individual')?.checked;

  return receivingInventoryData.filter(record => {
    if (!showVoided && record.voided) return false;
    const purchaseDate = parseDateValue(record.purchaseDate || record.date) || new Date(record.purchaseDate || record.date || '');
    const matchCtrl = !ctrlSearch || normalizeLookup(record.ctrlNo).includes(ctrlSearch);
    const matchSupplier = !supplierSearch || normalizeLookup(record.supplier).includes(supplierSearch);
    const isPaid = Boolean(record.paid) && !record.voided;
    const isOverdue = getReceivingStatus(record) === 'Overdue';
    const matchPaymentStatus = (!paidOnly && !overdueOnly)
      || (paidOnly && isPaid)
      || (overdueOnly && isOverdue);
    const matchFrom = !fromDate || (purchaseDate && purchaseDate >= fromDate);
    const matchUntil = !untilDate || (purchaseDate && purchaseDate <= untilDate);
    
    let matchType = true;
    if (typeCompany || typeIndividual) {
      const supplierObj = suppliersData.find(s => s.id === record.supplierId || normalizeLookup(s.lastName) === normalizeLookup(record.supplier) || normalizeLookup(s.firstName + ' ' + s.lastName) === normalizeLookup(record.supplier));
      if (supplierObj) {
        if (typeCompany && supplierObj.type !== 'Company') matchType = false;
        if (typeIndividual && supplierObj.type !== 'Individual') matchType = false;
      } else {
        matchType = false;
      }
    }
    
    return matchCtrl && matchSupplier && matchPaymentStatus && matchFrom && matchUntil && matchType;
  });
}

function getSortedReceivingRecords() {
  const rows = [...getFilteredReceivingRecords()];
  const { key, direction } = receivingListSort;
  const multiplier = direction === 'asc' ? 1 : -1;
  return rows.sort((left, right) => {
    if (key === 'created' || key === 'purchaseDate') {
      const leftDate = parseAppDate(left[key] || left.date)?.getTime() || 0;
      const rightDate = parseAppDate(right[key] || right.date)?.getTime() || 0;
      return (leftDate - rightDate) * multiplier;
    }
    return String(left[key] || '').localeCompare(String(right[key] || ''), undefined, { numeric: true }) * multiplier;
  });
}

async function openHtmlPrintPreview(title, html, errorMessage = 'Unable to open the print preview.') {
  if (window.electronAPI?.openPrintPreview) {
    try {
      const result = await window.electronAPI.openPrintPreview({ title, html });
      if (result?.success || result?.canceled) return;
      showNotice(result?.error || errorMessage, 'error');
      return;
    } catch (error) {
      console.error('Error opening print preview:', error);
      showNotice(error?.message || errorMessage, 'error');
      return;
    }
  }

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showNotice(errorMessage, 'error');
    return;
  }
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

function openAccountingPrintWindow(title, bodyHtml) {
  openHtmlPrintPreview(title, `<!doctype html><html><head><meta charset="utf-8"><title>${xmlEscape(title)}</title><style>
    body{font-family:Arial,sans-serif;color:#0f172a;padding:24px}h1{font-size:20px;margin:0 0 5px}.meta{color:#64748b;font-size:12px;margin-bottom:16px}
    table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #cbd5e1;padding:7px;text-align:left}th{background:#f1f5f9}.num{text-align:right}.total{font-weight:800}
    @media print{body{padding:0}}
  </style></head><body><h1>${xmlEscape(title)}</h1><div class="meta">Generated ${xmlEscape(new Date().toLocaleString())}</div>${bodyHtml}</body></html>`);
}

function printReceivingPurchaseEntry() {
  const items = getReceivingFormItems();
  if (!items.length) {
    showNotice('Add at least one product before printing the purchase entry.', 'info');
    return;
  }
  const ctrlNo = String(document.getElementById('ri-ctrl-no')?.value || '').trim();
  const supplier = String(document.getElementById('ri-supplier-name')?.value || '').trim();
  const totalDue = String(document.getElementById('ri-total-due')?.value || '0.00');
  const rows = items.map(item => `<tr><td>${xmlEscape(item.productCode)}</td><td>${xmlEscape(item.category)}</td><td>${xmlEscape(item.product)}</td><td>${xmlEscape(getProductUnitLabel(item.unit))}</td><td class="num">${formatSaleQuantity(item.qty, item.unit)}</td><td class="num">${formatCurrency(item.purchasePrice)}</td><td class="num">${formatCurrency(item.total)}</td></tr>`).join('');
  openAccountingPrintWindow(`Purchase Entry ${ctrlNo || ''}`, `
    <p><strong>Supplier:</strong> ${xmlEscape(supplier || '-')} &nbsp; <strong>Purchase Date:</strong> ${xmlEscape(document.getElementById('ri-purchase-date')?.value || '-')} &nbsp; <strong>Due Date:</strong> ${xmlEscape(document.getElementById('ri-due-date')?.value || '-')}</p>
    <table><thead><tr><th>Product Code</th><th>Category</th><th>Product</th><th>Unit</th><th>Quantity</th><th>Purchase Price</th><th>Total</th></tr></thead><tbody>${rows}<tr class="total"><td colspan="6">Total Amount Due</td><td class="num">${xmlEscape(totalDue)}</td></tr></tbody></table>`);
}

function printReceivingList() {
  const rows = getSortedReceivingRecords();
  const total = rows.reduce((sum, record) => sum + (record.voided ? 0 : Number(record.total || 0)), 0);
  const bodyRows = rows.map(record => `<tr><td>${xmlEscape(formatShortDate(parseAppDate(record.purchaseDate || record.date)))}</td><td>${xmlEscape(record.ctrlNo)}</td><td>${xmlEscape(record.supplier)}</td><td>${xmlEscape(getReceivingStatus(record))}</td><td>${xmlEscape(formatShortDate(parseAppDate(record.dueDate)))}</td><td class="num">${formatCurrency(record.total)}</td><td class="num">${formatCurrency(getPurchaseNetDue(record))}</td></tr>`).join('');
  openAccountingPrintWindow('Receiving List', `<table><thead><tr><th>Purchase Date</th><th>Receiving No.</th><th>Supplier</th><th>Status</th><th>Due Date</th><th>Total</th><th>Payable</th></tr></thead><tbody>${bodyRows || '<tr><td colspan="7">No records</td></tr>'}<tr class="total"><td colspan="5">Total</td><td class="num">${formatCurrency(total)}</td><td></td></tr></tbody></table>`);
}

function exportReceivingListExcel() {
  const records = getSortedReceivingRecords();
  const rows = [
    excelRow([['Receiving Inventory List', 'Title']]),
    excelRow([[`Generated: ${new Date().toLocaleString()}`, 'Subtitle']]),
    excelRow(['']),
    excelRow([['Created', 'Header'], ['Purchase Date', 'Header'], ['Receiving No.', 'Header'], ['Supplier', 'Header'], ['Type', 'Header'], ['Status', 'Header'], ['Due Date', 'Header'], ['Total', 'Header'], ['Accounts Payable', 'Header'], ['Remarks', 'Header']]),
    ...records.map(record => {
      const supplier = getSupplierByName(record.supplier);
      return excelRow([
        [formatReportMovementDateTime({ date: record.created || record.purchaseDate }), 'Text'],
        [formatShortDate(parseAppDate(record.purchaseDate || record.date)), 'Text'],
        [record.ctrlNo || '', 'Text'],
        [record.supplier || '', 'Text'],
        [supplier?.type || 'Unknown', 'Text'],
        [getReceivingStatus(record), 'Text'],
        [formatShortDate(parseAppDate(record.dueDate)), 'Text'],
        [Number(record.total || 0), 'Currency', 'Number'],
        [getPurchaseNetDue(record), 'Currency', 'Number'],
        [record.remarks || '', 'Text'],
      ]);
    }),
  ];
  const xml = buildExcelWorkbookXml([{ name: 'Receiving List', columns: [145, 115, 135, 190, 95, 95, 115, 115, 125, 220], rows }]);
  downloadTextFile(`receiving-list-${new Date().toISOString().slice(0, 10)}.xls`, `\ufeff${xml}`, 'application/vnd.ms-excel;charset=utf-8');
  showNotice(`Exported ${records.length} receiving record${records.length === 1 ? '' : 's'}.`, 'success');
}

let riListCurrentPage = 1;
const riListPageSize = 20;

function renderReceivingListPagination(currentPage, totalPages) {
  const container = document.getElementById('ri-list-pagination');
  if (!container) return;

  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.innerHTML = '&lt;';
  prevBtn.disabled = currentPage === 1;
  prevBtn.addEventListener('click', () => {
    if (riListCurrentPage > 1) {
      riListCurrentPage -= 1;
      renderReceivingListTable();
    }
  });
  container.appendChild(prevBtn);

  const maxButtons = 7;
  let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
  let endPage = Math.min(totalPages, startPage + maxButtons - 1);
  if (endPage - startPage + 1 < maxButtons) {
    startPage = Math.max(1, endPage - maxButtons + 1);
  }

  if (startPage > 1) {
    const firstBtn = document.createElement('button');
    firstBtn.className = 'page-btn';
    firstBtn.textContent = '1';
    firstBtn.addEventListener('click', () => {
      riListCurrentPage = 1;
      renderReceivingListTable();
    });
    container.appendChild(firstBtn);
    if (startPage > 2) {
      const dots = document.createElement('span');
      dots.style.cssText = 'padding: 0 4px; display: flex; align-items: center; color: #94a3b8; font-size: 11px;';
      dots.textContent = '...';
      container.appendChild(dots);
    }
  }

  for (let i = startPage; i <= endPage; i += 1) {
    const pageBtn = document.createElement('button');
    pageBtn.className = `page-btn${i === currentPage ? ' page-btn--active' : ''}`;
    pageBtn.textContent = String(i);
    pageBtn.addEventListener('click', () => {
      riListCurrentPage = i;
      renderReceivingListTable();
    });
    container.appendChild(pageBtn);
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      const dots = document.createElement('span');
      dots.style.cssText = 'padding: 0 4px; display: flex; align-items: center; color: #94a3b8; font-size: 11px;';
      dots.textContent = '...';
      container.appendChild(dots);
    }
    const lastBtn = document.createElement('button');
    lastBtn.className = 'page-btn';
    lastBtn.textContent = String(totalPages);
    lastBtn.addEventListener('click', () => {
      riListCurrentPage = totalPages;
      renderReceivingListTable();
    });
    container.appendChild(lastBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.innerHTML = '&gt;';
  nextBtn.disabled = currentPage === totalPages;
  nextBtn.addEventListener('click', () => {
    if (riListCurrentPage < totalPages) {
      riListCurrentPage += 1;
      renderReceivingListTable();
    }
  });
  container.appendChild(nextBtn);
}

function renderReceivingListTable() {
  const tbody = document.getElementById('ri-list-tbody');
  const recordsEl = document.getElementById('ri-list-records');
  const totalEl = document.getElementById('ri-list-total');
  if (!tbody) return;

  const rows = getSortedReceivingRecords();
  const total = rows.reduce((sum, record) => sum + (record.voided ? 0 : Number(record.total || 0)), 0);
  const totalEntries = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / riListPageSize));

  if (riListCurrentPage > totalPages) riListCurrentPage = totalPages;
  if (riListCurrentPage < 1) riListCurrentPage = 1;

  const startIndex = (riListCurrentPage - 1) * riListPageSize;
  const endIndex = startIndex + riListPageSize;
  const paginated = rows.slice(startIndex, endIndex);

  if (recordsEl) {
    if (totalEntries === 0) {
      recordsEl.textContent = '0 Records';
    } else {
      recordsEl.textContent = `Showing ${startIndex + 1} to ${Math.min(endIndex, totalEntries)} of ${totalEntries} Records`;
    }
  }
  if (totalEl) totalEl.value = total.toFixed(2);
  renderReceivingListPagination(riListCurrentPage, totalPages);

  const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
  const isAdmin = role === 'admin';

  if (paginated.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12" style="height: 90px; text-align:center; color:#94a3b8;">No receiving records match your filters.</td></tr>`;
    return;
  }

  tbody.innerHTML = paginated.map(record => {
    const status = getReceivingStatus(record);
    const isOverdue = status === 'Overdue';
    const isVoided = Boolean(record.voided);
    const statusCell = isVoided
      ? `<td class="rl-text-muted rl-bold" style="color: #ef4444;">Voided</td>`
      : (isOverdue
        ? `<td class="rl-text-red rl-bold">Overdue</td>`
        : `<td>${escapeHtml(status)}</td>`);
    const supplierObj = getSupplierByName(record.supplier);
    const supplierType = supplierObj ? supplierObj.type : 'Unknown';
    
    return `
      <tr style="${isVoided ? 'opacity: 0.7; background-color: #fef2f2;' : ''}">
        <td>${escapeHtml(formatShortDate(new Date(record.created || record.purchaseDate || record.date)))}</td>
        <td>${escapeHtml(formatShortDate(parseDateValue(record.purchaseDate || record.date) || new Date(record.purchaseDate || record.date)))}</td>
        <td><a href="#" class="rl-link ri-record-link" data-ctrl="${escapeHtml(record.ctrlNo)}">${escapeHtml(record.ctrlNo)}</a></td>
        <td>${escapeHtml(record.supplier || '')}</td>
        <td>${escapeHtml(supplierType)}</td>
        ${statusCell}
        <td class="${isOverdue ? 'rl-text-red' : ''}">${escapeHtml(formatShortDate(parseDateValue(record.dueDate) || new Date(record.dueDate)))}</td>
        <td><input type="text" value="${Number(record.total || 0).toFixed(2)}" class="rl-input rl-input-total" readonly /></td>
        <td class="rl-text-muted">${record.posted ? 'Posted' : 'Draft'}</td>
        <td><input type="text" class="rl-input rl-input-payable" value="${getPurchaseNetDue(record).toFixed(2)}" readonly /></td>
        <td style="text-align: center;">
          ${isAdmin ? `
            <button type="button" class="ri-record-edit-btn" data-ctrl="${escapeHtml(record.ctrlNo)}" title="Edit Receiving Record">
              <svg aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
            </button>
          ` : `<span style="color: #cbd5e1; font-size: 13px;" title="Admin only">—</span>`}
        </td>
        <td style="text-align: center;">
          ${isAdmin ? `
            <button type="button" class="ri-record-delete-btn" data-ctrl="${escapeHtml(record.ctrlNo)}" title="${isVoided ? 'Permanently Delete Voided Record' : 'Delete Receiving Record'}">
              <svg aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
          ` : `<span style="color: #cbd5e1; font-size: 13px;" title="Admin only">—</span>`}
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.ri-record-edit-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const checkRole = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
      if (checkRole !== 'admin') {
        showNotice('Only administrators can edit receiving records.', 'error');
        return;
      }
      const ctrlNo = btn.getAttribute('data-ctrl');
      const record = receivingInventoryData.find(item => normalizeLookup(item.ctrlNo) === normalizeLookup(ctrlNo));
      if (record) {
        loadReceivingRecord(record);
        const tabEntry = document.getElementById('ri-tab-entry');
        if (tabEntry) tabEntry.click();
        showNotice(`Editing receiving record ${ctrlNo}.`, 'info');
      }
    });
  });

  tbody.querySelectorAll('.ri-record-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ctrlNo = btn.getAttribute('data-ctrl');
      if (ctrlNo) {
        openReceivingDeleteModal(ctrlNo);
      }
    });
  });
}

function clearReceivingInventoryRecord() {
  activeReceivingCtrlNo = '';
  const tbody = document.getElementById('ri-items-body');
  if (tbody) tbody.innerHTML = '';
  
  const nextCtrlNo = `RGPOS${Date.now().toString().slice(-6)}`;
  const docCode = document.getElementById('ri-doc-code');
  if (docCode) docCode.textContent = nextCtrlNo;
  
  const ctrlNo = document.getElementById('ri-ctrl-no');
  if (ctrlNo) {
    ctrlNo.value = nextCtrlNo;
    ctrlNo.readOnly = false;
  }
  
  const supplierName = document.getElementById('ri-supplier-name');
  if (supplierName) supplierName.value = '';
  const supplierTerms = document.getElementById('ri-supplier-terms-input');
  if (supplierTerms) supplierTerms.value = '';
  
  const charges = document.getElementById('ri-other-charges');
  if (charges) charges.value = '0';
  
  const discount = document.getElementById('ri-other-discount');
  if (discount) discount.value = '0';
  
  const remarks = document.getElementById('ri-remarks');
  if (remarks) remarks.value = '';
  
  const paidCheck = document.getElementById('ri-paid');
  if (paidCheck) {
    paidCheck.checked = true;
    const evt = new Event('change');
    paidCheck.dispatchEvent(evt);
  }

  const purchaseDate = document.getElementById('ri-purchase-date');
  if (purchaseDate) purchaseDate.valueAsDate = new Date();
  
  const dueDate = document.getElementById('ri-due-date');
  if (dueDate) dueDate.valueAsDate = new Date();

  const statusEl = document.getElementById('ri-entry-status');
  if (statusEl) {
    statusEl.textContent = 'New purchase';
    statusEl.classList.remove('ri-entry-status--editing');
  }
  const saveBtn = document.getElementById('ri-save-record-btn');
  if (saveBtn) {
    saveBtn.textContent = 'Save Purchase';
    saveBtn.disabled = false;
  }
  const deleteBtn = document.getElementById('ri-delete-record-btn');
  if (deleteBtn) {
    deleteBtn.style.display = 'none';
    deleteBtn.dataset.ctrl = '';
  }

  addReceivingProductRow();
  updateReceivingInventoryTotals();
  riEntryCurrentPage = 1;
  updateReceivingEntryPagination();
}

window.selectSupplierForReceiving = function(id) {
  const sup = suppliersData.find(s => String(s.id) === String(id));
  if (sup) {
    const fullName = sup.type === 'Company' ? sup.lastName : (sup.firstName + ', ' + sup.lastName).replace(/^, |, $/g, '');
    const supplierInput = document.getElementById('ri-supplier-name');
    if (supplierInput) supplierInput.value = fullName;
    const supplierTermsInput = document.getElementById('ri-supplier-terms-input');
    if (supplierTermsInput) supplierTermsInput.value = `${Number(sup.terms || 0)} day(s)`;
    
    const termsInput = document.getElementById('ri-terms-days');
    const paidCheck = document.getElementById('ri-paid');
    if (termsInput && !paidCheck?.checked) {
      termsInput.value = Number(sup.terms || 0);
      const evt = new Event('input');
      termsInput.dispatchEvent(evt);
    }
  }
  document.getElementById('supplier-select-modal')?.classList.add('hidden');
};

function renderSupplierSelectModal(query = '') {
  const tbody = document.getElementById('supplier-select-tbody');
  if (!tbody) return;
  
  query = query.toLowerCase();
  let html = '';
  
  suppliersData.forEach(sup => {
    if (['closed', 'inactive'].includes(String(sup.status || '').toLowerCase())) return;
    const fullName = sup.type === 'Company' ? sup.lastName : (sup.firstName + ', ' + sup.lastName).replace(/^, |, $/g, '');
    if (query && !fullName.toLowerCase().includes(query) && !sup.id.toString().includes(query)) {
      return;
    }
    html += `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(sup.id)}</td>
        <td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(fullName)}</td>
        <td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(sup.type)}</td>
        <td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">
          <button class="rl-btn-blue" type="button" data-supplier-select-id="${escapeHtml(sup.id)}" style="padding: 4px 8px; font-size: 12px;">Select</button>
        </td>
      </tr>
    `;
  });
  
  if (!html) {
    html = `<tr><td colspan="4" style="padding: 20px; text-align: center; color: #94a3b8;">No suppliers found.</td></tr>`;
  }
  
  tbody.innerHTML = html;
}

function setupReceivingInventoryEvents() {
  if (typeof setupSupplierListEvents === 'function') setupSupplierListEvents();
  const tabEntry = document.getElementById('ri-tab-entry');
  const tabReceiving = document.getElementById('ri-tab-receiving');
  const tabSuppliers = document.getElementById('ri-tab-suppliers');
  
  const contentControls = document.querySelector('.ri-controls');
  const contentTable = document.querySelector('.ri-table-panel');
  const contentBottom = document.querySelector('.ri-bottom');
  const subviews = document.querySelector('.ri-subviews');
  const ctrlNoInput = document.getElementById('ri-ctrl-no');
  const supplierNameInput = document.getElementById('ri-supplier-name');

  const setReceivingMode = (mode) => {
    document.querySelectorAll('.ri-tab').forEach(btn => {
      const active = btn.dataset.riTab === mode;
      btn.classList.toggle('ri-tab--active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const showingEntry = mode === 'entry';
    if (contentControls) contentControls.style.display = showingEntry ? '' : 'none';
    if (contentTable) contentTable.style.display = showingEntry ? '' : 'none';
    if (contentBottom) contentBottom.style.display = showingEntry ? '' : 'none';
    if (subviews) subviews.style.display = showingEntry ? 'none' : 'block';

    document.querySelectorAll('.ri-subview').forEach(view => view.classList.remove('ri-subview--active'));
    if (mode === 'receiving') {
      document.getElementById('ri-subview-receiving')?.classList.add('ri-subview--active');
      renderReceivingListTable();
    } else if (mode === 'suppliers') {
      document.getElementById('ri-subview-suppliers')?.classList.add('ri-subview--active');
      renderSupplierListTable();
      if (selectedSupplierId) renderSupplierReceivingInventory(selectedSupplierId);
    }
  };

  if (tabEntry) {
    tabEntry.addEventListener('click', () => setReceivingMode('entry'));
  }

  if (tabReceiving && tabSuppliers) {
    tabReceiving.addEventListener('click', () => {
      setReceivingMode('receiving');
    });

    tabSuppliers.addEventListener('click', () => {
      setReceivingMode('suppliers');
    });
  }

  if (ctrlNoInput) {
    ctrlNoInput.addEventListener('input', () => {
      if (ctrlNoInput.readOnly) return;
      const docCode = document.getElementById('ri-doc-code');
      if (docCode) docCode.textContent = ctrlNoInput.value.trim() || 'NEW';
    });
  }

  if (supplierNameInput) {
    const syncSupplierTerms = () => {
      const supplier = getSupplierByName(supplierNameInput.value);
      const supplierTerms = document.getElementById('ri-supplier-terms-input');
      if (supplierTerms) supplierTerms.value = supplier ? `${Number(supplier.terms || 0)} day(s)` : '';
    };
    supplierNameInput.addEventListener('input', syncSupplierTerms);
    supplierNameInput.addEventListener('blur', syncSupplierTerms);
  }

  // Totals Calculation Events
  const chargesInput = document.getElementById('ri-other-charges');
  const discountInput = document.getElementById('ri-other-discount');
  
  if (chargesInput) {
    chargesInput.addEventListener('input', updateReceivingInventoryTotals);
  }
  if (discountInput) {
    discountInput.addEventListener('input', updateReceivingInventoryTotals);
  }

  // Payment Terms Logic
  const paidCheck = document.getElementById('ri-paid');
  const termsDays = document.getElementById('ri-terms-days');
  const dueDate = document.getElementById('ri-due-date');
  const purchaseDate = document.getElementById('ri-purchase-date');

  if (termsDays && dueDate && purchaseDate) {
    const setPaymentFieldsAvailability = () => {
      const isPaid = Boolean(paidCheck?.checked);
      termsDays.disabled = isPaid;
      dueDate.disabled = isPaid;

      if (purchaseDate.value) {
        dueDate.min = purchaseDate.value;
      }
      if (isPaid) {
        termsDays.value = '0';
        dueDate.value = purchaseDate.value;
      }
    };

    if (paidCheck) {
      paidCheck.addEventListener('change', setPaymentFieldsAvailability);
    }

    termsDays.addEventListener('input', (e) => {
      if (paidCheck?.checked) return;
      const days = Math.max(0, parseInt(e.target.value, 10) || 0);
      e.target.value = String(days);
      if (purchaseDate.value) {
        const pd = new Date(purchaseDate.value);
        pd.setDate(pd.getDate() + days);
        dueDate.valueAsDate = pd;
      }
    });

    dueDate.addEventListener('change', () => {
      if (paidCheck?.checked || !purchaseDate.value || !dueDate.value) return;
      const purchaseTime = Date.parse(`${purchaseDate.value}T00:00:00Z`);
      const dueTime = Date.parse(`${dueDate.value}T00:00:00Z`);
      const days = Math.round((dueTime - purchaseTime) / 86400000);
      if (days < 0) {
        dueDate.value = purchaseDate.value;
        termsDays.value = '0';
        return;
      }
      termsDays.value = String(days);
    });
    
    purchaseDate.addEventListener('change', (e) => {
      const days = paidCheck?.checked ? 0 : Math.max(0, parseInt(termsDays.value, 10) || 0);
      if (e.target.value) {
        dueDate.min = e.target.value;
        const pd = new Date(e.target.value);
        pd.setDate(pd.getDate() + days);
        dueDate.valueAsDate = pd;
      }
    });

    setPaymentFieldsAvailability();
  }

  if (dueDate) {
    const openDueDatePicker = () => {
      if (dueDate.disabled) return;
      if (typeof dueDate.showPicker === 'function') {
        try {
          dueDate.showPicker();
        } catch (_) {
          dueDate.focus();
        }
      } else {
        dueDate.focus();
      }
    };
    dueDate.addEventListener('click', openDueDatePicker);
  }

  // Button Action Events
  const addBtn = document.getElementById('ri-register-product-btn');
  if (addBtn) {
    addBtn.addEventListener('click', addReceivingProductRow);
  }

  const newBtn = document.getElementById('ri-new-record-btn');
  if (newBtn) {
    newBtn.addEventListener('click', clearReceivingInventoryRecord);
  }

  const saveBtn = document.getElementById('ri-save-record-btn');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        await saveReceivingInventoryRecord();
      } catch (err) {
        console.error('[app] Receiving save failed:', err);
        showNotice(err.message || 'The receiving record could not be saved.', 'error');
      } finally {
        saveBtn.disabled = false;
      }
    });
  }

  const deleteRecordBtn = document.getElementById('ri-delete-record-btn');
  if (deleteRecordBtn) {
    deleteRecordBtn.addEventListener('click', () => {
      const ctrlNo = deleteRecordBtn.dataset.ctrl || activeReceivingCtrlNo;
      if (!ctrlNo) return;
      openReceivingDeleteModal(ctrlNo);
    });
  }

  const riDeleteModal = document.getElementById('ri-delete-confirm-modal');
  const riDeleteCloseBtn = document.getElementById('ri-delete-confirm-close');
  const riDeleteCancelBtn = document.getElementById('ri-delete-confirm-cancel');
  const riDeleteSubmitBtn = document.getElementById('ri-delete-confirm-submit');

  if (riDeleteCloseBtn) riDeleteCloseBtn.addEventListener('click', closeReceivingDeleteModal);
  if (riDeleteCancelBtn) riDeleteCancelBtn.addEventListener('click', closeReceivingDeleteModal);
  if (riDeleteModal) {
    riDeleteModal.addEventListener('click', (e) => {
      if (e.target === riDeleteModal) closeReceivingDeleteModal();
    });
  }
  if (riDeleteSubmitBtn) {
    riDeleteSubmitBtn.addEventListener('click', async () => {
      const ctrlNo = riDeleteSubmitBtn.dataset.ctrl;
      if (!ctrlNo) return;
      riDeleteSubmitBtn.disabled = true;
      const btnText = document.getElementById('ri-delete-confirm-btn-text');
      const origText = btnText ? btnText.textContent : 'Confirm Delete';
      if (btnText) btnText.textContent = 'Deleting...';
      try {
        const success = await deleteReceivingRecordByCtrl(ctrlNo, { skipInitialConfirm: true });
        if (success) {
          closeReceivingDeleteModal();
        }
      } catch (err) {
        console.error('[app] Receiving delete failed:', err);
        showNotice(err.message || 'The receiving record could not be deleted.', 'error');
      } finally {
        riDeleteSubmitBtn.disabled = false;
        if (btnText) btnText.textContent = origText;
      }
    });
  }
  document.getElementById('ri-print-entry-btn')?.addEventListener('click', printReceivingPurchaseEntry);

  const changeSupplierBtn = document.getElementById('ri-change-supplier-btn');
  if (changeSupplierBtn) {
    changeSupplierBtn.addEventListener('click', () => {
      const searchInput = document.getElementById('supplier-select-search');
      if (searchInput) searchInput.value = '';
      renderSupplierSelectModal();
      document.getElementById('supplier-select-modal').classList.remove('hidden');
    });
  }

  const supplierSearchInput = document.getElementById('supplier-select-search');
  if (supplierSearchInput) {
    supplierSearchInput.addEventListener('input', () => {
      renderSupplierSelectModal(supplierSearchInput.value);
    });
  }

  const supplierSelectBody = document.getElementById('supplier-select-tbody');
  if (supplierSelectBody && !supplierSelectBody.dataset.supplierActionsBound) {
    supplierSelectBody.dataset.supplierActionsBound = 'true';
    supplierSelectBody.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-supplier-select-id]');
      if (!button) return;
      window.selectSupplierForReceiving(button.dataset.supplierSelectId);
    });
  }

  const listSearch = document.getElementById('ri-list-search');
  const listSupplier = document.getElementById('ri-list-supplier');
  const listPaid = document.getElementById('ri-list-paid-filter');
  const listOverdue = document.getElementById('ri-list-overdue-filter');
  const listVoided = document.getElementById('ri-list-voided-filter');
  const listFrom = document.getElementById('ri-list-from');
  const listUntil = document.getElementById('ri-list-until');
  
  const typeAll = document.getElementById('ri-filter-type-all');
  const typeCompany = document.getElementById('ri-filter-type-company');
  const typeIndividual = document.getElementById('ri-filter-type-individual');
  
  [listSearch, listSupplier, listPaid, listOverdue, listVoided, listFrom, listUntil].forEach(el => {
    if (!el) return;
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', renderReceivingListTable);
  });
  
  [typeAll, typeCompany, typeIndividual].forEach(el => {
    if (el) el.addEventListener('change', renderReceivingListTable);
  });

  document.getElementById('ri-list-find')?.addEventListener('click', renderReceivingListTable);
  document.getElementById('ri-list-clear')?.addEventListener('click', () => {
    [listSearch, listSupplier, listFrom, listUntil].forEach(el => { if (el) el.value = ''; });
    if (listPaid) listPaid.checked = false;
    if (listOverdue) listOverdue.checked = false;
    if (listVoided) listVoided.checked = false;
    if (typeAll) typeAll.checked = true;
    renderReceivingListTable();
  });
  document.getElementById('ri-list-print')?.addEventListener('click', printReceivingList);
  document.getElementById('ri-list-export')?.addEventListener('click', exportReceivingListExcel);

  document.querySelectorAll('#ri-subview-receiving th[data-ri-sort]').forEach(header => {
    header.style.cursor = 'pointer';
    header.addEventListener('click', () => {
      const key = header.dataset.riSort;
      receivingListSort = {
        key,
        direction: receivingListSort.key === key && receivingListSort.direction === 'asc' ? 'desc' : 'asc',
      };
      renderReceivingListTable();
    });
  });

  const receivingListBody = document.getElementById('ri-list-tbody');
  if (receivingListBody) {
    receivingListBody.addEventListener('click', (e) => {
      const editBtn = e.target.closest('.ri-record-edit-btn');
      if (editBtn) {
        e.preventDefault();
        e.stopPropagation();
        const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
        if (role !== 'admin') {
          showNotice('Only administrators can edit receiving records.', 'error');
          return;
        }
        const ctrlNo = editBtn.getAttribute('data-ctrl');
        const record = receivingInventoryData.find(item => normalizeLookup(item.ctrlNo) === normalizeLookup(ctrlNo));
        if (record) {
          loadReceivingRecord(record);
          setReceivingMode('entry');
          showNotice(`Editing receiving record ${ctrlNo}.`, 'info');
        }
        return;
      }

      const link = e.target.closest('.ri-record-link');
      if (!link) return;
      e.preventDefault();
      const role = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim();
      if (role !== 'admin') {
        showNotice('Only administrators can edit receiving records.', 'error');
        return;
      }
      const record = receivingInventoryData.find(item => normalizeLookup(item.ctrlNo) === normalizeLookup(link.dataset.ctrl));
      if (record) {
        loadReceivingRecord(record);
        setReceivingMode('entry');
        showNotice(`Editing receiving record ${record.ctrlNo}.`, 'info');
      }
    });
  }

  const slInvListBody = document.getElementById('sl-inv-table-body');
  if (slInvListBody) {
    slInvListBody.addEventListener('click', (e) => {
      const link = e.target.closest('.sl-record-link');
      if (!link) return;
      e.preventDefault();
      const record = receivingInventoryData.find(item => normalizeLookup(item.ctrlNo) === normalizeLookup(link.dataset.ctrl));
      if (record) {
        loadReceivingRecord(record);
        setReceivingMode('entry');
      }
    });
  }
}

function renderReceivingInventory() {
  const purchaseDate = document.getElementById('ri-purchase-date');
  if (purchaseDate && !purchaseDate.value) purchaseDate.valueAsDate = new Date();
  
  const dueDate = document.getElementById('ri-due-date');
  if (dueDate && !dueDate.value) dueDate.valueAsDate = new Date();

  clearReceivingInventoryRecord();
  renderReceivingListTable();
  if (selectedSupplierId) selectSupplier(selectedSupplierId);
  else resetSupplierForm();
  updateReceivingInventoryTotals();
  updateReceivingEntryPagination();
}

let apvRecords = readJsonStorage(APV_STORAGE_KEY, []);
let unpaidPurchases = [];
let currentApvDraft = null;
let apvSaveInProgress = false;

function getFilteredApvRecords() {
  const filterPayee = document.getElementById('ap-filter-payee')?.value.toLowerCase() || '';
  const filterPaid = document.getElementById('ap-filter-paid')?.checked || false;
  const filterFrom = document.getElementById('ap-filter-from')?.value;
  const filterUntil = document.getElementById('ap-filter-until')?.value;

  return apvRecords.filter(r => {
    let match = true;
    if (filterPayee && !String(r.payee || '').toLowerCase().includes(filterPayee)) match = false;
    if (filterPaid && !r.paid) match = false;
    if (filterFrom && new Date(r.date) < new Date(filterFrom)) match = false;
    if (filterUntil && new Date(r.date) > new Date(filterUntil)) match = false;
    return match;
  });
}

function getApvListTotals(records = []) {
  const activeFiltered = records.filter(record =>
    String(record.docStatus || 'Active').toLowerCase() !== 'voided');
  const sumPayment = activeFiltered.reduce(
    (sum, record) => sum + Number(record.paymentTotal || 0),
    0,
  );
  const outstandingByPurchase = new Map();
  activeFiltered.forEach((voucher) => {
    const purchaseKey = normalizeLookup(voucher.purchaseCtrl);
    if (!purchaseKey) return;
    const purchase = receivingInventoryData.find(record =>
      !record.voided && normalizeLookup(record.ctrlNo) === purchaseKey);
    outstandingByPurchase.set(
      purchaseKey,
      purchase ? getPurchaseNetDue(purchase) : Number(voucher.netDue || 0),
    );
  });
  const sumNet = [...outstandingByPurchase.values()]
    .reduce((sum, amount) => sum + Number(amount || 0), 0);
  return { sumPayment, sumNet };
}

function renderApvListTable() {
  const tbody = document.getElementById('ap-list-tbody');
  const tPayment = document.getElementById('ap-list-total-payment');
  const tNetdue = document.getElementById('ap-list-total-netdue');
  if (!tbody) return;

  const filtered = getFilteredApvRecords();

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="14" class="al-no-result">No Result Found</td></tr>`;
    if (tPayment) tPayment.value = '';
    if (tNetdue) tNetdue.value = '';
    return;
  }

  let html = '';
  const { sumPayment, sumNet } = getApvListTotals(filtered);

  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';

  filtered.forEach(r => {
    html += `
      <tr>
        <td>${escapeHtml(r.created)}</td>
        <td>${escapeHtml(r.date)}</td>
        <td>${escapeHtml(r.ctrlNo)}</td>
        <td>${escapeHtml(r.payee)}</td>
        <td>${escapeHtml(r.paymentMethod || 'Payment')}</td>
        <td>${escapeHtml(r.description || '')}</td>
        <td>${Number(r.paymentTotal || 0).toFixed(2)}</td>
        <td>${Number(r.netDue || 0).toFixed(2)}</td>
        <td>${r.paid ? 'Yes' : 'No'}</td>
        <td>${escapeHtml(r.notes || '')}</td>
        <td>${escapeHtml(r.docStatus)}</td>
        <td>${escapeHtml(r.purchaseCtrl)}</td>
        <td>${Number(r.purchaseTotal || 0).toFixed(2)}</td>
        <td>
          ${String(r.docStatus || 'Active').toLowerCase() === 'voided'
            ? '<span style="color:#94a3b8;">Reversed</span>'
            : isCashier
              ? '<span style="color:#94a3b8; font-size:12px;">Active</span>'
              : `<button type="button" class="rl-btn-white apv-reverse-btn" data-ctrl="${escapeHtml(r.ctrlNo)}" style="color:#b91c1c;border-color:#fecaca;">Reverse</button>`}
        </td>
      </tr>
    `;
  });
  tbody.innerHTML = html;
  tbody.querySelectorAll('.apv-reverse-btn').forEach((button) => {
    button.addEventListener('click', () => reverseApvRecord(button.dataset.ctrl));
  });
  
  if (tPayment) tPayment.value = formatCurrency(sumPayment);
  if (tNetdue) tNetdue.value = formatCurrency(sumNet);
}

function printAccountsPayableList() {
  const records = getFilteredApvRecords();
  const { sumPayment, sumNet } = getApvListTotals(records);
  const payeeFilter = String(document.getElementById('ap-filter-payee')?.value || '').trim();
  const paidOnly = document.getElementById('ap-filter-paid')?.checked ? 'Paid only' : 'All payment states';
  const fromDate = String(document.getElementById('ap-filter-from')?.value || '').trim();
  const untilDate = String(document.getElementById('ap-filter-until')?.value || '').trim();
  const dateRange = fromDate || untilDate
    ? `${fromDate || 'Beginning'} to ${untilDate || 'Today'}`
    : 'All dates';
  const rows = records.map(record => `
    <tr>
      <td>${xmlEscape(record.created || '')}</td>
      <td>${xmlEscape(record.date || '')}</td>
      <td>${xmlEscape(record.ctrlNo || '')}</td>
      <td>${xmlEscape(record.payee || '')}</td>
      <td>${xmlEscape(record.paymentMethod || 'Payment')}</td>
      <td>${xmlEscape(record.description || '')}</td>
      <td class="num">${xmlEscape(formatCurrency(record.paymentTotal || 0))}</td>
      <td class="num">${xmlEscape(formatCurrency(record.netDue || 0))}</td>
      <td>${record.paid ? 'Yes' : 'No'}</td>
      <td>${xmlEscape(record.notes || '')}</td>
      <td>${xmlEscape(record.docStatus || 'Active')}</td>
      <td>${xmlEscape(record.purchaseCtrl || '')}</td>
      <td class="num">${xmlEscape(formatCurrency(record.purchaseTotal || 0))}</td>
    </tr>
  `).join('');

  const html = `<!doctype html>
  <html>
    <head>
      <meta charset="utf-8" />
      <title>Accounts Payable APV List</title>
      <style>
        @page { size: A4 landscape; margin: 10mm; }
        body { font-family: Arial, sans-serif; color: #0f172a; margin: 0; }
        h1 { font-size: 18px; margin: 0 0 5px; }
        .meta { color: #475569; font-size: 11px; margin-bottom: 12px; }
        .summary { display: flex; gap: 10px; margin: 0 0 12px; font-size: 12px; }
        .summary span { border: 1px solid #cbd5e1; padding: 6px 8px; border-radius: 4px; }
        table { border-collapse: collapse; width: 100%; font-size: 10px; }
        th, td { border: 1px solid #cbd5e1; padding: 5px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; }
        .num { text-align: right; white-space: nowrap; }
        .total-row td { font-weight: 800; background: #f8fafc; }
      </style>
    </head>
    <body>
      <h1>Accounts Payable Invoice - A/P</h1>
      <div class="meta">Generated ${xmlEscape(new Date().toLocaleString())} &nbsp;&middot;&nbsp; ${xmlEscape(dateRange)} &nbsp;&middot;&nbsp; ${xmlEscape(paidOnly)}${payeeFilter ? ` &nbsp;&middot;&nbsp; Payee: ${xmlEscape(payeeFilter)}` : ''}</div>
      <div class="summary">
        <span>Records: ${xmlEscape(records.length)}</span>
        <span>Total Payment: ${xmlEscape(formatCurrency(sumPayment))}</span>
        <span>Total Net Due: ${xmlEscape(formatCurrency(sumNet))}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Created</th>
            <th>Date</th>
            <th>APV No.</th>
            <th>Payee</th>
            <th>Payment Method</th>
            <th>Description</th>
            <th>Payment Total</th>
            <th>Net Due</th>
            <th>Paid</th>
            <th>Notes</th>
            <th>Document Status</th>
            <th>Purchase Receiving No.</th>
            <th>Purchase Total</th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="13">No APV records match the current filters.</td></tr>'}
          <tr class="total-row">
            <td colspan="6">Total</td>
            <td class="num">${xmlEscape(formatCurrency(sumPayment))}</td>
            <td class="num">${xmlEscape(formatCurrency(sumNet))}</td>
            <td colspan="5"></td>
          </tr>
        </tbody>
      </table>
    </body>
  </html>`;

  openHtmlPrintPreview(
    'Accounts Payable APV List',
    html,
    'Unable to open Accounts Payable print preview.',
  );
}

async function reverseApvRecord(ctrlNo) {
  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
  if (isCashier) {
    showNotice('Action restricted: Accounts Payable is in View Mode for Cashiers.', 'error');
    return;
  }
  const voucher = apvRecords.find(record =>
    normalizeLookup(record.ctrlNo) === normalizeLookup(ctrlNo));
  if (!voucher || String(voucher.docStatus || 'Active').toLowerCase() === 'voided') {
    showNotice('This AP voucher is already reversed or no longer exists.', 'error');
    return;
  }

  if (!confirm(`Reverse AP voucher ${voucher.ctrlNo}? The payment will remain in the audit history and the purchase balance will be restored.`)) {
    return;
  }

  const finishWorkflow = beginDataWorkflow();
  try {
    await runSerializedInventoryWorkflow(async () => {
      assertBusinessDatasetsWritable([
        BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS,
        BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY,
        BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
      ]);
      const vouchersBefore = cloneJsonValue(apvRecords, []);
      const receivingBefore = cloneJsonValue(receivingInventoryData, []);
      const movementsBefore = cloneJsonValue(reportMovementRecords, []);
      let committed = false;
      try {
        const liveVoucher = apvRecords.find(record =>
          normalizeLookup(record.ctrlNo) === normalizeLookup(ctrlNo));
        if (!liveVoucher || String(liveVoucher.docStatus || 'Active').toLowerCase() === 'voided') {
          throw new Error('This AP voucher is already reversed or no longer exists.');
        }
        const purchase = receivingInventoryData.find(record =>
          normalizeLookup(record.ctrlNo) === normalizeLookup(liveVoucher.purchaseCtrl));
        if (!purchase || purchase.voided) {
          throw new Error('The linked receiving purchase is unavailable.');
        }

        liveVoucher.docStatus = 'Voided';
        liveVoucher.voidedAt = new Date().toISOString();
        liveVoucher.voidedBy = currentUser?.username || currentUser?.email || 'Admin';

        const remainingActivePayments = apvRecords
          .filter(record =>
            normalizeLookup(record.purchaseCtrl) === normalizeLookup(purchase.ctrlNo)
            && String(record.docStatus || 'Active').toLowerCase() !== 'voided')
          .reduce((sum, record) => sum + Number(record.paymentTotal || 0), 0);
        const restoredBalance = roundMoney(Math.max(0, Number(purchase.total || 0) - remainingActivePayments));
        purchase.netDue = restoredBalance;
        purchase.paid = restoredBalance <= 0.0001;
        purchase.paymentMode = purchase.paid
          ? 'Paid via APV'
          : (remainingActivePayments > 0 ? 'Partial APV' : 'Accounts Payable');

        addReportMovement({
          eventKey: `ap:${liveVoucher.ctrlNo}:reversed:${Date.now()}`,
          type: REPORT_MOVEMENT_TYPES.PAYABLE,
          action: 'Supplier Payment Reversed',
          date: new Date(),
          source: 'AP Voucher',
          reference: liveVoucher.ctrlNo,
          relatedReference: purchase.ctrlNo,
          party: liveVoucher.payee || purchase.supplier || '',
          method: liveVoucher.paymentMethod || 'Payment',
          details: `Reversal of AP voucher ${liveVoucher.ctrlNo}`,
          amount: -Number(liveVoucher.paymentTotal || 0),
          balance: restoredBalance,
          status: 'Reversed',
        }, { persist: false });

        await saveBusinessDatasetsAtomically([
          [BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS, apvRecords],
          [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receivingInventoryData],
          [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, reportMovementRecords],
        ]);
        committed = true;

        // Synchronize Cash Drawer Pay In if reversed voucher was paid in cash
        if (
          isCashPaymentMethod(liveVoucher.paymentMethod) &&
          Number(liveVoucher.paymentTotal || 0) > 0 &&
          typeof soloPos.recordDrawerFloatEvent === 'function' &&
          activeCashierShift &&
          activeCashierShift.status === 'Open'
        ) {
          try {
            const user = db.getAuthUser();
            const userName = user?.fullname || user?.username || 'Staff';
            await soloPos.recordDrawerFloatEvent(
              'Pay In',
              Number(liveVoucher.paymentTotal || 0),
              `APV Reversal: ${liveVoucher.payee || purchase.supplier || ''} (${purchase.ctrlNo})`,
              userName,
              `Reversal of AP voucher ${liveVoucher.ctrlNo}`,
              { withinInventoryWorkflow: true }
            );
          } catch (drawerErr) {
            console.warn('[APV] Drawer float Pay In reversal synchronization error:', drawerErr);
          }
        }

        refreshAccountingViews();
        showNotice(`AP voucher ${liveVoucher.ctrlNo} reversed.`, 'success');
      } catch (error) {
        if (!committed) {
          apvRecords = vouchersBefore;
          receivingInventoryData = receivingBefore;
          reportMovementRecords = movementsBefore;
          throw error;
        }
        console.error('[app] AP voucher reversed, but the local view could not refresh:', error);
        showNotice('AP voucher was reversed. Reloading the view to confirm the committed data.', 'info');
        setTimeout(() => window.location.reload(), 0);
      }
    });
  } catch (error) {
    console.error('[app] AP voucher reversal failed:', error);
    showNotice(error.message || 'The AP voucher could not be reversed.', 'error');
  } finally {
    finishWorkflow();
  }
}

function renderUnpaidPurchases() {
  const tbody = document.getElementById('ap-unpaid-tbody');
  const footTotal = document.getElementById('ap-unpaid-foot-total');
  const footNetDue = document.getElementById('ap-unpaid-foot-netdue');
  const kpiCount = document.getElementById('ap-kpi-unpaid-count');
  const kpiTotal = document.getElementById('ap-kpi-unpaid-total');
  if (!tbody) return;

  unpaidPurchases = buildUnpaidPurchasesFromReceiving();

  let sumTotal = 0;
  let sumNetDue = 0;
  unpaidPurchases.forEach(p => {
    sumTotal += Number(p.total || 0);
    sumNetDue += Number(p.netDue || 0);
  });

  if (footTotal) footTotal.textContent = formatCurrency(sumTotal);
  if (footNetDue) footNetDue.textContent = formatCurrency(sumNetDue);
  if (kpiCount) kpiCount.textContent = unpaidPurchases.length;
  if (kpiTotal) kpiTotal.textContent = formatCurrency(sumNetDue);

  if (unpaidPurchases.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="ap-empty-td">
          <div class="ap-empty-content">
            <div class="ap-empty-icon-wrap">
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.75">
                <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </div>
            <p class="ap-empty-heading">No Unpaid Purchases</p>
            <p class="ap-empty-subheading">All receiving purchase orders have been settled, or no pending records exist.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }
  
  let html = '';
  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';

  unpaidPurchases.forEach(p => {
    const isOverdue = p.status === 'Overdue';
    const statusBadge = isOverdue
      ? '<span class="ap-status-badge ap-status--overdue">Overdue</span>'
      : `<span class="ap-status-badge ap-status--${String(p.status || 'unpaid').toLowerCase()}">${escapeHtml(p.status || 'Unpaid')}</span>`;
    html += `
      <tr>
        <td class="ap-cell-duedate">${escapeHtml(formatShortDate(parseDateValue(p.dueDate) || new Date(p.dueDate)))}</td>
        <td class="ap-cell-rcvno"><span class="ap-rcv-tag">${escapeHtml(p.id)}</span></td>
        <td class="ap-cell-supplier"><span class="ap-supplier-text" title="${escapeHtml(p.supplier)}">${escapeHtml(p.supplier)}</span></td>
        <td class="ap-cell-status">${statusBadge}</td>
        <td class="ap-cell-total"><span class="ap-currency-cell">${formatCurrency(p.total)}</span></td>
        <td class="ap-cell-netdue"><span class="ap-netdue-cell">${formatCurrency(p.netDue)}</span></td>
        <td class="ap-cell-bind">
          ${isCashier ? '<span style="color:#94a3b8; font-size:11px; font-weight:600;">View Only</span>' : `
          <button type="button" class="ap-btn-bind ap-bind-btn" data-id="${escapeHtml(p.id)}" title="Bind ${escapeHtml(p.id)} to AP Voucher">
            <span>Bind</span>
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </button>
          `}
        </td>
      </tr>
    `;
  });
  tbody.innerHTML = html;

  document.querySelectorAll('.ap-bind-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const trigger = e.target.closest('.ap-bind-btn');
      const id = trigger?.getAttribute('data-id');
      const purchase = unpaidPurchases.find(x => x.id === id);
      if (purchase) bindPurchaseToApv(purchase);
    });
  });
}

function bindPurchaseToApv(purchase) {
  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
  if (isCashier) {
    showNotice('Action restricted: Accounts Payable is in View Mode for Cashiers.', 'error');
    return;
  }
  currentApvDraft = { ...purchase };
  document.getElementById('ap-purchase-ctrl-input').value = purchase.id;
  document.getElementById('ap-purchase-total-input').value = purchase.total.toFixed(2);
  document.getElementById('ap-supplier-input').value = purchase.supplier;
  document.getElementById('ap-payee-name-input').value = purchase.supplier;
  
  const tbody = document.getElementById('ap-step2-tbody');
  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td><input type="text" class="rl-input" value="1" readonly style="width:40px;" /></td>
        <td><input type="date" class="rl-input" value="${new Date().toISOString().split('T')[0]}" /></td>
        <td>
          <select class="rl-input" id="ap-payment-method-input" style="width:100%; box-sizing:border-box;">
            ${(window.paymentMethods && window.paymentMethods.length > 0 ? window.paymentMethods : ['Payment']).map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('')}
          </select>
        </td>
        <td><input type="text" class="rl-input" id="ap-description-input" value="Settle ${purchase.id}" /></td>
        <td><input type="number" class="rl-input ap-step2-amount" value="${purchase.netDue.toFixed(2)}" style="width:80px;" /></td>
        <td><input type="text" class="rl-input" /></td>
      </tr>
    `;
    const amtInput = tbody.querySelector('.ap-step2-amount');
    if (amtInput) amtInput.addEventListener('input', calculateApvTotals);
  }
  calculateApvTotals();
}

function calculateApvTotals() {
  const amountInputs = document.querySelectorAll('.ap-step2-amount');
  let total = 0;
  amountInputs.forEach(inp => total += Number(inp.value || 0));
  
  const totalInput = document.getElementById('ap-total-input');
  const netDueInput = document.getElementById('ap-netdue-input');
  
  if (totalInput) totalInput.value = total.toFixed(2);
  if (netDueInput) {
    const originalNetDue = Number(currentApvDraft?.netDue || 0);
    const remainingNetDue = Math.max(0, originalNetDue - total);
    netDueInput.value = remainingNetDue.toFixed(2);
  }
}

function generateNextApvNumber() {
  let maxNum = 0;
  (apvRecords || []).forEach(r => {
    const match = String(r.ctrlNo || '').match(/APV-(\d+)/i);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `APV-${String(Math.max((apvRecords || []).length + 1, maxNum + 1)).padStart(4, '0')}`;
}

function resetApvForm() {
  currentApvDraft = null;
  const apvNo = generateNextApvNumber();
  
  const dateInput = document.getElementById('ap-date-input');
  if (dateInput) dateInput.valueAsDate = new Date();
  
  const noInput = document.getElementById('ap-no-input');
  if (noInput) noInput.value = apvNo;
  
  const statusInput = document.getElementById('ap-status-input');
  if (statusInput) statusInput.value = 'Active';
  
  ['ap-purchase-ctrl-input', 'ap-purchase-total-input', 'ap-supplier-input', 'ap-payee-name-input', 'ap-notes-input', 'ap-total-input', 'ap-netdue-input'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  
  const tbody = document.getElementById('ap-step2-tbody');
  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="ap-empty-td">
          <div class="ap-empty-content">
            <div class="ap-empty-icon-wrap">
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.75">
                <path d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </div>
            <p class="ap-empty-heading">No Purchase Selected</p>
            <p class="ap-empty-subheading">Select and bind an unpaid purchase from Step 1 to populate payment details.</p>
          </div>
        </td>
      </tr>
    `;
  }
}

async function saveApvRecord() {
  const isCashier = String(currentUser?.role || db.getAuthUser()?.role || '').toLowerCase().trim() === 'cashier';
  if (isCashier) {
    showNotice('Action restricted: Accounts Payable is in View Mode for Cashiers.', 'error');
    return false;
  }
  if (apvSaveInProgress) {
    showNotice('This AP voucher is already being saved. Please wait.', 'info');
    return false;
  }
  const noInput = document.getElementById('ap-no-input');
  const dateInput = document.getElementById('ap-date-input');
  const payeeInput = document.getElementById('ap-payee-name-input');
  const notesInput = document.getElementById('ap-notes-input');
  const methodInput = document.getElementById('ap-payment-method-input');
  const descInput = document.getElementById('ap-description-input');
  const totalInput = document.getElementById('ap-total-input');
  const netDueInput = document.getElementById('ap-netdue-input');
  const submission = {
    ctrlNo: String(noInput?.value || '').trim(),
    date: dateInput?.value || '',
    payee: payeeInput?.value || '',
    notes: notesInput?.value || '',
    paymentMethod: methodInput?.value || 'Payment',
    description: descInput?.value || '',
    paymentTotal: Number(totalInput?.value || 0),
  };
  
  if (!currentApvDraft || !submission.ctrlNo) {
    showNotice('Please bind a purchase before saving a new record.', 'error');
    return false;
  }
  if (!submission.date || Number.isNaN(new Date(`${submission.date}T00:00:00`).getTime())) {
    showNotice('Enter a valid voucher date.', 'error');
    return false;
  }
  const canonicalPaymentMethod = normalizePaymentMethods(window.paymentMethods, ['Cash', 'Bank Transfer', 'Check', 'Payment'])
    .find(method => normalizeLookup(method) === normalizeLookup(submission.paymentMethod)) || submission.paymentMethod || 'Cash';
  submission.paymentMethod = canonicalPaymentMethod;
  
  const paymentTotal = submission.paymentTotal;
  const originalNetDue = Number(currentApvDraft.netDue || 0);
  if (!Number.isFinite(paymentTotal) || paymentTotal <= 0) {
    showNotice('Enter a payment amount greater than zero.', 'error');
    return false;
  }
  if (paymentTotal > originalNetDue) {
    showNotice(`Payment cannot exceed the outstanding balance of ${formatCurrency(originalNetDue)}.`, 'error');
    return false;
  }
  if (apvRecords.some(record => normalizeLookup(record.ctrlNo) === normalizeLookup(submission.ctrlNo))) {
    showNotice(`APV ${submission.ctrlNo} already exists. Reset the form and try again.`, 'error');
    return false;
  }

  try {
    assertBusinessDatasetsWritable([
      BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS,
      BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY,
      BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS,
    ]);
  } catch (err) {
    showNotice(err.message, 'error');
    return false;
  }

  const finishWorkflow = beginDataWorkflow();
  apvSaveInProgress = true;
  const draft = cloneJsonValue(currentApvDraft, {});

  try {
    return await runSerializedInventoryWorkflow(async () => {
      const apvBeforeSave = cloneJsonValue(apvRecords, []);
      const receivingBeforeSave = cloneJsonValue(receivingInventoryData, []);
      const movementsBeforeSave = cloneJsonValue(reportMovementRecords, []);
      let databaseCommitted = false;
      try {
        if (apvRecords.some(record => normalizeLookup(record.ctrlNo) === normalizeLookup(submission.ctrlNo))) {
          throw new Error(`APV ${submission.ctrlNo} already exists. Reset the form and try again.`);
        }
        const receivingRecord = receivingInventoryData.find(record =>
          normalizeLookup(record.ctrlNo) === normalizeLookup(draft.id));
        if (!receivingRecord || receivingRecord.voided) {
          throw new Error(`Purchase ${draft.id} is no longer available. Refresh Accounts Payable and try again.`);
        }
        const livePayee = String(receivingRecord.supplier || '').trim();
        if (!livePayee) throw new Error('The linked purchase has no supplier.');
        const liveNetDue = getPurchaseNetDue(receivingRecord);
        if (paymentTotal > liveNetDue) {
          throw new Error(`Payment cannot exceed the current outstanding balance of ${formatCurrency(liveNetDue)}.`);
        }
        const remainingDue = roundMoney(Math.max(0, liveNetDue - paymentTotal));
        const isPaid = remainingDue <= 0.0001;

        apvRecords.push({
          created: new Date().toLocaleDateString(),
          createdAt: new Date().toISOString(),
          date: submission.date,
          ctrlNo: submission.ctrlNo,
          payee: livePayee,
          notes: submission.notes,
          paymentMethod: submission.paymentMethod,
          description: submission.description,
          paymentTotal,
          netDue: remainingDue,
          paid: isPaid,
          docStatus: 'Active',
          purchaseCtrl: draft.id,
          purchaseTotal: Number(receivingRecord.total || 0),
        });

        receivingRecord.netDue = remainingDue;
        receivingRecord.paid = isPaid;
        receivingRecord.paymentMode = isPaid ? 'Paid via APV' : 'Partial APV';

        addReportMovement({
          eventKey: `ap:${submission.ctrlNo}:payment`,
          type: REPORT_MOVEMENT_TYPES.PAYABLE,
          action: 'Supplier Payment',
          date: submission.date || new Date(),
          source: 'AP Voucher',
          reference: submission.ctrlNo,
          relatedReference: draft.id,
          party: livePayee,
          method: submission.paymentMethod,
          details: submission.description || `Payment for ${draft.id}`,
          amount: paymentTotal,
          balance: remainingDue,
          status: isPaid ? 'Paid' : 'Partial',
        }, { persist: false });
        persistReceivingInventoryData({ save: false });
        persistReportMovementRecords({ save: false });

        await saveBusinessDatasetsAtomically([
          [BUSINESS_DATASET_KEYS.PAYABLE_VOUCHERS, apvRecords],
          [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receivingInventoryData],
          [BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, reportMovementRecords],
        ]);
        databaseCommitted = true;

        // Synchronize Cash Drawer Pay Out if paid in cash with active shift
        if (
          isCashPaymentMethod(submission.paymentMethod) &&
          paymentTotal > 0 &&
          typeof soloPos.recordDrawerFloatEvent === 'function' &&
          activeCashierShift &&
          activeCashierShift.status === 'Open'
        ) {
          try {
            const user = db.getAuthUser();
            const userName = user?.fullname || user?.username || 'Staff';
            await soloPos.recordDrawerFloatEvent(
              'Pay Out',
              paymentTotal,
              `APV Payment: ${livePayee} (${draft.id})`,
              userName,
              `APV: ${submission.ctrlNo}`,
              { withinInventoryWorkflow: true }
            );
          } catch (drawerErr) {
            console.warn('[APV] Drawer float Pay Out synchronization error:', drawerErr);
          }
        }

        showNotice(`APV ${submission.ctrlNo} saved successfully!`, 'success');
        refreshAccountingViews();
        resetApvForm();
        return true;
      } catch (err) {
        if (!databaseCommitted) {
          apvRecords = apvBeforeSave;
          receivingInventoryData = receivingBeforeSave;
          reportMovementRecords = movementsBeforeSave;
        }
        console.error('[app] AP voucher save failed:', err);
        if (databaseCommitted) {
          showNotice('AP voucher was saved. Reloading the view to confirm the committed data.', 'info');
          setTimeout(() => window.location.reload(), 0);
          return true;
        }
        showNotice(`AP voucher was not saved: ${err.message || err}`, 'error');
        return false;
      }
    });
  } finally {
    apvSaveInProgress = false;
    finishWorkflow();
  }
}

function setupAccountsPayableEvents() {
  const listBtn = document.getElementById('ap-tab-list');
  const listBackBtn = document.getElementById('ap-btn-list-back');
  const content = document.getElementById('ap-content');
  const listSubview = document.getElementById('ap-subview-list');
  const subviewsContainer = document.querySelector('.ap-subviews');
  
  const resetBtn = document.getElementById('ap-reset-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      resetApvForm();
      showNotice('Form reset for new APV.', 'info');
    });
  }
  
  if (listBtn) {
    listBtn.addEventListener('click', () => {
      if (content) content.style.display = 'none';
      if (subviewsContainer) subviewsContainer.style.display = 'flex';
      if (listSubview) listSubview.classList.add('ap-subview--active');
      renderApvListTable();
    });
  }

  if (listBackBtn) {
    listBackBtn.addEventListener('click', () => {
      if (content) content.style.display = 'flex';
      if (subviewsContainer) subviewsContainer.style.display = 'none';
      if (listSubview) listSubview.classList.remove('ap-subview--active');
    });
  }
  
  const newBtn = document.getElementById('ap-new-btn');
  if (newBtn) {
    newBtn.addEventListener('click', async () => {
      if (currentApvDraft) {
        newBtn.disabled = true;
        try {
          await saveApvRecord();
        } finally {
          newBtn.disabled = false;
        }
      } else {
        showNotice('Please select an unpaid purchase to bind first.', 'info');
      }
    });
  }

  const findBtn = document.getElementById('ap-btn-find');
  if (findBtn) {
    findBtn.addEventListener('click', renderApvListTable);
  }

  const cancelBtn = document.getElementById('ap-btn-cancel');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      ['ap-filter-payee', 'ap-filter-from', 'ap-filter-until'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      const check = document.getElementById('ap-filter-paid');
      if (check) check.checked = false;
      renderApvListTable();
    });
  }

  const printBtn = document.getElementById('ap-btn-print');
  if (printBtn) {
    printBtn.addEventListener('click', printAccountsPayableList);
  }
}

function renderAccountsPayable() {
  const user = db.getAuthUser() || currentUser;
  const isCashier = String(user?.role || '').toLowerCase().trim() === 'cashier';
  const apPill = document.getElementById('ap-view-mode-pill');
  if (apPill) {
    apPill.style.display = isCashier ? 'inline-block' : 'none';
  }
  const apAccountName = document.getElementById('ap-account-name');
  if (apAccountName && user) {
    apAccountName.textContent = `${user.username || user.email || 'User'} - ${user.role || 'Role'}`;
  }
  if (!isCashier) {
    resetApvForm();
  }
  unpaidPurchases = buildUnpaidPurchasesFromReceiving();
  renderUnpaidPurchases();
  renderApvListTable();
}

// =======================
// SUPPLIER LIST LOGIC
// =======================
let suppliersData = readJsonStorage(SUPPLIERS_STORAGE_KEY, []);

let selectedSupplierId = null;
let currentSupplierImage = null;
let activeReceivingCtrlNo = '';
let receivingListSort = { key: 'purchaseDate', direction: 'desc' };
let supplierListSort = { key: 'id', direction: 'asc' };

let receivingInventoryData = readJsonStorage(RECEIVING_INVENTORY_STORAGE_KEY, []);

function resetSupplierForm() {
  selectedSupplierId = null;
  currentSupplierImage = null;
  const values = {
    'sl-input-lastname': '',
    'sl-input-firstname': '',
    'sl-input-phone': '',
    'sl-input-tel': '',
    'sl-input-email': '',
    'sl-input-address': '',
    'sl-input-city': '',
    'sl-input-notes': '',
    'sl-input-terms': '0',
    'sl-input-status': 'Active',
  };
  Object.entries(values).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.value = value;
  });
  const individual = document.getElementById('sl-type-individual');
  const male = document.getElementById('sl-gender-male');
  if (individual) individual.checked = true;
  if (male) male.checked = true;
  const preview = document.getElementById('sl-image-preview');
  const placeholder = document.getElementById('sl-image-placeholder');
  const imageInput = document.getElementById('sl-image-input');
  if (preview) { preview.src = ''; preview.style.display = 'none'; }
  if (placeholder) placeholder.style.display = 'block';
  if (imageInput) imageInput.value = '';
  const fullname = document.querySelector('.sl-fullname');
  if (fullname) fullname.textContent = 'Full Name: New Supplier';
  renderSupplierReceivingInventory(null);
  syncSupplierTypeFields();
  renderSupplierListTable();
}

function syncSupplierTypeFields() {
  const isCompany = Boolean(document.getElementById('sl-type-company')?.checked);
  const firstName = document.getElementById('sl-input-firstname');
  const male = document.getElementById('sl-gender-male');
  const female = document.getElementById('sl-gender-female');
  if (firstName) {
    firstName.placeholder = isCompany ? 'Contact Person (optional)' : 'First Name';
  }
  if (male) male.disabled = isCompany;
  if (female) female.disabled = isCompany;
}

function getSupplierFormData() {
  const type = document.getElementById('sl-type-company')?.checked ? 'Company' : 'Individual';
  return {
    type,
    lastName: String(document.getElementById('sl-input-lastname')?.value || '').trim(),
    firstName: String(document.getElementById('sl-input-firstname')?.value || '').trim(),
    gender: type === 'Company' ? '' : (document.getElementById('sl-gender-female')?.checked ? 'Female' : 'Male'),
    terms: Math.max(0, Number(document.getElementById('sl-input-terms')?.value || 0)),
    phone: String(document.getElementById('sl-input-phone')?.value || '').trim(),
    tel: String(document.getElementById('sl-input-tel')?.value || '').trim(),
    email: String(document.getElementById('sl-input-email')?.value || '').trim(),
    address: String(document.getElementById('sl-input-address')?.value || '').trim(),
    city: String(document.getElementById('sl-input-city')?.value || '').trim(),
    notes: String(document.getElementById('sl-input-notes')?.value || '').trim(),
    image: currentSupplierImage,
    status: String(document.getElementById('sl-input-status')?.value || 'Active'),
  };
}

function exportSupplierListExcel() {
  const suppliers = getSortedFilteredSuppliers();
  const rows = [
    excelRow([['Supplier Directory', 'Title']]),
    excelRow([[`Generated: ${new Date().toLocaleString()}`, 'Subtitle']]),
    excelRow(['']),
    excelRow([['ID', 'Header'], ['Type', 'Header'], ['Name', 'Header'], ['Gender', 'Header'], ['Terms', 'Header'], ['Phone', 'Header'], ['Tel No.', 'Header'], ['Email', 'Header'], ['Address', 'Header'], ['City', 'Header'], ['Notes', 'Header'], ['Status', 'Header'], ['Receiving Total', 'Header']]),
    ...suppliers.map(supplier => {
      const name = getSupplierDisplayName(supplier);
      const receivingTotal = receivingInventoryData
        .filter(record => !record.voided && (record.supplierId === supplier.id || normalizeLookup(record.supplier) === normalizeLookup(name)))
        .reduce((sum, record) => sum + Number(record.total || 0), 0);
      return excelRow([
        [supplier.id, 'Number', 'Number'], [supplier.type, 'Text'], [name, 'Text'], [supplier.gender || '', 'Text'],
        [Number(supplier.terms || 0), 'Number', 'Number'], [supplier.phone || '', 'Text'], [supplier.tel || '', 'Text'],
        [supplier.email || '', 'Text'], [supplier.address || '', 'Text'], [supplier.city || '', 'Text'],
        [supplier.notes || '', 'Text'], [supplier.status || 'Active', 'Text'], [receivingTotal, 'Currency', 'Number'],
      ]);
    }),
  ];
  const xml = buildExcelWorkbookXml([{ name: 'Suppliers', columns: [65, 90, 190, 85, 70, 115, 115, 190, 220, 110, 220, 90, 125], rows }]);
  downloadTextFile(`suppliers-${new Date().toISOString().slice(0, 10)}.xls`, `\ufeff${xml}`, 'application/vnd.ms-excel;charset=utf-8');
  showNotice(`Exported ${suppliers.length} supplier${suppliers.length === 1 ? '' : 's'}.`, 'success');
}

function printSupplierList() {
  const suppliers = getSortedFilteredSuppliers();
  const rows = suppliers.map(supplier => `<tr><td>${supplier.id}</td><td>${xmlEscape(supplier.type)}</td><td>${xmlEscape(getSupplierDisplayName(supplier))}</td><td>${Number(supplier.terms || 0)} day(s)</td><td>${xmlEscape(supplier.phone || '')}</td><td>${xmlEscape(supplier.email || '')}</td><td>${xmlEscape(supplier.city || '')}</td><td>${xmlEscape(supplier.status || 'Active')}</td></tr>`).join('');
  openAccountingPrintWindow('Supplier Directory', `<table><thead><tr><th>ID</th><th>Type</th><th>Name</th><th>Terms</th><th>Phone</th><th>Email</th><th>City</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="8">No suppliers</td></tr>'}</tbody></table>`);
}

function setupSupplierListEvents() {
  const newBtn = document.getElementById('sl-btn-new');
  if (newBtn) {
    newBtn.addEventListener('click', resetSupplierForm);
  }

  const saveBtn = document.getElementById('sl-btn-save');
  const printBtn = document.getElementById('sl-btn-print');
  const supplierListBody = document.getElementById('sl-table-body');

  if (supplierListBody && !supplierListBody.dataset.supplierRowsBound) {
    supplierListBody.dataset.supplierRowsBound = 'true';
    supplierListBody.addEventListener('click', (event) => {
      const row = event.target.closest('tr[data-supplier-id]');
      if (!row) return;
      const supplier = suppliersData.find(
        item => String(item.id) === String(row.dataset.supplierId),
      );
      if (supplier) selectSupplier(supplier.id);
    });
  }
  
  if (printBtn) {
    printBtn.addEventListener('click', printSupplierList);
  }
  const imgBox = document.getElementById('sl-image-box');
  const imgInput = document.getElementById('sl-image-input');
  document.getElementById('sl-type-company')?.addEventListener('change', syncSupplierTypeFields);
  document.getElementById('sl-type-individual')?.addEventListener('change', syncSupplierTypeFields);
  
  if (imgBox && imgInput) {
    imgBox.addEventListener('click', () => {
      imgInput.click();
    });
    
    imgInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!String(file.type || '').startsWith('image/')) {
        showNotice('Please select a valid image file.', 'error');
        imgInput.value = '';
        return;
      }
      try {
        currentSupplierImage = await resizeImageFileToDataUrl(file, { maxSize: 320, quality: 0.82 });
        const preview = document.getElementById('sl-image-preview');
        const placeholder = document.getElementById('sl-image-placeholder');
        if (preview) {
          preview.src = currentSupplierImage;
          preview.style.display = 'block';
        }
        if (placeholder) {
          placeholder.style.display = 'none';
        }
      } catch (err) {
        showNotice(err.message || 'The image could not be processed.', 'error');
        imgInput.value = '';
      }
    });
  }

  document.getElementById('sl-btn-remove-image')?.addEventListener('click', () => {
    currentSupplierImage = null;
    const preview = document.getElementById('sl-image-preview');
    const placeholder = document.getElementById('sl-image-placeholder');
    if (preview) { preview.src = ''; preview.style.display = 'none'; }
    if (placeholder) placeholder.style.display = 'block';
    if (imgInput) imgInput.value = '';
  });

  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const formData = getSupplierFormData();
      const selectedAtSubmit = selectedSupplierId;
      if (formData.type === 'Company' ? !formData.lastName : (!formData.lastName && !formData.firstName)) {
        showNotice(formData.type === 'Company' ? 'Please enter the company name.' : 'Please enter the supplier name.', 'error');
        return;
      }
      if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
        showNotice('Please enter a valid supplier email address.', 'error');
        return;
      }
      const nextName = formData.type === 'Company'
        ? formData.lastName
        : `${formData.firstName}, ${formData.lastName}`.replace(/^,\s*|,\s*$/g, '');
      const duplicate = suppliersData.find(supplier =>
        supplier.id !== selectedAtSubmit
        && normalizeLookup(getSupplierDisplayName(supplier)) === normalizeLookup(nextName));
      if (duplicate) {
        showNotice('This supplier already exists. Select the existing record to update it.', 'error');
        return;
      }

      if (formData.image) {
        try {
          formData.image = await compressDataUrlIfNeeded(formData.image, { maxSize: 320, quality: 0.82 });
        } catch (_) { /* ignore compression fallback */ }
      }

      try {
        assertBusinessDatasetsWritable([
          BUSINESS_DATASET_KEYS.SUPPLIERS,
          ...(selectedAtSubmit ? [BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY] : []),
        ]);
      } catch (err) {
        showNotice(err.message, 'error');
        return;
      }

      const selectedBeforeSave = selectedAtSubmit;
      const finishWorkflow = beginDataWorkflow();
      saveBtn.disabled = true;
      let saved = false;
      try {
        await runSerializedInventoryWorkflow(async () => {
          const suppliersBeforeSave = cloneJsonValue(suppliersData, []);
          const receivingBeforeSave = cloneJsonValue(receivingInventoryData, []);
          let committed = false;
          try {
            const duplicateNow = suppliersData.find(supplier =>
              supplier.id !== selectedBeforeSave
              && normalizeLookup(getSupplierDisplayName(supplier)) === normalizeLookup(nextName));
            if (duplicateNow) throw new Error('This supplier already exists.');

            let receivingChanged = false;
            if (selectedBeforeSave) {
              const sup = suppliersData.find(s => s.id === selectedBeforeSave);
              if (!sup) {
                throw new Error('The selected supplier could not be found. Refresh the list and try again.');
              }
              const previousName = getSupplierDisplayName(sup);
              Object.assign(sup, formData);
              receivingInventoryData.forEach(record => {
                if (record.supplierId === sup.id || normalizeLookup(record.supplier) === normalizeLookup(previousName)) {
                  record.supplierId = sup.id;
                  record.supplier = nextName;
                  receivingChanged = true;
                }
              });
            } else {
              const newId = suppliersData.length ? Math.max(...suppliersData.map(s => Number(s.id) || 0)) + 1 : 1;
              suppliersData.push({ id: newId, ...formData });
              selectedSupplierId = newId;
            }

            persistSuppliers({ save: false });
            const datasetsToSave = [[BUSINESS_DATASET_KEYS.SUPPLIERS, suppliersData]];
            if (receivingChanged) {
              persistReceivingInventoryData({ save: false });
              datasetsToSave.push([BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receivingInventoryData]);
            }
            await saveBusinessDatasetsAtomically(datasetsToSave);
            committed = true;
          } catch (err) {
            if (!committed) {
              suppliersData = suppliersBeforeSave;
              receivingInventoryData = receivingBeforeSave;
              selectedSupplierId = selectedBeforeSave;
            }
            throw err;
          }
        });
        saved = true;
      } catch (err) {
        console.error('[app] Supplier save failed:', err);
        showNotice(`Supplier was not saved: ${err.message || err}`, 'error');
      } finally {
        saveBtn.disabled = false;
        finishWorkflow();
      }
      if (saved) {
        showNotice(selectedBeforeSave ? 'Supplier updated successfully.' : 'Supplier added successfully.', 'success');
        try {
          renderSupplierListTable();
          if (selectedSupplierId) selectSupplier(selectedSupplierId);
        } catch (renderError) {
          console.error('[app] Supplier saved, but its view could not refresh:', renderError);
        }
      }
    });
  }

  const deleteBtn = document.getElementById('sl-btn-delete');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      if (!selectedSupplierId) {
        showNotice('No supplier selected to delete.', 'error');
        return;
      }

      const selectedSupplier = suppliersData.find(supplier => supplier.id === selectedSupplierId);
      if (!selectedSupplier) {
        showNotice('The selected supplier could not be found. Refresh the list and try again.', 'error');
        return;
      }
      const selectedName = getSupplierDisplayName(selectedSupplier);
      const hasRecords = receivingInventoryData.some(record =>
        record.supplierId === selectedSupplierId
        || normalizeLookup(record.supplier) === normalizeLookup(selectedName));
      if (hasRecords) {
        showNotice('Cannot delete supplier with existing receiving records.', 'error');
        return;
      }

      if (!confirm('Are you sure you want to delete this supplier?')) return;
      try {
        assertBusinessDatasetsWritable([BUSINESS_DATASET_KEYS.SUPPLIERS]);
      } catch (err) {
        showNotice(err.message, 'error');
        return;
      }

      const deletedSupplierId = selectedSupplierId;
      const finishWorkflow = beginDataWorkflow();
      deleteBtn.disabled = true;
      let deleted = false;
      try {
        await runSerializedInventoryWorkflow(async () => {
          const suppliersBeforeDelete = cloneJsonValue(suppliersData, []);
          let committed = false;
          try {
            const supplierNow = suppliersData.find(supplier => supplier.id === deletedSupplierId);
            const supplierNameNow = supplierNow ? getSupplierDisplayName(supplierNow) : '';
            const nowHasRecords = receivingInventoryData.some(record =>
              record.supplierId === deletedSupplierId
              || (supplierNameNow && normalizeLookup(record.supplier) === normalizeLookup(supplierNameNow)));
            if (!supplierNow || nowHasRecords) {
              throw new Error(nowHasRecords
                ? 'Cannot delete a supplier that now has receiving records.'
                : 'The selected supplier no longer exists.');
            }
            suppliersData = suppliersData.filter(s => s.id !== deletedSupplierId);
            persistSuppliers({ save: false });
            await saveBusinessDatasetsAtomically([
              [BUSINESS_DATASET_KEYS.SUPPLIERS, suppliersData],
            ]);
            committed = true;
          } catch (err) {
            if (!committed) {
              suppliersData = suppliersBeforeDelete;
              selectedSupplierId = deletedSupplierId;
            }
            throw err;
          }
        });
        deleted = true;
      } catch (err) {
        console.error('[app] Supplier delete failed:', err);
        showNotice(`Supplier was not deleted: ${err.message || err}`, 'error');
      } finally {
        deleteBtn.disabled = false;
        finishWorkflow();
      }
      if (deleted) {
        showNotice('Supplier deleted successfully.', 'success');
        try {
          if (newBtn) newBtn.click();
          renderSupplierListTable();
        } catch (renderError) {
          console.error('[app] Supplier deleted, but its view could not refresh:', renderError);
        }
      }
    });
  }

  const searchInput = document.getElementById('sl-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', renderSupplierListTable);
  }
  
  const clearBtn = document.getElementById('sl-btn-clear');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      renderSupplierListTable();
    });
  }

  document.getElementById('sl-btn-export')?.addEventListener('click', exportSupplierListExcel);
  document.getElementById('sl-btn-use-purchase')?.addEventListener('click', () => {
    const supplier = suppliersData.find(item => item.id === selectedSupplierId);
    if (!supplier) {
      showNotice('Select a supplier before using it in Purchase Entry.', 'info');
      return;
    }
    if (String(supplier.status || 'Active').toLowerCase() === 'inactive') {
      showNotice('Inactive suppliers cannot be used for new purchases.', 'error');
      return;
    }
    window.selectSupplierForReceiving(supplier.id);
    document.getElementById('ri-tab-entry')?.click();
  });

  document.querySelectorAll('#ri-subview-suppliers th[data-sl-sort]').forEach(header => {
    header.style.cursor = 'pointer';
    header.addEventListener('click', () => {
      const key = header.dataset.slSort;
      supplierListSort = {
        key,
        direction: supplierListSort.key === key && supplierListSort.direction === 'asc' ? 'desc' : 'asc',
      };
      renderSupplierListTable();
    });
  });
  syncSupplierTypeFields();
}

function getSortedFilteredSuppliers() {
  const search = normalizeLookup(document.getElementById('sl-search-input')?.value);
  const filtered = suppliersData.filter(supplier => {
    if (!search) return true;
    const haystack = [
      supplier.id, supplier.type, getSupplierDisplayName(supplier), supplier.gender, supplier.terms,
      supplier.phone, supplier.tel, supplier.email, supplier.address, supplier.city, supplier.notes, supplier.status,
    ].map(value => normalizeLookup(value)).join(' ');
    return haystack.includes(search);
  });
  const { key, direction } = supplierListSort;
  const multiplier = direction === 'asc' ? 1 : -1;
  return filtered.sort((left, right) => {
    if (key === 'id') return ((Number(left.id) || 0) - (Number(right.id) || 0)) * multiplier;
    const leftValue = key === 'name' ? getSupplierDisplayName(left) : left[key];
    const rightValue = key === 'name' ? getSupplierDisplayName(right) : right[key];
    return String(leftValue || '').localeCompare(String(rightValue || ''), undefined, { numeric: true }) * multiplier;
  });
}

function renderSupplierListTable() {
  const tbody = document.getElementById('sl-table-body');
  if (!tbody) return;
  const suppliers = getSortedFilteredSuppliers();
  let html = '';
  
  suppliers.forEach(sup => {
    const fullName = getSupplierDisplayName(sup);
    const status = ['closed', 'inactive'].includes(String(sup.status || '').toLowerCase()) ? 'Inactive' : 'Active';
    
    html += `
      <tr class="${sup.id === selectedSupplierId ? 'sl-row-selected' : ''}" data-supplier-id="${escapeHtml(sup.id)}" style="cursor:pointer;">
        <td>${escapeHtml(sup.id)}</td>
        <td>${escapeHtml(sup.type)}</td>
        <td>${escapeHtml(fullName)}</td>
        <td>${escapeHtml(sup.gender || '')}</td>
        <td>${escapeHtml(sup.terms)}</td>
        <td>${escapeHtml(sup.phone || '')}</td>
        <td>${escapeHtml(sup.tel || '')}</td>
        <td>${escapeHtml(sup.email || '')}</td>
        <td>${escapeHtml(sup.address || '')}</td>
        <td>${escapeHtml(sup.city || '')}</td>
        <td>${escapeHtml(sup.notes || '')}</td>
        <td>${escapeHtml(status)}</td>
      </tr>
    `;
  });
  tbody.innerHTML = html || '<tr><td colspan="12" style="padding:24px;color:#64748b;">No suppliers match your search.</td></tr>';
  
  const totalSpan = document.getElementById('sl-list-total');
  if (totalSpan) totalSpan.textContent = `Total: ${suppliers.length} Record${suppliers.length === 1 ? '' : 's'}`;
}

function selectSupplier(id) {
  selectedSupplierId = id;
  const sup = suppliersData.find(s => String(s.id) === String(id));
  if (!sup) return;
  
  const fullName = sup.type === 'Company' ? sup.lastName : (sup.firstName + ', ' + sup.lastName).replace(/^, |, $/g, '');
  const fullnameEl = document.querySelector('.sl-fullname');
  if (fullnameEl) fullnameEl.textContent = 'Full Name : ' + fullName;
  
  currentSupplierImage = sup.image || null;
  const preview = document.getElementById('sl-image-preview');
  const placeholder = document.getElementById('sl-image-placeholder');
  if (currentSupplierImage) {
    if (preview) { preview.src = currentSupplierImage; preview.style.display = 'block'; }
    if (placeholder) placeholder.style.display = 'none';
  } else {
    if (preview) { preview.src = ''; preview.style.display = 'none'; }
    if (placeholder) placeholder.style.display = 'block';
  }
  
  document.getElementById('sl-input-lastname').value = sup.lastName || '';
  document.getElementById('sl-input-firstname').value = sup.firstName || '';
  document.getElementById('sl-input-phone').value = sup.phone || '';
  document.getElementById('sl-input-tel').value = sup.tel || '';
  document.getElementById('sl-input-email').value = sup.email || '';
  document.getElementById('sl-input-address').value = sup.address || '';
  document.getElementById('sl-input-city').value = sup.city || '';
  document.getElementById('sl-input-notes').value = sup.notes || '';
  const statusInput = document.getElementById('sl-input-status');
  if (statusInput) {
    statusInput.value = ['closed', 'inactive'].includes(String(sup.status || '').toLowerCase()) ? 'Inactive' : 'Active';
  }
  
  if (sup.type === 'Company') {
    document.getElementById('sl-type-company').checked = true;
  } else {
    document.getElementById('sl-type-individual').checked = true;
  }
  
  if (sup.gender === 'Female') {
    document.getElementById('sl-gender-female').checked = true;
  } else {
    document.getElementById('sl-gender-male').checked = true;
  }
  
  document.getElementById('sl-input-terms').value = String(Number(sup.terms || 0));
  syncSupplierTypeFields();
  renderSupplierListTable();
  renderSupplierReceivingInventory(id);
}
window.selectSupplier = selectSupplier;

function renderSupplierReceivingInventory(id) {
  const tbody = document.getElementById('sl-inv-table-body');
  const totalInput = document.getElementById('sl-inv-total');
  if (!tbody) return;
  
  if (!id) {
    tbody.innerHTML = '';
    if (totalInput) totalInput.value = '0.00';
    return;
  }
  
  const supplier = suppliersData.find(s => s.id === id);
  const supplierName = supplier ? getSupplierDisplayName(supplier) : '';
  const invs = receivingInventoryData
    .filter(i => i.supplierId === id || normalizeLookup(i.supplier) === normalizeLookup(supplierName))
    .sort((left, right) => (parseAppDate(right.purchaseDate || right.date)?.getTime() || 0) - (parseAppDate(left.purchaseDate || left.date)?.getTime() || 0));
  let html = '';
  let total = 0;
  
  invs.forEach(inv => {
    if (!inv.voided) total += Number(inv.total || 0);
    html += `
      <tr>
        <td>${escapeHtml(formatShortDate(parseDateValue(inv.purchaseDate || inv.date) || new Date(inv.purchaseDate || inv.date)))}</td>
        <td><a href="#" class="rl-link sl-record-link" data-ctrl="${escapeHtml(inv.ctrlNo)}">${escapeHtml(inv.ctrlNo)}</a></td>
        <td>${escapeHtml(inv.paymentMode || '')}</td>
        <td class="rl-bold" style="text-align: right;">${Number(inv.total || 0).toFixed(2)}</td>
      </tr>
    `;
  });
  
  tbody.innerHTML = html || '<tr><td colspan="4" style="padding:24px;color:#64748b;text-align:center;">No receiving records for this supplier.</td></tr>';
  if (totalInput) totalInput.value = total.toFixed(2);
}

