function searchTokens(value) {
  const text = String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/[⁄∕]/g, '/')
    .replace(/(\d)\s*\/\s*(?=\d)/g, '$1/')
    .replace(/(\d+)\s*-\s*(\d+\/\d+)/g, '$1 $2');
  return text.match(/\d+\s+\d+\/\d+|\d+(?:\/\d+|\.\d+)|[\p{L}\p{N}]+/gu)
    ?.map(token => token.replace(/\s+/g, ' ')) || [];
}

export function createProductSearchMatcher(query = '') {
  const terms = searchTokens(query);
  return (product = {}) => {
    if (!terms.length) return true;
    const tokens = [
      product.name, product.code, product.barcode, product.category,
      product.brand, product.description, product.desc, product.location,
      product.unit, product.subUnit, product.id,
    ].flatMap(searchTokens);
    const text = tokens.join(' ');
    // Sizes must match as a whole: 3/4 is not 1 3/4, 3/40, or two
    // unrelated digits. Ordinary words and product identifiers stay partial.
    return terms.every(term => /[/.]/.test(term) ? tokens.includes(term) : text.includes(term));
  };
}
