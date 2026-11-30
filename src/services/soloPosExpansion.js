/**
 * Solo POS Integration Expansion Module
 * Implements 7 Partial/Expand Features and 7 Ready-to-Integrate Modules:
 * - Direct Cart Price Override & Reason Tracking
 * - Error Correct Button & POS Search Shortcut
 * - Mandatory Transaction Void Reason & Reversal Stock Movement
 * - Philippine Senior Citizen & PWD Statutory Discount (12% VAT backout + 20% Discount)
 * - Employee Discount Preset (10%)
 * - Line-Item Discounts (% or Peso amount)
 * - Warehouse/Storage Location Tags on Products & Filtering
 * - Customer Profiles & Directory
 * - Customer Loyalty Points Engine (Accrual @ 1 pt per ₱200 & Checkout Redemption)
 * - Cash Drawer Float (Pay In / Pay Out Petty Cash & Drops)
 * - Cash Close-Out (Shift Management & X/Z-Reading Reconciler with Variance Over/Short)
 * - Printable Thermal Z-Report Slip via Electron Print Preview
 * - RMA (Customer Restock/Scrap Returns & Supplier RTV Debit Memo)
 * - Physical Stock Count Audit Worksheet with Variance Analysis & Live Stock Reconciliation
 */

let ctx = null;

export function initSoloPosExpansion(context) {
  ctx = context;
  setupCustomerDirectoryEvents();
  setupShiftManagementEvents();
  setupPosExpansionEvents();
  setupInventoryAuditAndRmaEvents();
  setupVoidReasonEvents();
}

export function getActiveShift() {
  return ctx?.getActiveShift?.() || null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. CUSTOMER DIRECTORY & LOYALTY POINTS ENGINE
// ─────────────────────────────────────────────────────────────────────────────

let customersCurrentPage = 1;
const CUSTOMERS_PAGE_SIZE = 20;

let shiftsCurrentPage = 1;
const SHIFTS_PAGE_SIZE = 20;

export function renderCustomersTable(filterQuery = '') {
  const tbody = document.getElementById('cust-table-body') || document.getElementById('customers-table-body');
  if (!tbody || !ctx) return;

  const customers = (ctx.getCustomerRecords() || []).filter(customer => !customer.deletedAt);
  const searchInput = document.getElementById('cust-search-input') || document.getElementById('customers-search');
  const query = (filterQuery || (searchInput ? searchInput.value : '')).toLowerCase().trim();

  const filtered = customers.filter(c => {
    if (!query) return true;
    return (
      (c.name || '').toLowerCase().includes(query) ||
      (c.phone || '').toLowerCase().includes(query) ||
      (c.address || '').toLowerCase().includes(query)
    );
  });

  // Calculate stats
  let totalCustomers = customers.length;
  let activePoints = 0;
  let totalAR = 0;
  let totalSpend = 0;

  customers.forEach(c => {
    activePoints += Number(c.loyaltyPoints || 0);
    totalAR += Number(c.currentBalance || 0);
    totalSpend += Number(c.totalSpent || 0);
  });

  const totalCustEl = document.getElementById('cust-total-count') || document.getElementById('cust-stat-total');
  const activePtsEl = document.getElementById('cust-points-total') || document.getElementById('cust-stat-points');
  const totalArEl = document.getElementById('cust-ar-total') || document.getElementById('cust-stat-ar');
  const totalSpendEl = document.getElementById('cust-spend-total') || document.getElementById('cust-stat-spend');

  if (totalCustEl) totalCustEl.textContent = totalCustomers;
  if (activePtsEl) activePtsEl.textContent = `${activePoints.toLocaleString()} pts`;
  if (totalArEl) totalArEl.textContent = ctx.formatCurrency(totalAR);
  if (totalSpendEl) totalSpendEl.textContent = ctx.formatCurrency(totalSpend);

  const info = document.getElementById('cust-entries-info') || document.getElementById('cust-pagination-info') || document.getElementById('customers-entries-info');
  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:36px; color:#94a3b8;">No customer profiles match your search.</td></tr>`;
    if (info) info.textContent = 'Showing 0 to 0 of 0 entries';
    renderCustomerPagination(0, 1);
    return;
  }

  const totalPages = Math.ceil(filtered.length / CUSTOMERS_PAGE_SIZE) || 1;
  if (customersCurrentPage > totalPages) customersCurrentPage = totalPages;
  if (customersCurrentPage < 1) customersCurrentPage = 1;

  const startIdx = (customersCurrentPage - 1) * CUSTOMERS_PAGE_SIZE;
  const paginated = filtered.slice(startIdx, startIdx + CUSTOMERS_PAGE_SIZE);
  const endIdx = startIdx + paginated.length;

  if (info) {
    info.textContent = `Showing ${startIdx + 1} to ${endIdx} of ${filtered.length} entries`;
  }

  paginated.forEach((cust, index) => {
    const row = document.createElement('tr');
    const arBalance = Number(cust.currentBalance || 0);
    const loyaltyPts = Number(cust.loyaltyPoints || 0);
    const creditLimit = Number(cust.creditLimit || 0);

    row.innerHTML = `
      <td>${startIdx + index + 1}</td>
      <td style="font-weight: 700; color: #0f172a;">${ctx.escapeHtml(cust.name || 'Unnamed Customer')}</td>
      <td>${ctx.escapeHtml(cust.phone || '-')}</td>
      <td>${ctx.escapeHtml(cust.address || '-')}</td>
      <td style="text-align: center;">
        <span class="loyalty-badge" style="background:#f0fdf4; color:#166534; padding:2px 8px; border-radius:12px; font-weight:600; font-size:12px;">
          ★ ${loyaltyPts.toLocaleString()} pts
        </span>
      </td>
      <td style="text-align: right; color: #64748b;">
        ${creditLimit > 0 ? ctx.formatCurrency(creditLimit) : '-'}
      </td>
      <td style="text-align: right;">
        <span class="${arBalance > 0 ? 'ar-badge-positive' : 'ar-badge-zero'}">
          ${ctx.formatCurrency(arBalance)}
        </span>
      </td>
      <td style="text-align: right; font-weight: 600;">${ctx.formatCurrency(cust.totalSpent || 0)}</td>
      <td style="text-align: center;">
        <button class="btn btn--secondary cust-edit-btn" data-id="${ctx.escapeHtml(cust.id)}" style="padding: 4px 8px; font-size: 11px; margin-right: 4px;">Edit</button>
        <button class="btn btn--secondary cust-delete-btn" data-id="${ctx.escapeHtml(cust.id)}" style="padding: 4px 8px; font-size: 11px; color: #dc2626;">Delete</button>
      </td>
    `;
    tbody.appendChild(row);
  });

  renderCustomerPagination(filtered.length, totalPages);

  tbody.querySelectorAll('.cust-edit-btn').forEach(btn => {
    btn.addEventListener('click', () => openCustomerModal(btn.dataset.id));
  });

  tbody.querySelectorAll('.cust-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      deleteCustomerRecord(btn.dataset.id).catch(error => ctx.showNotice('Customer was not deleted: ' + error.message, 'error'));
    });
  });
}

function renderCustomerPagination(totalItems, totalPages) {
  const container = document.getElementById('cust-pagination');
  if (!container) return;
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (customersCurrentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (customersCurrentPage > 1) {
      customersCurrentPage--;
      renderCustomersTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === customersCurrentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      customersCurrentPage = i;
      renderCustomersTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (customersCurrentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (customersCurrentPage < totalPages) {
      customersCurrentPage++;
      renderCustomersTable();
    }
  });
  container.appendChild(next);
}

export function openCustomerModal(customerId = null) {
  const modal = document.getElementById('customer-modal');
  const form = document.getElementById('customer-form');
  const title = document.getElementById('customer-modal-title');
  if (!modal || !form) return;

  form.reset();
  const editIdInput = document.getElementById('customer-edit-id');
  const nameInput = document.getElementById('customer-modal-name');
  const phoneInput = document.getElementById('customer-modal-phone');
  const addrInput = document.getElementById('customer-modal-address');
  const limitInput = document.getElementById('customer-modal-credit-limit');
  const pointsInput = document.getElementById('customer-modal-points');
  const notesInput = document.getElementById('customer-modal-notes');

  if (customerId) {
    const customers = (ctx.getCustomerRecords() || []).filter(customer => !customer.deletedAt);
    const customer = customers.find(c => c.id === customerId);
    if (!customer) return;

    if (title) title.textContent = 'Edit Customer Profile';
    if (editIdInput) editIdInput.value = customer.id;
    if (nameInput) nameInput.value = customer.name || '';
    if (phoneInput) phoneInput.value = customer.phone || '';
    if (addrInput) addrInput.value = customer.address || '';
    if (limitInput) limitInput.value = customer.creditLimit || '';
    if (pointsInput) pointsInput.value = customer.loyaltyPoints || 0;
    if (notesInput) notesInput.value = customer.notes || '';
  } else {
    if (title) title.textContent = 'Add New Customer';
    if (editIdInput) editIdInput.value = '';
    if (pointsInput) pointsInput.value = '0';
  }

  modal.classList.remove('hidden');
}

export function closeCustomerModal() {
  const modal = document.getElementById('customer-modal');
  if (modal) modal.classList.add('hidden');
}

export async function saveCustomerRecord(customerData) {
  if (!ctx) return;
  const cleanName = String(customerData.name || '').trim();
  if (!cleanName) {
    ctx.showNotice('Customer name is required.', 'error');
    return false;
  }
  const cleanPhone = String(customerData.phone || '').trim();
  if (cleanPhone && !/^[0-9+() -]{7,15}$/.test(cleanPhone)) {
    ctx.showNotice('Please enter a valid phone number (7 to 15 digits).', 'error');
    return false;
  }

  return ctx.runSerializedInventoryWorkflow(async () => {
    const customers = [...(ctx.getCustomerRecords() || [])];
    const editId = String(customerData.id || '');
    const duplicate = customers.find(customer =>
      String(customer.id) !== editId
      && [customer.name, ...(customer.previousNames || []), ...(customer.aliases || [])].some(name =>
        String(name || '').trim().toLowerCase() === cleanName.toLowerCase())
    );
    if (duplicate) {
      ctx.showNotice(duplicate.deletedAt
        ? 'This name belongs to a deleted customer profile. Use a unique name to preserve its transaction history.'
        : 'A customer with this name already exists. Use a unique name or edit the existing profile.', 'error');
      return false;
    }

    const creditLimit = Math.max(0, Number(customerData.creditLimit) || 0);
    const loyaltyPoints = Math.max(0, parseInt(customerData.loyaltyPoints, 10) || 0);
    const requests = [];
    const renamedTransactions = [];
    if (editId) {
      const index = customers.findIndex(customer => String(customer.id) === editId && !customer.deletedAt);
      if (index < 0) {
        ctx.showNotice('This customer profile is no longer available. Refresh the directory and try again.', 'error');
        return false;
      }
      const previous = customers[index];
      const renamed = String(previous.name || '').trim() !== cleanName;
      const aliases = [...new Set([...(previous.aliases || []), ...(previous.previousNames || []), ...(renamed ? [previous.name] : [])].filter(Boolean))];
      customers[index] = {
        ...previous,
        ...customerData,
        id: previous.id,
        name: cleanName,
        phone: cleanPhone,
        creditLimit,
        loyaltyPoints,
        aliases,
        updatedAt: new Date().toISOString(),
      };
      if (renamed) {
        const ownedNames = new Set([previous.name, ...aliases].map(name => String(name || '').trim().toLowerCase()));
        for (const transaction of ctx.getTransactions?.() || []) {
          if (!ownedNames.has(String(transaction.customer || '').trim().toLowerCase())) continue;
          // Aliases also preserve ownership for imported legacy invoices without a database ID.
          if (transaction._pbId) {
            requests.push({ method: 'PATCH', url: '/api/collections/transactions/records/' + transaction._pbId, body: { customer: cleanName } });
          }
          renamedTransactions.push(transaction);
        }
      }
    } else {
      customers.unshift({
        id: 'CUST-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        name: cleanName,
        phone: cleanPhone,
        address: customerData.address || '',
        creditLimit,
        currentBalance: 0,
        loyaltyPoints,
        totalSpent: 0,
        notes: customerData.notes || '',
        createdAt: new Date().toISOString(),
      });
    }

    await ctx.commitBusinessWorkflow({ requests, datasets: [[ctx.BUSINESS_DATASET_KEYS.CUSTOMERS, customers]] });
    ctx.setCustomerRecords(customers);
    renamedTransactions.forEach(transaction => { transaction.customer = cleanName; });
    renderCustomersTable();
    populatePosCustomerDatalist();
    ctx.refreshAccountingViews?.();
    const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
    if (custInput) {
      custInput.value = cleanName;
      handlePosCustomerChange(cleanName);
    }
    closeCustomerModal();
    ctx.showNotice(editId ? 'Customer profile updated.' : 'Customer added successfully.', 'success');
    return true;
  });
}

export async function deleteCustomerRecord(customerId) {
  if (!ctx) return;
  const target = (ctx.getCustomerRecords() || []).find(customer => customer.id === customerId && !customer.deletedAt);
  if (!target) return false;
  if (Number(target.currentBalance || 0) > 0) {
    ctx.showNotice('Cannot delete a customer with an outstanding AR balance of ' + ctx.formatCurrency(target.currentBalance) + '.', 'error');
    return false;
  }
  if (!confirm('Are you sure you want to delete customer "' + target.name + '"?')) return false;

  return ctx.runSerializedInventoryWorkflow(async () => {
    const customers = ctx.getCustomerRecords() || [];
    const latest = customers.find(customer => customer.id === customerId && !customer.deletedAt);
    if (!latest) return false;
    if (Number(latest.currentBalance || 0) > 0) {
      ctx.showNotice('Cannot delete a customer with an outstanding AR balance.', 'error');
      return false;
    }
    // Keep the identity and credit settings so transaction hydration cannot recreate the profile.
    const nextCustomers = customers.map(customer => customer.id === customerId
      ? { ...customer, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      : customer);
    await ctx.commitBusinessWorkflow({ datasets: [[ctx.BUSINESS_DATASET_KEYS.CUSTOMERS, nextCustomers]] });
    ctx.setCustomerRecords(nextCustomers);
    const customerInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
    if (customerInput && [latest.name, latest.phone, ...(latest.aliases || []), ...(latest.previousNames || [])]
      .some(name => name && String(name).trim().toLowerCase() === String(customerInput.value || '').trim().toLowerCase())) {
      customerInput.value = '';
      handlePosCustomerChange('');
    }
    if (ctx.getPosMatchedCustomer?.()?.id === customerId) {
      ctx.setPosMatchedCustomer(null);
      ctx.setPosRedeemedLoyalty(0);
      ctx.updateTotals();
    }
    ctx.showNotice('Customer "' + latest.name + '" deleted.', 'info');
    renderCustomersTable();
    populatePosCustomerDatalist();
    return true;
  });
}

let posCustomerDropdownEventsAttached = false;
let posCustomerHighlightIndex = -1;

export function selectPosCustomer(customerName) {
  const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
  const clean = customerName && customerName.toLowerCase() !== 'walk-in customer' ? customerName : '';
  if (custInput) {
    custInput.value = clean;
  }
  handlePosCustomerChange(clean);
  closePosCustomerDropdown();
}

export function openPosCustomerDropdown(showAll = false) {
  const dropdown = document.getElementById('pos-customer-dropdown-menu');
  const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
  if (!dropdown) return;
  posCustomerHighlightIndex = -1;
  // When showAll is true (toggle click, focus, click), show all customers unfiltered
  const filterQuery = showAll ? '' : (custInput ? custInput.value : '');
  renderPosCustomerDropdown(filterQuery);

  // Reset any previous inline styles before measuring
  dropdown.style.top = '';
  dropdown.style.left = '';
  dropdown.style.maxHeight = '';
  dropdown.classList.remove('hidden');

  positionPosCustomerDropdown(dropdown, custInput);

  const selectedItem = dropdown.querySelector('.pos-customer-dropdown-item--selected');
  if (selectedItem) {
    selectedItem.scrollIntoView({ block: 'nearest' });
  }
}

function positionPosCustomerDropdown(dropdown, custInput) {
  const anchor = custInput ? custInput.closest('.customer-input-wrap') || custInput : null;
  if (!anchor) return;

  const rect = anchor.getBoundingClientRect();
  const gap = 4;
  const viewportH = window.innerHeight;
  const spaceAbove = rect.top - gap;
  const spaceBelow = viewportH - rect.bottom - gap;
  const dropdownWidth = Math.max(rect.width, 300);

  dropdown.style.width = dropdownWidth + 'px';
  // Align right edge of dropdown with right edge of anchor, but keep within viewport
  const desiredLeft = rect.right - dropdownWidth;
  dropdown.style.left = Math.max(4, desiredLeft) + 'px';

  const listEl = dropdown.querySelector('.pos-customer-dropdown-list');
  const headerEl = dropdown.querySelector('.pos-customer-dropdown-header');
  const headerH = headerEl ? headerEl.offsetHeight : 28;
  const defaultListMaxH = 215;

  if (spaceAbove >= spaceBelow) {
    // Open upward
    const maxAvailable = Math.min(defaultListMaxH + headerH, spaceAbove);
    if (listEl) {
      listEl.style.maxHeight = Math.max(80, maxAvailable - headerH) + 'px';
    }
    const finalHeight = dropdown.offsetHeight || dropdown.scrollHeight;
    dropdown.style.top = (rect.top - finalHeight - gap) + 'px';
  } else {
    // Open downward
    const maxAvailable = Math.min(defaultListMaxH + headerH, spaceBelow);
    if (listEl) {
      listEl.style.maxHeight = Math.max(80, maxAvailable - headerH) + 'px';
    }
    dropdown.style.top = (rect.bottom + gap) + 'px';
  }
}

export function closePosCustomerDropdown() {
  const dropdown = document.getElementById('pos-customer-dropdown-menu');
  if (dropdown) {
    dropdown.classList.add('hidden');
  }
  posCustomerHighlightIndex = -1;
}

export function togglePosCustomerDropdown() {
  const dropdown = document.getElementById('pos-customer-dropdown-menu');
  if (!dropdown) return;
  if (dropdown.classList.contains('hidden')) {
    openPosCustomerDropdown(true);
  } else {
    closePosCustomerDropdown();
  }
}

export function renderPosCustomerDropdown(filterQuery = '') {
  const dropdown = document.getElementById('pos-customer-dropdown-menu');
  const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
  if (!dropdown || !ctx) return;

  const rawCustomers = (ctx.getCustomerRecords() || []).filter(customer => !customer.deletedAt);
  const query = (filterQuery || '').trim().toLowerCase();
  const currentVal = (custInput ? custInput.value : '').trim().toLowerCase();

  const filtered = rawCustomers.filter(c => {
    if (!query) return true;
    const name = String(c.name || '').toLowerCase();
    const phone = String(c.phone || '').toLowerCase();
    return name.includes(query) || phone.includes(query);
  });

  const isWalkinMatch = !query || 'walk-in customer'.includes(query) || 'walk-in'.includes(query);
  const isWalkinActive = !currentVal || currentVal === 'walk-in customer' || currentVal === 'walk-in';

  let html = `
    <div class="pos-customer-dropdown-header">
      <span>Customers</span>
      <span>${rawCustomers.length} registered</span>
    </div>
    <div class="pos-customer-dropdown-list">
  `;

  if (isWalkinMatch) {
    html += `
      <div class="pos-customer-dropdown-item ${isWalkinActive ? 'pos-customer-dropdown-item--selected' : ''}" data-action="select-walkin" tabindex="0">
        <div class="pos-customer-item-title-row">
          <span class="pos-customer-item-name">🚶 Walk-in Customer</span>
          ${isWalkinActive ? '<span style="color:#0284c7; font-weight:700; font-size:10px; background:#e0f2fe; padding:1px 6px; border-radius:4px;">ACTIVE</span>' : ''}
        </div>
        <div class="pos-customer-item-sub">
          <span>Standard retail cash customer</span>
        </div>
      </div>
    `;
  }

  if (filtered.length > 0) {
    filtered.forEach(c => {
      const isSelected = currentVal === String(c.name || '').toLowerCase();
      const points = Number(c.loyaltyPoints || 0);
      const arBalance = Number(c.currentBalance || 0);
      const phone = c.phone ? c.phone.trim() : '';

      html += `
        <div class="pos-customer-dropdown-item ${isSelected ? 'pos-customer-dropdown-item--selected' : ''}" data-action="select-customer" data-customer-name="${ctx.escapeHtml(c.name)}" tabindex="0">
          <div class="pos-customer-item-title-row">
            <span class="pos-customer-item-name">${ctx.escapeHtml(c.name)}</span>
            ${points > 0 ? `<span class="pos-customer-badge-loyalty">⭐ ${points.toLocaleString()} pts</span>` : ''}
          </div>
          <div class="pos-customer-item-sub">
            ${phone ? `<span>📞 ${ctx.escapeHtml(phone)}</span>` : ''}
            ${arBalance > 0 ? `<span class="pos-customer-badge-ar">AR: ${ctx.formatCurrency(arBalance)}</span>` : ''}
            ${Number(c.creditLimit || 0) > 0 ? `<span>Limit: ${ctx.formatCurrency(c.creditLimit)}</span>` : ''}
          </div>
        </div>
      `;
    });
  }

  if (!isWalkinMatch && filtered.length === 0) {
    html += `
      <div class="pos-customer-dropdown-empty">
        <div>No registered customer matching "<strong>${ctx.escapeHtml(query)}</strong>"</div>
        <button type="button" class="pos-customer-dropdown-empty-add-btn" id="pos-customer-empty-add-btn">
          + Register as New Customer
        </button>
      </div>
    `;
  }

  html += `</div>`;
  dropdown.innerHTML = html;

  dropdown.querySelectorAll('[data-action="select-walkin"]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectPosCustomer('');
    });
  });

  dropdown.querySelectorAll('[data-action="select-customer"]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = el.getAttribute('data-customer-name');
      selectPosCustomer(name);
    });
  });

  const emptyAddBtn = document.getElementById('pos-customer-empty-add-btn');
  if (emptyAddBtn) {
    emptyAddBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closePosCustomerDropdown();
      openCustomerModal(null);
      const nameInput = document.getElementById('customer-modal-name');
      if (nameInput) nameInput.value = query;
    });
  }
}

