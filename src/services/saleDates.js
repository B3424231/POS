// Store business dates use Philippine time independently of UTC day boundaries.
function getStoreDate(value = new Date()) {
  if (value === null || value === '') return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10) : '';
}

function validateSaleDate(value, today = getStoreDate()) {
  const text = String(value || '');
  const parsed = new Date(text + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== text) {
    throw new Error('Enter a valid sale date.');
  }
  if (text > today) throw new Error('Sale date cannot be in the future.');
  return text;
}

function makeSaleTimestamp(date, now = new Date()) {
  validateSaleDate(date, getStoreDate(now));
  return date === getStoreDate(now) ? new Date(now).toISOString()
    : new Date(date + 'T00:00:00+08:00').toISOString();
}

function metadata(transaction) {
  try {
    const items = typeof transaction?.items === 'string' ? JSON.parse(transaction.items) : transaction?.items;
    return items?.[0] || {};
  } catch (_) { return {}; }
}

function getTransactionSaleDate(transaction) {
  for (const value of [metadata(transaction).saleDate, transaction?.saleDate]) {
    if (value) { try { return validateSaleDate(value, '9999-12-31'); } catch (_) {} }
  }
  return getStoreDate(transaction?.occurredAt || transaction?.createdAt || transaction?.created || transaction?.date);
}

function getTransactionRecordedAt(transaction) {
  return transaction?.recordedAt || metadata(transaction).recordedAt || transaction?.created || '';
}

module.exports = { getStoreDate, validateSaleDate, makeSaleTimestamp, getTransactionSaleDate, getTransactionRecordedAt };
