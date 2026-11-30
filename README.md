# Hardware Supply POS & Inventory System

## 📦 Complete Electron + PocketBase Setup

### ✅ Requirements Already Met!
This project already has a full, working integration with PocketBase! Here's what's included:
- ✅ Automatic PocketBase start on app launch
- ✅ Silent background PocketBase execution (no console window)
- ✅ PocketBase runs on http://127.0.0.1:8090
- ✅ Proper process cleanup on app close
- ✅ PocketBase database stored in userData (persists through app updates)
- ✅ electron-builder config with extraResources
- ✅ Migration support

---

## 📁 Recommended Folder Structure
```
my-pos-inventory/
├── pocketbase/               # [REQUIRED] PocketBase executable folder
│   └── pocketbase.exe        # [REQUIRED] PocketBase Windows binary
├── pb_migrations/            # PocketBase database migrations
│   ├── 1781237000_init_pos_schema.js
│   ├── 1781238000_create_transaction_items.js
│   └── 1781239000_create_login_history.js
├── src/
│   ├── main.js               # Electron main process (starts/stops PocketBase)
│   ├── preload.js            # Preload script
│   ├── renderer.js           # Renderer process
│   ├── db.js                 # PocketBase client
│   ├── index.css
│   ├── index.html
│   ├── components/
│   └── screens/
├── scripts/
│   └── build-webpack.js
├── package.json
├── webpack.main.config.js
├── webpack.renderer.config.js
├── webpack.rules.js
├── forge.config.js
├── .gitignore
├── POCKETBASE_SETUP.md
└── README.md
```

---

## 🚀 Quick Start

