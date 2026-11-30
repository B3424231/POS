# PocketBase Setup Guide

This file contains all the required collections for the POS & Inventory System.

## How to Set Up:
1. Start PocketBase (default: http://127.0.0.1:8090)
2. Go to the Admin UI (http://127.0.0.1:8090/_/)
3. Create the collections below in order

---

## 1. `app_users` (Auth Collection)
**Type**: Auth Collection
**ID/Prefix**: `_pb_users_auth_`

### Fields:
- `username` (Text, Required, Unique)
- `fullname` (Text, Required)
- `phone` (Text, Optional)
- `role` (Select, Required, Options: `Admin`, `Cashier`)
- `status` (Select, Required, Options: `Active`, `Inactive`)
- `lastLogin` (Date, Optional)

### API Rules:
- List/Search: `@request.auth.role = "Admin"`
- View: `@request.auth.id = id || @request.auth.role = "Admin"`
- Create: `@request.auth.role = "Admin"` (or open for first admin creation)
- Update: `@request.auth.id = id || @request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 2. `products` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `products`

### Fields:
- `name` (Text, Required)
- `description` (Text, Optional, Multiline)
- `category` (Text, Optional)
- `price` (Number, Required, Decimal)
- `stock` (Number, Required, Integer, Min: 0)
- `unit` (Text, Optional, Default: `piece`)
- `code` (Text, Optional)
- `reorderLevel` (Number, Optional, Integer, Default: 10)
- `image` (File, Optional)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth.role = "Admin"`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 3. `categories` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `categories`

### Fields:
- `name` (Text, Required, Unique)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth.role = "Admin"`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 4. `payment_methods` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `payment_methods`

### Fields:
- `name` (Text, Required, Unique)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth.role = "Admin"`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 5. `transactions` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `transactions`

### Fields:
- `total` (Number, Required, Decimal, Min: 0)
- `paymentMethod` (Text, Required)
- `items` (JSON, Optional) - deprecated, use `transaction_items`
- `cashierId` (Text, Optional)
- `cashierName` (Text, Optional)
- `customerName` (Text, Optional)
- `notes` (Text, Optional, Multiline)
- `isRefunded` (Boolean, Optional, Default: `false`)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth != null`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 6. `transaction_items` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `transaction_items`

### Fields:
- `transactionId` (Text, Required)
- `productId` (Text, Required)
- `productName` (Text, Required)
- `qty` (Number, Required, Integer, Min: 1)
- `price` (Number, Required, Decimal)
- `subtotal` (Number, Required, Decimal)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth != null`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 7. `stock_movements` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `stock_movements`

### Fields:
- `productId` (Text, Required)
- `productName` (Text, Required)
- `type` (Select, Required, Options: `Stock In`, `Stock Out`)
- `qty` (Number, Required, Integer)
- `notes` (Text, Optional, Multiline)
- `userId` (Text, Optional)
- `userName` (Text, Optional)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth != null`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 8. `login_history` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `login_history`

### Fields:
- `userId` (Text, Optional)
- `username` (Text, Required)
- `role` (Text, Required)
- `eventType` (Select, Required, Options: `login`, `logout`)
- `timestamp` (Date, Required)

### API Rules:
- List/Search: `@request.auth.role = "Admin"`
- View: `@request.auth.role = "Admin"`
- Create: `@request.auth != null`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## 9. `app_settings` (Base Collection)
**Type**: Base Collection
**ID/Prefix**: `app_settings`

### Fields:
- `key` (Text, Required, Unique)
- `value` (Text, Required, Multiline)

### API Rules:
- List/Search: `@request.auth != null`
- View: `@request.auth != null`
- Create: `@request.auth.role = "Admin"`
- Update: `@request.auth.role = "Admin"`
- Delete: `@request.auth.role = "Admin"`

---

## Initial Admin Account

The app does not install a shared password. When the database has no users, the
login screen offers a one-time setup form for the initial Admin. Once that
account exists, new users can only be created by a signed-in Admin from the
Users page.
