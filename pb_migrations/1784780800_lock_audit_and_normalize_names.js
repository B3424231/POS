migrate((app) => {
  const normalizeName = value => String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

  for (const config of [
    { name: "categories", index: "idx_categories_normalized_name" },
    { name: "payment_methods", index: "idx_payment_methods_normalized_name" },
  ]) {
    let collection = app.findCollectionByNameOrId(config.name);
    if (!collection.fields.getByName("normalizedName")) {
      collection.fields.add(
        new TextField({
          name: "normalizedName",
          max: 200,
        }),
      );
      app.save(collection);
    }

    const records = app.findRecordsByFilter(config.name, "", "id", 0, 0);
    const keepers = new Map();
    for (const record of records) {
      const key = normalizeName(record.getString("name"));
      if (!key || keepers.has(key)) {
        app.delete(record);
        continue;
      }
      keepers.set(key, record);
    }
    for (const [key, record] of keepers) {
      const canonicalName = String(record.getString("name") || "")
        .trim()
        .replace(/\s+/g, " ");
      record.set("name", canonicalName);
      record.set("normalizedName", key);
      app.save(record);
    }

    collection = app.findCollectionByNameOrId(config.name);
    collection.fields.getByName("normalizedName").required = true;
    if (!collection.indexes.some(index => index.includes(config.index))) {
      collection.indexes.push(
        `CREATE UNIQUE INDEX ${config.index} ON ${config.name} (normalizedName)`,
      );
    }
    app.save(collection);
  }

  // Authentication audit rows are created only by the trusted Electron main
  // process, which derives identity, role, and timestamp from a refreshed token.
  const loginHistory = app.findCollectionByNameOrId("login_history");
  loginHistory.createRule = null;
  loginHistory.updateRule = null;
  loginHistory.deleteRule = null;
  app.save(loginHistory);
}, () => {
  // Keep the normalized uniqueness and trusted audit policy on rollback.
});
