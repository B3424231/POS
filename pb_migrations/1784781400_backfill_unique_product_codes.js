migrate((app) => {
  const indexName = "idx_products_code_nocase";
  const normalizeCode = value => String(value || "").trim().toLowerCase();
  const records = app.findRecordsByFilter(
    "products",
    "",
    "id",
    0,
    0,
  );

  // Reserve the first occurrence of every existing code before generating
  // replacements. This prevents a blank record from taking a code that a
  // later legacy record already owns.
  const firstOwnerByCode = new Map();
  for (const record of records) {
    const normalizedCode = normalizeCode(record.getString("code"));
    if (normalizedCode && !firstOwnerByCode.has(normalizedCode)) {
      firstOwnerByCode.set(normalizedCode, record.id);
    }
  }

  const usedCodes = new Set(firstOwnerByCode.keys());
  let nextSequence = 1;
  const nextAvailableCode = () => {
    while (true) {
      const candidate = `PRD-${String(nextSequence).padStart(4, "0")}`;
      nextSequence += 1;
      if (!usedCodes.has(normalizeCode(candidate))) {
        usedCodes.add(normalizeCode(candidate));
        return candidate;
      }
    }
  };

  for (const record of records) {
    const originalCode = record.getString("code");
    const trimmedCode = String(originalCode || "").trim();
    const normalizedCode = normalizeCode(trimmedCode);
    const ownsExistingCode = normalizedCode
      && firstOwnerByCode.get(normalizedCode) === record.id;
    const nextCode = ownsExistingCode ? trimmedCode : nextAvailableCode();

    if (originalCode !== nextCode) {
      record.set("code", nextCode);
      app.save(record);
    }
  }

  const products = app.findCollectionByNameOrId("products");
  if (!products.indexes.some(index => index.includes(indexName))) {
    products.indexes.push(
      `CREATE UNIQUE INDEX ${indexName} ON products (code COLLATE NOCASE) WHERE code != ''`,
    );
    app.save(products);
  }
}, (app) => {
  const indexName = "idx_products_code_nocase";
  const products = app.findCollectionByNameOrId("products");
  const remainingIndexes = [];

  for (const index of products.indexes) {
    if (!String(index).includes(indexName)) {
      remainingIndexes.push(String(index));
    }
  }

  unmarshal({ indexes: remainingIndexes }, products);
  app.save(products);
});
