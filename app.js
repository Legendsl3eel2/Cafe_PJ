(() => {
  'use strict';

  const STORAGE_KEY = 'drink_order_active_tracking_v1';
  const STATUS_LABELS = {
    pending: 'รอดำเนินการ',
    preparing: 'กำลังชง',
    ready: 'พร้อมรับแล้ว',
    completed: 'ลูกค้ารับแล้ว',
    cancelled: 'ยกเลิกแล้ว'
  };

  const state = {
    menuItems: [],
    options: { temperature: [], size: [], sweetness: [], topping: [] },
    activeCategory: 'ทั้งหมด',
    cart: [],
    modalItem: null,
    modalDraft: null,
    idempotencyKey: generateKey(),
    isSubmitting: false,
    tracking: loadTracking(),
    pollTimer: null
  };

  const $ = (id) => document.getElementById(id);

  function generateKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }

  function formatBaht(satang) {
    const baht = Number(satang || 0) / 100;
    const text = Number.isInteger(baht) ? String(baht) : baht.toFixed(2);
    return `${text} บาท`;
  }

  function formatDelta(satang) {
    if (!satang) return '';
    const baht = satang / 100;
    const prefix = satang > 0 ? '+' : '';
    return ` (${prefix}${Number.isInteger(baht) ? baht : baht.toFixed(2)} ฿)`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function rotateIdempotencyKey() {
    state.idempotencyKey = generateKey();
  }

  function loadTracking() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.orderCode && parsed.trackingToken) return parsed;
    } catch {}
    return null;
  }

  function saveTracking(data) {
    state.tracking = data;
    try {
      if (data) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  function showFeedback(kind, message) {
    const box = $('order-feedback');
    if (!message) {
      box.hidden = true;
      box.textContent = '';
      box.className = 'notice';
      return;
    }
    box.hidden = false;
    box.className = `notice ${kind === 'error' ? 'notice-error' : kind === 'ok' ? 'notice-ok' : 'notice-info'}`;
    box.textContent = message;
  }

  function findOption(group, code) {
    return (state.options[group] || []).find((opt) => opt.code === code);
  }

  function defaultCode(group) {
    const list = state.options[group] || [];
    const def = list.find((opt) => opt.isDefault) || list[0];
    return def ? def.code : '';
  }

  function calcCartItemEstimate(item) {
    const menu = state.menuItems.find((m) => m.id === item.menuItemId);
    if (!menu) return 0;
    let unit = menu.basePriceSatang;
    for (const group of ['temperature', 'size', 'sweetness']) {
      const opt = findOption(group, item[group]);
      if (opt) unit += opt.priceDeltaSatang;
    }
    for (const code of item.toppings) {
      const top = findOption('topping', code);
      if (top) unit += top.priceDeltaSatang;
    }
    return unit * item.quantity;
  }

  function renderCategoryTabs() {
    const wrap = $('category-tabs');
    wrap.replaceChildren();
    const cats = ['ทั้งหมด', ...new Set(state.menuItems.map((i) => i.category))];
    for (const cat of cats) {
      const btn = el('button', `tab-btn${state.activeCategory === cat ? ' active' : ''}`, cat);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.activeCategory === cat));
      btn.addEventListener('click', () => {
        state.activeCategory = cat;
        renderCategoryTabs();
        renderMenuGrid();
      });
      wrap.appendChild(btn);
    }
  }

  function renderMenuGrid() {
    const grid = $('menu-grid');
    grid.replaceChildren();
    const filtered = state.activeCategory === 'ทั้งหมด'
      ? state.menuItems
      : state.menuItems.filter((item) => item.category === state.activeCategory);

    if (filtered.length === 0) {
      grid.appendChild(el('p', 'muted', 'ไม่พบรายการเครื่องดื่มในหมวดหมู่นี้'));
      return;
    }

    for (const item of filtered) {
      const card = el('article', 'menu-card');
      const top = el('div');
      top.appendChild(el('span', 'menu-cat', item.category));
      top.appendChild(el('h3', 'menu-name', item.nameTh));
      top.appendChild(el('p', 'menu-desc', item.description));

      const foot = el('div', 'menu-foot');
      foot.appendChild(el('span', 'price', `เริ่มต้น ${formatBaht(item.basePriceSatang)}`));
      const btn = el('button', 'btn btn-primary btn-sm', item.isAvailable ? 'เลือกปรับแต่ง' : 'หมดชั่วคราว');
      btn.type = 'button';
      btn.disabled = !item.isAvailable;
      btn.addEventListener('click', () => openModal(item));
      foot.appendChild(btn);

      card.appendChild(top);
      card.appendChild(foot);
      grid.appendChild(card);
    }
  }

  function openModal(item) {
    state.modalItem = item;
    state.modalDraft = {
      menuItemId: item.id,
      temperature: defaultCode('temperature'),
      size: defaultCode('size'),
      sweetness: defaultCode('sweetness'),
      toppings: [],
      quantity: 1
    };
    $('modal-title').textContent = item.nameTh;
    $('modal-desc').textContent = `${item.category} · ${item.description}`;
    renderModalOptions();
    updateModalTotal();
    $('customizer-modal').hidden = false;
  }

  function closeModal() {
    $('customizer-modal').hidden = true;
    state.modalItem = null;
    state.modalDraft = null;
  }

  function renderModalOptions() {
    const container = $('modal-options');
    container.replaceChildren();
    const groups = [
      ['temperature', 'อุณหภูมิ', false],
      ['size', 'ขนาดแก้ว', false],
      ['sweetness', 'ระดับความหวาน', false],
      ['topping', 'ท็อปปิ้งเพิ่มเติม (เลือกได้หลายอย่าง)', true]
    ];

    for (const [groupKey, title, multi] of groups) {
      const list = state.options[groupKey] || [];
      const groupWrap = el('div', 'option-group');
      groupWrap.appendChild(el('p', 'option-group-title', title));
      const chips = el('div', 'option-chips');

      for (const opt of list) {
        const isSelected = multi
          ? state.modalDraft.toppings.includes(opt.code)
          : state.modalDraft[groupKey] === opt.code;
        const chip = el('button', `chip-btn${isSelected ? ' selected' : ''}`, `${opt.labelTh}${formatDelta(opt.priceDeltaSatang)}`);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(isSelected));
        chip.addEventListener('click', () => {
          if (multi) {
            const idx = state.modalDraft.toppings.indexOf(opt.code);
            if (idx >= 0) state.modalDraft.toppings.splice(idx, 1);
            else state.modalDraft.toppings.push(opt.code);
          } else {
            state.modalDraft[groupKey] = opt.code;
          }
          renderModalOptions();
          updateModalTotal();
        });
        chips.appendChild(chip);
      }

      groupWrap.appendChild(chips);
      container.appendChild(groupWrap);
    }
    $('modal-qty-value').textContent = String(state.modalDraft.quantity);
  }

  function updateModalTotal() {
    if (!state.modalDraft) return;
    $('modal-qty-value').textContent = String(state.modalDraft.quantity);
    $('modal-line-total').textContent = formatBaht(calcCartItemEstimate(state.modalDraft));
  }

  function describeOptions(item) {
    const parts = [];
    for (const group of ['temperature', 'size', 'sweetness']) {
      const opt = findOption(group, item[group]);
      if (opt) parts.push(opt.labelTh);
    }
    if (item.toppings.length > 0) {
      const names = item.toppings.map((code) => findOption('topping', code)?.labelTh || code);
      parts.push(`+ ${names.join(', ')}`);
    }
    return parts.join(' · ');
  }

  function addDraftToCart() {
    if (!state.modalDraft) return;
    const draft = {
      ...state.modalDraft,
      toppings: [...state.modalDraft.toppings].sort()
    };
    const match = state.cart.find((c) =>
      c.menuItemId === draft.menuItemId &&
      c.temperature === draft.temperature &&
      c.size === draft.size &&
      c.sweetness === draft.sweetness &&
      c.toppings.join(',') === draft.toppings.join(',')
    );
    if (match) {
      match.quantity = Math.min(20, match.quantity + draft.quantity);
    } else {
      state.cart.push(draft);
    }
    rotateIdempotencyKey();
    showFeedback('', '');
    closeModal();
    renderCart();
  }

  function renderCart() {
    const list = $('cart-list');
    list.replaceChildren();
    const totalQty = state.cart.reduce((sum, item) => sum + item.quantity, 0);
    $('cart-count').textContent = `${totalQty} แก้ว`;
    $('cart-empty').hidden = state.cart.length > 0;
    $('submit-order-btn').disabled = state.isSubmitting || state.cart.length === 0;

    let totalSatang = 0;
    state.cart.forEach((item, index) => {
      const menu = state.menuItems.find((m) => m.id === item.menuItemId);
      const lineEstimate = calcCartItemEstimate(item);
      totalSatang += lineEstimate;

      const row = el('div', 'cart-item');
      const top = el('div', 'cart-item-top');
      top.appendChild(el('p', 'cart-item-name', menu ? menu.nameTh : `เมนู #${item.menuItemId}`));
      top.appendChild(el('span', 'price', formatBaht(lineEstimate)));

      const opts = el('p', 'cart-item-opts', describeOptions(item));

      const actions = el('div', 'cart-item-actions');
      const qtyBox = el('div', 'qty-controls');
      const minus = el('button', 'btn btn-secondary btn-sm', '-');
      minus.type = 'button';
      minus.setAttribute('aria-label', 'ลดจำนวนแก้ว');
      minus.addEventListener('click', () => {
        if (item.quantity > 1) item.quantity -= 1;
        else state.cart.splice(index, 1);
        rotateIdempotencyKey();
        renderCart();
      });

      const qtyVal = el('span', 'qty-val', String(item.quantity));
      const plus = el('button', 'btn btn-secondary btn-sm', '+');
      plus.type = 'button';
      plus.setAttribute('aria-label', 'เพิ่มจำนวนแก้ว');
      plus.disabled = item.quantity >= 20;
      plus.addEventListener('click', () => {
        if (item.quantity < 20) item.quantity += 1;
        rotateIdempotencyKey();
        renderCart();
      });
      qtyBox.append(minus, qtyVal, plus);

      const removeBtn = el('button', 'btn btn-danger btn-sm', 'ลบ');
      removeBtn.type = 'button';
      removeBtn.addEventListener('click', () => {
        state.cart.splice(index, 1);
        rotateIdempotencyKey();
        renderCart();
      });

      actions.append(qtyBox, removeBtn);
      row.append(top, opts, actions);
      list.appendChild(row);
    });

    $('cart-total').textContent = formatBaht(totalSatang);
  }

  function renderTrackedOrder(order) {
    const card = $('tracker-card');
    if (!order) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const badge = $('tracker-badge');
    badge.textContent = STATUS_LABELS[order.status] || order.status;
    badge.className = `badge badge-${order.status}`;

    const timeText = new Date(order.createdAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    $('tracker-meta').textContent = `รหัส ${order.orderCode} · คุณ${order.customerName} · สั่งเมื่อ ${timeText}${order.note ? ` · หมายเหตุ: ${order.note}` : ''}`;

    const ul = $('tracker-items');
    ul.replaceChildren();
    for (const item of order.items) {
      const tops = (item.options?.toppings || []).map((t) => t.labelTh).join(', ');
      const optText = [
        item.options?.temperature?.labelTh,
        item.options?.size?.labelTh,
        item.options?.sweetness?.labelTh,
        tops ? `+ ${tops}` : ''
      ].filter(Boolean).join(' · ');
      ul.appendChild(el('li', '', `${item.itemNameTh} × ${item.quantity} (${optText}) — ${formatBaht(item.lineTotalSatang)}`));
    }
    $('tracker-total').textContent = formatBaht(order.totalSatang);
  }

  async function refreshTrackedOrder() {
    if (!state.tracking) return;
    try {
      const params = new URLSearchParams({ token: state.tracking.trackingToken });
      const res = await fetch(`/api/orders/${encodeURIComponent(state.tracking.orderCode)}?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      renderTrackedOrder(data.order);
      if (data.order.status === 'completed' || data.order.status === 'cancelled') {
        stopPolling();
      }
    } catch {}
  }

  function startPolling() {
    stopPolling();
    if (!state.tracking) return;
    refreshTrackedOrder();
    state.pollTimer = setInterval(refreshTrackedOrder, 4000);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function handleCheckout(event) {
    event.preventDefault();
    if (state.isSubmitting || state.cart.length === 0) return;

    const customerName = $('customer-name').value.trim();
    const note = $('order-note').value.trim();
    if (!customerName) {
      showFeedback('error', 'กรุณากรอกชื่อลูกค้าหรือจุดรับเครื่องดื่ม');
      $('customer-name').focus();
      return;
    }

    state.isSubmitting = true;
    const btn = $('submit-order-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังส่งคำสั่งซื้อ...';
    showFeedback('', '');

    try {
      const payload = {
        idempotencyKey: state.idempotencyKey,
        customerName,
        note,
        items: state.cart.map((item) => ({
          menuItemId: item.menuItemId,
          quantity: item.quantity,
          temperature: item.temperature,
          size: item.size,
          sweetness: item.sweetness,
          toppings: item.toppings
        }))
      };

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': state.idempotencyKey
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 409) rotateIdempotencyKey();
        showFeedback('error', data.error || 'ไม่สามารถส่งคำสั่งซื้อได้ กรุณาลองใหม่');
        return;
      }

      const order = data.order;
      saveTracking({ orderCode: order.orderCode, trackingToken: order.trackingToken });
      renderTrackedOrder(order);
      startPolling();

      state.cart = [];
      $('order-note').value = '';
      rotateIdempotencyKey();
      renderCart();
      showFeedback('ok', `ส่งออเดอร์ ${order.orderCode} สำเร็จ ยอดรวมที่คำนวณจาก server: ${formatBaht(order.totalSatang)}`);
    } catch {
      showFeedback('error', 'เชื่อมต่อ server ไม่ได้ กรุณากดส่งอีกครั้ง (ระบบกันออเดอร์ซ้ำด้วยรหัสเดิมให้อัตโนมัติ)');
    } finally {
      state.isSubmitting = false;
      btn.textContent = 'ส่งคำสั่งซื้อ';
      renderCart();
    }
  }

  async function init() {
    const status = $('menu-status');
    status.hidden = false;
    status.textContent = 'กำลังโหลดเมนูเครื่องดื่ม...';

    try {
      const res = await fetch('/api/menu');
      if (!res.ok) throw new Error('Menu fetch failed');
      const data = await res.json();
      state.menuItems = data.items || [];
      state.options = data.options || state.options;
      status.hidden = true;
      renderCategoryTabs();
      renderMenuGrid();
      renderCart();
    } catch {
      status.className = 'notice notice-error';
      status.textContent = 'โหลดเมนูไม่สำเร็จ กรุณารีเฟรชหน้าใหม่อีกครั้ง';
    }

    if (state.tracking) {
      startPolling();
    }
  }

  $('modal-close-btn').addEventListener('click', closeModal);
  $('customizer-modal').addEventListener('click', (e) => {
    if (e.target === $('customizer-modal')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('customizer-modal').hidden) closeModal();
  });
  $('modal-qty-minus').addEventListener('click', () => {
    if (state.modalDraft && state.modalDraft.quantity > 1) {
      state.modalDraft.quantity -= 1;
      updateModalTotal();
    }
  });
  $('modal-qty-plus').addEventListener('click', () => {
    if (state.modalDraft && state.modalDraft.quantity < 20) {
      state.modalDraft.quantity += 1;
      updateModalTotal();
    }
  });
  $('modal-add-btn').addEventListener('click', addDraftToCart);
  $('customer-name').addEventListener('input', rotateIdempotencyKey);
  $('order-note').addEventListener('input', rotateIdempotencyKey);
  $('checkout-form').addEventListener('submit', handleCheckout);
  $('tracker-refresh-btn').addEventListener('click', refreshTrackedOrder);
  $('tracker-clear-btn').addEventListener('click', () => {
    stopPolling();
    saveTracking(null);
    renderTrackedOrder(null);
  });

  init();
})();
