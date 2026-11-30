function isCashPaymentMethod(value) {
  return /^cash(?:\s+payment)?$/i.test(String(value || '').trim());
}

module.exports = { isCashPaymentMethod };
