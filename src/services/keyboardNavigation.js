const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function usableControl(element) {
  if (element.disabled || element.readOnly || element.type === 'hidden' || element.type === 'file') return false;
  const bounds = element.getBoundingClientRect();
  return bounds.width > 0 && bounds.height > 0
    && getComputedStyle(element).visibility !== 'hidden'
    && !element.closest('[inert], [hidden]');
}

export function setupFormArrowNavigation(form) {
  if (!form || form.dataset.arrowNavigationBound) return;
  form.dataset.arrowNavigationBound = 'true';
  let enterHandled = false;
  const navigate = event => {
    if (event.type === 'keyup') {
      if (event.key !== 'Enter') return;
      // Native open selects may consume keydown; handle their confirmation on keyup.
      if (enterHandled) { enterHandled = false; return; }
    }
    const current = document.activeElement;
    const confirmingChoice = event.key === 'Enter' && current?.matches('select, input[list]');
    if ((!ARROW_KEYS.has(event.key) && !confirmingChoice) || event.defaultPrevented || event.isComposing
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (!form.contains(current) || current.isContentEditable) return;
    if (confirmingChoice) {
      event.preventDefault();
      if (event.type === 'keydown') enterHandled = true;
      if (event.repeat) return;
    }
    const direction = confirmingChoice ? 'ArrowDown' : event.key;
    // Keep option selection and datalist suggestions available from the keyboard.
    if (current.matches('[role="combobox"]')) return;
    if (current.matches('select') && !confirmingChoice && ['ArrowUp', 'ArrowDown'].includes(direction)) return;
    if (current.matches('input[list]') && ['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const horizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';
    if (horizontal && typeof current.selectionStart === 'number') {
      if (current.selectionStart !== current.selectionEnd) return;
      if (event.key === 'ArrowLeft' && current.selectionStart > 0) return;
      if (event.key === 'ArrowRight' && current.selectionEnd < current.value.length) return;
    }
    if (current.tagName === 'TEXTAREA' && !horizontal) return;
    const origin = current.getBoundingClientRect();
    const forward = direction === 'ArrowDown' || direction === 'ArrowRight';
    const controls = [...form.querySelectorAll('input, select, textarea, button, [tabindex="0"]')]
      .filter(element => element !== current && usableControl(element));
    const ranked = controls.map(element => {
      const bounds = element.getBoundingClientRect();
      const primary = horizontal
        ? ((bounds.left + bounds.right) - (origin.left + origin.right)) / 2
        : ((bounds.top + bounds.bottom) - (origin.top + origin.bottom)) / 2;
      const overlap = horizontal
        ? Math.min(bounds.bottom, origin.bottom) - Math.max(bounds.top, origin.top)
        : Math.min(bounds.right, origin.right) - Math.max(bounds.left, origin.left);
      const cross = horizontal
        ? Math.abs((bounds.top + bounds.bottom) - (origin.top + origin.bottom)) / 2
        : Math.abs((bounds.left + bounds.right) - (origin.left + origin.right)) / 2;
      return { element, primary, overlap, score: Math.abs(primary) + cross * 0.2 };
    }).filter(item => (forward ? item.primary > 2 : item.primary < -2) && item.overlap > 2)
      .sort((left, right) => left.score - right.score);
    if (!ranked.length) return;
    event.preventDefault();
    ranked[0].element.focus({ preventScroll: true });
    ranked[0].element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  form.addEventListener('keydown', navigate);
  form.addEventListener('keyup', navigate);
}

export function setupTransactionKeyboardNavigation(body) {
  if (!body || body.dataset.keyboardNavigationBound) return;
  body.dataset.keyboardNavigationBound = 'true';
  const rows = () => [...body.querySelectorAll('tr[data-id]')];
  body.addEventListener('focusin', event => {
    const row = event.target.closest('tr[data-id]');
    if (!row) return;
    for (const candidate of rows()) candidate.tabIndex = candidate === row ? 0 : -1;
    // Reuse the existing selection/detail behavior without rerendering focus away.
    row.click();
  });
  body.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const row = event.target.closest('tr[data-id]');
    if (!row) return;
    const allRows = rows();
    const index = allRows.indexOf(row);
    if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? allRows.length - 1
        : Math.max(0, Math.min(allRows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      allRows[nextIndex]?.focus({ preventScroll: true });
      allRows[nextIndex]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const actions = [...row.querySelectorAll('button:not(:disabled)')].filter(usableControl);
      const actionIndex = actions.indexOf(document.activeElement);
      const nextIndex = event.key === 'ArrowRight' ? actionIndex + 1
        : actionIndex < 0 ? actions.length - 1 : actionIndex - 1;
      event.preventDefault();
      if (nextIndex < 0) row.focus();
      else actions[Math.min(nextIndex, actions.length - 1)]?.focus();
    } else if ((event.key === 'Enter' || event.key === ' ') && event.target === row) {
      event.preventDefault();
      row.querySelector('.trx-print-btn')?.click();
    }
  });
}

let dropdownSequence = 0;

export function setupDropdownKeyboardNavigation(select, trigger, menu) {
  if (!select || !trigger || !menu || trigger.dataset.keyboardNavigationBound) return;
  trigger.dataset.keyboardNavigationBound = 'true';
  trigger.tabIndex = select.disabled ? -1 : 0;
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const label = select.id && document.querySelector(`label[for="${select.id}"]`);
  trigger.setAttribute('aria-label', select.getAttribute('aria-label') || label?.textContent.trim()
    || select.id.replaceAll('-', ' ') || 'Select option');
  menu.id = `${select.id || `dropdown-${++dropdownSequence}`}-keyboard-options`;
  menu.setAttribute('role', 'listbox');
  trigger.setAttribute('aria-controls', menu.id);
  let activeIndex = select.selectedIndex;
  const update = () => {
    const open = menu.classList.contains('show');
    trigger.setAttribute('aria-expanded', String(open));
    [...menu.children].forEach((item, index) => {
      item.id = `${menu.id}-${index}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(index === select.selectedIndex));
      item.classList.toggle('keyboard-highlighted', open && index === activeIndex);
    });
    if (open && menu.children[activeIndex]) trigger.setAttribute('aria-activedescendant', menu.children[activeIndex].id);
    else trigger.removeAttribute('aria-activedescendant');
  };
  trigger.addEventListener('click', () => { activeIndex = select.selectedIndex; update(); });
  trigger.addEventListener('focus', update);
  select.addEventListener('change', () => { activeIndex = select.selectedIndex; update(); });
  trigger.addEventListener('keydown', event => {
    if (select.disabled || event.ctrlKey || event.metaKey || event.isComposing) return;
    const open = menu.classList.contains('show');
    const indices = [...select.options].filter(option => !option.disabled && !option.hidden).map(option => option.index);
    if (!indices.length) return;
    if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (!open) trigger.click();
      const position = indices.indexOf(activeIndex);
      if (event.key === 'Home') activeIndex = indices[0];
      else if (event.key === 'End') activeIndex = indices[indices.length - 1];
      else activeIndex = indices[Math.max(0, Math.min(indices.length - 1, position + (event.key === 'ArrowDown' ? 1 : -1)))];
      update();
      menu.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) trigger.click();
      else { menu.children[activeIndex]?.click(); update(); }
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      if (open) { if (event.key === 'Escape') event.preventDefault(); trigger.click(); }
    }
  });
  update();
}
