migrate((app) => {
  const transactions = app.findCollectionByNameOrId("transactions");
  if (!transactions.fields.getByName("referenceNo")) {
    transactions.fields.add(new TextField({
      name: "referenceNo",
      max: 120,
    }));
  }
  app.save(transactions);
}, (app) => {
  const transactions = app.findCollectionByNameOrId("transactions");
  if (transactions.fields.getByName("referenceNo")) {
    transactions.fields.removeByName("referenceNo");
    app.save(transactions);
  }
});
