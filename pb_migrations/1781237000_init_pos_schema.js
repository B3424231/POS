migrate((app) => {
  const authRule = "@request.auth.id != ''";

  const collections = [
    new Collection({
      type: "auth",
      name: "app_users",
      listRule: "@request.auth.role = 'Admin'",
      viewRule: "id = @request.auth.id || @request.auth.role = 'Admin'",
      createRule: "",
      updateRule: "id = @request.auth.id || @request.auth.role = 'Admin'",
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "fullname", type: "text", max: 160 },
        { name: "phone", type: "text", max: 40 },
        { name: "role", type: "select", required: true, maxSelect: 1, values: ["Admin", "Cashier"] },
        { name: "status", type: "select", required: true, maxSelect: 1, values: ["Active", "Inactive"] },
        { name: "lastLogin", type: "date" },
      ],
      indexes: [
        "CREATE INDEX idx_app_users_role ON app_users (role)",
        "CREATE INDEX idx_app_users_status ON app_users (status)",
      ],
      passwordAuth: {
        enabled: true,
        identityFields: ["email"]
      },
    }),

    new Collection({
      type: "base",
      name: "products",
      listRule: authRule,
      viewRule: authRule,
      createRule: authRule,
      updateRule: authRule,
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "name", type: "text", required: true, max: 200 },
        { name: "description", type: "text", max: 500 },
        { name: "category", type: "text", max: 120 },
        { name: "unit", type: "text", max: 40 },
        { name: "price", type: "number", required: true, min: 0 },
        { name: "stock", type: "number", required: true, min: 0 },
        { name: "barcode", type: "text", max: 80 },
        { name: "reorderLevel", type: "number", min: 0 },
        { name: "code", type: "text", max: 40 },
      ],
      indexes: [
        "CREATE INDEX idx_products_name ON products (name)",
        "CREATE UNIQUE INDEX idx_products_barcode ON products (barcode) WHERE barcode != ''",
      ],
    }),

    new Collection({
      type: "base",
      name: "stock_movements",
      listRule: authRule,
      viewRule: authRule,
      createRule: authRule,
      updateRule: "@request.auth.role = 'Admin'",
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "type", type: "select", required: true, maxSelect: 1, values: ["in", "out", "adjust"] },
        { name: "productId", type: "text", max: 80 },
        { name: "productName", type: "text", max: 200 },
        { name: "qty", type: "number", required: true, min: 0 },
        { name: "unit", type: "text", max: 40 },
        { name: "performedBy", type: "text", max: 120 },
      ],
      indexes: [
        "CREATE INDEX idx_stock_movements_product ON stock_movements (productId)",
      ],
    }),

    new Collection({
      type: "base",
      name: "transactions",
      listRule: authRule,
      viewRule: authRule,
      createRule: authRule,
      updateRule: "@request.auth.role = 'Admin'",
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "transactionNo", type: "text", required: true, max: 80 },
        { name: "customer", type: "text", max: 160 },
        { name: "cashier", type: "text", max: 120 },
        { name: "method", type: "text", max: 80 },
        { name: "itemsCount", type: "number", min: 0, onlyInt: true },
        { name: "status", type: "select", maxSelect: 1, values: ["Completed", "Pending", "Voided", "Refunded"] },
        { name: "total", type: "number", min: 0 },
        { name: "payment", type: "number", min: 0 },
        { name: "change", type: "number", min: 0 },
        { name: "items", type: "json" },
        { name: "receiptHtml", type: "editor" },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_transactions_no ON transactions (transactionNo)",
      ],
    }),

    new Collection({
      type: "base",
      name: "categories",
      listRule: authRule,
      viewRule: authRule,
      createRule: authRule,
      updateRule: authRule,
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "name", type: "text", required: true, max: 120 },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_categories_name ON categories (name)",
      ],
    }),

    new Collection({
      type: "base",
      name: "payment_methods",
      listRule: authRule,
      viewRule: authRule,
      createRule: authRule,
      updateRule: authRule,
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "name", type: "text", required: true, max: 80 },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_payment_methods_name ON payment_methods (name)",
      ],
    }),

    new Collection({
      type: "base",
      name: "app_settings",
      listRule: authRule,
      viewRule: authRule,
      createRule: authRule,
      updateRule: authRule,
      deleteRule: "@request.auth.role = 'Admin'",
      fields: [
        { name: "key", type: "text", required: true, max: 80 },
        { name: "value", type: "json" },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_app_settings_key ON app_settings (key)",
      ],
    }),
  ];

  for (const collection of collections) {
    app.save(collection);
  }
}, (app) => {
  const names = [
    "app_settings",
    "payment_methods",
    "categories",
    "transactions",
    "stock_movements",
    "products",
    "app_users",
  ];

  for (const name of names) {
    try {
      app.delete(app.findCollectionByNameOrId(name));
    } catch (_) {
      // Collection may already be absent when rolling back partially.
    }
  }
});