### 1. Prepare the Project
Make sure you have:
- Node.js (v18+ recommended)
- `pocketbase.exe` in the `pocketbase/` folder (download from https://pocketbase.io/)

### 2. Install Dependencies
```bash
cd "d:\Hardware Supply\my-pos-inventory"
npm install
```

### 3. Start Development
```bash
npm start
```
This will:
- Start Electron in development mode
- Automatically launch PocketBase in the background (silent)
- Open the app window

### 4. Package for Production
```bash
# To create unpacked directory (for testing)
npm run pack

# To create installer EXE
npm run dist
```
The packaged app will be in `dist/`!

---

## 🔍 How to Test if PocketBase is Running
1. Open the app normally
2. Open a browser and go to http://127.0.0.1:8090/_/
3. If you see the PocketBase Admin UI login page, PocketBase is running!
4. Alternatively, open Task Manager (Ctrl+Shift+Esc), go to Details and check for `pocketbase.exe`

---

## 🚩 Common Errors & Fixes

### ❌ Error: Port 8090 is already in use
**Cause**: Another instance of PocketBase or another app is already using port 8090!
**Fix**:
1. Open Task Manager → Details
2. Find and end any `pocketbase.exe` processes
3. If the port is used by another app, modify `POCKETBASE_PORT` in `src/main.js` to another available port (like 8091) and update all references in `src/renderer.js` and `src/db.js`!

---

### ❌ Error: PocketBase executable not found
**Cause**: `pocketbase/pocketbase.exe` is missing!
**Fix**:
1. Download PocketBase for Windows from https://pocketbase.io/
2. Extract the ZIP file
3. Copy `pocketbase.exe` to the `pocketbase/` folder in your project root!

---

### ❌ Error: Data disappears after updating the app!
**Cause**: You accidentally stored the database inside the app installation folder!
**Good News**: This project already stores data in Electron's `userData` path!
- **Location on Windows**: `%APPDATA%/my-pos-inventory/pb_data`
- This location is separate from app installation, so your data persists through updates!

---

### ❌ No transactions/users shown in app
**Cause**: The local database service did not start or its migrations failed.
**Fix**:
1. Close all copies of the app.
2. Restart the desktop app. It starts PocketBase and applies the bundled
   migrations automatically.
3. For a new database, create the initial Admin on the first-run screen.

---

## 📄 Project Configuration (package.json)
```json
{
  "name": "my-pos-inventory",
  "productName": "my-pos-inventory",
  "version": "1.0.0",
  "main": ".webpack/main",
  "scripts": {
    "start": "electron-forge start",
    "build:webpack": "node scripts/build-webpack.js",
    "pack": "npm run build:webpack && electron-builder --win --x64 --dir",
    "dist": "npm run build:webpack && electron-builder --win --x64"
  },
  "build": {
    "appId": "com.hardware-supply.my-pos-inventory",
    "productName": "my-pos-inventory",
    "asar": true,
    "directories": { "output": "dist" },
    "files": [ ".webpack/**/*", "package.json" ],
    "extraResources": [
      {
        "from": "pocketbase",
        "to": "pocketbase",
        "filter": ["pocketbase.exe"]
      },
      { "from": "pb_migrations", "to": "pb_migrations" }
    ],
    "win": {
      "target": [{ "target": "nsis", "arch": ["x64"] }]
    },
    "nsis": {
      "oneClick": false,
      "perMachine": false,
      "allowToChangeInstallationDirectory": true,
      "deleteAppDataOnUninstall": false
    }
  }
}
```

---

## 🏛️ src/main.js (PocketBase Integration)
```javascript
const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (require('electron-squirrel-startup')) app.quit();

const POCKETBASE_HOST = '127.0.0.1';
const POCKETBASE_PORT = '8090';
let mainWindow = null;
let pocketBaseProcess = null;

// Get all PocketBase-related paths
function getPocketBasePaths() {
  const resourcesPath = app.isPackaged ? process.resourcesPath : process.cwd();
  const dataPath = path.join(app.getPath('userData'), 'pb_data');

  return {
    exePath: path.join(resourcesPath, 'pocketbase', 'pocketbase.exe'),
    dataPath,
    migrationsPath: path.join(resourcesPath, 'pb_migrations'),
    legacyDevDataPath: path.join(process.cwd(), 'pb_data'),
  };
}

// Ensure data directory exists; copy from dev folder if needed
function ensurePocketBaseDataDir(dataPath, legacyDevDataPath) {
  if (!app.isPackaged && !fs.existsSync(dataPath) && fs.existsSync(legacyDevDataPath)) {
    fs.cpSync(legacyDevDataPath, dataPath, { recursive: true });
    return;
  }
  fs.mkdirSync(dataPath, { recursive: true });
}

// Start PocketBase in silent mode
function startPocketBase() {
  if (pocketBaseProcess) return;
  const { exePath, dataPath, migrationsPath, legacyDevDataPath } = getPocketBasePaths();
  
  if (!fs.existsSync(exePath)) {
    console.error(`PocketBase not found: ${exePath}`);
    return;
  }
  
  ensurePocketBaseDataDir(dataPath, legacyDevDataPath);
  
  const args = [
    'serve',
    `--http=${POCKETBASE_HOST}:${POCKETBASE_PORT}`,
    `--dir=${dataPath}`,
    `--migrationsDir=${migrationsPath}`,
    '--origins=hardware-pos://app'
  ];
  
  pocketBaseProcess = spawn(exePath, args, {
    cwd: path.dirname(exePath),
    windowsHide: true,
    stdio: 'ignore',
    shell: false,
  });
  
  pocketBaseProcess.on('error', error => {
    console.error('PocketBase start error:', error);
    pocketBaseProcess = null;
  });
  
  pocketBaseProcess.on('exit', (code, signal) => {
    console.log(`PocketBase exited (code: ${code}, signal: ${signal})`);
    pocketBaseProcess = null;
  });
}

// Stop PocketBase gracefully
function stopPocketBase() {
  if (!pocketBaseProcess) return;
  const processToStop = pocketBaseProcess;
  pocketBaseProcess = null;
  if (!processToStop.killed) {
    processToStop.kill();
  }
}

// ... rest of the Electron code ...
```

---

## Account Setup
There are no shared default credentials. The first account created in a new
database becomes the Admin. After setup, only a signed-in Admin can add staff
accounts from the Users page. The internal PocketBase service credential is
generated privately by Electron on every launch.

### Legacy Admin recovery

When upgrading an installation that still uses a legacy shared Admin password,
set `POS_LEGACY_ADMIN_PASSWORD` or `POS_PUBLIC_DEFAULT_ADMIN_PASSWORD` in the
launch environment for the corresponding account. The application checks the
supplied password locally before disabling the old credential and starting
Admin recovery. New installations use first-run Admin setup.

The optional `npm run test:all-pages` audit creates temporary users and exercises
writes. Run it with a disposable PocketBase database and provide that database's
superuser credentials through `POCKETBASE_SUPERUSER_EMAIL` and
`POCKETBASE_SUPERUSER_PASSWORD`.
