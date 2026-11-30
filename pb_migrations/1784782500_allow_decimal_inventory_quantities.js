migrate((app) => {
  // Existing installations can retain integer-only validators even though
  // the POS supports kilograms and proportional box/roll deductions.
  const quantityFields = {
    products: ["stock", "reorderLevel"],
    stock_movements: ["qty"],
    transaction_items: ["qty"],
  };

  for (const collectionName of Object.keys(quantityFields)) {
    const collection = app.findCollectionByNameOrId(collectionName);
    for (const fieldName of quantityFields[collectionName]) {
      const field = collection.fields.getByName(fieldName);
      if (!field) {
        throw new Error(`Missing quantity field ${collectionName}.${fieldName}`);
      }
      // Use the current PocketBase field property, not legacy field.options.
      // Preserve minimums, required flags, records, and access rules.
      field.onlyInt = false;
    }
    app.save(collection);
  }
}, (app) => {
  // Forward-only schema relaxation: restoring integer-only validation after
  // fractional inventory has been saved would make those records unusable.
});