export function setupPosCustomerDropdownEvents() {
  const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
  const toggleBtn = document.getElementById('pos-customer-dropdown-toggle');
  const dropdown = document.getElementById('pos-customer-dropdown-menu');
  if (!custInput || !dropdown) return;

  if (!posCustomerDropdownEventsAttached) {
    posCustomerDropdownEventsAttached = true;

    custInput.addEventListener('focus', () => {
      openPosCustomerDropdown(true);
      custInput.select();
    });

    custInput.addEventListener('click', () => {
      openPosCustomerDropdown(true);
      custInput.select();
    });

    custInput.addEventListener('input', () => {
      const dropdown = document.getElementById('pos-customer-dropdown-menu');
      renderPosCustomerDropdown(custInput.value);
      if (dropdown && dropdown.classList.contains('hidden')) {
        dropdown.classList.remove('hidden');
      }
      // Reposition after content changes
      if (dropdown && !dropdown.classList.contains('hidden')) {
        dropdown.style.top = '';
        dropdown.style.maxHeight = '';
        positionPosCustomerDropdown(dropdown, custInput);
      }
    });

    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePosCustomerDropdown();
        if (!dropdown.classList.contains('hidden')) {
          custInput.focus();
        }
      });
    }

    custInput.addEventListener('keydown', (e) => {
      if (dropdown.classList.contains('hidden')) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          openPosCustomerDropdown();
        }
        return;
      }

      const items = dropdown.querySelectorAll('.pos-customer-dropdown-item');
      if (!items || items.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        posCustomerHighlightIndex = (posCustomerHighlightIndex + 1) % items.length;
        updateCustomerHighlight(items);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        posCustomerHighlightIndex = (posCustomerHighlightIndex - 1 + items.length) % items.length;
        updateCustomerHighlight(items);
      } else if (e.key === 'Enter') {
        if (posCustomerHighlightIndex >= 0 && posCustomerHighlightIndex < items.length) {
          e.preventDefault();
          items[posCustomerHighlightIndex].click();
        }
      } else if (e.key === 'Escape') {
        closePosCustomerDropdown();
      }
    });

    document.addEventListener('click', (e) => {
      const wrap = document.querySelector('.customer-input-wrap');
      if (wrap && !wrap.contains(e.target)) {
        closePosCustomerDropdown();
      }
    });
  }
}

function updateCustomerHighlight(items) {
  items.forEach((item, idx) => {
    if (idx === posCustomerHighlightIndex) {
      item.classList.add('pos-customer-item--highlighted');
      item.scrollIntoView({ block: 'nearest' });
    } else {
      item.classList.remove('pos-customer-item--highlighted');
    }
  });
}

export function populatePosCustomerDatalist() {
  const datalist = document.getElementById('pos-customer-datalist');
  if (!ctx) return;

  setupPosCustomerDropdownEvents();

  const customers = (ctx.getCustomerRecords() || []).filter(customer => !customer.deletedAt);
  if (datalist) {
    datalist.innerHTML = '';
    const walkinOpt = document.createElement('option');
    walkinOpt.value = 'Walk-in Customer';
    walkinOpt.textContent = 'Walk-in Customer (Default)';
    datalist.appendChild(walkinOpt);

    customers.forEach(c => {
      const option = document.createElement('option');
      option.value = c.name;
      option.textContent = `${c.name}${c.phone ? ' (' + c.phone + ')' : ''}`;
      option.label = `${c.phone ? c.phone + ' • ' : ''}★ ${c.loyaltyPoints || 0} pts`;
      datalist.appendChild(option);
    });
  }

  const dropdown = document.getElementById('pos-customer-dropdown-menu');
  if (dropdown && !dropdown.classList.contains('hidden')) {
    const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
    renderPosCustomerDropdown(custInput ? custInput.value : '');
  }
}

export function handlePosCustomerChange(customerNameOrPhone) {
  if (!ctx) return;
  const val = (customerNameOrPhone || '').trim().toLowerCase();
  const loyaltyWrap = document.getElementById('cart-customer-loyalty-wrap');
  const pointsVal = document.getElementById('cart-loyalty-pts') || document.getElementById('cart-customer-points-val');
  const pointsPhp = document.getElementById('cart-loyalty-val') || document.getElementById('cart-customer-points-php');
  const redeemBtn = document.getElementById('cart-redeem-points-btn');

  if (!val) {
    ctx.setPosMatchedCustomer(null);
    ctx.setPosRedeemedLoyalty(0);
    if (loyaltyWrap) {
      loyaltyWrap.classList.add('hidden');
      loyaltyWrap.style.display = 'none';
    }
    ctx.updateTotals();
    return;
  }

  const customers = (ctx.getCustomerRecords() || []).filter(customer => !customer.deletedAt);
  const matched = customers.find(c =>
    (c.name || '').toLowerCase() === val ||
    (c.phone || '').toLowerCase() === val
  );

  if (matched) {
    ctx.setPosMatchedCustomer(matched);
    if (loyaltyWrap) {
      loyaltyWrap.classList.remove('hidden');
      loyaltyWrap.style.display = 'flex';
    }
    const pts = Number(matched.loyaltyPoints || 0);
    if (pointsVal) pointsVal.textContent = pts.toLocaleString();
    if (pointsPhp) pointsPhp.textContent = pts.toFixed(2);
    if (redeemBtn) redeemBtn.disabled = pts <= 0;
  } else {
    ctx.setPosMatchedCustomer(null);
    ctx.setPosRedeemedLoyalty(0);
    if (loyaltyWrap) {
      loyaltyWrap.classList.add('hidden');
      loyaltyWrap.style.display = 'none';
    }
  }
  ctx.updateTotals();
}

function setupCustomerDirectoryEvents() {
  const addBtn = document.getElementById('cust-add-btn') || document.getElementById('customers-add-btn');
  const refreshBtn = document.getElementById('cust-refresh-btn') || document.getElementById('customers-refresh-btn');
  const closeBtn = document.getElementById('customer-modal-close');
  const cancelBtn = document.getElementById('customer-modal-cancel');
  const searchInput = document.getElementById('cust-search-input') || document.getElementById('customers-search');
  const form = document.getElementById('customer-form');

  if (addBtn) addBtn.addEventListener('click', () => openCustomerModal());
  if (refreshBtn) refreshBtn.addEventListener('click', () => renderCustomersTable());
  if (closeBtn) closeBtn.addEventListener('click', closeCustomerModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeCustomerModal);
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      customersCurrentPage = 1;
      renderCustomersTable(e.target.value);
    });
  }

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const submission = {
        id: document.getElementById('customer-edit-id')?.value || '',
        name: document.getElementById('customer-modal-name')?.value.trim() || '',
        phone: document.getElementById('customer-modal-phone')?.value.trim() || '',
        address: document.getElementById('customer-modal-address')?.value.trim() || '',
        creditLimit: parseFloat(document.getElementById('customer-modal-credit-limit')?.value) || 0,
        loyaltyPoints: parseInt(document.getElementById('customer-modal-points')?.value, 10) || 0,
        notes: document.getElementById('customer-modal-notes')?.value.trim() || ''
      };
      if (!submission.name) {
        ctx.showNotice('Customer name is required.', 'error');
        return;
      }
      saveCustomerRecord(submission).catch(error => ctx.showNotice('Customer was not saved: ' + error.message, 'error'));
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. CASH DRAWER FLOAT & CASHIER SHIFT MANAGEMENT (X/Z-READING)
// ─────────────────────────────────────────────────────────────────────────────

export function updatePosShiftIndicator() {
  const indicator = document.getElementById('pos-shift-indicator');
  if (!indicator || !ctx) return;

  const activeShift = ctx.getActiveShift();
  if (activeShift && activeShift.status === 'Open') {
    indicator.innerHTML = `
      <button id="pos-close-shift-trigger-btn" type="button" style="display: inline-flex; align-items: center; gap: 6px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; border-radius: 9999px; padding: 2px 10px; font-size: 11.5px; font-weight: 700; cursor: pointer;" title="Click to Close Shift and Print Z-Reading">
        🟢 Shift Active • Float: ${ctx.formatCurrency(activeShift.startingFloat)}
        <span style="background: #047857; color: white; border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 600;">Close Shift</span>
      </button>
    `;
    const d = new Date(activeShift.openedAt);
    const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const timeStr = !isNaN(d.getTime()) ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }) : '';
    indicator.title = `Shift ID: ${activeShift.id}\nOpened: ${dateStr ? dateStr + ', ' : ''}${timeStr}\nExpected: ${ctx.formatCurrency(activeShift.expectedCash)}`;
    const closeBtn = document.getElementById('pos-close-shift-trigger-btn');
    if (closeBtn) closeBtn.addEventListener('click', openShiftCloseModal);
  } else {
    indicator.innerHTML = `
      <button id="pos-start-shift-trigger-btn" type="button" style="background: #eff6ff; color: #1d4ed8; border: 1px dashed #93c5fd; border-radius: 9999px; padding: 2px 8px; font-size: 11.5px; font-weight: 700; cursor: pointer;">
        ⚪ No Shift Open (Click to Start)
      </button>
    `;
    const startBtn = document.getElementById('pos-start-shift-trigger-btn');
    if (startBtn) startBtn.addEventListener('click', openShiftModal);
  }
}

export function formatShiftDateTime(dateTimeVal) {
  if (!dateTimeVal) return '-';
  const d = new Date(dateTimeVal);
  if (isNaN(d.getTime())) return String(dateTimeVal);
  const dateStr = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeStr = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return `<div style="white-space:nowrap; font-weight:600; color:#1e293b;">${dateStr}</div><div style="font-size:11px; color:#64748b; white-space:nowrap;">${timeStr}</div>`;
}

export function updateActiveShiftBanner() {
  if (!ctx) return;
  const activeShift = ctx.getActiveShift();
  const cashierEl = document.getElementById('shift-active-cashier') || document.getElementById('shift-banner-cashier');
  const floatEl = document.getElementById('shift-active-starting') || document.getElementById('shift-banner-float');
  const salesEl = document.getElementById('shift-active-sales') || document.getElementById('shift-banner-sales');
  const payinEl = document.getElementById('shift-active-payin') || document.getElementById('shift-banner-payin');
  const payoutEl = document.getElementById('shift-active-payout') || document.getElementById('shift-banner-payout');
  const expectedEl = document.getElementById('shift-active-expected') || document.getElementById('shift-banner-expected');
  const noncashEl = document.getElementById('shift-active-noncash') || document.getElementById('shift-banner-noncash');
  const statusBadge = document.getElementById('shift-active-badge') || document.getElementById('shift-banner-status-badge');
  const statusDot = document.getElementById('shift-status-dot');
  const statusTime = document.getElementById('shift-active-time');
  const zReadingBtn = document.getElementById('shift-btn-close-z') || document.getElementById('shift-z-reading-btn');
  const payInBtn = document.getElementById('shift-btn-payin') || document.getElementById('shift-payin-btn');
  const payOutBtn = document.getElementById('shift-btn-payout') || document.getElementById('shift-payout-btn');
  const xReadingBtn = document.getElementById('shift-btn-x-reading');

  if (!activeShift || activeShift.status !== 'Open') {
    if (cashierEl) cashierEl.textContent = 'None Active';
    if (floatEl) floatEl.textContent = '₱0.00';
    if (salesEl) salesEl.textContent = '₱0.00';
    if (payinEl) payinEl.textContent = '₱0.00';
    if (payoutEl) payoutEl.textContent = '₱0.00';
    if (expectedEl) expectedEl.textContent = '₱0.00';
    if (noncashEl) noncashEl.textContent = '₱0.00';
    if (statusBadge) {
      statusBadge.className = 'inv-status inv-status--neutral';
      statusBadge.textContent = 'Closed / None';
    }
    if (statusDot) statusDot.style.backgroundColor = '#94a3b8';
    if (statusTime) statusTime.textContent = 'Opened: Not Started';
    if (zReadingBtn) zReadingBtn.disabled = true;
    if (payInBtn) payInBtn.disabled = true;
    if (payOutBtn) payOutBtn.disabled = true;
    if (xReadingBtn) xReadingBtn.disabled = true;
    return;
  }

  // Active shift exists
  if (cashierEl) cashierEl.textContent = activeShift.cashierName || 'Cashier';
  if (floatEl) floatEl.textContent = ctx.formatCurrency(activeShift.startingFloat);
  if (salesEl) salesEl.textContent = ctx.formatCurrency(activeShift.cashSalesTotal);
  if (payinEl) payinEl.textContent = ctx.formatCurrency(activeShift.payInTotal);
  if (payoutEl) payoutEl.textContent = ctx.formatCurrency(activeShift.payOutTotal);
  if (expectedEl) expectedEl.textContent = ctx.formatCurrency(activeShift.expectedCash);
  if (noncashEl) noncashEl.textContent = ctx.formatCurrency(activeShift.nonCashSalesTotal);
  if (statusBadge) {
    statusBadge.className = 'inv-status inv-status--in-stock';
    statusBadge.textContent = '🟢 Shift Open';
  }
  if (statusDot) statusDot.style.backgroundColor = '#10b981';
  if (statusTime) {
    const d = new Date(activeShift.openedAt);
    const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const timeStr = !isNaN(d.getTime()) ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }) : '';
    statusTime.textContent = `Opened: ${dateStr ? dateStr + ', ' : ''}${timeStr}`;
  }
  if (zReadingBtn) zReadingBtn.disabled = false;
  if (payInBtn) payInBtn.disabled = false;
  if (payOutBtn) payOutBtn.disabled = false;
  if (xReadingBtn) xReadingBtn.disabled = false;
}

export function isCurrentUserAdmin() {
  const authUser = ctx?.db?.getAuthUser?.();
  return String(authUser?.role || '').toLowerCase().trim() === 'admin';
}

