migrate((app) => {
  const transactions = app.findCollectionByNameOrId("transactions");
  for (const name of ["recordedAt", "paymentReceivedAt"]) {
    if (!transactions.fields.getByName(name)) {
      transactions.fields.add(new DateField({ name }));
    }
  }
  app.save(transactions);

  // Older databases may not expose a creation timestamp. Keep an unknown
  // recording date empty rather than treating the sale date as the entry date.
  const records = app.findRecordsByFilter("transactions", "recordedAt = ''", "id", 0, 0);
  for (const record of records) {
    const created = record.getString("created");
    if (!created) continue;
    const timestamp = new Date(created);
    if (!Number.isFinite(timestamp.getTime())) continue;
    record.set("recordedAt", timestamp.toISOString());
    app.save(record);
  }
}, (app) => {
  const transactions = app.findCollectionByNameOrId("transactions");
  transactions.fields.removeByName("paymentReceivedAt");
  transactions.fields.removeByName("recordedAt");
  app.save(transactions);
});
