migrate((app) => {
  const authRule = "@request.auth.id != ''";

  const collection = new Collection({
    type: "base",
    name: "business_data",
    listRule: authRule,
    viewRule: authRule,
    createRule: authRule,
    updateRule: authRule,
    deleteRule: "@request.auth.role = 'Admin'",
    fields: [
      { name: "key", type: "text", required: true, max: 120 },
      { name: "value", type: "json", required: false },
      { name: "schemaVersion", type: "number", required: true, min: 1, onlyInt: true },
      { name: "updatedBy", type: "text", max: 120 },
    ],
    indexes: [
      "CREATE UNIQUE INDEX idx_business_data_key ON business_data (key)",
    ],
  });

  return app.save(collection);
}, (app) => {
  try {
    return app.delete(app.findCollectionByNameOrId("business_data"));
  } catch (_) {
    // Collection may already be absent after a partial rollback.
  }
});
