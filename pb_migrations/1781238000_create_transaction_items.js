migrate((app) => {
  const authRule = "@request.auth.id != ''";

  const collection = new Collection({
    type: "base",
    name: "transaction_items",
    listRule: authRule,
    viewRule: authRule,
    createRule: authRule,
    updateRule: "@request.auth.role = 'Admin'",
    deleteRule: "@request.auth.role = 'Admin'",
    fields: [
      { name: "transactionId", type: "text", required: true, max: 80 },
        { name: "productId", type: "text", max: 80 },
        { name: "productName", type: "text", max: 200 },
        { name: "qty", type: "number", required: true, min: 0 },
        { name: "price", type: "number", required: true, min: 0 },
        { name: "subtotal", type: "number", required: true, min: 0 },
    ],
    indexes: [
      "CREATE INDEX idx_transaction_items_trx ON transaction_items (transactionId)",
      "CREATE INDEX idx_transaction_items_prod ON transaction_items (productId)"
    ],
  });

  return app.save(collection);
}, (app) => {
  const collection = app.findCollectionByNameOrId("transaction_items");
  return app.delete(collection);
});
