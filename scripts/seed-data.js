const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(process.env.APPDATA, 'my-pos-inventory', 'pb_data', 'data.db');

console.log(`Database Path: ${DB_PATH}`);

if (!fs.existsSync(DB_PATH)) {
  console.error('Error: Database file does not exist. Please start the Electron app once to initialize the database.');
  process.exit(1);
}

// Helper to run SQLite commands
function runQuery(sql) {
  try {
    const escapedSql = sql.replace(/"/g, '""');
    const cmd = `sqlite3 "${DB_PATH}" "${escapedSql}"`;
    return execSync(cmd, { encoding: 'utf8' }).trim();
  } catch (err) {
    console.error(`SQL Error executing: ${sql}`);
    console.error(err.message);
    throw err;
  }
}

async function seed() {
  console.log('1. Configuring paymentStatus and date columns in transactions table...');
  
  // Add paymentStatus
  try {
    runQuery(`ALTER TABLE transactions ADD COLUMN paymentStatus TEXT DEFAULT 'Paid' NOT NULL;`);
    console.log('   - Added paymentStatus column to transactions table.');
  } catch (e) {
    console.log('   - paymentStatus column already exists.');
  }

  // Add date
  try {
    runQuery(`ALTER TABLE transactions ADD COLUMN date TEXT DEFAULT '' NOT NULL;`);
    console.log('   - Added date column to transactions table.');
  } catch (e) {
    console.log('   - date column already exists.');
  }

  // Update collection fields JSON to declare fields to PocketBase
  try {
    runQuery(`
      UPDATE _collections 
      SET fields = json_insert(fields, '$[#]', json('{"help":"","hidden":false,"id":"select_payment_status","maxSelect":1,"name":"paymentStatus","presentable":false,"required":false,"system":false,"type":"select","values":["Paid","Unpaid"]}')) 
      WHERE name='transactions' AND fields NOT LIKE '%paymentStatus%';
    `);
    console.log('   - PocketBase schema updated for paymentStatus.');
  } catch (e) {
    console.error('   - Failed to update schema for paymentStatus:', e.message);
  }

  try {
    runQuery(`
      UPDATE _collections 
      SET fields = json_insert(fields, '$[#]', json('{"help":"","hidden":false,"id":"date_field","max":50,"min":0,"name":"date","pattern":"","presentable":false,"primaryKey":false,"required":false,"system":false,"type":"text"}')) 
      WHERE name='transactions' AND fields NOT LIKE '%"name":"date"%';
    `);
    console.log('   - PocketBase schema updated for date.');
  } catch (e) {
    console.error('   - Failed to update schema for date:', e.message);
  }

  console.log('2. Seeding products table...');
  const products = [
    { id: 'prod1', name: '"OP" Zen Clean Cat Litter (Coffee) 25Liters', price: 402.55, stock: 500, category: 'Pets', barcode: '1111111111111' },
    { id: 'prod2', name: '"OP" Zen Clean Cat Litter (Lemon) 25Liters', price: 402.55, stock: 500, category: 'Pets', barcode: '2222222222222' },
    { id: 'prod3', name: '"OP" Zen Clean Cat Litter (Lavender) 25Liters', price: 402.55, stock: 500, category: 'Pets', barcode: '3333333333333' },
    { id: 'prod4', name: '"OP" Zen Clean Cat Litter (Apple) 25Liters', price: 402.55, stock: 500, category: 'Pets', barcode: '4444444444444' },
    { id: 'prod5', name: '"OP" Zen Clean Cat Litter (Coffee) 10Liters', price: 189.55, stock: 500, category: 'Pets', barcode: '5555555555555' },
    { id: 'prod6', name: '"OP" Zen Clean Cat Litter (Lemon) 10Liters', price: 189.55, stock: 500, category: 'Pets', barcode: '6666666666666' },
    { id: 'prod7', name: '"OP" Zen Clean Cat Litter (Lavender) 10Liters', price: 189.55, stock: 500, category: 'Pets', barcode: '7777777777777' },
    { id: 'prod8', name: '"OP" Zen Clean Cat Litter (Apple) 10Liters', price: 189.55, stock: 500, category: 'Pets', barcode: '8888888888888' },
    { id: 'prod9', name: '"OP" Meowtech - Cat Litter Fine Tofu (Lavender) 10.18L', price: 409.50, stock: 500, category: 'Pets', barcode: '9999999999999' }
  ];

  for (const p of products) {
    runQuery(`
      INSERT OR REPLACE INTO products (id, barcode, category, code, description, name, price, reorderLevel, stock, unit)
      VALUES ('${p.id}', '${p.barcode}', '${p.category}', '${p.id}', '', '${p.name.replace(/'/g, "''")}', ${p.price}, 10, ${p.stock}, 'bag');
    `);
  }
  console.log('   - Seeded 9 cat litter products.');

  console.log('3. Cleaning existing transactions and transaction items...');
  runQuery('DELETE FROM transactions;');
  runQuery('DELETE FROM transaction_items;');

  console.log('4. Generating transactions matching the screenshot...');
  
  // First 17 transactions matching the screenshot exactly
  const screenshotData = [
    { date: '2026-06-17 10:15:00', prodIdx: 0, qty: 150, discount: 2, status: 'Unpaid' },
    { date: '2026-06-16 11:30:00', prodIdx: 1, qty: 150, discount: 2, status: 'Unpaid' },
    { date: '2026-06-15 14:22:00', prodIdx: 2, qty: 150, discount: 2, status: 'Unpaid' },
    { date: '2026-06-14 09:05:00', prodIdx: 3, qty: 150, discount: 2, status: 'Paid' },
    { date: '2026-06-13 16:45:00', prodIdx: 4, qty: 100, discount: 2, status: 'Unpaid' },
    { date: '2026-06-12 13:12:00', prodIdx: 5, qty: 100, discount: 2, status: 'Unpaid' },
    { date: '2026-06-11 15:50:00', prodIdx: 6, qty: 100, discount: 2, status: 'Unpaid' },
    { date: '2026-06-10 12:35:00', prodIdx: 7, qty: 100, discount: 2, status: 'Unpaid' },
    { date: '2026-06-17 11:20:00', prodIdx: 0, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-16 15:40:00', prodIdx: 1, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-15 10:10:00', prodIdx: 2, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-14 13:00:00', prodIdx: 3, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-13 14:55:00', prodIdx: 4, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-12 16:30:00', prodIdx: 5, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-12 17:15:00', prodIdx: 6, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-11 09:20:00', prodIdx: 7, qty: 50, discount: 2, status: 'Unpaid' },
    { date: '2026-06-10 11:45:00', prodIdx: 8, qty: 30, discount: 2, status: 'Unpaid' }
  ];

  const totalEntries = 358;
  const targetUnpaid = 83;
  const targetPaid = 275;

  let currentUnpaid = 0;
  let currentPaid = 0;

  const allTransactions = [];

  // 1. Process screenshot items
  screenshotData.forEach((sd, index) => {
    const product = products[sd.prodIdx];
    const totalAmount = sd.qty * product.price * (1 - sd.discount / 100);
    const dateStr = sd.date;
    
    if (sd.status === 'Unpaid') currentUnpaid++;
    else currentPaid++;

    allTransactions.push({
      id: `tx${1000 + index}`,
      transactionNo: `TRX-2026-${50000 + index}`,
      customer: 'Walk-in Customer',
      cashier: 'Admin User',
      method: 'Cash',
      itemsCount: 1,
      status: 'Completed',
      paymentStatus: sd.status,
      total: totalAmount,
      payment: sd.status === 'Paid' ? totalAmount : 0,
      change: 0,
      date: dateStr,
      items: [{
        _pbId: product.id,
        id: product.id,
        name: product.name,
        price: product.price,
        qty: sd.qty,
        discount: sd.discount,
        unit: 'bag'
      }]
    });
  });

  // 2. Generate remaining 341 transactions to match exactly 358 entries with 83 Unpaid & 275 Paid
  const startDay = 10;
  const endDay = 17;
  
  for (let i = 17; i < totalEntries; i++) {
    // Choose status to satisfy counts
    let status = 'Paid';
    if (currentUnpaid < targetUnpaid) {
      status = 'Unpaid';
      currentUnpaid++;
    } else {
      currentPaid++;
    }

    // Pick random product
    const prodIdx = Math.floor(Math.random() * products.length);
    const product = products[prodIdx];
    const qty = Math.floor(Math.random() * 5) + 1; // 1 to 5
    const discount = Math.random() < 0.3 ? 2 : 0; // 30% chance of 2% discount
    const totalAmount = qty * product.price * (1 - discount / 100);

    // Random date between Jun 10, 2026 and Jun 17, 2026
    const day = Math.floor(Math.random() * (endDay - startDay + 1)) + startDay;
    const hour = String(Math.floor(Math.random() * 9) + 9).padStart(2, '0'); // 09 to 17
    const minute = String(Math.floor(Math.random() * 60)).padStart(2, '0');
    const second = String(Math.floor(Math.random() * 60)).padStart(2, '0');
    const dateStr = `2026-06-${String(day).padStart(2, '0')} ${hour}:${minute}:${second}`;

    allTransactions.push({
      id: `tx${1000 + i}`,
      transactionNo: `TRX-2026-${50000 + i}`,
      customer: Math.random() < 0.2 ? 'John Doe' : 'Walk-in Customer',
      cashier: 'Admin User',
      method: Math.random() < 0.15 ? 'Gcash' : 'Cash',
      itemsCount: 1,
      status: 'Completed',
      paymentStatus: status,
      total: totalAmount,
      payment: status === 'Paid' ? totalAmount : 0,
      change: 0,
      date: dateStr,
      items: [{
        _pbId: product.id,
        id: product.id,
        name: product.name,
        price: product.price,
        qty: qty,
        discount: discount,
        unit: 'bag'
      }]
    });
  }

  // Sort by date descending so the newest appear first (just like in screenshot)
  allTransactions.sort((a, b) => new Date(b.date) - new Date(a.date));

  // Insert into SQLite
  allTransactions.forEach((tx, idx) => {
    // Generate simple receipt HTML
    const receiptHtml = `
      <div style="text-align: center; margin-bottom: 15px; border-bottom: 2px dashed #cbd5e1; padding-bottom: 15px;">
        <h2 style="margin: 0 0 5px; font-size: 22px; font-weight: 800; color: #0f172a;">HARDWARE SUPPLY INC.</h2>
        <p style="margin: 2px 0; color: #475569; font-size: 12px;">123 Industrial Ave, Tech City</p>
        <p style="margin: 8px 0; font-weight: 600; color: #0f172a; font-size: 12px;">Thank you for your purchase!</p>
        <div style="margin-top: 15px; text-align: left;">
          <p style="margin: 2px 0; font-size: 12px;"><strong>Receipt No:</strong> ${tx.transactionNo}</p>
          <p style="margin: 2px 0; font-size: 12px;"><strong>Date:</strong> ${tx.date}</p>
          <p style="margin: 2px 0; font-size: 12px;"><strong>Customer:</strong> ${tx.customer}</p>
        </div>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr>
            <th style="text-align: left; border-bottom: 1px solid #cbd5e1;">Item</th>
            <th style="text-align: center; border-bottom: 1px solid #cbd5e1;">Qty</th>
            <th style="text-align: right; border-bottom: 1px solid #cbd5e1;">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${tx.items[0].name}</td>
            <td style="text-align: center;">${tx.items[0].qty}</td>
            <td style="text-align: right;">₱ ${tx.total.toFixed(2)}</td>
          </tr>
        </tbody>
      </table>
    `;

    // 1. Insert into transactions table
    runQuery(`
      INSERT INTO transactions (id, transactionNo, customer, cashier, method, itemsCount, status, total, payment, change, items, receiptHtml, paymentStatus, date)
      VALUES (
        '${tx.id}', 
        '${tx.transactionNo}', 
        '${tx.customer.replace(/'/g, "''")}', 
        '${tx.cashier.replace(/'/g, "''")}', 
        '${tx.method}', 
        ${tx.itemsCount}, 
        '${tx.status}', 
        ${tx.total}, 
        ${tx.payment}, 
        ${tx.change}, 
        '${JSON.stringify(tx.items).replace(/'/g, "''")}', 
        '${receiptHtml.replace(/'/g, "''")}', 
        '${tx.paymentStatus}',
        '${tx.date}'
      );
    `);

    // 2. Insert into transaction_items table
    runQuery(`
      INSERT INTO transaction_items (transactionId, productId, productName, qty, price, subtotal)
      VALUES (
        '${tx.id}', 
        '${tx.items[0].id}', 
        '${tx.items[0].name.replace(/'/g, "''")}', 
        ${tx.items[0].qty}, 
        ${tx.items[0].price}, 
        ${tx.items[0].qty * tx.items[0].price}
      );
    `);
  });

  console.log(`✅ Successfully seeded database with ${allTransactions.length} entries!`);
  console.log(`   - Unpaid: ${currentUnpaid}`);
  console.log(`   - Paid: ${currentPaid}`);
}

seed().catch(err => {
  console.error('Fatal Seeding Error:', err.message);
});
