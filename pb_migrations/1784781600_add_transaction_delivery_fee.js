migrate((app) => {
  const transactions = app.findCollectionByNameOrId("transactions");

  if (!transactions.fields.getByName("deliveryFee")) {
    transactions.fields.add(new NumberField({
      name: "deliveryFee",
      required: false,
      min: 0,
    }));
  }

  app.save(transactions);

  app.db().newQuery(
    `UPDATE "transactions"
     SET "deliveryFee" = COALESCE("deliveryFee", 0)`,
  ).execute();
}, (app) => {
  const transactions = app.findCollectionByNameOrId("transactions");

  if (transactions.fields.getByName("deliveryFee")) {
    transactions.fields.removeByName("deliveryFee");
  }

  return app.save(transactions);
});
