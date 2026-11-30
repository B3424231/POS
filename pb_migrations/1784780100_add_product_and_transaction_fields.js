migrate((app) => {
  const products = app.findCollectionByNameOrId("products");
  if (!products.fields.getByName("brand")) {
    products.fields.add(new TextField({
      name: "brand",
      max: 160,
    }));
  }
  if (!products.fields.getByName("wholesalePrice")) {
    products.fields.add(new NumberField({
      name: "wholesalePrice",
      min: 0,
    }));
  }
  if (!products.fields.getByName("markupPercent")) {
    products.fields.add(new NumberField({
      name: "markupPercent",
      min: 0,
    }));
  }
  if (!products.fields.getByName("profitAmount")) {
    products.fields.add(new NumberField({
      name: "profitAmount",
      min: 0,
    }));
  }
  app.save(products);

  const transactions = app.findCollectionByNameOrId("transactions");
  const legacyPaymentStatusColumn = "__legacyPaymentStatus1784780100";
  const physicalTransactionColumns = app.tableColumns("transactions");
  const mustReconcileLegacyPaymentStatus = (
    !transactions.fields.getByName("paymentStatus")
    && physicalTransactionColumns.includes("paymentStatus")
  );
  if (mustReconcileLegacyPaymentStatus) {
    app.db().newQuery(
      `ALTER TABLE "transactions" RENAME COLUMN "paymentStatus" TO "${legacyPaymentStatusColumn}"`,
    ).execute();
  }
  if (!transactions.fields.getByName("paymentStatus")) {
    transactions.fields.add(new SelectField({
      name: "paymentStatus",
      maxSelect: 1,
      values: ["Paid", "Unpaid"],
    }));
  }
  if (!transactions.fields.getByName("occurredAt")) {
    transactions.fields.add(new DateField({
      name: "occurredAt",
    }));
  }
  if (!transactions.fields.getByName("dueDate")) {
    transactions.fields.add(new DateField({
      name: "dueDate",
    }));
  }
  if (!transactions.fields.getByName("posted")) {
    transactions.fields.add(new BoolField({
      name: "posted",
    }));
  }
  if (!transactions.fields.getByName("postedAt")) {
    transactions.fields.add(new DateField({
      name: "postedAt",
    }));
  }

  app.save(transactions);

  if (mustReconcileLegacyPaymentStatus) {
    app.db().newQuery(
      `UPDATE "transactions"
       SET "paymentStatus" = CASE
         WHEN "${legacyPaymentStatusColumn}" = 'Unpaid' THEN 'Unpaid'
         ELSE 'Paid'
       END`,
    ).execute();
    app.db().newQuery(
      `ALTER TABLE "transactions" DROP COLUMN "${legacyPaymentStatusColumn}"`,
    ).execute();
  }
  if (app.tableColumns("transactions").includes("date")) {
    app.db().newQuery(
      `UPDATE "transactions"
       SET "occurredAt" = "date"
       WHERE ("occurredAt" IS NULL OR "occurredAt" = '')
         AND "date" IS NOT NULL
         AND "date" != ''`,
    ).execute();
  }
}, (app) => {
  const transactions = app.findCollectionByNameOrId("transactions");
  transactions.fields.removeByName("postedAt");
  transactions.fields.removeByName("posted");
  transactions.fields.removeByName("dueDate");
  transactions.fields.removeByName("occurredAt");
  transactions.fields.removeByName("paymentStatus");
  app.save(transactions);

  const products = app.findCollectionByNameOrId("products");
  products.fields.removeByName("profitAmount");
  products.fields.removeByName("markupPercent");
  products.fields.removeByName("wholesalePrice");
  products.fields.removeByName("brand");

  return app.save(products);
});
