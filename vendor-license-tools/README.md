# Primeah Offline License Tools

These tools belong only to the software vendor. They are not included in the
packaged Electron application.

## One-time key creation

```powershell
node .\vendor-license-tools\generate-keypair.js
```

This creates:

- `.license-authority\private-key.pem` — private; never send or package it.
- `assets\license-public-key.pem` — public; packaged with the POS.

Replacing these keys invalidates every license previously issued. Keep multiple
encrypted backups of the private key.

## Issue a customer license

1. Ask the customer to copy the request code from the activation screen.
2. Create the license:

```powershell
node .\vendor-license-tools\issue-license.js `
  --request "PRH1.CUSTOMER_REQUEST_CODE" `
  --customer "ABC Hardware Supply" `
  --license-id "PRIMEAH-2026-0001"
```

The generated `.license` file is stored under
`.license-authority\issued\`. Send only that license file to the customer.

For a temporary license, add:

```powershell
--expires "2026-08-31"
```

## Computer replacement

A replacement computer has a different request code. Generate a new license
for the new request and record that the old device was replaced. Because this
system is fully offline, it cannot remotely disable the old computer.
