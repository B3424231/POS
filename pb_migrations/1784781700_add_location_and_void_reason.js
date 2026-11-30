migrate((app) => {
  const products = app.findCollectionByNameOrId("products");
  if (!products.fields.getByName("location")) {
    products.fields.add(new TextField({
      name: "location",
      max: 160,
    }));
  }
  app.save(products);

  const transactions = app.findCollectionByNameOrId("transactions");
  if (!transactions.fields.getByName("voidReason")) {
    transactions.fields.add(new TextField({
      name: "voidReason",
      max: 250,
    }));
  }
  app.save(transactions);
}, (app) => {
  const products = app.findCollectionByNameOrId("products");
  if (products.fields.getByName("location")) {
    products.fields.removeByName("location");
    app.save(products);
  }

  const transactions = app.findCollectionByNameOrId("transactions");
  if (transactions.fields.getByName("voidReason")) {
    transactions.fields.removeByName("voidReason");
    app.save(transactions);
  }
});
