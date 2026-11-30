migrate((app) => {
  const transactions = app.findCollectionByNameOrId("transactions");

  if (!transactions.fields.getByName("subtotal")) {
    transactions.fields.add(new NumberField({
      name: "subtotal",
      required: false,
      min: 0,
    }));
  }

  if (!transactions.fields.getByName("discountPercent")) {
    transactions.fields.add(new NumberField({
      name: "discountPercent",
      required: false,
      min: 0,
      max: 100,
    }));
  }

  if (!transactions.fields.getByName("discountAmount")) {
    transactions.fields.add(new NumberField({
      name: "discountAmount",
      required: false,
      min: 0,
    }));
  }

  app.save(transactions);

  // Existing transactions predate order-level discounts, so their recorded
  // total is both their subtotal and final total.
  app.db().newQuery(
    `UPDATE "transactions"
     SET "subtotal" = CASE
           WHEN "subtotal" IS NULL OR "subtotal" = 0 THEN COALESCE("total", 0)
           ELSE "subtotal"
         END,
         "discountPercent" = COALESCE("discountPercent", 0),
         "discountAmount" = COALESCE("discountAmount", 0)`,
  ).execute();
}, (app) => {
  const transactions = app.findCollectionByNameOrId("transactions");

  if (transactions.fields.getByName("discountAmount")) {
    transactions.fields.removeByName("discountAmount");
  }
  if (transactions.fields.getByName("discountPercent")) {
    transactions.fields.removeByName("discountPercent");
  }
  if (transactions.fields.getByName("subtotal")) {
    transactions.fields.removeByName("subtotal");
  }

  return app.save(transactions);
});
