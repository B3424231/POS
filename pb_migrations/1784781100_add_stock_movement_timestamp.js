migrate((app) => {
  const stockMovements = app.findCollectionByNameOrId("stock_movements");
  if (!stockMovements.fields.getByName("occurredAt")) {
    stockMovements.fields.add(new DateField({
      name: "occurredAt",
    }));
  }
  app.save(stockMovements);
}, (app) => {
  const stockMovements = app.findCollectionByNameOrId("stock_movements");
  if (stockMovements.fields.getByName("occurredAt")) {
    stockMovements.fields.removeByName("occurredAt");
    app.save(stockMovements);
  }
});
