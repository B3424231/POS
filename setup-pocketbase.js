/**
 * Automated PocketBase Setup Script
 * This script creates all required collections, fields, and API rules
 * for the POS & Inventory System.
 */

const PB_URL = 'http://127.0.0.1:8090';
const SETUP_SUPERUSER_EMAIL = process.env.POCKETBASE_SUPERUSER_EMAIL || '';
const SETUP_SUPERUSER_PASSWORD = process.env.POCKETBASE_SUPERUSER_PASSWORD || '';

// --- Helper Functions ---

async function request(method, path, body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  
  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);
  
  const res = await fetch(`${PB_URL}${path}`, opts);
  if (!res.ok) {
    let errMsg = `Request failed: ${method} ${path} (${res.status})`;
    try {
      const errBody = await res.json();
      errMsg += ` - ${JSON.stringify(errBody)}`;
    } catch (_) {}
    throw new Error(errMsg);
  }
  if (res.status === 204) return null;
  return res.json();
}

// --- Collections Schema Definitions ---

const COLLECTIONS = [
  // 1. app_users (Auth Collection)
  {
    name: 'app_users',
    type: 'auth',
    schema: [
      { name: 'fullname', type: 'text', required: true },
      { name: 'phone', type: 'text', required: false },
      { 
        name: 'role', 
        type: 'select', 
        required: true, 
        options: ['Admin', 'Cashier'] 
      },
      { 
        name: 'status', 
        type: 'select', 
        required: true, 
        options: ['Active', 'Inactive'] 
      },
      { name: 'lastLogin', type: 'date', required: false }
    ],
    listRule: '@request.auth.role = "Admin"',
    viewRule: '@request.auth.id = id || @request.auth.role = "Admin"',
    createRule: '', // Open for first admin creation
    updateRule: '@request.auth.id = id || @request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 2. products
  {
    name: 'products',
    type: 'base',
    schema: [
      { name: 'name', type: 'text', required: true },
      { name: 'description', type: 'text', required: false, multiline: true },
      { name: 'category', type: 'text', required: false },
      { name: 'price', type: 'number', required: true },
      { name: 'stock', type: 'number', required: true, min: 0 },
      { name: 'unit', type: 'text', required: false, options: null },
      { name: 'code', type: 'text', required: false },
      { name: 'reorderLevel', type: 'number', required: false },
      { name: 'image', type: 'file', required: false }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth.role = "Admin"',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 3. categories
  {
    name: 'categories',
    type: 'base',
    schema: [
      { name: 'name', type: 'text', required: true, unique: true }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth.role = "Admin"',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 4. payment_methods
  {
    name: 'payment_methods',
    type: 'base',
    schema: [
      { name: 'name', type: 'text', required: true, unique: true }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth.role = "Admin"',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 5. transactions
  {
    name: 'transactions',
    type: 'base',
    schema: [
      { name: 'total', type: 'number', required: true, min: 0 },
      { name: 'paymentMethod', type: 'text', required: true },
      { name: 'items', type: 'json', required: false },
      { name: 'cashierId', type: 'text', required: false },
      { name: 'cashierName', type: 'text', required: false },
      { name: 'customerName', type: 'text', required: false },
      { name: 'notes', type: 'text', required: false, multiline: true },
      { name: 'isRefunded', type: 'bool', required: false }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth != null',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 6. transaction_items
  {
    name: 'transaction_items',
    type: 'base',
    schema: [
      { name: 'transactionId', type: 'text', required: true },
      { name: 'productId', type: 'text', required: true },
      { name: 'productName', type: 'text', required: true },
      { name: 'qty', type: 'number', required: true, min: 1 },
      { name: 'price', type: 'number', required: true },
      { name: 'subtotal', type: 'number', required: true }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth != null',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 7. stock_movements
  {
    name: 'stock_movements',
    type: 'base',
    schema: [
      { name: 'productId', type: 'text', required: true },
      { name: 'productName', type: 'text', required: true },
      { 
        name: 'type', 
        type: 'select', 
        required: true, 
        options: ['Stock In', 'Stock Out'] 
      },
      { name: 'qty', type: 'number', required: true },
      { name: 'notes', type: 'text', required: false, multiline: true },
      { name: 'userId', type: 'text', required: false },
      { name: 'userName', type: 'text', required: false }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth != null',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 8. login_history
  {
    name: 'login_history',
    type: 'base',
    schema: [
      { name: 'userId', type: 'text', required: false },
      { name: 'username', type: 'text', required: true },
      { name: 'role', type: 'text', required: true },
      { 
        name: 'eventType', 
        type: 'select', 
        required: true, 
        options: ['login', 'logout'] 
      },
      { name: 'timestamp', type: 'date', required: true }
    ],
    listRule: '@request.auth.role = "Admin"',
    viewRule: '@request.auth.role = "Admin"',
    createRule: '@request.auth != null',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  },

  // 9. app_settings
  {
    name: 'app_settings',
    type: 'base',
    schema: [
      { name: 'key', type: 'text', required: true, unique: true },
      { name: 'value', type: 'text', required: true, multiline: true }
    ],
    listRule: '@request.auth != null',
    viewRule: '@request.auth != null',
    createRule: '@request.auth.role = "Admin"',
    updateRule: '@request.auth.role = "Admin"',
    deleteRule: '@request.auth.role = "Admin"'
  }
];

// --- Main Setup Function ---

async function setupPocketBase() {
  if (!SETUP_SUPERUSER_EMAIL || SETUP_SUPERUSER_PASSWORD.length < 12) {
    throw new Error(
      'This legacy setup script requires POCKETBASE_SUPERUSER_EMAIL and a '
      + 'POCKETBASE_SUPERUSER_PASSWORD of at least 12 characters. '
      + 'Normal app installs run the bundled migrations automatically.',
    );
  }
  console.log('🚀 Starting PocketBase setup...');
  console.log(`📍 Connecting to ${PB_URL}`);

  try {
    // 1. Check if PocketBase is running
    const healthRes = await fetch(`${PB_URL}/api/health`);
    if (!healthRes.ok) {
      throw new Error('PocketBase is not running! Please start it first.');
    }
    console.log('✅ PocketBase is running');

    // 2. Create superadmin (if needed)
    let adminToken = null;
    try {
      const authRes = await request('POST', '/api/admins/auth-with-password', {
        identity: SETUP_SUPERUSER_EMAIL,
        password: SETUP_SUPERUSER_PASSWORD
      });
      adminToken = authRes.token;
      console.log('✅ Superadmin already exists, authenticated');
    } catch (err) {
      console.log('ℹ️  Creating superadmin...');
      try {
        await request('POST', '/api/admins', {
          email: SETUP_SUPERUSER_EMAIL,
          password: SETUP_SUPERUSER_PASSWORD,
          passwordConfirm: SETUP_SUPERUSER_PASSWORD
        });
        const authRes = await request('POST', '/api/admins/auth-with-password', {
          identity: SETUP_SUPERUSER_EMAIL,
          password: SETUP_SUPERUSER_PASSWORD
        });
        adminToken = authRes.token;
        console.log(`✅ Superadmin created for ${SETUP_SUPERUSER_EMAIL}`);
      } catch (createErr) {
        throw new Error('Failed to create or authenticate as superadmin! Please check PocketBase admin credentials.');
      }
    }

    // 3. Create collections
    for (const collection of COLLECTIONS) {
      console.log(`\n📦 Setting up collection: ${collection.name}`);
      
      try {
        // Check if collection exists
        try {
          await request('GET', `/api/collections/${collection.name}`, null, adminToken);
          console.log(`   - Collection already exists, skipping...`);
          continue;
        } catch (e) {
          // Doesn't exist, create it
        }

        // Create collection
        await request('POST', '/api/collections', collection, adminToken);
        console.log(`   - Collection created successfully!`);

        // Set API rules
        await request('PATCH', `/api/collections/${collection.name}`, {
          listRule: collection.listRule,
          viewRule: collection.viewRule,
          createRule: collection.createRule,
          updateRule: collection.updateRule,
          deleteRule: collection.deleteRule
        }, adminToken);
        console.log(`   - API rules configured!`);

      } catch (err) {
        console.error(`   ❌ Failed to set up collection: ${err.message}`);
        throw err;
      }
    }

    console.log('\n✅ All collections set up successfully!');
    console.log('\n📝 Next steps:');
    console.log('   1. Go to the PocketBase Admin UI at http://127.0.0.1:8090/_/');
    console.log(`   2. Log in with the superuser supplied in POCKETBASE_SUPERUSER_EMAIL (${SETUP_SUPERUSER_EMAIL})`);
    console.log('   3. Change the superadmin password!');
    console.log('   4. Start the POS app and create the initial Admin account on its first-run screen.');

  } catch (err) {
    console.error('\n❌ Setup failed:', err.message);
    process.exit(1);
  }
}

setupPocketBase();
