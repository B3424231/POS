migrate((app) => {
  const authRule = "@request.auth.id != ''";
  
  const loginHistoryCollection = new Collection({
    type: "base",
    name: "login_history",
    listRule: authRule,
    viewRule: authRule,
    createRule: authRule,
    updateRule: "@request.auth.role = 'Admin'",
    deleteRule: "@request.auth.role = 'Admin'",
    fields: [
      { name: "userId", type: "text", required: true, max: 80 },
      { name: "username", type: "text", required: true, max: 120 },
      { name: "role", type: "select", required: true, maxSelect: 1, values: ["Admin", "Cashier"] },
      { name: "eventType", type: "select", required: true, maxSelect: 1, values: ["login", "logout"] },
      { name: "timestamp", type: "date", required: true },
    ],
    indexes: [
      "CREATE INDEX idx_login_history_user ON login_history (userId)",
      "CREATE INDEX idx_login_history_timestamp ON login_history (timestamp)",
    ],
  });
  
  app.save(loginHistoryCollection);
}, (app) => {
  try {
    app.delete(app.findCollectionByNameOrId("login_history"));
  } catch (_) {
    // Ignore if collection not found
  }
});