function toDatetimeLocalValue(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function fromDatetimeLocalValue(val) {
  if (!val) return '';
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

let currentEditingShift = null;

function recalculateShiftEditPreview() {
  const floatVal = Number(document.getElementById('shift-edit-starting-float')?.value || 0);
  const salesVal = Number(document.getElementById('shift-edit-cash-sales')?.value || 0);
  const countedVal = Number(document.getElementById('shift-edit-counted-cash')?.value || 0);
  const statusVal = document.getElementById('shift-edit-status')?.value || 'Closed';

  const payIn = Number(currentEditingShift?.payInTotal) || 0;
  const payOut = Number(currentEditingShift?.payOutTotal) || 0;
  const expected = ctx ? ctx.roundMoney(floatVal + salesVal + payIn - payOut) : (floatVal + salesVal + payIn - payOut);
  const variance = statusVal === 'Closed' ? (ctx ? ctx.roundMoney(countedVal - expected) : (countedVal - expected)) : 0;

  const expEl = document.getElementById('shift-edit-expected-preview');
  const varEl = document.getElementById('shift-edit-variance-preview');
  if (expEl && ctx) expEl.textContent = ctx.formatCurrency(expected);
  if (varEl && ctx) {
    if (statusVal !== 'Closed') {
      varEl.textContent = '(In Progress)';
      varEl.style.color = '#64748b';
    } else if (variance > 0) {
      varEl.textContent = `+${ctx.formatCurrency(variance)} (Over)`;
      varEl.style.color = '#2563eb';
    } else if (variance < 0) {
      varEl.textContent = `${ctx.formatCurrency(variance)} (Short)`;
      varEl.style.color = '#dc2626';
    } else {
      varEl.textContent = `${ctx.formatCurrency(0)} (Exact)`;
      varEl.style.color = '#059669';
    }
  }
}

export function openEditShiftModal(shiftId) {
  if (!isCurrentUserAdmin()) {
    ctx?.showNotice?.('Access denied: Only an Admin can edit shift records.', 'error');
    return;
  }
  const shifts = ctx.getCashShiftRecords() || [];
  const shift = shifts.find(s => String(s.id) === String(shiftId));
  if (!shift) {
    ctx?.showNotice?.('Shift record not found.', 'error');
    return;
  }

  currentEditingShift = shift;

  const modal = document.getElementById('shift-edit-modal');
  if (!modal) return;

  const idInput = document.getElementById('shift-edit-id');
  const idDisplay = document.getElementById('shift-edit-id-display');
  const cashierInput = document.getElementById('shift-edit-cashier');
  const openedInput = document.getElementById('shift-edit-opened-at');
  const closedInput = document.getElementById('shift-edit-closed-at');
  const floatInput = document.getElementById('shift-edit-starting-float');
  const salesInput = document.getElementById('shift-edit-cash-sales');
  const statusSelect = document.getElementById('shift-edit-status');
  const countedInput = document.getElementById('shift-edit-counted-cash');
  const notesInput = document.getElementById('shift-edit-notes');
  const statusBadge = document.getElementById('shift-edit-current-status-badge');

  if (idInput) idInput.value = shift.id;
  if (idDisplay) idDisplay.textContent = shift.id;
  if (cashierInput) cashierInput.value = shift.cashierName || '';
  if (openedInput) openedInput.value = toDatetimeLocalValue(shift.openedAt);
  if (closedInput) closedInput.value = toDatetimeLocalValue(shift.closedAt);
  if (floatInput) floatInput.value = Number(shift.startingFloat || 0).toFixed(2);
  if (salesInput) salesInput.value = Number(shift.cashSalesTotal || 0).toFixed(2);
  if (statusSelect) statusSelect.value = shift.status || 'Closed';
  if (countedInput) countedInput.value = shift.status === 'Closed' ? Number(shift.countedCash || 0).toFixed(2) : '';
  if (notesInput) notesInput.value = shift.notes || shift.closeNotes || '';
  if (statusBadge) {
    statusBadge.className = `shift-status-badge ${shift.status === 'Open' ? 'shift-status-badge--open' : 'shift-status-badge--closed'}`;
    statusBadge.textContent = shift.status || 'Closed';
  }

  recalculateShiftEditPreview();
  modal.classList.remove('hidden');
}

export function closeEditShiftModal() {
  const modal = document.getElementById('shift-edit-modal');
  if (modal) modal.classList.add('hidden');
  currentEditingShift = null;
}

export async function saveEditedShiftRecord() {
  if (!isCurrentUserAdmin()) {
    ctx?.showNotice?.('Access denied: Only an Admin can edit shift records.', 'error');
    return;
  }
  const shiftId = document.getElementById('shift-edit-id')?.value;
  let shifts = ctx.getCashShiftRecords() || [];
  const shiftIndex = shifts.findIndex(s => String(s.id) === String(shiftId));
  if (shiftIndex === -1) {
    ctx?.showNotice?.('Shift record not found.', 'error');
    return;
  }

  const targetShift = { ...shifts[shiftIndex] };
  const cashierName = String(document.getElementById('shift-edit-cashier')?.value || '').trim();
  const openedAtVal = document.getElementById('shift-edit-opened-at')?.value;
  const closedAtVal = document.getElementById('shift-edit-closed-at')?.value;
  const floatVal = Number(document.getElementById('shift-edit-starting-float')?.value || 0);
  const salesVal = Number(document.getElementById('shift-edit-cash-sales')?.value || 0);
  const countedVal = Number(document.getElementById('shift-edit-counted-cash')?.value || 0);
  const statusVal = document.getElementById('shift-edit-status')?.value || 'Closed';
  const notesVal = String(document.getElementById('shift-edit-notes')?.value || '').trim();

  // If setting to Open, ensure no other shift is currently active
  const activeShift = ctx.getActiveShift();
  if (statusVal === 'Open' && activeShift && String(activeShift.id) !== String(shiftId)) {
    ctx?.showNotice?.(`Cannot activate shift: Shift ${activeShift.id} is already open! Close it first.`, 'error');
    return;
  }

  const openedAtIso = fromDatetimeLocalValue(openedAtVal) || targetShift.openedAt;
  const closedAtIso = statusVal === 'Closed'
    ? (fromDatetimeLocalValue(closedAtVal) || targetShift.closedAt || new Date().toISOString())
    : '';

  const payIn = Number(targetShift.payInTotal) || 0;
  const payOut = Number(targetShift.payOutTotal) || 0;
  const expectedCash = ctx.roundMoney(floatVal + salesVal + payIn - payOut);
  const variance = statusVal === 'Closed' ? ctx.roundMoney(countedVal - expectedCash) : 0;

  targetShift.cashierName = cashierName || targetShift.cashierName;
  targetShift.openedAt = openedAtIso;
  targetShift.closedAt = closedAtIso;
  targetShift.startingFloat = floatVal;
  targetShift.cashSalesTotal = salesVal;
  targetShift.expectedCash = expectedCash;
  targetShift.countedCash = statusVal === 'Closed' ? countedVal : 0;
  targetShift.variance = variance;
  targetShift.status = statusVal;
  if (notesVal) {
    if (statusVal === 'Closed') {
      targetShift.closeNotes = notesVal;
    } else {
      targetShift.notes = notesVal;
    }
  }

  shifts[shiftIndex] = targetShift;
  ctx.setCashShiftRecords(shifts);

  if (statusVal === 'Open') {
    ctx.setActiveShift(targetShift);
  } else if (activeShift && String(activeShift.id) === String(shiftId) && statusVal === 'Closed') {
    ctx.setActiveShift(null);
  }

  await ctx.saveBusinessDatasetsAtomically([
    [ctx.BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts]
  ]);

  closeEditShiftModal();
  updatePosShiftIndicator();
  updateActiveShiftBanner();
  renderShiftsTable();
  ctx?.showNotice?.(`Shift ${targetShift.id} updated successfully.`, 'success');
}

export async function deleteShiftRecord(shiftId) {
  if (!isCurrentUserAdmin()) {
    ctx?.showNotice?.('Access denied: Only an Admin can delete shift records.', 'error');
    return;
  }
  const shifts = ctx.getCashShiftRecords() || [];
  const target = shifts.find(s => String(s.id) === String(shiftId));
  if (!target) {
    ctx?.showNotice?.('Shift record not found.', 'error');
    return;
  }

  const cashier = target.cashierName || 'Cashier';
  const opened = formatShiftDateTime(target.openedAt);
  const status = target.status || 'Closed';
  const confirmed = confirm(`Are you sure you want to permanently delete Shift "${target.id}"?\n\nCashier: ${cashier}\nOpened At: ${opened}\nStatus: ${status}\n\nThis will remove the record from the shift history log.`);
  if (!confirmed) return;

  const updatedShifts = shifts.filter(s => String(s.id) !== String(shiftId));
  ctx.setCashShiftRecords(updatedShifts);

  const activeShift = ctx.getActiveShift();
  if (activeShift && String(activeShift.id) === String(shiftId)) {
    ctx.setActiveShift(null);
  }

  await ctx.saveBusinessDatasetsAtomically([
    [ctx.BUSINESS_DATASET_KEYS.CASH_SHIFTS, updatedShifts]
  ]);

  updatePosShiftIndicator();
  updateActiveShiftBanner();
  renderShiftsTable();
  ctx?.showNotice?.(`Shift "${target.id}" deleted successfully.`, 'success');
}

export function renderShiftsTable() {
  const tbody = document.getElementById('shift-history-table-body') || document.getElementById('shifts-table-body');
  if (!tbody || !ctx) return;

  const shifts = ctx.getCashShiftRecords() || [];
  tbody.innerHTML = '';

  const entriesInfo = document.getElementById('shift-entries-info');

  if (shifts.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12" style="text-align:center; padding:36px; color:#94a3b8;">No shift log records found.</td></tr>`;
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderShiftPagination(0, 1);
    return;
  }

  const totalPages = Math.ceil(shifts.length / SHIFTS_PAGE_SIZE) || 1;
  if (shiftsCurrentPage > totalPages) shiftsCurrentPage = totalPages;
  if (shiftsCurrentPage < 1) shiftsCurrentPage = 1;

  const startIdx = (shiftsCurrentPage - 1) * SHIFTS_PAGE_SIZE;
  const paginatedShifts = shifts.slice(startIdx, startIdx + SHIFTS_PAGE_SIZE);
  const endIdx = startIdx + paginatedShifts.length;

  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIdx + 1} to ${endIdx} of ${shifts.length} entries`;
  }

  const isAdmin = isCurrentUserAdmin();

  paginatedShifts.forEach((shift, index) => {
    const row = document.createElement('tr');
    const variance = Number(shift.variance || 0);
    const isClosed = shift.status === 'Closed';

    let varianceHtml = '<span class="shift-variance-badge shift-variance-exact">₱0.00</span>';
    if (isClosed) {
      if (variance > 0) {
        varianceHtml = `<span style="color:#2563eb; font-weight:700;">+${ctx.formatCurrency(variance)} (Over)</span>`;
      } else if (variance < 0) {
        varianceHtml = `<span style="color:#dc2626; font-weight:700;">${ctx.formatCurrency(variance)} (Short)</span>`;
      }
    } else {
      varianceHtml = '<span style="color:#94a3b8; font-size:11px;">(In Progress)</span>';
    }

    const adminButtons = isAdmin ? `
      <button class="btn btn--secondary shift-edit-btn" data-id="${ctx.escapeHtml(shift.id)}" style="padding: 3px 8px; font-size: 11px; color: #2563eb; border-color: #bfdbfe; display: inline-flex; align-items: center; gap: 3px;" title="Edit Shift (Admin Only)">
        <svg viewBox="0 0 24 24" style="width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2;"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
        Edit
      </button>
      <button class="btn btn--secondary shift-delete-btn" data-id="${ctx.escapeHtml(shift.id)}" style="padding: 3px 8px; font-size: 11px; color: #dc2626; border-color: #fecaca; display: inline-flex; align-items: center; gap: 3px;" title="Delete Shift (Admin Only)">
        <svg viewBox="0 0 24 24" style="width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2;"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4h6v2"></path></svg>
        Delete
      </button>
    ` : '';

    row.innerHTML = `
      <td>${startIdx + index + 1}</td>
      <td style="font-weight: 700; white-space: nowrap;">${ctx.escapeHtml(shift.id)}</td>
      <td>${ctx.escapeHtml(shift.cashierName || 'Cashier')}</td>
      <td>${formatShiftDateTime(shift.openedAt)}</td>
      <td>${shift.closedAt ? formatShiftDateTime(shift.closedAt) : '<span style="color:#16a34a; font-weight:700;">Active</span>'}</td>
      <td style="text-align: right;">${ctx.formatCurrency(shift.startingFloat)}</td>
      <td style="text-align: right;">${ctx.formatCurrency(shift.cashSalesTotal)}</td>
      <td style="text-align: right; font-weight: 700;">${ctx.formatCurrency(shift.expectedCash)}</td>
      <td style="text-align: right;">${isClosed ? ctx.formatCurrency(shift.countedCash) : '-'}</td>
      <td style="text-align: center;">${varianceHtml}</td>
      <td style="text-align: center;">
        <span class="inv-status ${isClosed ? 'inv-status--neutral' : 'inv-status--in-stock'}">
          ${shift.status}
        </span>
      </td>
      <td style="text-align: center; white-space: nowrap;">
        <div style="display: inline-flex; align-items: center; gap: 4px; justify-content: center;">
          <button class="btn btn--secondary shift-view-slip-btn" data-id="${ctx.escapeHtml(shift.id)}" style="padding: 3px 8px; font-size: 11px;" title="View Report Slip">
            View Slip
          </button>
          ${adminButtons}
        </div>
      </td>
    `;
    tbody.appendChild(row);
  });

  renderShiftPagination(shifts.length, totalPages);

  tbody.querySelectorAll('.shift-view-slip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const shiftId = btn.dataset.id;
      const target = shifts.find(s => s.id === shiftId);
      if (target) previewZReadingSlip(target);
    });
  });

  tbody.querySelectorAll('.shift-edit-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!isCurrentUserAdmin()) {
        ctx?.showNotice?.('Access denied: Only an Admin can edit shift records.', 'error');
        return;
      }
      openEditShiftModal(btn.dataset.id);
    });
  });

  tbody.querySelectorAll('.shift-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!isCurrentUserAdmin()) {
        ctx?.showNotice?.('Access denied: Only an Admin can delete shift records.', 'error');
        return;
      }
      deleteShiftRecord(btn.dataset.id);
    });
  });

  renderDrawerEventsTable();
}

function renderShiftPagination(totalItems, totalPages) {
  const container = document.getElementById('shift-pagination');
  if (!container) return;
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (shiftsCurrentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (shiftsCurrentPage > 1) {
      shiftsCurrentPage--;
      renderShiftsTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === shiftsCurrentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      shiftsCurrentPage = i;
      renderShiftsTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (shiftsCurrentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (shiftsCurrentPage < totalPages) {
      shiftsCurrentPage++;
      renderShiftsTable();
    }
  });
  container.appendChild(next);
}

// ─────────────────────────────────────────────────────────────────────────────
// CASH DRAWER FLOAT HISTORY LOG (PAY IN / PAY OUT TABLE)
// ─────────────────────────────────────────────────────────────────────────────

let drawerFloatCurrentPage = 1;
const DRAWER_FLOAT_PAGE_SIZE = 15;
let drawerFloatSearchTerm = '';
let drawerFloatTypeFilter = 'ALL';

export function renderDrawerEventsTable() {
  const tbody = document.getElementById('drawer-float-history-table-body');
  if (!tbody || !ctx) return;

  const allEvents = ctx.getCashDrawerEvents() || [];
  const entriesInfo = document.getElementById('drawer-float-entries-info');
  const countBadge = document.getElementById('drawer-float-count-badge');

  const filtered = allEvents.filter(event => {
    if (drawerFloatTypeFilter !== 'ALL' && event.type !== drawerFloatTypeFilter) {
      return false;
    }
    if (drawerFloatSearchTerm) {
      const q = drawerFloatSearchTerm;
      const idMatch = String(event.id || '').toLowerCase().includes(q);
      const shiftMatch = String(event.shiftId || '').toLowerCase().includes(q);
      const reasonMatch = String(event.reason || '').toLowerCase().includes(q);
      const authMatch = String(event.authorizedBy || '').toLowerCase().includes(q);
      const notesMatch = String(event.notes || '').toLowerCase().includes(q);
      const typeMatch = String(event.type || '').toLowerCase().includes(q);
      const amountMatch = String(event.amount || '').includes(q);
      if (!idMatch && !shiftMatch && !reasonMatch && !authMatch && !notesMatch && !typeMatch && !amountMatch) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

  if (countBadge) {
    countBadge.textContent = `${filtered.length} ${filtered.length === 1 ? 'Entry' : 'Entries'}`;
  }

  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:36px; color:#94a3b8;">No cash drawer float records found. Click "+ Record Float" to add an entry.</td></tr>`;
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderDrawerFloatPagination(0, 1);
    return;
  }

  const totalPages = Math.ceil(filtered.length / DRAWER_FLOAT_PAGE_SIZE) || 1;
  if (drawerFloatCurrentPage > totalPages) drawerFloatCurrentPage = totalPages;
  if (drawerFloatCurrentPage < 1) drawerFloatCurrentPage = 1;

  const startIdx = (drawerFloatCurrentPage - 1) * DRAWER_FLOAT_PAGE_SIZE;
  const paginated = filtered.slice(startIdx, startIdx + DRAWER_FLOAT_PAGE_SIZE);
  const endIdx = startIdx + paginated.length;

  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIdx + 1} to ${endIdx} of ${filtered.length} entries`;
  }

  const isAdmin = isCurrentUserAdmin();

  paginated.forEach((event, index) => {
    const row = document.createElement('tr');
    const isPayIn = event.type === 'Pay In';
    const typeBadge = isPayIn
      ? `<span class="drawer-float-type-badge drawer-float-type-badge--payin"><svg viewBox="0 0 24 24" style="width:11px;height:11px;stroke:currentColor;fill:none;stroke-width:3;"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> Pay In</span>`
      : `<span class="drawer-float-type-badge drawer-float-type-badge--payout"><svg viewBox="0 0 24 24" style="width:11px;height:11px;stroke:currentColor;fill:none;stroke-width:3;"><line x1="5" y1="12" x2="19" y2="12"/></svg> Pay Out</span>`;

    const amountHtml = isPayIn
      ? `<span style="color:#16a34a; font-weight:700; display:block; text-align:right;">+${ctx.formatCurrency(event.amount)}</span>`
      : `<span style="color:#ea580c; font-weight:700; display:block; text-align:right;">-${ctx.formatCurrency(event.amount)}</span>`;

    const shiftBadge = event.shiftId
      ? `<span class="inv-status inv-status--neutral" style="font-size:11px; font-weight:600; padding:2px 6px;">${ctx.escapeHtml(event.shiftId)}</span>`
      : `<span style="color:#94a3b8; font-size:11px; font-style:italic;">General</span>`;

    const adminButtons = isAdmin ? `
      <button class="btn btn--secondary drawer-float-delete-btn" data-id="${ctx.escapeHtml(event.id)}" style="padding: 3px 8px; font-size: 11px; color: #dc2626; border-color: #fecaca; display: inline-flex; align-items: center; gap: 3px;" title="Delete Float Record (Admin Only)">
        <svg viewBox="0 0 24 24" style="width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2;"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4h6v2"></path></svg>
        Delete
      </button>
    ` : '';

    row.innerHTML = `
      <td>${startIdx + index + 1}</td>
      <td style="font-weight: 700; font-family: monospace; white-space: nowrap; color: #1e293b;">${ctx.escapeHtml(event.id)}</td>
      <td>${formatShiftDateTime(event.timestamp)}</td>
      <td style="white-space: nowrap;">${shiftBadge}</td>
      <td style="text-align: center; white-space: nowrap;">${typeBadge}</td>
      <td style="text-align: right;">${amountHtml}</td>
      <td style="font-weight: 600; color: #1e293b;">${ctx.escapeHtml(event.reason || '-')}</td>
      <td>
        <span style="color: #475569; display: inline-flex; align-items: center; gap: 4px;">
          <svg viewBox="0 0 24 24" style="width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          ${ctx.escapeHtml(event.authorizedBy || 'System')}
        </span>
      </td>
      <td style="color: #64748b; font-size: 12px;">${ctx.escapeHtml(event.notes || '-')}</td>
      <td style="text-align: center; white-space: nowrap;">
        <div style="display: inline-flex; align-items: center; gap: 4px; justify-content: center;">
          <button class="btn btn--secondary drawer-float-view-slip-btn" data-id="${ctx.escapeHtml(event.id)}" style="padding: 3px 8px; font-size: 11px;" title="View Voucher Slip">
            View Slip
          </button>
          ${adminButtons}
        </div>
      </td>
    `;
    tbody.appendChild(row);
  });

  renderDrawerFloatPagination(filtered.length, totalPages);

  tbody.querySelectorAll('.drawer-float-view-slip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const eventId = btn.dataset.id;
      const target = allEvents.find(e => String(e.id) === String(eventId));
      if (target) previewDrawerFloatSlip(target);
    });
  });

  tbody.querySelectorAll('.drawer-float-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      deleteDrawerFloatEvent(btn.dataset.id);
    });
  });
}

function renderDrawerFloatPagination(totalItems, totalPages) {
  const container = document.getElementById('drawer-float-pagination');
  if (!container) return;
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (drawerFloatCurrentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (drawerFloatCurrentPage > 1) {
      drawerFloatCurrentPage--;
      renderDrawerEventsTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === drawerFloatCurrentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      drawerFloatCurrentPage = i;
      renderDrawerEventsTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (drawerFloatCurrentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (drawerFloatCurrentPage < totalPages) {
      drawerFloatCurrentPage++;
      renderDrawerEventsTable();
    }
  });
  container.appendChild(next);
}

export async function deleteDrawerFloatEvent(eventId) {
  if (!isCurrentUserAdmin()) {
    ctx?.showNotice?.('Access denied: Only an Admin can delete cash drawer float records.', 'error');
    return;
  }
  const events = ctx?.getCashDrawerEvents() || [];
  const target = events.find(e => String(e.id) === String(eventId));
  if (!target) {
    ctx?.showNotice?.('Drawer float record not found.', 'error');
    return;
  }

  const confirmed = confirm(`Are you sure you want to delete drawer float record "${target.id}"?\n\nType: ${target.type}\nAmount: ${ctx.formatCurrency(target.amount)}\nReason: ${target.reason || 'None'}\n\nThis will remove the event from the drawer float history.`);
  if (!confirmed) return;

  const updatedEvents = events.filter(e => String(e.id) !== String(eventId));
  ctx.setCashDrawerEvents(updatedEvents);

  const activeShift = ctx.getActiveShift();
  const shifts = ctx.getCashShiftRecords() || [];
  let shiftToUpdate = null;

  if (activeShift && activeShift.status === 'Open' && String(activeShift.id) === String(target.shiftId)) {
    shiftToUpdate = activeShift;
  } else if (target.shiftId) {
    shiftToUpdate = shifts.find(s => String(s.id) === String(target.shiftId));
  }

  const datasetsToSave = [
    [ctx.BUSINESS_DATASET_KEYS.DRAWER_EVENTS, updatedEvents]
  ];

  if (shiftToUpdate) {
    const numAmt = Number(target.amount) || 0;
    if (target.type === 'Pay In') {
      shiftToUpdate.payInTotal = ctx.roundMoney(Math.max(0, Number(shiftToUpdate.payInTotal || 0) - numAmt));
    } else {
      shiftToUpdate.payOutTotal = ctx.roundMoney(Math.max(0, Number(shiftToUpdate.payOutTotal || 0) - numAmt));
    }
    shiftToUpdate.expectedCash = ctx.roundMoney(
      Number(shiftToUpdate.startingFloat || 0) +
      Number(shiftToUpdate.cashSalesTotal || 0) +
      Number(shiftToUpdate.payInTotal || 0) -
      Number(shiftToUpdate.payOutTotal || 0)
    );
    if (shiftToUpdate.status === 'Closed') {
      shiftToUpdate.variance = ctx.roundMoney(Number(shiftToUpdate.countedCash || 0) - Number(shiftToUpdate.expectedCash || 0));
    }
    const sIndex = shifts.findIndex(s => String(s.id) === String(shiftToUpdate.id));
    if (sIndex !== -1) shifts[sIndex] = { ...shiftToUpdate };
    ctx.setCashShiftRecords(shifts);
    if (activeShift && String(activeShift.id) === String(shiftToUpdate.id)) {
      ctx.setActiveShift(shiftToUpdate);
    }
    datasetsToSave.push([ctx.BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts]);
  }

  await ctx.saveBusinessDatasetsAtomically(datasetsToSave);

  ctx?.showNotice?.(`Drawer float record "${target.id}" deleted successfully.`, 'success');
  renderDrawerEventsTable();
  renderShiftsTable();
  updateActiveShiftBanner();
  updatePosShiftIndicator();
}

export function openShiftModal() {
  const activeShift = ctx?.getActiveShift();
  if (activeShift && activeShift.status === 'Open') {
    ctx?.showNotice(`Shift ${activeShift.id} is already open for cashier "${activeShift.cashierName || 'Cashier'}". Please close and reconcile it with a Z-Reading before opening a new shift.`, 'warning');
    return;
  }

  const modal = document.getElementById('shift-open-modal');
  const user = ctx?.getCurrentUser?.();
  const currentCashierName = user?.fullname || user?.username || 'Cashier';
  const nameEl = document.getElementById('shift-open-cashier-name');
  if (nameEl) nameEl.textContent = currentCashierName;

  const cashierInput = document.getElementById('shift-open-cashier-input');
  if (cashierInput) {
    cashierInput.value = currentCashierName;
  }

  const datalist = document.getElementById('shift-open-cashier-list');
  if (datalist) {
    const users = ctx?.getUsers?.() || [];
    const uniqueNames = new Set();
    let optionsHtml = '';
    users.forEach(u => {
      const name = u.fullname || u.username;
      if (name && !uniqueNames.has(name)) {
        uniqueNames.add(name);
        optionsHtml += `<option value="${name}">${u.role ? `(${u.role})` : ''}</option>`;
      }
    });
    if (currentCashierName && !uniqueNames.has(currentCashierName)) {
      optionsHtml += `<option value="${currentCashierName}"></option>`;
    }
    datalist.innerHTML = optionsHtml;
  }

  const floatInput = document.getElementById('shift-open-float-input');
  if (floatInput) {
    if (!floatInput.value) floatInput.value = '1000.00';
  }

  const notesInput = document.getElementById('shift-open-notes');
  if (notesInput) notesInput.value = '';

  if (modal) modal.classList.remove('hidden');

  if (floatInput) {
    setTimeout(() => {
      floatInput.focus();
      floatInput.select();
    }, 50);
  }
}

export function closeShiftModal() {
  const modal = document.getElementById('shift-open-modal');
  if (modal) modal.classList.add('hidden');
}

export async function startCashierShift(startingFloat, notes = '', cashierName = '') {
  if (!ctx) return;
  try {
    return await ctx.runSerializedInventoryWorkflow(async () => {
    const currentActive = ctx.getActiveShift();
    if (currentActive && currentActive.status === 'Open') {
      ctx.showNotice(`Shift ${currentActive.id} is already active! Close and reconcile it with a Z-Reading before opening a new shift.`, 'error');
      return;
    }
    const user = ctx.getCurrentUser?.();
    const floatAmount = Number(startingFloat) || 0;
    if (floatAmount < 0) {
      ctx.showNotice('Starting float amount cannot be negative.', 'error');
      return;
    }

    const trimmedCashierName = (cashierName && cashierName.trim()) || user?.fullname || user?.username || 'Cashier';
    const allUsers = ctx.getUsers?.() || [];
    const matchedUser = allUsers.find(u =>
      (u.fullname && u.fullname.toLowerCase() === trimmedCashierName.toLowerCase()) ||
      (u.username && u.username.toLowerCase() === trimmedCashierName.toLowerCase())
    );
    const finalCashierId = matchedUser ? String(matchedUser.id) : String(user?.id || '');

    const newShift = {
      id: `Z-${new Date().getFullYear()}${String(Date.now()).slice(-6)}`,
      cashierId: finalCashierId,
      cashierName: trimmedCashierName,
      openedAt: new Date().toISOString(),
      closedAt: '',
      startingFloat: floatAmount,
      payInTotal: 0,
      payOutTotal: 0,
      cashSalesTotal: 0,
      nonCashSalesTotal: 0,
      expectedCash: floatAmount,
      countedCash: 0,
      variance: 0,
      status: 'Open',
      notes: notes || '',
    };

    const shifts = [newShift, ...(ctx.getCashShiftRecords() || [])];
    await ctx.saveBusinessDatasetsAtomically([
      [ctx.BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts]
    ]);
    ctx.setCashShiftRecords(shifts);
    ctx.setActiveShift(newShift);

    ctx.showNotice(`Shift ${newShift.id} opened for ${trimmedCashierName} with ₱${floatAmount.toFixed(2)} starting float.`, 'success');
    closeShiftModal();
    updatePosShiftIndicator();
    updateActiveShiftBanner();
    renderShiftsTable();
    });
  } catch (err) {
    console.error('[soloPos] Failed to start shift:', err);
    ctx?.showNotice?.(`Unable to start shift: ${err?.message || err}`, 'error');
  }
}

export function openDrawerFloatModal(defaultType = 'Pay In') {
  const modal = document.getElementById('cash-drawer-float-modal');
  const form = document.getElementById('cash-drawer-float-form');
  const typeSelect = document.getElementById('drawer-float-type');
  const authInput = document.getElementById('drawer-float-auth');
  const user = ctx?.getCurrentUser?.();
  const isAdmin = isCurrentUserAdmin();

  if (!modal || !form) return;
  form.reset();
  if (typeSelect) typeSelect.value = defaultType;
  if (authInput) {
    authInput.value = isAdmin ? (user?.fullname || user?.username || 'Admin') : '';
    authInput.placeholder = isAdmin ? 'Authorized By' : 'Requires Admin Authorization';
  }
  modal.classList.remove('hidden');
}

export function closeDrawerFloatModal() {
  const modal = document.getElementById('cash-drawer-float-modal');
  if (modal) modal.classList.add('hidden');
}

export function planDrawerFloatEvent(type, amount, reason, authorizedBy, notes, metadata = {}) {
  if (!ctx) throw new Error('The cash drawer is unavailable.');
  const activeShift = ctx.getActiveShift();
  const numAmount = ctx.roundMoney(Number(amount));
  if (!Number.isFinite(numAmount) || numAmount <= 0) throw new Error('Please enter an amount greater than zero.');
  if (!['Pay In', 'Pay Out'].includes(type)) throw new Error('Select a valid drawer movement type.');
  if (!activeShift || activeShift.status !== 'Open') throw new Error('Open a cashier shift before recording a cash drawer movement.');
  const user = ctx.db?.getAuthUser?.();
  if (type === 'Pay Out') {
    if (!isCurrentUserAdmin()) throw new Error('An Admin must sign in to authorize a cash drawer payout.');
    if (!String(reason || '').trim()) throw new Error('Please provide a reason for the cash drawer payout.');
    if (numAmount > Number(activeShift.expectedCash || 0)) {
      throw new Error('The cash drawer does not contain enough cash for this payout.');
    }
    authorizedBy = user?.fullname || user?.username || 'Admin';
  }
  const event = {
    id: 'FLT-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    shiftId: activeShift.id, type, amount: numAmount, reason: reason || '',
    authorizedBy: authorizedBy || user?.fullname || user?.username || '',
    timestamp: new Date().toISOString(), notes: notes || '',
    ...(metadata.transactionId ? { transactionId: String(metadata.transactionId) } : {}),
    ...(metadata.invoiceNo ? { invoiceNo: String(metadata.invoiceNo) } : {}),
    ...(metadata.source ? { source: String(metadata.source) } : {}),
    ...(metadata.paymentEventKey ? { paymentEventKey: String(metadata.paymentEventKey) } : {}),
    ...(metadata.expenseId ? { expenseId: String(metadata.expenseId) } : {}),
  };
  const events = [event, ...(ctx.getCashDrawerEvents() || [])];
  const nextActiveShift = { ...activeShift };
  const field = type === 'Pay In' ? 'payInTotal' : 'payOutTotal';
  nextActiveShift[field] = ctx.roundMoney(Number(nextActiveShift[field] || 0) + numAmount);
  nextActiveShift.expectedCash = ctx.roundMoney(Number(nextActiveShift.startingFloat || 0) + Number(nextActiveShift.cashSalesTotal || 0) + Number(nextActiveShift.payInTotal || 0) - Number(nextActiveShift.payOutTotal || 0));
  const shifts = (ctx.getCashShiftRecords() || []).map(shift => shift.id === nextActiveShift.id ? nextActiveShift : shift);
  return { event, events, shifts, nextActiveShift, datasets: [
    [ctx.BUSINESS_DATASET_KEYS.DRAWER_EVENTS, events], [ctx.BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts],
  ] };
}

export function applyDrawerFloatPlan(plan) {
  ctx.setCashDrawerEvents(plan.events);
  ctx.setCashShiftRecords(plan.shifts);
  ctx.setActiveShift(plan.nextActiveShift);
  updateActiveShiftBanner(); updatePosShiftIndicator(); renderShiftsTable();
}

export async function recordDrawerFloatEvent(type, amount, reason, authorizedBy, notes, metadata = {}) {
  const commit = async () => {
  const plan = planDrawerFloatEvent(type, amount, reason, authorizedBy, notes, metadata);
  await ctx.saveBusinessDatasetsAtomically(plan.datasets);
  applyDrawerFloatPlan(plan);
  ctx.showNotice('Recorded ' + type + ' of ' + ctx.formatCurrency(plan.event.amount) + '.', 'success');
  closeDrawerFloatModal();
  return plan.event;
  };
  return metadata.withinInventoryWorkflow ? commit() : ctx.runSerializedInventoryWorkflow(commit);
}

export function openShiftCloseModal() {
  const activeShift = ctx?.getActiveShift();
  if (!activeShift || activeShift.status !== 'Open') {
    ctx?.showNotice('No active shift is currently open to reconcile.', 'error');
    return;
  }

  const modal = document.getElementById('shift-close-modal');
  const form = document.getElementById('shift-close-form');
  if (!modal || !form) return;
  form.reset();

  const floatEl = document.getElementById('shift-close-float');
  const salesEl = document.getElementById('shift-close-cash-sales');
  const payinEl = document.getElementById('shift-close-payins');
  const payoutEl = document.getElementById('shift-close-payouts');
  const expectedEl = document.getElementById('shift-close-expected');
  const noncashEl = document.getElementById('shift-close-noncash');
  const countedInput = document.getElementById('shift-close-counted');
  const varianceBadge = document.getElementById('shift-close-variance-badge');

  if (floatEl) floatEl.textContent = ctx.formatCurrency(activeShift.startingFloat);
  if (salesEl) salesEl.textContent = ctx.formatCurrency(activeShift.cashSalesTotal);
  if (payinEl) payinEl.textContent = ctx.formatCurrency(activeShift.payInTotal);
  if (payoutEl) payoutEl.textContent = ctx.formatCurrency(activeShift.payOutTotal);
  if (expectedEl) expectedEl.textContent = ctx.formatCurrency(activeShift.expectedCash);
  if (noncashEl) noncashEl.textContent = ctx.formatCurrency(activeShift.nonCashSalesTotal);

  const calculateVariance = () => {
    const counted = parseFloat(countedInput?.value) || 0;
    const expected = Number(activeShift.expectedCash || 0);
    const variance = ctx.roundMoney(counted - expected);

    if (varianceBadge) {
      if (variance === 0) {
        varianceBadge.textContent = 'Exact Match (₱0.00)';
        varianceBadge.style.color = '#16a34a';
      } else if (variance > 0) {
        varianceBadge.textContent = `+${ctx.formatCurrency(variance)} (Cash Over)`;
        varianceBadge.style.color = '#2563eb';
      } else {
        varianceBadge.textContent = `${ctx.formatCurrency(variance)} (Cash Short)`;
        varianceBadge.style.color = '#dc2626';
      }
    }
  };

  if (countedInput) {
    countedInput.oninput = calculateVariance;
  }
  calculateVariance();

  modal.classList.remove('hidden');
}

export function closeShiftCloseModal() {
  const modal = document.getElementById('shift-close-modal');
  if (modal) modal.classList.add('hidden');
}

export async function closeCashierShift(countedCash, notes) {
  if (!ctx) return;
  return ctx.runSerializedInventoryWorkflow(async () => {
  const activeShift = ctx.getActiveShift();
  if (!activeShift || activeShift.status !== 'Open') throw new Error('No active shift is open.');
  const counted = Number(countedCash);
  if (!Number.isFinite(counted) || counted < 0) throw new Error('Counted cash must be a non-negative amount.');
  const variance = ctx.roundMoney(counted - Number(activeShift.expectedCash || 0));
  const closedShift = { ...activeShift, closedAt: new Date().toISOString(), countedCash: counted, variance, status: 'Closed', ...(notes ? { closeNotes: notes } : {}) };
  const shifts = (ctx.getCashShiftRecords() || []).map(shift => shift.id === closedShift.id ? closedShift : shift);
  await ctx.saveBusinessDatasetsAtomically([[ctx.BUSINESS_DATASET_KEYS.CASH_SHIFTS, shifts]]);
  ctx.setCashShiftRecords(shifts); ctx.setActiveShift(null);
  ctx.showNotice('Shift ' + closedShift.id + ' closed successfully with ' + (variance >= 0 ? '+' : '') + '₱' + variance.toFixed(2) + ' variance.', 'success');
  closeShiftCloseModal(); updatePosShiftIndicator(); updateActiveShiftBanner(); renderShiftsTable(); previewZReadingSlip(closedShift);
  });
}

export function generateZReportSlipHtml(shift) {
  const totalShiftSales = (Number(shift.cashSalesTotal) || 0) + (Number(shift.nonCashSalesTotal) || 0);
  const variance = Number(shift.variance || 0);
  const openedStr = new Date(shift.openedAt).toLocaleString();
  const closedStr = shift.closedAt ? new Date(shift.closedAt).toLocaleString() : 'In Progress';

  return `
    <div style="font-family: 'Courier New', Courier, monospace; font-size: 12px; color: #000; line-height: 1.35; width: 100%; max-width: 320px; margin: 0 auto;">
      <div style="text-align: center; font-weight: 800; font-size: 15px; letter-spacing: 0.5px;">PRIME-A&amp;H HARDWARE</div>
      <div style="text-align: center; font-size: 11px;">CONSTRUCTION &amp; INDUSTRIAL SUPPLY</div>
      <div style="text-align: center; font-size: 11px;">Tagum City, Davao del Norte</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="text-align: center; font-weight: 800; font-size: 13px;">OFFICIAL Z-READING AUDIT REPORT</div>
      <div style="text-align: center; font-size: 11px;">END-OF-SHIFT RECONCILIATION</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between;"><span>REPORT NO:</span><strong>${shift.id}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>CASHIER:</span><span>${shift.cashierName || 'Cashier'}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>OPENED:</span><span>${openedStr}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>CLOSED:</span><span>${closedStr}</span></div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="font-weight: 800; margin-bottom: 4px;">CASH DRAWER AUDIT</div>
      <div style="display:flex; justify-content:space-between;"><span>(+) STARTING FLOAT:</span><span>₱${Number(shift.startingFloat || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>(+) CASH SALES:</span><span>₱${Number(shift.cashSalesTotal || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>(+) PAY IN (DEPOSITS):</span><span>₱${Number(shift.payInTotal || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>(-) PAY OUT (PETTY CASH):</span><span>-₱${Number(shift.payOutTotal || 0).toFixed(2)}</span></div>
      <div style="border-top: 1px solid #000; margin: 4px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-weight:800;"><span>EXPECTED CASH:</span><span>₱${Number(shift.expectedCash || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between; font-weight:800;"><span>ACTUAL COUNTED:</span><span>₱${Number(shift.countedCash || 0).toFixed(2)}</span></div>
      <div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-weight:800; font-size:13px;">
        <span>VARIANCE (${variance >= 0 ? 'OVER' : 'SHORT'}):</span>
        <span>${variance >= 0 ? '+' : ''}₱${variance.toFixed(2)}</span>
      </div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="font-weight: 800; margin-bottom: 4px;">SALES TURNOVER BREAKDOWN</div>
      <div style="display:flex; justify-content:space-between;"><span>Cash Sales:</span><span>₱${Number(shift.cashSalesTotal || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>Non-Cash (GCash/Bank/AR):</span><span>₱${Number(shift.nonCashSalesTotal || 0).toFixed(2)}</span></div>
      <div style="border-top: 2px solid #000; margin: 4px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-weight:800; font-size:13px;">
        <span>GROSS SHIFT SALES:</span>
        <span>₱${totalShiftSales.toFixed(2)}</span>
      </div>
      <div style="border-top: 2px solid #000; margin: 4px 0;"></div>
      <div style="margin-top: 30px; display:flex; justify-content:space-between;">
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Cashier Signature</div>
        </div>
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Supervisor Signature</div>
        </div>
      </div>
      <div style="text-align:center; font-size:10px; color:#64748b; margin-top:20px;">
        SOLO POS INTEGRATION ENGINE • VERIFIED AUDIT RECORD
      </div>
    </div>
  `;
}

export function generateXReportSlipHtml(shift) {
  const totalShiftSales = (Number(shift.cashSalesTotal) || 0) + (Number(shift.nonCashSalesTotal) || 0);
  const openedStr = new Date(shift.openedAt).toLocaleString();
  const currentStr = new Date().toLocaleString();

  return `
    <div style="font-family: 'Courier New', Courier, monospace; font-size: 12px; color: #000; line-height: 1.35; width: 100%; max-width: 320px; margin: 0 auto;">
      <div style="text-align: center; font-weight: 800; font-size: 15px; letter-spacing: 0.5px;">PRIME-A&amp;H HARDWARE</div>
      <div style="text-align: center; font-size: 11px;">CONSTRUCTION &amp; INDUSTRIAL SUPPLY</div>
      <div style="text-align: center; font-size: 11px;">Tagum City, Davao del Norte</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="text-align: center; font-weight: 800; font-size: 13px;">INTERIM X-READING REPORT</div>
      <div style="text-align: center; font-size: 11px;">MID-SHIFT DRAWER AUDIT (SHIFT OPEN)</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between;"><span>SHIFT NO:</span><strong>${shift.id}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>CASHIER:</span><span>${shift.cashierName || 'Cashier'}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>OPENED:</span><span>${openedStr}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>AS OF:</span><span>${currentStr}</span></div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="font-weight: 800; margin-bottom: 4px;">CURRENT DRAWER CASH POSITION</div>
      <div style="display:flex; justify-content:space-between;"><span>(+) STARTING FLOAT:</span><span>₱${Number(shift.startingFloat || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>(+) CASH SALES:</span><span>₱${Number(shift.cashSalesTotal || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>(+) PAY IN:</span><span>₱${Number(shift.payInTotal || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>(-) PAY OUT:</span><span>-₱${Number(shift.payOutTotal || 0).toFixed(2)}</span></div>
      <div style="border-top: 1px solid #000; margin: 4px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-weight:800; font-size:13px;"><span>CURRENT EXPECTED CASH:</span><span>₱${Number(shift.expectedCash || 0).toFixed(2)}</span></div>
      <div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
      <div style="font-weight: 800; margin-bottom: 4px;">SALES TURNOVER SO FAR</div>
      <div style="display:flex; justify-content:space-between;"><span>Cash Sales:</span><span>₱${Number(shift.cashSalesTotal || 0).toFixed(2)}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>Non-Cash (GCash/Bank/AR):</span><span>₱${Number(shift.nonCashSalesTotal || 0).toFixed(2)}</span></div>
      <div style="border-top: 2px solid #000; margin: 4px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-weight:800; font-size:13px;">
        <span>TOTAL SALES ACCRUED:</span>
        <span>₱${totalShiftSales.toFixed(2)}</span>
      </div>
      <div style="border-top: 2px solid #000; margin: 4px 0;"></div>
      <div style="text-align:center; font-size:10px; color:#64748b; margin-top:16px;">
        * THIS IS AN INTERIM AUDIT SLIP. SHIFT REMAINS OPEN. *
      </div>
    </div>
  `;
}

export function previewXReadingSlip(targetShift = null) {
  const shift = targetShift || ctx?.getActiveShift();
  if (!shift || shift.status !== 'Open') {
    ctx?.showNotice('No cashier shift is currently active to generate an X-Reading.', 'error');
    return;
  }

  const modal = document.getElementById('z-report-preview-modal');
  const container = document.getElementById('z-report-paper-container');
  if (!modal || !container) return;

  const titleEl = modal.querySelector('h3');
  if (titleEl) titleEl.textContent = 'X-Reading Report Slip (Interim)';
  const printBtn = document.getElementById('z-report-print-btn');
  if (printBtn) printBtn.textContent = 'Print X-Reading Slip';

  container.innerHTML = generateXReportSlipHtml(shift);
  modal.dataset.currentShiftId = shift.id;
  modal.dataset.reportType = 'X-Reading';
  modal.classList.remove('hidden');
}

export function previewZReadingSlip(shift) {
  const modal = document.getElementById('z-report-preview-modal');
  const container = document.getElementById('z-report-paper-container');
  if (!modal || !container) return;

  const titleEl = modal.querySelector('h3');
  if (titleEl) titleEl.textContent = 'Z-Reading Report Slip (Shift Closed)';
  const printBtn = document.getElementById('z-report-print-btn');
  if (printBtn) printBtn.textContent = 'Print Z-Reading Slip';

  container.innerHTML = generateZReportSlipHtml(shift);
  modal.dataset.currentShiftId = shift.id;
  modal.dataset.reportType = 'Z-Reading';
  modal.classList.remove('hidden');
}

export function generateDrawerFloatSlipHtml(event) {
  const isPayIn = event.type === 'Pay In';
  const typeLabel = isPayIn ? 'CASH DRAWER PAY IN' : 'CASH DRAWER PAY OUT';
  const typeSub = isPayIn ? '(ADD CHANGE / CASH IN)' : '(PETTY CASH / CASH OUT)';
  const dateStr = new Date(event.timestamp).toLocaleString();

  return `
    <div style="font-family: 'Courier New', Courier, monospace; font-size: 12px; color: #000; line-height: 1.35; width: 100%; max-width: 320px; margin: 0 auto;">
      <div style="text-align: center; font-weight: 800; font-size: 15px; letter-spacing: 0.5px;">PRIME-A&amp;H HARDWARE</div>
      <div style="text-align: center; font-size: 11px;">CONSTRUCTION &amp; INDUSTRIAL SUPPLY</div>
      <div style="text-align: center; font-size: 11px;">Tagum City, Davao del Norte</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="text-align: center; font-weight: 800; font-size: 13px;">${typeLabel} VOUCHER</div>
      <div style="text-align: center; font-size: 11px;">${typeSub}</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between;"><span>VOUCHER NO:</span><strong>${ctx.escapeHtml(event.id)}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>SHIFT ID:</span><span>${ctx.escapeHtml(event.shiftId || 'General')}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>DATE/TIME:</span><span>${dateStr}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>AUTHORIZED:</span><span>${ctx.escapeHtml(event.authorizedBy || 'System')}</span></div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-size: 14px; font-weight: 800; margin: 8px 0;">
        <span>AMOUNT:</span>
        <span>${isPayIn ? '+' : '-'}₱${Number(event.amount || 0).toFixed(2)}</span>
      </div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="margin-bottom: 4px;"><strong>REASON / CATEGORY:</strong></div>
      <div style="padding-left: 8px; margin-bottom: 6px;">${ctx.escapeHtml(event.reason || 'General Drawer Float')}</div>
      ${event.notes ? `
      <div style="margin-bottom: 4px;"><strong>NOTES / REFERENCE:</strong></div>
      <div style="padding-left: 8px; margin-bottom: 6px;">${ctx.escapeHtml(event.notes)}</div>
      ` : ''}
      <div style="border-top: 1px dashed #000; margin: 12px 0;"></div>
      <div style="margin-top: 24px; display:flex; justify-content:space-between;">
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Received / Handed By</div>
        </div>
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Authorized Signature</div>
        </div>
      </div>
      <div style="text-align:center; font-size:10px; color:#64748b; margin-top:20px;">
        SOLO POS INTEGRATION ENGINE • DRAWER AUDIT VOUCHER
      </div>
    </div>
  `;
}

export function previewDrawerFloatSlip(event) {
  const modal = document.getElementById('z-report-preview-modal');
  const container = document.getElementById('z-report-paper-container');
  if (!modal || !container) return;

  const titleEl = modal.querySelector('h3');
  if (titleEl) titleEl.textContent = `Cash Drawer Voucher (${event.type})`;

  const printBtn = document.getElementById('z-report-print-btn');
  if (printBtn) printBtn.textContent = 'Print Voucher Slip';

  container.innerHTML = generateDrawerFloatSlipHtml(event);
  modal.dataset.currentEventId = event.id;
  modal.dataset.reportType = 'Drawer-Float';
  modal.classList.remove('hidden');
}

export async function printZReportThermalSlip() {
  const modal = document.getElementById('z-report-preview-modal');
  const reportType = modal?.dataset.reportType;

  if (reportType === 'Drawer-Float') {
    const eventId = modal?.dataset.currentEventId;
    const events = ctx?.getCashDrawerEvents() || [];
    const event = events.find(e => String(e.id) === String(eventId));
    if (!event) return;

    const reportTitle = `Drawer Voucher - ${event.id}`;
    const slipBody = generateDrawerFloatSlipHtml(event);
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>${reportTitle}</title>
        <style>
          body { margin: 0; padding: 12px; font-family: 'Courier New', Courier, monospace; }
          @media print {
            @page { margin: 0; size: 80mm auto; }
            body { margin: 0; }
          }
        </style>
      </head>
      <body>
        ${slipBody}
      </body>
      </html>
    `;
    if (window.electronAPI?.openPrintPreview) {
      await window.electronAPI.openPrintPreview({ title: reportTitle, html });
    } else {
      window.print();
    }
    return;
  }

  if (reportType === 'Void-Slip') {
    const voidId = modal?.dataset.currentVoidId;
    const records = ctx?.getVoidedTransactions?.() || [];
    const record = records.find(r => String(r.id) === String(voidId));
    if (!record) return;

    const reportTitle = `Void Slip - ${record.transactionNo || record.id}`;
    const slipBody = generateVoidSlipHtml(record);
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>${reportTitle}</title>
        <style>
          body { margin: 0; padding: 12px; font-family: 'Courier New', Courier, monospace; }
          @media print {
            @page { margin: 0; size: 80mm auto; }
            body { margin: 0; }
          }
        </style>
      </head>
      <body>
        ${slipBody}
      </body>
      </html>
    `;
    if (window.electronAPI?.openPrintPreview) {
      await window.electronAPI.openPrintPreview({ title: reportTitle, html });
    } else {
      window.print();
    }
    return;
  }

  if (reportType === 'RMA-Slip') {
    const rmaId = modal?.dataset.currentRmaId;
    const records = ctx?.getInventoryReturns?.() || [];
    const record = records.find(r => String(r.id) === String(rmaId));
    if (!record) return;

    const reportTitle = `RMA Slip - ${record.id}`;
    const slipBody = generateRmaSlipHtml(record);
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>${reportTitle}</title>
        <style>
          body { margin: 0; padding: 12px; font-family: 'Courier New', Courier, monospace; }
          @media print {
            @page { margin: 0; size: 80mm auto; }
            body { margin: 0; }
          }
        </style>
      </head>
      <body>
        ${slipBody}
      </body>
      </html>
    `;
    if (window.electronAPI?.openPrintPreview) {
      await window.electronAPI.openPrintPreview({ title: reportTitle, html });
    } else {
      window.print();
    }
    return;
  }

  const shiftId = modal?.dataset.currentShiftId;
  const isX = reportType === 'X-Reading';
  const shifts = ctx?.getCashShiftRecords() || [];
  let shift = shifts.find(s => s.id === shiftId);
  if (!shift && isX) shift = ctx?.getActiveShift();
  if (!shift) return;

  const reportTitle = isX ? `X-Reading Slip - ${shift.id}` : `Z-Reading Slip - ${shift.id}`;
  const slipBody = isX ? generateXReportSlipHtml(shift) : generateZReportSlipHtml(shift);

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${reportTitle}</title>
      <style>
        body { margin: 0; padding: 12px; font-family: 'Courier New', Courier, monospace; }
        @media print {
          @page { margin: 0; size: 80mm auto; }
          body { margin: 0; }
        }
      </style>
    </head>
    <body>
      ${slipBody}
    </body>
    </html>
  `;

  if (window.electronAPI?.openPrintPreview) {
    await window.electronAPI.openPrintPreview({ title: reportTitle, html });
  } else {
    window.print();
  }
}

function setupShiftManagementEvents() {
  const openShiftTriggerBtn = document.getElementById('shift-main-action-btn') || document.getElementById('shift-open-btn');
  const shiftFloatActionBtn = document.getElementById('shift-float-action-btn');
  const shiftRefreshBtn = document.getElementById('shift-refresh-btn');
  const openShiftCloseBtn = document.getElementById('shift-open-modal-close');
  const openShiftCancelBtn = document.getElementById('shift-open-cancel');
  const openShiftForm = document.getElementById('shift-open-form');

  if (openShiftTriggerBtn) openShiftTriggerBtn.addEventListener('click', openShiftModal);
  if (shiftFloatActionBtn) shiftFloatActionBtn.addEventListener('click', () => openDrawerFloatModal('Pay In'));
  if (shiftRefreshBtn) shiftRefreshBtn.addEventListener('click', () => { renderShiftsTable(); updateActiveShiftBanner(); });
  if (openShiftCloseBtn) openShiftCloseBtn.addEventListener('click', closeShiftModal);
  if (openShiftCancelBtn) openShiftCancelBtn.addEventListener('click', closeShiftModal);
  if (openShiftForm) {
    openShiftForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const floatVal = document.getElementById('shift-open-float-input')?.value;
      const notes = document.getElementById('shift-open-notes')?.value;
      const cashierVal = document.getElementById('shift-open-cashier-input')?.value;
      startCashierShift(floatVal, notes, cashierVal).catch(err => {
        console.error('[soloPos] startCashierShift error:', err);
        ctx?.showNotice?.(`Unable to start shift: ${err?.message || err}`, 'error');
      });
    });
  }

  const payInBtn = document.getElementById('shift-btn-payin') || document.getElementById('shift-payin-btn');
  const payOutBtn = document.getElementById('shift-btn-payout') || document.getElementById('shift-payout-btn');
  const posOpenFloatBtn = document.getElementById('pos-drawer-float-btn') || document.getElementById('pos-open-float-btn');
  const drawerCloseBtn = document.getElementById('drawer-float-close');
  const drawerCancelBtn = document.getElementById('drawer-float-cancel');
  const drawerForm = document.getElementById('cash-drawer-float-form');

  if (payInBtn) payInBtn.addEventListener('click', () => openDrawerFloatModal('Pay In'));
  if (payOutBtn) payOutBtn.addEventListener('click', () => openDrawerFloatModal('Pay Out'));
  if (posOpenFloatBtn) posOpenFloatBtn.addEventListener('click', () => openDrawerFloatModal('Pay In'));
  if (drawerCloseBtn) drawerCloseBtn.addEventListener('click', closeDrawerFloatModal);
  if (drawerCancelBtn) drawerCancelBtn.addEventListener('click', closeDrawerFloatModal);

  if (drawerForm) {
    drawerForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const type = document.getElementById('drawer-float-type')?.value;
      const amount = document.getElementById('drawer-float-amount')?.value;
      const reason = document.getElementById('drawer-float-reason')?.value;
      const auth = document.getElementById('drawer-float-auth')?.value;
      const notes = document.getElementById('drawer-float-notes')?.value;
      recordDrawerFloatEvent(type, amount, reason, auth, notes).catch(err => {
        ctx?.showNotice?.(err?.message || 'Unable to record drawer movement.', 'error');
      });
    });
  }

  const drawerFloatSearchInput = document.getElementById('drawer-float-search-input');
  const drawerFloatFilterType = document.getElementById('drawer-float-filter-type');
  const drawerFloatHistoryAddBtn = document.getElementById('drawer-float-history-add-btn');

  if (drawerFloatSearchInput) {
    drawerFloatSearchInput.addEventListener('input', (e) => {
      drawerFloatSearchTerm = (e.target.value || '').toLowerCase().trim();
      drawerFloatCurrentPage = 1;
      renderDrawerEventsTable();
    });
  }

  if (drawerFloatFilterType) {
    drawerFloatFilterType.addEventListener('change', (e) => {
      drawerFloatTypeFilter = e.target.value;
      drawerFloatCurrentPage = 1;
      renderDrawerEventsTable();
    });
  }

  if (drawerFloatHistoryAddBtn) {
    drawerFloatHistoryAddBtn.addEventListener('click', () => openDrawerFloatModal('Pay In'));
  }

  const zReadingBtn = document.getElementById('shift-btn-close-z') || document.getElementById('shift-z-reading-btn');
  const xReadingBtn = document.getElementById('shift-btn-x-reading');
  const posXReadingBtn = document.getElementById('pos-x-reading-btn');
  const shiftCloseModalClose = document.getElementById('shift-close-modal-close');
  const shiftCloseCancel = document.getElementById('shift-close-cancel');
  const shiftCloseForm = document.getElementById('shift-close-form');

  if (zReadingBtn) zReadingBtn.addEventListener('click', openShiftCloseModal);
  if (xReadingBtn) xReadingBtn.addEventListener('click', () => previewXReadingSlip());
  if (posXReadingBtn) posXReadingBtn.addEventListener('click', () => previewXReadingSlip());
  if (shiftCloseModalClose) shiftCloseModalClose.addEventListener('click', closeShiftCloseModal);
  if (shiftCloseCancel) shiftCloseCancel.addEventListener('click', closeShiftCloseModal);

  if (shiftCloseForm) {
    shiftCloseForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const counted = document.getElementById('shift-close-counted')?.value;
      const notes = document.getElementById('shift-close-notes')?.value;
      closeCashierShift(counted, notes).catch(err => {
        ctx?.showNotice?.('Unable to close shift: ' + (err?.message || err), 'error');
      });
    });
  }

  const zPreviewDismiss = document.getElementById('z-report-dismiss-btn');
  const zPreviewClose = document.getElementById('z-report-close-btn');
  const zPreviewPrint = document.getElementById('z-report-print-btn');

  if (zPreviewDismiss) zPreviewDismiss.addEventListener('click', () => {
    document.getElementById('z-report-preview-modal')?.classList.add('hidden');
  });
  if (zPreviewClose) zPreviewClose.addEventListener('click', () => {
    document.getElementById('z-report-preview-modal')?.classList.add('hidden');
  });
  if (zPreviewPrint) zPreviewPrint.addEventListener('click', printZReportThermalSlip);

  const editModalClose = document.getElementById('shift-edit-modal-close');
  const editModalCancel = document.getElementById('shift-edit-cancel');
  const editForm = document.getElementById('shift-edit-form');
  const editStatusSelect = document.getElementById('shift-edit-status');
  const editFloatInput = document.getElementById('shift-edit-starting-float');
  const editSalesInput = document.getElementById('shift-edit-cash-sales');
  const editCountedInput = document.getElementById('shift-edit-counted-cash');

  if (editModalClose) editModalClose.addEventListener('click', closeEditShiftModal);
  if (editModalCancel) editModalCancel.addEventListener('click', closeEditShiftModal);

  [editFloatInput, editSalesInput, editCountedInput].forEach(input => {
    if (input) input.addEventListener('input', recalculateShiftEditPreview);
  });

  if (editStatusSelect) {
    editStatusSelect.addEventListener('change', () => {
      const statusVal = editStatusSelect.value;
      const closedInput = document.getElementById('shift-edit-closed-at');
      const badge = document.getElementById('shift-edit-current-status-badge');
      if (statusVal === 'Closed' && closedInput && !closedInput.value) {
        closedInput.value = toDatetimeLocalValue(new Date().toISOString());
      }
      if (badge) {
        badge.className = `shift-status-badge ${statusVal === 'Open' ? 'shift-status-badge--open' : 'shift-status-badge--closed'}`;
        badge.textContent = statusVal;
      }
      recalculateShiftEditPreview();
    });
  }

  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveEditedShiftRecord();
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. POS ENHANCEMENTS: DISCOUNTS, PRICE OVERRIDE, ERROR CORRECT, LOYALTY
// ─────────────────────────────────────────────────────────────────────────────

export function openItemDiscountOverrideModal(cartKey) {
  if (!ctx) return;
  const cart = ctx.getCart() || [];
  const item = cart.find(i => (i.cartKey || `${i.id}-${i.saleUnit || i.unit}`) === cartKey);
  if (!item) return;

  const modal = document.getElementById('item-discount-override-modal');
  const nameEl = document.getElementById('item-discount-prod-name');
  const stdPriceEl = document.getElementById('item-discount-std-price');
  const qtyEl = document.getElementById('item-discount-prod-qty');
  const keyInput = document.getElementById('item-discount-row-index');
  const overridePriceInput = document.getElementById('item-override-price');
  const reasonInput = document.getElementById('item-override-reason');
  const discTypeSelect = document.getElementById('item-discount-type');
  const discValueInput = document.getElementById('item-discount-value');

  if (nameEl) nameEl.textContent = item.name;
  if (stdPriceEl) stdPriceEl.textContent = ctx.formatCurrency(item.originalPrice || item.price);
  if (qtyEl) qtyEl.textContent = `${item.qty} ${item.saleUnit || item.unit || ''}`;
  if (keyInput) keyInput.value = cartKey;

  if (overridePriceInput) {
    overridePriceInput.value = item.isPriceOverridden ? Number(item.price).toFixed(2) : '';
    overridePriceInput.placeholder = '0.00';
  }
  if (reasonInput) reasonInput.value = item.overrideReason || '';
  if (discTypeSelect) discTypeSelect.value = item.discountType || 'amount';
  if (discValueInput) discValueInput.value = item.discountValue || 0;

  modal?.classList.remove('hidden');
}

export function closeItemDiscountOverrideModal() {
  document.getElementById('item-discount-override-modal')?.classList.add('hidden');
}

export function applyItemDiscountOverride(cartKey, overridePrice, discountType, discountValue, reason) {
  if (!ctx) return;
  const cart = ctx.getCart() || [];
  const originalItem = cart.find(i => (i.cartKey || `${i.id}-${i.saleUnit || i.unit}`) === cartKey);
  if (!originalItem) return;
  const item = { ...originalItem };

  if (item.originalPrice === undefined) {
    item.originalPrice = item.price;
  }

  // Handle direct price override
  if (overridePrice !== null && overridePrice !== undefined && overridePrice !== '' && !isNaN(Number(overridePrice))) {
    const newPrice = Number(overridePrice);
    if (!Number.isFinite(newPrice) || newPrice < 0) {
      ctx.showNotice('Enter a valid non-negative override price.', 'error');
      return;
    }
    const basePrice = Number(item.originalPrice !== undefined ? item.originalPrice : item.price);
    const currentUser = ctx.getCurrentUser?.();
    const role = String(currentUser?.role || '').trim().toLowerCase();
    if (!['admin', 'cashier'].includes(role)) {
      ctx.showNotice('Sign in as an Admin or Cashier to override a price.', 'warning');
      return;
    }
    const overrideReason = String(reason || '').trim();
    if (Math.abs(newPrice - basePrice) > 0.001 && !overrideReason) {
      ctx.showNotice('Enter a reason for the price override.', 'warning');
      return;
    }
    item.authorizedBy = `${currentUser.role}: ${currentUser.fullname || currentUser.username || currentUser.id}`;
    if (Number(item.wholesalePrice || 0) > 0 && newPrice < Number(item.wholesalePrice)) {
      const confirmLoss = confirm(`⚠️ Warning: Overridden price (₱${newPrice.toFixed(2)}) is lower than wholesale cost (₱${Number(item.wholesalePrice).toFixed(2)}).\n\nProceed with selling at a loss?`);
      if (!confirmLoss) return;
    }
    item.price = newPrice;
    item.isPriceOverridden = Math.abs(newPrice - basePrice) > 0.001;
    item.overrideReason = overrideReason;
  } else if (item.isPriceOverridden && (overridePrice === '' || overridePrice === null)) {
    item.price = item.originalPrice;
    item.isPriceOverridden = false;
    delete item.overrideReason;
    delete item.authorizedBy;
  }

  // Handle item discount
  const numDisc = Math.max(0, Number(discountValue) || 0);
  if (numDisc > 0) {
    item.discountType = discountType || 'amount';
    if (item.discountType === 'percent') {
      if (numDisc > 100) {
        ctx.showNotice('Discount percentage cannot exceed 100%.', 'error');
        return;
      }
      item.discountValue = numDisc;
      item.lineDiscountTotal = ctx.roundMoney(item.price * item.qty * (numDisc / 100));
    } else {
      if (numDisc > item.price) {
        ctx.showNotice(`Discount amount (₱${numDisc.toFixed(2)}) cannot exceed unit price (₱${item.price.toFixed(2)}).`, 'error');
        return;
      }
      item.discountValue = numDisc;
      item.lineDiscountTotal = ctx.roundMoney(numDisc * item.qty);
    }
  } else {
    item.discountType = 'amount';
    item.discountValue = 0;
    item.lineDiscountTotal = 0;
  }

  Object.assign(originalItem, item);
  if (!item.isPriceOverridden) { delete originalItem.overrideReason; delete originalItem.authorizedBy; }
  closeItemDiscountOverrideModal();
  ctx.renderCart();
  ctx.updateTotals();
  ctx.showNotice(`Updated price/discount for ${item.name}.`, 'info');
}

export function resetItemDiscountOverride(cartKey) {
  if (!ctx) return;
  const cart = ctx.getCart() || [];
  const item = cart.find(i => (i.cartKey || `${i.id}-${i.saleUnit || i.unit}`) === cartKey);
  if (!item) return;

  if (item.originalPrice !== undefined) {
    item.price = item.originalPrice;
  }
  item.isPriceOverridden = false;
  delete item.overrideReason;
  item.discountType = 'amount';
  item.discountValue = 0;
  item.lineDiscountTotal = 0;

  closeItemDiscountOverrideModal();
  ctx.renderCart();
  ctx.updateTotals();
  ctx.showNotice(`Reset ${item.name} to standard catalog price.`, 'info');
}

export function openSeniorPwdModal() {
  if (!ctx) return;
  const modal = document.getElementById('senior-pwd-modal');
  const form = document.getElementById('senior-pwd-form');
  if (!modal || !form) return;
  form.reset();

  const { subtotal } = ctx.calculatePosCartTotals(0);
  if (subtotal <= 0) {
    ctx.showNotice('Cart is empty. Add products before applying Senior/PWD discount.', 'error');
    return;
  }

  // RA 9994 / 10754 Math:
  // VAT-Inclusive Subtotal -> Back out 12% VAT -> Apply 20% on VAT-exempt
  const vatExempt = ctx.roundMoney(subtotal / 1.12);
  const vatBackout = ctx.roundMoney(subtotal - vatExempt);
  const senior20 = ctx.roundMoney(vatExempt * 0.20);
  const totalDeduction = ctx.roundMoney(vatBackout + senior20);
  const netDue = ctx.roundMoney(subtotal - totalDeduction);

  const subtotalEl = document.getElementById('senior-calc-subtotal');
  const vatBackoutEl = document.getElementById('senior-calc-vat-backout');
  const vatExemptEl = document.getElementById('senior-calc-vat-exempt');
  const discEl = document.getElementById('senior-calc-discount');
  const savingsEl = document.getElementById('senior-calc-total-savings');

  if (subtotalEl) subtotalEl.textContent = ctx.formatCurrency(subtotal);
  if (vatBackoutEl) vatBackoutEl.textContent = `-${ctx.formatCurrency(vatBackout)}`;
  if (vatExemptEl) vatExemptEl.textContent = ctx.formatCurrency(vatExempt);
  if (discEl) discEl.textContent = `-${ctx.formatCurrency(senior20)}`;
  if (savingsEl) savingsEl.textContent = `-${ctx.formatCurrency(totalDeduction)}`;

  modal.classList.remove('hidden');
}

export function closeSeniorPwdModal() {
  document.getElementById('senior-pwd-modal')?.classList.add('hidden');
}

export function applySeniorPwdDiscount(idNo, name) {
  if (!ctx) return;
  const { subtotal } = ctx.calculatePosCartTotals(0);
  const vatExempt = ctx.roundMoney(subtotal / 1.12);
  const vatBackout = ctx.roundMoney(subtotal - vatExempt);
  const senior20 = ctx.roundMoney(vatExempt * 0.20);
  const totalDeduction = ctx.roundMoney(vatBackout + senior20);

  ctx.setPosSeniorDiscount({
    idNo,
    name,
    subtotal,
    vatExempt,
    vatBackout,
    senior20,
    totalDeduction
  });

  const discountInput = document.getElementById('cart-discount');
  if (discountInput) {
    discountInput.value = totalDeduction.toFixed(2);
  }

  closeSeniorPwdModal();
  ctx.updateTotals();
  ctx.showNotice(`Applied Senior/PWD statutory discount (₱${totalDeduction.toFixed(2)}) for ${name}.`, 'success');
}

export function applyEmployeeDiscountPreset() {
  if (!ctx) return;
  const { subtotal } = ctx.calculatePosCartTotals(0);
  if (subtotal <= 0) {
    ctx.showNotice('Cart is empty. Add products before applying discount.', 'error');
    return;
  }
  const employeeDiscount = ctx.roundMoney(subtotal * 0.10);
  const discountInput = document.getElementById('cart-discount');
  if (discountInput) {
    discountInput.value = employeeDiscount.toFixed(2);
  }
  ctx.setPosSeniorDiscount(null);
  ctx.updateTotals();
  ctx.showNotice(`Applied 10% Employee Discount (₱${employeeDiscount.toFixed(2)}).`, 'success');
}

export function clearCartDiscounts() {
  if (!ctx) return;
  const discountInput = document.getElementById('cart-discount');
  if (discountInput) discountInput.value = '0.00';
  ctx.setPosSeniorDiscount(null);
  ctx.setPosRedeemedLoyalty(0);
  ctx.updateTotals();
  ctx.showNotice('Discounts cleared.', 'info');
}

export function errorCorrectLastCartItem() {
  if (!ctx) return;
  const cart = ctx.getCart() || [];
  if (cart.length === 0) {
    ctx.showNotice('Cart is already empty.', 'info');
    return;
  }

  const lastItem = cart[cart.length - 1];
  if (Number(lastItem.qty) > 1) {
    lastItem.qty = Number(lastItem.qty) - 1;
    ctx.showNotice(`Error Correct: Decremented ${lastItem.name} to ${lastItem.qty}.`, 'info');
  } else {
    cart.pop();
    ctx.showNotice(`Error Correct: Removed ${lastItem.name} from cart.`, 'info');
  }
  ctx.renderCart();
  ctx.updateTotals();
}

function setupPosExpansionEvents() {
  // Direct price override & line item discount modal
  const itemDiscClose = document.getElementById('item-discount-close');
  const itemDiscCancel = document.getElementById('item-discount-cancel');
  const itemDiscReset = document.getElementById('item-discount-reset-btn');
  const itemDiscForm = document.getElementById('item-discount-override-form');

  if (itemDiscClose) itemDiscClose.addEventListener('click', closeItemDiscountOverrideModal);
  if (itemDiscCancel) itemDiscCancel.addEventListener('click', closeItemDiscountOverrideModal);
  if (itemDiscReset) {
    itemDiscReset.addEventListener('click', () => {
      const key = document.getElementById('item-discount-row-index')?.value;
      if (key) resetItemDiscountOverride(key);
    });
  }
  if (itemDiscForm) {
    itemDiscForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const key = document.getElementById('item-discount-row-index')?.value;
      const overridePrice = document.getElementById('item-override-price')?.value;
      const reason = document.getElementById('item-override-reason')?.value;
      const type = document.getElementById('item-discount-type')?.value;
      const val = document.getElementById('item-discount-value')?.value;
      if (key) applyItemDiscountOverride(key, overridePrice, type, val, reason);
    });
  }

  // Senior/PWD Discount
  const seniorBtn = document.getElementById('pos-btn-senior') || document.getElementById('pos-discount-senior-btn');
  const seniorClose = document.getElementById('senior-modal-close');
  const seniorCancel = document.getElementById('senior-modal-cancel');
  const seniorForm = document.getElementById('senior-pwd-form');

  if (seniorBtn) seniorBtn.addEventListener('click', openSeniorPwdModal);
  if (seniorClose) seniorClose.addEventListener('click', closeSeniorPwdModal);
  if (seniorCancel) seniorCancel.addEventListener('click', closeSeniorPwdModal);
  if (seniorForm) {
    seniorForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const idNo = document.getElementById('senior-modal-id-no')?.value.trim();
      const name = document.getElementById('senior-modal-name')?.value.trim();
      if (!idNo || !name) {
        ctx?.showNotice('Please enter Senior/PWD ID Number and Name.', 'error');
        return;
      }
      applySeniorPwdDiscount(idNo, name);
    });
  }

  // Employee Discount Preset
  const empBtn = document.getElementById('pos-btn-employee') || document.getElementById('pos-discount-employee-btn');
  if (empBtn) empBtn.addEventListener('click', applyEmployeeDiscountPreset);

  // Clear Discount
  const clearDiscBtn = document.getElementById('pos-btn-clear-discount') || document.getElementById('pos-discount-clear-btn');
  if (clearDiscBtn) clearDiscBtn.addEventListener('click', clearCartDiscounts);

  // Error Correct Button
  const errCorrectBtn = document.getElementById('pos-error-correct-btn');
  if (errCorrectBtn) errCorrectBtn.addEventListener('click', errorCorrectLastCartItem);

  // Customer search & quick add
  const custInput = document.getElementById('cart-customer-name') || document.getElementById('cart-customer-input');
  if (custInput) {
    custInput.addEventListener('input', (e) => {
      handlePosCustomerChange(e.target.value);
    });
    custInput.addEventListener('change', (e) => handlePosCustomerChange(e.target.value));
  }
  setupPosCustomerDropdownEvents();

  const quickCustBtn = document.getElementById('pos-quick-add-customer-btn') || document.getElementById('pos-quick-customer-btn');
  if (quickCustBtn) quickCustBtn.addEventListener('click', () => openCustomerModal());

  // Loyalty points redemption
  const redeemPtsBtn = document.getElementById('cart-redeem-points-btn');
  const cancelPtsBtn = document.getElementById('cart-cancel-points-btn');

  if (redeemPtsBtn) {
    redeemPtsBtn.addEventListener('click', () => {
      const cust = ctx?.getPosMatchedCustomer();
      if (!cust) return;
      const pts = Number(cust.loyaltyPoints || 0);
      const { subtotal } = ctx.calculatePosCartTotals(0);
      const maxRedeem = Math.min(pts, Math.floor(subtotal));
      if (maxRedeem <= 0) {
        ctx.showNotice('Cannot redeem points: Cart total is 0 or customer has 0 points.', 'error');
        return;
      }
      const ptsInput = document.getElementById('cart-redeem-points-input');
      const inputVal = ptsInput ? ptsInput.value.trim() : '';
      let parsed = inputVal ? parseInt(inputVal, 10) : maxRedeem;
      if (isNaN(parsed) || parsed <= 0 || parsed > maxRedeem) {
        ctx.showNotice(`Invalid points amount. Must be between 1 and ${maxRedeem}.`, 'error');
        if (ptsInput) ptsInput.value = maxRedeem;
        return;
      }
      if (ptsInput) ptsInput.value = parsed;
      ctx.setPosRedeemedLoyalty(parsed);
      ctx.updateTotals();
      ctx.showNotice(`Redeemed ${parsed} loyalty points (-₱${parsed.toFixed(2)}).`, 'success');
      document.getElementById('cart-customer-redeemed-text')?.classList.remove('hidden');
      if (cancelPtsBtn) cancelPtsBtn.classList.remove('hidden');
    });
  }

  if (cancelPtsBtn) {
    cancelPtsBtn.addEventListener('click', () => {
      ctx.setPosRedeemedLoyalty(0);
      ctx.updateTotals();
      const ptsInput = document.getElementById('cart-redeem-points-input');
      if (ptsInput) ptsInput.value = '';
      document.getElementById('cart-customer-redeemed-text')?.classList.add('hidden');
      cancelPtsBtn.classList.add('hidden');
      ctx.showNotice('Loyalty points redemption cancelled.', 'info');
    });
  }

  // Keep cart correction explicit. Backspace must never remove cart items,
  // including when search loses focus while the key is being held down.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F2') {
      const posSearch = document.getElementById('pos-search');
      if (posSearch) {
        e.preventDefault();
        posSearch.focus();
        posSearch.select();
      }
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. MANDATORY TRANSACTION VOID REASON & VOIDED TRANSACTIONS HISTORY LOG
// ─────────────────────────────────────────────────────────────────────────────

let pendingVoidTransaction = null;
let voidHistoryCurrentPage = 1;
const VOID_HISTORY_PAGE_SIZE = 12;
let voidHistorySearchTerm = '';
let voidHistoryReasonFilter = 'ALL';

export function updateVoidedTransactionsBadge() {
  const records = ctx?.getVoidedTransactions?.() || [];
  const headerBadge = document.getElementById('voided-transactions-count-badge');
  const arBadge = document.getElementById('ar-voided-transactions-count-badge');
  const modalBadge = document.getElementById('void-history-count-badge');
  if (headerBadge) headerBadge.textContent = records.length;
  if (arBadge) arBadge.textContent = records.length;
  if (modalBadge) modalBadge.textContent = `${records.length} Voided`;
}

export function openVoidedTransactionsModal() {
  const modal = document.getElementById('voided-transactions-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  renderVoidedTransactionsTable();
}

export function closeVoidedTransactionsModal() {
  const modal = document.getElementById('voided-transactions-modal');
  if (modal) modal.classList.add('hidden');
}

export function renderVoidedTransactionsTable() {
  const tbody = document.getElementById('voided-transactions-table-body');
  if (!tbody || !ctx) return;

  const records = ctx.getVoidedTransactions?.() || [];
  const entriesInfo = document.getElementById('void-history-entries-info');
  updateVoidedTransactionsBadge();

  const filtered = records.filter(r => {
    if (voidHistoryReasonFilter !== 'ALL') {
      const recReason = String(r.reason || '').toLowerCase();
      const filterReason = String(voidHistoryReasonFilter).toLowerCase();
      if (!recReason.includes(filterReason) && !filterReason.includes(recReason)) {
        return false;
      }
    }
    if (voidHistorySearchTerm) {
      const q = voidHistorySearchTerm;
      const trxMatch = String(r.transactionNo || '').toLowerCase().includes(q);
      const invMatch = String(r.invoiceNo || '').toLowerCase().includes(q);
      const custMatch = String(r.customer || '').toLowerCase().includes(q);
      const reasonMatch = String(r.reason || '').toLowerCase().includes(q);
      const remarksMatch = String(r.remarks || '').toLowerCase().includes(q);
      const byMatch = String(r.voidedBy || '').toLowerCase().includes(q);
      const totalMatch = String(r.total || '').includes(q);
      if (!trxMatch && !invMatch && !custMatch && !reasonMatch && !remarksMatch && !byMatch && !totalMatch) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => new Date(b.voidedAt || 0).getTime() - new Date(a.voidedAt || 0).getTime());

  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:36px; color:#94a3b8;">No voided transaction records found.</td></tr>`;
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderVoidHistoryPagination(0, 1);
    return;
  }

  const totalPages = Math.ceil(filtered.length / VOID_HISTORY_PAGE_SIZE) || 1;
  if (voidHistoryCurrentPage > totalPages) voidHistoryCurrentPage = totalPages;
  if (voidHistoryCurrentPage < 1) voidHistoryCurrentPage = 1;

  const startIdx = (voidHistoryCurrentPage - 1) * VOID_HISTORY_PAGE_SIZE;
  const paginated = filtered.slice(startIdx, startIdx + VOID_HISTORY_PAGE_SIZE);
  const endIdx = startIdx + paginated.length;

  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIdx + 1} to ${endIdx} of ${filtered.length} entries`;
  }

  paginated.forEach((record, index) => {
    const row = document.createElement('tr');
    const voidDateStr = formatShiftDateTime(record.voidedAt);
    const reasonBadge = `<span class="inv-status inv-status--danger" style="background:#fef2f2; color:#dc2626; border-color:#fca5a5; font-size:11.5px; font-weight:700; white-space:nowrap;">⚠️ ${ctx.escapeHtml(record.reason || 'Voided')}</span>`;

    row.innerHTML = `
      <td>${startIdx + index + 1}</td>
      <td style="font-weight:700; font-family:monospace; color:#1e293b; white-space:nowrap;">${ctx.escapeHtml(record.transactionNo || '-')}</td>
      <td style="font-family:monospace; color:#64748b; white-space:nowrap;">${ctx.escapeHtml(record.invoiceNo || '-')}</td>
      <td style="font-weight:600; color:#0f172a;">${ctx.escapeHtml(record.customer || 'Walk-in')}</td>
      <td>${voidDateStr}</td>
      <td style="text-align:right; font-weight:700; color:#dc2626; white-space:nowrap;">
        <span style="text-decoration: line-through; opacity: 0.85;">${ctx.formatCurrency(record.total)}</span>
      </td>
      <td>${reasonBadge}</td>
      <td style="color:#475569; font-size:12px; max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${ctx.escapeHtml(record.remarks || record.fullReason || '')}">
        ${ctx.escapeHtml(record.remarks || '-')}
      </td>
      <td style="white-space:nowrap;">
        <span style="display:inline-flex; align-items:center; gap:4px; color:#334155; font-size:12px;">
          <svg viewBox="0 0 24 24" style="width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:2;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          ${ctx.escapeHtml(record.voidedBy || 'Admin')}
        </span>
      </td>
      <td style="text-align:center; white-space:nowrap;">
        <button class="btn btn--secondary void-view-slip-btn" data-id="${ctx.escapeHtml(record.id)}" style="padding:3px 8px; font-size:11px; display:inline-flex; align-items:center; gap:3px;" title="View & Print Void Audit Slip">
          <svg viewBox="0 0 24 24" style="width:11px;height:11px;fill:none;stroke:currentColor;stroke-width:2;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          View Slip
        </button>
      </td>
    `;
    tbody.appendChild(row);
  });

  renderVoidHistoryPagination(filtered.length, totalPages);

  tbody.querySelectorAll('.void-view-slip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const voidId = btn.dataset.id;
      const target = records.find(r => String(r.id) === String(voidId));
      if (target) previewVoidSlip(target);
    });
  });
}

function renderVoidHistoryPagination(totalItems, totalPages) {
  const container = document.getElementById('void-history-pagination');
  if (!container) return;
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (voidHistoryCurrentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (voidHistoryCurrentPage > 1) {
      voidHistoryCurrentPage--;
      renderVoidedTransactionsTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === voidHistoryCurrentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      voidHistoryCurrentPage = i;
      renderVoidedTransactionsTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (voidHistoryCurrentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (voidHistoryCurrentPage < totalPages) {
      voidHistoryCurrentPage++;
      renderVoidedTransactionsTable();
    }
  });
  container.appendChild(next);
}

export function generateVoidSlipHtml(record) {
  const dateStr = new Date(record.voidedAt).toLocaleString();
  const itemsHtml = (record.items || []).map(item => `
    <div style="display:flex; justify-content:space-between; margin-bottom: 2px;">
      <span>${ctx.escapeHtml(item.name || item.description || 'Item')} (x${item.qty || 1})</span>
      <span>₱${Number(item.total || (Number(item.qty || 1) * Number(item.price || 0))).toFixed(2)}</span>
    </div>
  `).join('');

  return `
    <div style="font-family: 'Courier New', Courier, monospace; font-size: 12px; color: #000; line-height: 1.35; width: 100%; max-width: 320px; margin: 0 auto;">
      <div style="text-align: center; font-weight: 800; font-size: 15px; letter-spacing: 0.5px;">PRIME-A&amp;H HARDWARE</div>
      <div style="text-align: center; font-size: 11px;">CONSTRUCTION &amp; INDUSTRIAL SUPPLY</div>
      <div style="text-align: center; font-size: 11px;">Tagum City, Davao del Norte</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="text-align: center; font-weight: 800; font-size: 14px; color:#dc2626;">OFFICIAL TRANSACTION VOID SLIP</div>
      <div style="text-align: center; font-size: 11px;">INVENTORY REVERSAL CONFIRMATION</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between;"><span>TRX NO:</span><strong>${ctx.escapeHtml(record.transactionNo)}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>INVOICE NO:</span><span>${ctx.escapeHtml(record.invoiceNo || '-')}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>CUSTOMER:</span><span>${ctx.escapeHtml(record.customer || 'Walk-in')}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>VOIDED AT:</span><span>${dateStr}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>VOIDED BY:</span><span>${ctx.escapeHtml(record.voidedBy || 'Admin')}</span></div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-size: 13px; font-weight: 800;">
        <span>AMOUNT VOIDED:</span>
        <span>₱${Number(record.total || 0).toFixed(2)}</span>
      </div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="margin-bottom: 4px;"><strong>MANDATORY VOID REASON:</strong></div>
      <div style="padding-left: 8px; margin-bottom: 4px; color:#b91c1c; font-weight:700;">${ctx.escapeHtml(record.reason || 'Admin Void')}</div>
      ${record.remarks ? `
      <div style="margin-bottom: 4px;"><strong>ADDITIONAL REMARKS:</strong></div>
      <div style="padding-left: 8px; margin-bottom: 6px;">${ctx.escapeHtml(record.remarks)}</div>
      ` : ''}
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="font-weight: 800; margin-bottom: 4px;">RESTOCKED ITEMS (REVERSED):</div>
      ${itemsHtml || '<div style="font-style:italic; color:#64748b;">No individual line items listed.</div>'}
      <div style="border-top: 1px dashed #000; margin: 12px 0;"></div>
      <div style="margin-top: 24px; display:flex; justify-content:space-between;">
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Cashier / Encoder</div>
        </div>
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Supervisor Approval</div>
        </div>
      </div>
      <div style="text-align:center; font-size:10px; color:#64748b; margin-top:20px;">
        SOLO POS INTEGRATION ENGINE • VOID AUDIT VOUCHER
      </div>
    </div>
  `;
}

export function previewVoidSlip(record) {
  const modal = document.getElementById('z-report-preview-modal');
  const container = document.getElementById('z-report-paper-container');
  if (!modal || !container) return;

  const titleEl = modal.querySelector('h3');
  if (titleEl) titleEl.textContent = 'Void Transaction Audit Slip';

  const printBtn = document.getElementById('z-report-print-btn');
  if (printBtn) printBtn.textContent = 'Print Void Slip';

  container.innerHTML = generateVoidSlipHtml(record);
  modal.dataset.currentVoidId = record.id;
  modal.dataset.reportType = 'Void-Slip';
  modal.classList.remove('hidden');
}

export function openVoidTransactionModal(transaction) {
  if (!transaction) return;
  pendingVoidTransaction = transaction;

  const modal = document.getElementById('void-transaction-modal');
  const form = document.getElementById('void-transaction-form');
  const noEl = document.getElementById('void-trx-display-no');
  const custEl = document.getElementById('void-trx-display-cust');
  const totalEl = document.getElementById('void-trx-display-total');
  const stockNote = document.getElementById('void-stock-note');
  const idInput = document.getElementById('void-trx-id');
  const trxNoInput = document.getElementById('void-trx-no');

  if (!modal || !form) return;
  form.reset();

  const trxNo = transaction.id || transaction.transactionNo || '';
  if (noEl) noEl.textContent = trxNo;
  if (custEl) custEl.textContent = transaction.customer || 'Walk-in Customer';
  if (totalEl) totalEl.textContent = ctx.formatCurrency(transaction.total || 0);
  if (idInput) idInput.value = transaction._pbId || '';
  if (trxNoInput) trxNoInput.value = trxNo;
  if (stockNote) stockNote.textContent = transaction.items?.[0]?.stockDeducted === false
    ? 'Inventory stays unchanged because this historical entry did not deduct stock. A void event will be recorded.'
    : 'Inventory Reversal: All sold product quantities will automatically be returned to stock, and a void event will be recorded.';

  modal.classList.remove('hidden');
}

export function closeVoidTransactionModal() {
  document.getElementById('void-transaction-modal')?.classList.add('hidden');
  pendingVoidTransaction = null;
}

function setupVoidReasonEvents() {
  const closeBtn = document.getElementById('void-modal-close');
  const cancelBtn = document.getElementById('void-modal-cancel');
  const form = document.getElementById('void-transaction-form');

  if (closeBtn) closeBtn.addEventListener('click', closeVoidTransactionModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeVoidTransactionModal);

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const reasonSelect = document.getElementById('void-reason-select');
      const notesInput = document.getElementById('void-reason-notes');
      const selectedReason = reasonSelect?.value || '';
      const notes = notesInput?.value.trim() || '';

      if (!selectedReason) {
        ctx.showNotice('Please select a mandatory void reason.', 'error');
        return;
      }

      const fullReason = notes ? `${selectedReason} - ${notes}` : selectedReason;
      const targetTransaction = pendingVoidTransaction;
      closeVoidTransactionModal();

      if (targetTransaction && ctx?.deleteTransactionRecordInternal) {
        await ctx.deleteTransactionRecordInternal(targetTransaction, null, fullReason, {
          reason: selectedReason,
          notes: notes
        });
      }
    });
  }

  // Voided Transactions Table Modal wiring
  const voidHistoryBtn = document.getElementById('transactions-void-history-btn');
  const arVoidHistoryBtn = document.getElementById('ar-void-history-btn');
  const voidHistoryClose = document.getElementById('void-history-modal-close');
  const voidHistoryDismiss = document.getElementById('void-history-modal-dismiss');
  const voidHistorySearch = document.getElementById('void-history-search-input');
  const voidHistoryFilterEl = document.getElementById('void-history-reason-filter');
  const voidHistoryRefresh = document.getElementById('void-history-refresh-btn');

  if (voidHistoryBtn) voidHistoryBtn.addEventListener('click', openVoidedTransactionsModal);
  if (arVoidHistoryBtn) arVoidHistoryBtn.addEventListener('click', openVoidedTransactionsModal);
  if (voidHistoryClose) voidHistoryClose.addEventListener('click', closeVoidedTransactionsModal);
  if (voidHistoryDismiss) voidHistoryDismiss.addEventListener('click', closeVoidedTransactionsModal);

  if (voidHistorySearch) {
    voidHistorySearch.addEventListener('input', (e) => {
      voidHistorySearchTerm = (e.target.value || '').toLowerCase().trim();
      voidHistoryCurrentPage = 1;
      renderVoidedTransactionsTable();
    });
  }

  if (voidHistoryFilterEl) {
    voidHistoryFilterEl.addEventListener('change', (e) => {
      voidHistoryReasonFilter = e.target.value;
      voidHistoryCurrentPage = 1;
      renderVoidedTransactionsTable();
    });
  }

  if (voidHistoryRefresh) {
    voidHistoryRefresh.addEventListener('click', () => {
      renderVoidedTransactionsTable();
      updateVoidedTransactionsBadge();
      ctx?.showNotice?.('Voided transactions log refreshed.', 'info');
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. PHYSICAL STOCK COUNT AUDIT WORKSHEET
// ─────────────────────────────────────────────────────────────────────────────

let auditProductsCache = [];

export function openInventoryAuditModal() {
  const modal = document.getElementById('inventory-audit-modal');
  if (!modal || !ctx) return;

  let draftCounts = null;
  try {
    const rawDraft = localStorage.getItem('hw_audit_worksheet_draft');
    if (rawDraft) draftCounts = JSON.parse(rawDraft);
  } catch (_) {}

  const products = ctx.getProducts() || [];
  auditProductsCache = products.map(p => {
    const sysStock = Number(p.stock || 0);
    const counted = (draftCounts && draftCounts[p.id] !== undefined)
      ? Number(draftCounts[p.id])
      : sysStock;
    return {
      id: p.id,
      _pbId: p._pbId,
      code: p.code || '',
      name: p.name || '',
      category: p.category || '',
      location: p.location || 'Bodega / Warehouse',
      unit: p.unit || 'piece',
      price: Number(p.price || 0),
      systemStock: sysStock,
      countedStock: counted,
      variance: Number((counted - sysStock).toFixed(6))
    };
  });

  // Populate category and location filter options
  const catFilter = document.getElementById('audit-category-filter');
  const locFilter = document.getElementById('audit-location-filter');

  if (catFilter) {
    const cats = [...new Set(products.map(p => p.category).filter(Boolean))];
    catFilter.innerHTML = '<option value="">All Categories</option>' + cats.map(c => `<option value="${ctx.escapeHtml(c)}">${ctx.escapeHtml(c)}</option>`).join('');
  }

  if (locFilter) {
    const locs = [...new Set(products.map(p => p.location).filter(Boolean))];
    locFilter.innerHTML = '<option value="">All Locations</option>' + locs.map(l => `<option value="${ctx.escapeHtml(l)}">${ctx.escapeHtml(l)}</option>`).join('');
  }

  renderAuditWorksheetTable();
  modal.classList.remove('hidden');
}

export function closeInventoryAuditModal() {
  document.getElementById('inventory-audit-modal')?.classList.add('hidden');
}

export function renderAuditWorksheetTable() {
  const tbody = document.getElementById('audit-worksheet-tbody');
  if (!tbody || !ctx) return;

  const searchVal = (document.getElementById('audit-search-input')?.value || '').toLowerCase().trim();
  const catVal = document.getElementById('audit-category-filter')?.value || '';
  const locVal = document.getElementById('audit-location-filter')?.value || '';

  const filtered = auditProductsCache.filter(p => {
    const matchSearch = !searchVal ||
      p.name.toLowerCase().includes(searchVal) ||
      p.code.toLowerCase().includes(searchVal);
    const matchCat = !catVal || p.category === catVal;
    const matchLoc = !locVal || p.location === locVal;
    return matchSearch && matchCat && matchLoc;
  });

  // Calculate overall metrics
  let totalItems = auditProductsCache.length;
  let itemsCounted = auditProductsCache.filter(p => p.countedStock !== '').length;
  let withVariance = auditProductsCache.filter(p => Math.abs(Number(p.variance || 0)) >= 0.000001).length;
  let netVarianceValue = ctx.roundMoney(auditProductsCache.reduce((sum, p) => sum + ctx.roundMoney(Number(p.variance || 0) * Number(p.price || 0)), 0));

  const totalEl = document.getElementById('audit-stat-total');
  const countedEl = document.getElementById('audit-stat-counted');
  const variancesEl = document.getElementById('audit-stat-variances');
  const netValueEl = document.getElementById('audit-stat-net-value');

  if (totalEl) totalEl.textContent = totalItems;
  if (countedEl) countedEl.textContent = itemsCounted;
  if (variancesEl) variancesEl.textContent = withVariance;
  if (netValueEl) {
    netValueEl.textContent = `${netVarianceValue >= 0 ? '+' : ''}₱${netVarianceValue.toFixed(2)}`;
    netValueEl.style.color = netVarianceValue < 0 ? '#dc2626' : (netVarianceValue > 0 ? '#0284c7' : '#16a34a');
  }

  tbody.innerHTML = '';
  filtered.forEach((p, idx) => {
    const row = document.createElement('tr');
    const variance = p.variance;
    let statusHtml = '<span style="color:#16a34a; font-weight:700;">Matched</span>';
    if (variance > 0) {
      statusHtml = `<span style="color:#0284c7; font-weight:700;">+${variance} (Over)</span>`;
    } else if (variance < 0) {
      statusHtml = `<span style="color:#dc2626; font-weight:700;">${variance} (Short)</span>`;
    }

    row.innerHTML = `
      <td>${idx + 1}</td>
      <td style="font-weight:600;">${ctx.escapeHtml(p.code || '-')}</td>
      <td>${ctx.escapeHtml(p.name)}</td>
      <td>${ctx.escapeHtml(p.location || 'Bodega')}</td>
      <td>${ctx.escapeHtml(p.unit || 'piece')}</td>
      <td style="text-align:right; font-weight:600;">${p.systemStock}</td>
      <td style="text-align:center;">
        <input type="number" class="audit-counted-input" data-id="${p.id}" value="${p.countedStock}" min="0" step="0.000001" style="width:80px; text-align:center; padding:4px; border:1px solid #cbd5e1; border-radius:4px; font-weight:700;" />
      </td>
      <td style="text-align:right; font-weight:700; color:${variance < 0 ? '#dc2626' : (variance > 0 ? '#0284c7' : '#16a34a')};">
        ${variance > 0 ? '+' : ''}${variance}
      </td>
      <td style="text-align:center;">${statusHtml}</td>
    `;
    tbody.appendChild(row);
  });

  tbody.querySelectorAll('.audit-counted-input').forEach(input => {
    input.addEventListener('change', (e) => {
      const pId = e.target.dataset.id;
      const target = auditProductsCache.find(p => p.id === pId);
      if (!target) return;
      const val = parseFloat(e.target.value);
      target.countedStock = isNaN(val) ? 0 : val;
      target.variance = Number((target.countedStock - target.systemStock).toFixed(6));
      renderAuditWorksheetTable();
    });
  });
}

export async function applyAuditAdjustments() {
  if (!ctx) return;
  if (!auditProductsCache.some(item => Math.abs(Number(item.variance || 0)) >= 0.000001)) {
    ctx.showNotice('No variances found between physical count and system stock.', 'info');
    closeInventoryAuditModal();
    return false;
  }
  if (!confirm('Reconcile Inventory Audit:\n\nStock balances, movement records, and audit history will be saved together. Proceed with adjustment?')) return false;

  try {
    return await ctx.runSerializedInventoryWorkflow(async () => {
      const adjusted = auditProductsCache.filter(item => Math.abs(Number(item.variance || 0)) >= 0.000001);
      if (!adjusted.length) return false;
      if (adjusted.some(item => !Number.isFinite(Number(item.countedStock)) || Number(item.countedStock) < 0 || !Number.isFinite(Number(item.variance)))) {
        throw new Error('Enter a valid nonnegative physical count for every adjusted product.');
      }
      const now = new Date();
      const user = ctx.getCurrentUser?.();
      const userName = user?.fullname || user?.username || 'Auditor';
      const requests = [];
      const updates = [];
      for (const item of adjusted) {
        const localProduct = (ctx.getProducts() || []).find(product => product.id === item.id);
        const productId = localProduct?._pbId || item._pbId;
        if (!localProduct || !productId) throw new Error('Product "' + item.name + '" is no longer available. Refresh the audit worksheet.');
        const currentStock = Number(localProduct.stock ?? item.systemStock ?? 0);
        // Preserve sales made since counting by applying the quantity variance to current stock.
        const stock = Number(Math.max(0, currentStock + Number(item.variance)).toFixed(6));
        const actualVariance = Number((stock - currentStock).toFixed(6));
        requests.push({ method: 'PATCH', url: '/api/collections/products/records/' + productId, body: { stock } });
        const movement = {
          type: 'adjust', productId, productName: item.name, qty: Math.abs(actualVariance), unit: item.unit || 'piece',
          performedBy: userName + ' (Physical Audit Variance: ' + (actualVariance >= 0 ? '+' : '') + actualVariance + ')', occurredAt: now.toISOString(),
        };
        if (actualVariance !== 0) requests.push({ method: 'POST', url: '/api/collections/stock_movements/records', body: movement });
        updates.push({ item, localProduct, stock, movement, actualVariance });
      }
      const auditRecord = {
        id: 'AUD-' + Date.now(), date: now.toISOString(), performedBy: userName,
        totalItemsChecked: auditProductsCache.length, adjustedCount: adjusted.length,
        variances: adjusted.map(item => ({ productId: item.id, name: item.name, system: item.systemStock, physical: item.countedStock, variance: item.variance })),
      };
      const audits = [auditRecord, ...(ctx.getInventoryAudits() || [])];
      await ctx.commitBusinessWorkflow({ requests, datasets: [[ctx.BUSINESS_DATASET_KEYS.INVENTORY_AUDITS, audits]] });

      ctx.setInventoryAudits(audits);
      for (const { item, localProduct, stock, movement, actualVariance } of updates) {
        localProduct.stock = stock;
        item.systemStock = stock;
        item.countedStock = stock;
        item.variance = 0;
        if (actualVariance !== 0) (ctx.getStockMovements() || []).unshift({
          createdAt: movement.occurredAt, type: movement.type, productId: movement.productId, product: movement.productName,
          qty: movement.qty, unit: movement.unit, time: now.toLocaleString('en-US'), by: movement.performedBy,
        });
      }
      ctx.showNotice('Inventory reconciled: ' + adjusted.length + ' item stock balances updated.', 'success');
      closeInventoryAuditModal();
      ctx.updateInventoryStats();
      ctx.renderInventoryTable();
      ctx.renderInventoryMovements();
      return true;
    });
  } catch (error) {
    console.error('Audit reconciliation failed:', error);
    ctx.showNotice('Audit adjustment failed: ' + error.message, 'error');
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. RMA: CUSTOMER RETURNS & SUPPLIER RETURNS (RTV)
// ─────────────────────────────────────────────────────────────────────────────

export function openInventoryReturnsModal(tab = 'customer') {
  const modal = document.getElementById('inventory-returns-modal');
  if (!modal || !ctx) return;

  const products = ctx.getProducts() || [];
  const suppliers = ctx.getSuppliers() || [];

  // Populate products for customer return
  const custProdSelect = document.getElementById('rma-cust-product');
  if (custProdSelect) {
    custProdSelect.innerHTML = '<option value="" disabled selected hidden>Choose product to return...</option>' +
      products.map(p => `<option value="${p.id}" data-price="${p.price}">${ctx.escapeHtml(p.name)} (Current Stock: ${p.stock})</option>`).join('');
  }

  // Populate suppliers for RTV
  const suppSelect = document.getElementById('rma-supp-select');
  if (suppSelect) {
    suppSelect.innerHTML = '<option value="" disabled selected hidden>Select Supplier...</option>' +
      suppliers.map(s => `<option value="${s.id}">${ctx.escapeHtml(getSupplierName(s))}</option>`).join('');
  }

  // Populate products for supplier return
  const suppProdSelect = document.getElementById('rma-supp-product');
  if (suppProdSelect) {
    suppProdSelect.innerHTML = '<option value="" disabled selected hidden>Select product to return...</option>' +
      products.map(p => `<option value="${p.id}" data-cost="${p.wholesalePrice || 0}">${ctx.escapeHtml(p.name)} (Current Stock: ${p.stock})</option>`).join('');
  }

  switchRmaTab(tab);
  modal.classList.remove('hidden');
}

export function closeInventoryReturnsModal() {
  document.getElementById('inventory-returns-modal')?.classList.add('hidden');
}

function switchRmaTab(tab = 'customer') {
  const tabCustBtn = document.getElementById('rma-tab-customer');
  const tabSuppBtn = document.getElementById('rma-tab-supplier');
  const formCust = document.getElementById('rma-customer-form');
  const formSupp = document.getElementById('rma-supplier-form');

  if (tab === 'customer') {
    if (tabCustBtn) {
      tabCustBtn.style.color = '#0284c7';
      tabCustBtn.style.borderBottom = '2px solid #0284c7';
      tabCustBtn.style.background = 'white';
    }
    if (tabSuppBtn) {
      tabSuppBtn.style.color = '#64748b';
      tabSuppBtn.style.borderBottom = 'none';
      tabSuppBtn.style.background = '#f8fafc';
    }
    formCust?.classList.remove('hidden');
    formSupp?.classList.add('hidden');
  } else {
    if (tabSuppBtn) {
      tabSuppBtn.style.color = '#6366f1';
      tabSuppBtn.style.borderBottom = '2px solid #6366f1';
      tabSuppBtn.style.background = 'white';
    }
    if (tabCustBtn) {
      tabCustBtn.style.color = '#64748b';
      tabCustBtn.style.borderBottom = 'none';
      tabCustBtn.style.background = '#f8fafc';
    }
    formSupp?.classList.remove('hidden');
    formCust?.classList.add('hidden');
  }
}

export async function processCustomerReturn(productId, qty, refundAmount, disposition, refundMethod, reason, refTrx, customerName = '') {
  if (!ctx) return false;
  try {
    return await ctx.runSerializedInventoryWorkflow(async () => {
      const prod = (ctx.getProducts() || []).find(p => p.id === productId);
      if (!prod) throw new Error('Select a valid product for this return.');
      const returnQty = Math.round(Number(qty) * 1000000) / 1000000;
      const refundTotal = ctx.roundMoney(Number(refundAmount));
      if (!Number.isFinite(returnQty) || returnQty <= 0) throw new Error('Return quantity must be greater than zero.');
      if (!Number.isFinite(refundTotal) || refundTotal < 0) throw new Error('Refund amount must be a non-negative amount.');
      if (!prod._pbId) throw new Error('This product is not linked to PocketBase. Refresh inventory and try again.');
      const now = new Date();
      const user = ctx.getCurrentUser?.();
      const userName = user?.fullname || user?.username || 'Staff';
      const returnRecord = {
        id: 'RMA-CUST-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        type: 'Customer Return', productId: prod.id, productName: prod.name,
        qty: returnQty, refundAmount: refundTotal, disposition, refundMethod,
        customer: customerName || '', reason, refTrx: refTrx || '', date: now.toISOString(), performedBy: userName,
      };
      // Validate authorization and available cash before any stock or history write.
      const drawerPlan = refundMethod === 'Cash Refund' && refundTotal > 0
        ? planDrawerFloatEvent('Pay Out', refundTotal, 'RMA Refund: ' + prod.name, userName,
          'Ref: ' + (refTrx || returnRecord.id), { source: 'Customer Return', transactionId: refTrx || '', invoiceNo: returnRecord.id })
        : null;
      const requests = [];
      const freshProduct = disposition === 'restock' && ctx.db?.getProduct ? await ctx.db.getProduct(prod._pbId) : prod;
      const newStock = Math.round((Number(freshProduct.stock || 0) + returnQty) * 1000000) / 1000000;
      if (!Number.isFinite(newStock)) throw new Error('Product stock is invalid. Refresh inventory and try again.');
      if (disposition === 'restock') requests.push({
        method: 'PATCH', url: '/api/collections/products/records/' + prod._pbId, body: { stock: newStock },
      });
      const moveData = {
        type: disposition === 'restock' ? 'in' : 'adjust', productId: prod._pbId,
        productName: prod.name, qty: disposition === 'restock' ? returnQty : 0,
        unit: prod.unit || 'piece',
        performedBy: userName + (disposition === 'restock' ? ' (Customer Return - Restocked)' : ' (Customer Return - Damaged / Scrap)'),
        occurredAt: now.toISOString(),
      };
      requests.push({ method: 'POST', url: '/api/collections/stock_movements/records', body: moveData });
      const returns = [returnRecord, ...(ctx.getInventoryReturns() || [])];
      const datasets = [[ctx.BUSINESS_DATASET_KEYS.RETURNS, returns], ...(drawerPlan?.datasets || [])];
      let nextCustomers = null;
      let nextReports = null;
      const transactionUpdates = [];
      if (refundMethod === 'Store Credit' && refundTotal > 0) {
        if (!String(customerName).trim()) throw new Error('Select a customer to receive store credit.');
        const normalizedCustomer = String(customerName).trim().toLowerCase();
        const customers = (ctx.getCustomerRecords() || []).filter(customer => !customer.deletedAt);
        const target = customers.find(c => !c.deletedAt && (String(c.name || '').toLowerCase() === normalizedCustomer || String(c.id) === String(customerName)
          || [...(c.previousNames || []), ...(c.aliases || [])].some(alias => String(alias).toLowerCase() === normalizedCustomer)));
        if (!target) throw new Error('The store credit customer is unavailable. Refresh customers and try again.');
        const openTxList = (ctx.getTransactions?.() || []).filter(tx => {
          const txCustomer = String(tx.customer || '').trim().toLowerCase();
          return (String(tx.customerId || tx.items?.[0]?.customerId || '') === String(target.id)
            || txCustomer === String(target.name).toLowerCase() || [...(target.previousNames || []), ...(target.aliases || [])].some(alias => String(alias).toLowerCase() === txCustomer))
            && Number(tx.payment || 0) < Number(tx.total || 0);
        });
        openTxList.sort((a, b) => Number(String(b.id) === String(refTrx) || String(b._pbId) === String(refTrx)) - Number(String(a.id) === String(refTrx) || String(a._pbId) === String(refTrx)));
        let creditToApply = refundTotal;
        nextReports = [...(ctx.getReportMovementRecords?.() || [])];
        for (const tx of openTxList) {
          if (creditToApply <= 0) break;
          const paid = Number(tx.payment || 0), total = Number(tx.total || 0);
          const applied = ctx.roundMoney(Math.min(creditToApply, Math.max(0, total - paid)));
          if (applied <= 0) continue;
          if (!tx._pbId) throw new Error('A customer invoice is not linked to PocketBase. Refresh transactions and try again.');
          const updated = { ...tx, payment: ctx.roundMoney(paid + applied), paymentStatus: paid + applied >= total ? 'Paid' : 'Unpaid' };
          transactionUpdates.push({ original: tx, updated });
          requests.push({ method: 'PATCH', url: '/api/collections/transactions/records/' + tx._pbId,
            body: { payment: updated.payment, paymentStatus: updated.paymentStatus } });
          const movement = {
            eventKey: 'ar:' + (tx._pbId || tx.id) + ':return:' + returnRecord.id,
            type: ctx.REPORT_MOVEMENT_TYPES.RECEIVABLE, action: 'Customer Payment', date: now.toISOString(),
            source: 'Customer Return', reference: ctx.getInvoiceNo?.(tx) || tx.id,
            relatedReference: tx.id, party: target.name, method: 'Store Credit', amount: applied,
            balance: ctx.roundMoney(total - updated.payment), status: updated.paymentStatus, details: 'Store Credit RMA: ' + prod.name,
          };
          nextReports.unshift(ctx.normalizeReportMovement ? ctx.normalizeReportMovement(movement) : movement);
          creditToApply = ctx.roundMoney(creditToApply - applied);
        }
        nextCustomers = customers.map(c => c === target ? { ...c, currentBalance: ctx.roundMoney(Math.max(0, Number(c.currentBalance || 0) - refundTotal)) } : c);
        datasets.push([ctx.BUSINESS_DATASET_KEYS.CUSTOMERS, nextCustomers]);
        if (transactionUpdates.length) datasets.push([ctx.BUSINESS_DATASET_KEYS.REPORT_MOVEMENTS, nextReports]);
      }
      await ctx.commitBusinessWorkflow({ requests, datasets });
      if (disposition === 'restock') prod.stock = newStock;
      (ctx.getStockMovements() || []).unshift({
        createdAt: now.toISOString(), type: moveData.type, productId: prod.id || prod._pbId,
        product: prod.name, qty: returnQty, unit: prod.unit || 'piece', time: now.toLocaleString(), by: moveData.performedBy,
      });
      ctx.setInventoryReturns(returns);
      if (drawerPlan) applyDrawerFloatPlan(drawerPlan);
      if (nextCustomers) ctx.setCustomerRecords(nextCustomers);
      if (transactionUpdates.length) {
        transactionUpdates.forEach(({ original, updated }) => Object.assign(original, updated));
        ctx.setReportMovementRecords(nextReports);
      }
      ctx.renderAccountsReceivableTable?.(); ctx.refreshReportsView?.();
      ctx.showNotice('Customer return processed for ' + prod.name + ' (' + returnQty + ' ' + (prod.unit || 'units') + ').', 'success');
      closeInventoryReturnsModal(); ctx.updateInventoryStats(); ctx.renderInventoryTable(); ctx.renderInventoryMovements();
      updateReturnsHistoryBadge(); renderReturnsHistoryTable();
      return true;
    });
  } catch (err) {
    console.error('Customer return failed:', err);
    ctx.showNotice('Failed to process return: ' + err.message, 'error');
    return false;
  }
}

function getSupplierName(s) {
  if (!s) return '';
  if (typeof ctx?.getSupplierDisplayName === 'function') {
    return ctx.getSupplierDisplayName(s);
  }
  if (s.name) return String(s.name).trim();
  if (s.type === 'Company') return String(s.lastName || s.firstName || '').trim();
  return String(`${s.firstName || ''} ${s.lastName || ''}`).trim() || String(s.lastName || s.firstName || '').trim();
}

export async function processSupplierReturn(supplierId, productId, qty, unitCost, reason, notes) {
  if (!ctx) return;
  const products = ctx.getProducts() || [];
  const suppliers = ctx.getSuppliers() || [];
  const prod = products.find(p => p.id === productId);
  const supplier = suppliers.find(s => s.id === supplierId);
  if (!prod) return;

  const returnQty = Number(qty) || 1;
  const cost = Number(unitCost) || 0;
  const debitTotal = ctx.roundMoney(returnQty * cost);
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const user = ctx.getCurrentUser?.();
  const userName = user?.fullname || user?.username || 'Staff';
  const supDisplayName = getSupplierName(supplier);

  if (Number(prod.stock || 0) < returnQty) {
    ctx.showNotice(`Insufficient inventory stock (${prod.stock}) to return ${returnQty} units to supplier.`, 'error');
    return;
  }

  try {
    const newStock = Math.max(0, Number(prod.stock || 0) - returnQty);
    if (prod._pbId && ctx.db?.updateProduct) {
      await ctx.db.updateProduct(prod._pbId, { stock: newStock });
    }
    prod.stock = newStock;

    const moveData = {
      type: 'out',
      productId: prod._pbId || prod.id,
      productName: prod.name,
      qty: returnQty,
      unit: prod.unit || 'piece',
      performedBy: `${userName} (RTV to ${supDisplayName || 'Vendor'})`,
      occurredAt: now.toISOString()
    };
    if (ctx.db?.createStockMovement) {
      await ctx.db.createStockMovement(moveData).catch(console.warn);
    }

    (ctx.getStockMovements() || []).unshift({
      createdAt: now.toISOString(),
      type: 'out',
      productId: prod.id || prod._pbId,
      product: prod.name,
      qty: returnQty,
      unit: prod.unit || 'piece',
      time: `${dateStr} ${timeStr}`,
      by: moveData.performedBy
    });

    const returnRecord = {
      id: `RTV-${Date.now()}`,
      type: 'Supplier Return (RTV)',
      supplierId: supplier?.id || '',
      supplierName: supDisplayName || 'Supplier',
      productId: prod.id,
      productName: prod.name,
      qty: returnQty,
      unitCost: cost,
      totalDebit: debitTotal,
      reason,
      notes: notes || '',
      date: now.toISOString(),
      performedBy: userName
    };

    const returns = [returnRecord, ...(ctx.getInventoryReturns() || [])];
    ctx.setInventoryReturns(returns);
    await ctx.saveBusinessDatasetsAtomically([
      [ctx.BUSINESS_DATASET_KEYS.RETURNS, returns]
    ]);

    // Apply debit memo against supplier's open receiving records in Accounts Payable
    let remainingDebit = debitTotal;
    const receiving = ctx.getReceivingInventory ? ctx.getReceivingInventory() : [];
    let receivingUpdated = false;
    for (const rec of receiving) {
      if (remainingDebit <= 0) break;
      if (rec.voided || rec.paid) continue;
      const recSupplier = String(rec.supplier || '').trim().toLowerCase();
      const targetSupLower = supDisplayName.toLowerCase();
      const matchesSupplier = Boolean(
        (supplier?.id && rec.supplierId && String(rec.supplierId) === String(supplier.id))
        || (targetSupLower && recSupplier && recSupplier === targetSupLower)
      );
      if (matchesSupplier) {
        const currentNetDue = Number(rec.netDue ?? rec.total ?? 0);
        if (currentNetDue > 0) {
          const deduct = Math.min(remainingDebit, currentNetDue);
          rec.netDue = ctx.roundMoney(currentNetDue - deduct);
          if (rec.netDue <= 0) {
            rec.paid = true;
            rec.netDue = 0;
            rec.paymentMode = 'Paid via Debit Memo (RTV)';
          } else {
            rec.paymentMode = 'Partial Debit Memo (RTV)';
          }
          remainingDebit = ctx.roundMoney(remainingDebit - deduct);
          receivingUpdated = true;
        }
      }
    }

    if (receivingUpdated) {
      await ctx.saveBusinessDatasetsAtomically([
        [ctx.BUSINESS_DATASET_KEYS.RECEIVING_INVENTORY, receiving]
      ]).catch(console.warn);
      if (typeof ctx.refreshAccountingViews === 'function') {
        ctx.refreshAccountingViews();
      }
    }

    if (ctx.addReportMovement && ctx.REPORT_MOVEMENT_TYPES) {
      ctx.addReportMovement({
        eventKey: `ap:rtv:${returnRecord.id}`,
        type: ctx.REPORT_MOVEMENT_TYPES.PAYABLE,
        action: 'Supplier Payment',
        date: now,
        source: 'Returns',
        reference: returnRecord.id,
        party: supDisplayName || 'Supplier',
        amount: debitTotal,
        notes: `RTV Debit Memo: ${prod.name} (${returnQty} units)`,
      });
    }

    if (typeof ctx.refreshAccountingViews === 'function') ctx.refreshAccountingViews();
    if (typeof ctx.refreshReportsView === 'function') ctx.refreshReportsView();

    ctx.showNotice(`Supplier Return (RTV) processed: ${returnQty} ${prod.unit || 'units'} deducted. Debit Memo: ${ctx.formatCurrency(debitTotal)}.`, 'success');
    closeInventoryReturnsModal();
    ctx.updateInventoryStats();
    ctx.renderInventoryTable();
    ctx.renderInventoryMovements();
    updateReturnsHistoryBadge();
    renderReturnsHistoryTable();
  } catch (err) {
    console.error('Supplier return failed:', err);
    ctx.showNotice(`Failed to process supplier return: ${err.message}`, 'error');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RETURNS & RMA HISTORY LOG TABLE & VOUCHERS
// ─────────────────────────────────────────────────────────────────────────────

let returnsHistoryCurrentPage = 1;
const RETURNS_HISTORY_PAGE_SIZE = 12;
let returnsHistorySearchTerm = '';
let returnsHistoryTypeFilter = 'ALL';
let returnsHistoryDispositionFilter = 'ALL';

export function updateReturnsHistoryBadge() {
  const records = ctx?.getInventoryReturns?.() || [];
  const headerBadge = document.getElementById('inventory-returns-count-badge');
  const totalBadge = document.getElementById('returns-history-total-badge');
  const custBadge = document.getElementById('returns-history-cust-badge');
  const suppBadge = document.getElementById('returns-history-supp-badge');

  const custCount = records.filter(r => r.type === 'Customer Return').length;
  const suppCount = records.filter(r => r.type === 'Supplier Return (RTV)').length;

  if (headerBadge) headerBadge.textContent = records.length;
  if (totalBadge) totalBadge.textContent = `${records.length} Total`;
  if (custBadge) custBadge.textContent = `${custCount} Customer`;
  if (suppBadge) suppBadge.textContent = `${suppCount} Supplier (RTV)`;
}

export function openReturnsHistoryModal() {
  const modal = document.getElementById('returns-history-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  renderReturnsHistoryTable();
}

export function closeReturnsHistoryModal() {
  const modal = document.getElementById('returns-history-modal');
  if (modal) modal.classList.add('hidden');
}

export function renderReturnsHistoryTable() {
  const tbody = document.getElementById('returns-history-table-body');
  if (!tbody || !ctx) return;
  const records = ctx.getInventoryReturns?.() || [];
  const entriesInfo = document.getElementById('returns-history-entries-info');
  updateReturnsHistoryBadge();

  const filtered = records.filter(r => {
    if (returnsHistoryTypeFilter !== 'ALL') {
      if (r.type !== returnsHistoryTypeFilter) return false;
    }
    if (returnsHistoryDispositionFilter !== 'ALL') {
      if (returnsHistoryDispositionFilter === 'rtv') {
        if (r.type !== 'Supplier Return (RTV)') return false;
      } else {
        if (r.disposition !== returnsHistoryDispositionFilter) return false;
      }
    }
    if (returnsHistorySearchTerm) {
      const q = returnsHistorySearchTerm.toLowerCase();
      const idMatch = String(r.id || '').toLowerCase().includes(q);
      const prodMatch = String(r.productName || '').toLowerCase().includes(q);
      const custMatch = String(r.customer || '').toLowerCase().includes(q);
      const suppMatch = String(r.supplierName || '').toLowerCase().includes(q);
      const reasonMatch = String(r.reason || '').toLowerCase().includes(q);
      const notesMatch = String(r.notes || '').toLowerCase().includes(q);
      const byMatch = String(r.performedBy || '').toLowerCase().includes(q);
      const refMatch = String(r.refTrx || '').toLowerCase().includes(q);
      if (!idMatch && !prodMatch && !custMatch && !suppMatch && !reasonMatch && !notesMatch && !byMatch && !refMatch) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12" style="text-align:center; padding:36px; color:#94a3b8;">No returns or RMA records found.</td></tr>`;
    if (entriesInfo) entriesInfo.textContent = 'Showing 0 to 0 of 0 entries';
    renderReturnsHistoryPagination(0, 1);
    return;
  }

  const totalPages = Math.ceil(filtered.length / RETURNS_HISTORY_PAGE_SIZE) || 1;
  if (returnsHistoryCurrentPage > totalPages) returnsHistoryCurrentPage = totalPages;
  if (returnsHistoryCurrentPage < 1) returnsHistoryCurrentPage = 1;

  const startIdx = (returnsHistoryCurrentPage - 1) * RETURNS_HISTORY_PAGE_SIZE;
  const paginated = filtered.slice(startIdx, startIdx + RETURNS_HISTORY_PAGE_SIZE);
  const endIdx = startIdx + paginated.length;

  if (entriesInfo) {
    entriesInfo.textContent = `Showing ${startIdx + 1} to ${endIdx} of ${filtered.length} entries`;
  }

  paginated.forEach((record, index) => {
    const row = document.createElement('tr');
    const isCust = record.type === 'Customer Return';
    const typeBadge = isCust
      ? `<span class="inv-status" style="background:#e0f2fe; color:#0369a1; border-color:#bae6fd; font-weight:700; font-size:11.5px; white-space:nowrap;">Customer Return</span>`
      : `<span class="inv-status" style="background:#f3e8ff; color:#7e22ce; border-color:#e9d5ff; font-weight:700; font-size:11.5px; white-space:nowrap;">Supplier RTV</span>`;

    let actionBadge = '';
    if (isCust) {
      if (record.disposition === 'restock') {
        actionBadge = `<span class="inv-status inv-status--success" style="font-size:11px; font-weight:700;">+ Restocked</span>`;
      } else {
        actionBadge = `<span class="inv-status inv-status--danger" style="font-size:11px; font-weight:700;">⚠️ Scrap / Loss</span>`;
      }
    } else {
      actionBadge = `<span class="inv-status" style="background:#fef3c7; color:#b45309; border-color:#fde68a; font-size:11px; font-weight:700;">- RTV Out</span>`;
    }

    const financialHtml = isCust
      ? `<span style="font-weight:700; color:#dc2626;">Refund ${ctx.formatCurrency(record.refundAmount || 0)}</span>`
      : `<span style="font-weight:700; color:#16a34a;">Debit ${ctx.formatCurrency(record.totalDebit || 0)}</span>`;

    const settlementMode = isCust
      ? (record.refundMethod || 'None')
      : 'AP Debit Memo';

    const party = isCust
      ? (record.customer ? `<span style="font-weight:600; color:#0f172a;">${ctx.escapeHtml(record.customer)}</span>` : '<span style="color:#94a3b8;">Walk-in Customer</span>')
      : `<span style="font-weight:600; color:#7e22ce;">${ctx.escapeHtml(record.supplierName || 'Vendor')}</span>`;

    const dateStr = formatShiftDateTime(record.date);

    row.innerHTML = `
      <td>${startIdx + index + 1}</td>
      <td style="font-weight:700; font-family:monospace; color:#1e293b; white-space:nowrap;">${ctx.escapeHtml(record.id)}</td>
      <td>${typeBadge}</td>
      <td style="font-weight:600; color:#0f172a;">${ctx.escapeHtml(record.productName || 'Product')}</td>
      <td style="text-align:center; font-weight:700;">${Number(record.qty || 1)}</td>
      <td>${actionBadge}</td>
      <td style="text-align:right; white-space:nowrap;">${financialHtml}</td>
      <td style="white-space:nowrap;"><span style="font-size:12px; color:#475569;">${ctx.escapeHtml(settlementMode)}</span></td>
      <td>${party}</td>
      <td style="color:#475569; font-size:12px; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${ctx.escapeHtml((record.reason || '') + (record.notes ? ' - ' + record.notes : ''))}">
        ${ctx.escapeHtml(record.reason || record.notes || '-')}
      </td>
      <td style="white-space:nowrap; font-size:12px; color:#64748b;">${dateStr}</td>
      <td style="text-align:center; white-space:nowrap;">
        <button class="btn btn--secondary rma-view-slip-btn" data-id="${ctx.escapeHtml(record.id)}" style="padding:3px 8px; font-size:11px; display:inline-flex; align-items:center; gap:3px;" title="View & Print RMA Voucher Slip">
          <svg viewBox="0 0 24 24" style="width:11px;height:11px;fill:none;stroke:currentColor;stroke-width:2;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          View Slip
        </button>
      </td>
    `;
    tbody.appendChild(row);
  });

  renderReturnsHistoryPagination(filtered.length, totalPages);

  tbody.querySelectorAll('.rma-view-slip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const rmaId = btn.dataset.id;
      const target = records.find(r => String(r.id) === String(rmaId));
      if (target) previewRmaSlip(target);
    });
  });
}

function renderReturnsHistoryPagination(totalItems, totalPages) {
  const container = document.getElementById('returns-history-pagination');
  if (!container) return;
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '&lt;';
  if (returnsHistoryCurrentPage === 1) prev.disabled = true;
  prev.addEventListener('click', () => {
    if (returnsHistoryCurrentPage > 1) {
      returnsHistoryCurrentPage--;
      renderReturnsHistoryTable();
    }
  });
  container.appendChild(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.className = `page-btn${i === returnsHistoryCurrentPage ? ' page-btn--active' : ''}`;
    btn.textContent = i;
    btn.addEventListener('click', () => {
      returnsHistoryCurrentPage = i;
      renderReturnsHistoryTable();
    });
    container.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '&gt;';
  if (returnsHistoryCurrentPage === totalPages) next.disabled = true;
  next.addEventListener('click', () => {
    if (returnsHistoryCurrentPage < totalPages) {
      returnsHistoryCurrentPage++;
      renderReturnsHistoryTable();
    }
  });
  container.appendChild(next);
}

export function generateRmaSlipHtml(record) {
  const isCust = record.type === 'Customer Return';
  const dateStr = new Date(record.date).toLocaleString();
  const slipTitle = isCust ? 'OFFICIAL RMA RETURN SLIP' : 'SUPPLIER RTV DEBIT MEMO';
  const subTitle = isCust ? 'CUSTOMER RESTOCK / REFUND VOUCHER' : 'RETURN TO VENDOR VOUCHER';

  return `
    <div style="font-family: 'Courier New', Courier, monospace; font-size: 12px; color: #000; line-height: 1.35; width: 100%; max-width: 320px; margin: 0 auto;">
      <div style="text-align: center; font-weight: 800; font-size: 15px; letter-spacing: 0.5px;">PRIME-A&amp;H HARDWARE</div>
      <div style="text-align: center; font-size: 11px;">CONSTRUCTION &amp; INDUSTRIAL SUPPLY</div>
      <div style="text-align: center; font-size: 11px;">Tagum City, Davao del Norte</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="text-align: center; font-weight: 800; font-size: 14px; color:${isCust ? '#0284c7' : '#7e22ce'};">${slipTitle}</div>
      <div style="text-align: center; font-size: 11px;">${subTitle}</div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between;"><span>RMA ID:</span><strong>${ctx.escapeHtml(record.id)}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>DATE &amp; TIME:</span><span>${dateStr}</span></div>
      <div style="display:flex; justify-content:space-between;"><span>ISSUED BY:</span><span>${ctx.escapeHtml(record.performedBy || 'Staff')}</span></div>
      ${isCust ? `
      <div style="display:flex; justify-content:space-between;"><span>CUSTOMER:</span><span>${ctx.escapeHtml(record.customer || 'Walk-in')}</span></div>
      ${record.refTrx ? `<div style="display:flex; justify-content:space-between;"><span>REF TRANSACTION:</span><span>${ctx.escapeHtml(record.refTrx)}</span></div>` : ''}
      ` : `
      <div style="display:flex; justify-content:space-between;"><span>SUPPLIER:</span><span>${ctx.escapeHtml(record.supplierName || 'Vendor')}</span></div>
      `}
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="margin-bottom: 4px;"><strong>RETURNED ITEM:</strong></div>
      <div style="display:flex; justify-content:space-between; margin-bottom: 2px;">
        <span>${ctx.escapeHtml(record.productName || 'Item')}</span>
        <span>x${Number(record.qty || 1)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:11px; color:#475569;">
        <span>STOCK ACTION:</span>
        <span><strong>${isCust ? (record.disposition === 'restock' ? 'RESTOCKED (+Stock)' : 'SCRAPPED (Loss)') : 'RETURNED TO VENDOR (-Stock)'}</strong></span>
      </div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="display:flex; justify-content:space-between; font-size: 13px; font-weight: 800;">
        <span>${isCust ? 'REFUND TOTAL:' : 'TOTAL DEBIT:'}</span>
        <span>${ctx.formatCurrency(isCust ? record.refundAmount : record.totalDebit)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size: 11px;">
        <span>SETTLEMENT:</span>
        <span>${ctx.escapeHtml(isCust ? (record.refundMethod || 'None') : 'AP Invoices Offset')}</span>
      </div>
      <div style="border-top: 1px dashed #000; margin: 8px 0;"></div>
      <div style="margin-bottom: 4px;"><strong>RETURN REASON:</strong></div>
      <div style="padding-left: 8px; margin-bottom: 4px;">${ctx.escapeHtml(record.reason || 'None stated')}</div>
      ${record.notes ? `
      <div style="margin-bottom: 4px;"><strong>ADDITIONAL NOTES:</strong></div>
      <div style="padding-left: 8px; margin-bottom: 6px;">${ctx.escapeHtml(record.notes)}</div>
      ` : ''}
      <div style="border-top: 1px dashed #000; margin: 16px 0 10px 0;"></div>
      <div style="margin-top: 20px; display:flex; justify-content:space-between;">
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Store Encoder</div>
        </div>
        <div style="text-align:center;">
          <div style="border-top:1px solid #000; width:120px; padding-top:2px;">Supervisor / Vendor</div>
        </div>
      </div>
      <div style="text-align:center; font-size:10px; color:#64748b; margin-top:18px;">
        SOLO POS INTEGRATION ENGINE • RMA AUDIT VOUCHER
      </div>
    </div>
  `;
}

export function previewRmaSlip(record) {
  const modal = document.getElementById('z-report-preview-modal');
  const container = document.getElementById('z-report-paper-container');
  if (!modal || !container) return;

  const isCust = record.type === 'Customer Return';
  const titleEl = modal.querySelector('h3');
  if (titleEl) titleEl.textContent = isCust ? 'Customer Return RMA Slip' : 'Supplier RTV Debit Memo';

  const printBtn = document.getElementById('z-report-print-btn');
  if (printBtn) printBtn.textContent = 'Print RMA Slip';

  container.innerHTML = generateRmaSlipHtml(record);
  modal.dataset.currentRmaId = record.id;
  modal.dataset.reportType = 'RMA-Slip';
  modal.classList.remove('hidden');
}

function setupInventoryAuditAndRmaEvents() {
  // Inventory Screen triggers
  const auditBtn = document.getElementById('inv-audit-btn');
  const returnsBtn = document.getElementById('inv-returns-btn');

  if (auditBtn) auditBtn.addEventListener('click', openInventoryAuditModal);
  if (returnsBtn) returnsBtn.addEventListener('click', () => openInventoryReturnsModal('customer'));

  // Audit modal actions
  const auditClose = document.getElementById('audit-modal-close');
  const auditCancel = document.getElementById('audit-modal-cancel');
  const auditPrefill = document.getElementById('audit-prefill-btn');
  const auditClear = document.getElementById('audit-clear-btn');
  const auditApply = document.getElementById('audit-apply-btn');
  const auditSearch = document.getElementById('audit-search-input');
  const auditCat = document.getElementById('audit-category-filter');
  const auditLoc = document.getElementById('audit-location-filter');

  if (auditClose) auditClose.addEventListener('click', closeInventoryAuditModal);
  if (auditCancel) auditCancel.addEventListener('click', closeInventoryAuditModal);
  if (auditPrefill) {
    auditPrefill.addEventListener('click', () => {
      auditProductsCache.forEach(p => {
        p.countedStock = p.systemStock;
        p.variance = 0;
      });
      renderAuditWorksheetTable();
      ctx?.showNotice('Pre-filled all counts with system stock baseline.', 'info');
    });
  }
  if (auditClear) {
    auditClear.addEventListener('click', () => {
      auditProductsCache.forEach(p => {
        p.countedStock = 0;
        p.variance = ctx.roundMoney(0 - p.systemStock);
      });
      renderAuditWorksheetTable();
      ctx?.showNotice('Reset all counted values to zero.', 'info');
    });
  }
  const auditDraft = document.getElementById('audit-save-draft-btn');
  if (auditDraft) {
    auditDraft.addEventListener('click', () => {
      try {
        const counts = {};
        auditProductsCache.forEach(p => {
          if (p.countedStock !== undefined && p.countedStock !== null) {
            counts[p.id] = p.countedStock;
          }
        });
        localStorage.setItem('hw_audit_worksheet_draft', JSON.stringify(counts));
        ctx?.showNotice('Physical count worksheet draft saved.', 'success');
      } catch (err) {
        ctx?.showNotice('Failed to save draft: ' + (err.message || err), 'error');
      }
    });
  }
  if (auditApply) auditApply.addEventListener('click', applyAuditAdjustments);
  if (auditSearch) auditSearch.addEventListener('input', renderAuditWorksheetTable);
  if (auditCat) auditCat.addEventListener('change', renderAuditWorksheetTable);
  if (auditLoc) auditLoc.addEventListener('change', renderAuditWorksheetTable);

  // RMA modal tabs & forms
  const rmaClose = document.getElementById('rma-modal-close');
  const rmaCustCancel = document.getElementById('rma-cust-cancel');
  const rmaSuppCancel = document.getElementById('rma-supp-cancel');
  const rmaTabCust = document.getElementById('rma-tab-customer');
  const rmaTabSupp = document.getElementById('rma-tab-supplier');
  const rmaCustForm = document.getElementById('rma-customer-form');
  const rmaSuppForm = document.getElementById('rma-supplier-form');

  if (rmaClose) rmaClose.addEventListener('click', closeInventoryReturnsModal);
  if (rmaCustCancel) rmaCustCancel.addEventListener('click', closeInventoryReturnsModal);
  if (rmaSuppCancel) rmaSuppCancel.addEventListener('click', closeInventoryReturnsModal);
  if (rmaTabCust) rmaTabCust.addEventListener('click', () => switchRmaTab('customer'));
  if (rmaTabSupp) rmaTabSupp.addEventListener('click', () => switchRmaTab('supplier'));

  const rmaCustProd = document.getElementById('rma-cust-product');
  if (rmaCustProd) {
    rmaCustProd.addEventListener('change', (e) => {
      const selected = e.target.options[e.target.selectedIndex];
      const price = selected.dataset.price;
      const amountInput = document.getElementById('rma-cust-amount');
      if (amountInput && price) amountInput.value = Number(price).toFixed(2);
    });
  }

  const rmaSuppProd = document.getElementById('rma-supp-product');
  if (rmaSuppProd) {
    rmaSuppProd.addEventListener('change', (e) => {
      const selected = e.target.options[e.target.selectedIndex];
      const cost = selected.dataset.cost;
      const costInput = document.getElementById('rma-supp-cost');
      if (costInput && cost) costInput.value = Number(cost).toFixed(2);
    });
  }

  if (rmaCustForm) {
    rmaCustForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const pId = document.getElementById('rma-cust-product')?.value;
      const qty = document.getElementById('rma-cust-qty')?.value;
      const amount = document.getElementById('rma-cust-amount')?.value;
      const disposition = document.getElementById('rma-cust-disposition')?.value;
      const method = document.getElementById('rma-cust-refund-method')?.value;
      const customer = document.getElementById('rma-cust-customer')?.value?.trim() || '';
      const reason = document.getElementById('rma-cust-reason')?.value;
      const ref = document.getElementById('rma-cust-ref-trx')?.value;
      processCustomerReturn(pId, qty, amount, disposition, method, reason, ref, customer);
    });
  }

  if (rmaSuppForm) {
    rmaSuppForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const suppId = document.getElementById('rma-supp-select')?.value;
      const pId = document.getElementById('rma-supp-product')?.value;
      const qty = document.getElementById('rma-supp-qty')?.value;
      const cost = document.getElementById('rma-supp-cost')?.value;
      const reason = document.getElementById('rma-supp-reason')?.value;
      const notes = document.getElementById('rma-supp-notes')?.value;
      processSupplierReturn(suppId, pId, qty, cost, reason, notes);
    });
  }

  // Returns & RMA History Modal wiring
  const returnsHistoryBtn = document.getElementById('inventory-returns-history-btn');
  const returnsHistoryClose = document.getElementById('returns-history-modal-close');
  const returnsHistoryDismiss = document.getElementById('returns-history-modal-dismiss');
  const returnsHistorySearch = document.getElementById('returns-history-search-input');
  const returnsHistoryTypeSelect = document.getElementById('returns-history-type-filter');
  const returnsHistoryDispSelect = document.getElementById('returns-history-disposition-filter');
  const returnsHistoryRefresh = document.getElementById('returns-history-refresh-btn');
  const returnsHistoryShortcut = document.getElementById('returns-history-process-shortcut-btn');

  if (returnsHistoryBtn) returnsHistoryBtn.addEventListener('click', openReturnsHistoryModal);
  if (returnsHistoryClose) returnsHistoryClose.addEventListener('click', closeReturnsHistoryModal);
  if (returnsHistoryDismiss) returnsHistoryDismiss.addEventListener('click', closeReturnsHistoryModal);

  if (returnsHistorySearch) {
    returnsHistorySearch.addEventListener('input', (e) => {
      returnsHistorySearchTerm = (e.target.value || '').toLowerCase().trim();
      returnsHistoryCurrentPage = 1;
      renderReturnsHistoryTable();
    });
  }

  if (returnsHistoryTypeSelect) {
    returnsHistoryTypeSelect.addEventListener('change', (e) => {
      returnsHistoryTypeFilter = e.target.value;
      returnsHistoryCurrentPage = 1;
      renderReturnsHistoryTable();
    });
  }

  if (returnsHistoryDispSelect) {
    returnsHistoryDispSelect.addEventListener('change', (e) => {
      returnsHistoryDispositionFilter = e.target.value;
      returnsHistoryCurrentPage = 1;
      renderReturnsHistoryTable();
    });
  }

  if (returnsHistoryRefresh) {
    returnsHistoryRefresh.addEventListener('click', () => {
      renderReturnsHistoryTable();
      updateReturnsHistoryBadge();
      ctx?.showNotice?.('Returns & RMA history refreshed.', 'info');
    });
  }

  if (returnsHistoryShortcut) {
    returnsHistoryShortcut.addEventListener('click', () => {
      closeReturnsHistoryModal();
      openInventoryReturnsModal('customer');
    });
  }
}
