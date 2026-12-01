(() => {
  'use strict';

  const STATUS_FILTERS = [
    ['all', 'ทั้งหมด'],
    ['pending', 'รอดำเนินการ'],
    ['preparing', 'กำลังชง'],
    ['ready', 'พร้อมเสิร์ฟ'],
    ['completed', 'เสร็จสิ้น'],
    ['cancelled', 'ยกเลิก']
  ];

  const STATUS_LABELS = {
    pending: 'รอดำเนินการ',
    preparing: 'กำลังชง',
    ready: 'พร้อมเสิร์ฟ',
    completed: 'เสร็จสิ้น',
    cancelled: 'ยกเลิกแล้ว'
  };

  const NEXT_ACTIONS = {
    pending: [
      { status: 'preparing', label: 'เริ่มชง', cls: 'btn-primary' },
      { status: 'cancelled', label: 'ยกเลิก', cls: 'btn-danger' }
    ],
    preparing: [
      { status: 'ready', label: 'พร้อมเสิร์ฟ', cls: 'btn-success' },
      { status: 'cancelled', label: 'ยกเลิก', cls: 'btn-danger' }
    ],
    ready: [
      { status: 'completed', label: 'ลูกค้ารับแล้ว', cls: 'btn-secondary' }
    ],
    completed: [],
    cancelled: []
  };

  const state = {
    user: null,
    activeFilter: 'all',
    orders: [],
    pollTimer: null,
    updatingIds: new Set()
  };

  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatBaht(satang) {
    const baht = Number(satang || 0) / 100;
    return `${Number.isInteger(baht) ? baht : baht.toFixed(2)} บาท`;
  }

  function setError(id, msg) {
    const node = $(id);
    if (!msg) {
      node.hidden = true;
      node.textContent = '';
    } else {
      node.hidden = false;
      node.textContent = msg;
    }
  }

  function showLoginView() {
    stopPolling();
    state.user = null;
    state.orders = [];
    $('login-section').hidden = false;
    $('dashboard-section').hidden = true;
    $('orders-grid').replaceChildren();
  }

  function showDashboardView(user) {
    state.user = user;
    $('login-section').hidden = true;
    $('dashboard-section').hidden = false;
    $('kitchen-user-info').textContent = `ผู้ใช้งาน: ${user.displayName} (${user.username}) · อัปเดตอัตโนมัติทุก 4 วินาที`;
    renderFilterTabs();
    fetchOrders();
    startPolling();
  }

  function renderFilterTabs() {
    const wrap = $('status-tabs');
    wrap.replaceChildren();
    for (const [key, label] of STATUS_FILTERS) {
      const btn = el('button', `tab-btn${state.activeFilter === key ? ' active' : ''}`, label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.activeFilter === key));
      btn.addEventListener('click', () => {
        state.activeFilter = key;
        renderFilterTabs();
        fetchOrders();
      });
      wrap.appendChild(btn);
    }
  }

  function renderOrders() {
    const grid = $('orders-grid');
    grid.replaceChildren();
    $('orders-empty').hidden = state.orders.length > 0;

    for (const order of state.orders) {
      const card = el('article', 'kitchen-order-card');
      const head = el('div', 'kitchen-order-head');
      const titleWrap = el('div');
      titleWrap.appendChild(el('strong', '', order.orderCode));
      const timeText = new Date(order.createdAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
      titleWrap.appendChild(el('div', 'muted', `ลูกค้า: ${order.customerName} · ${timeText}`));

      const badge = el('span', `badge badge-${order.status}`, STATUS_LABELS[order.status] || order.status);
      head.append(titleWrap, badge);

      const itemsList = el('ul', 'kitchen-items');
      for (const item of order.items) {
        const tops = (item.options?.toppings || []).map((t) => t.labelTh).join(', ');
        const optText = [
          item.options?.temperature?.labelTh,
          item.options?.size?.labelTh,
          item.options?.sweetness?.labelTh,
          tops ? `+ ${tops}` : ''
        ].filter(Boolean).join(' · ');
        itemsList.appendChild(el('li', '', `${item.itemNameTh} × ${item.quantity} (${optText}) — ${formatBaht(item.lineTotalSatang)}`));
      }

      card.append(head, itemsList);
      if (order.note) {
        card.appendChild(el('div', 'notice notice-info', `หมายเหตุ: ${order.note}`));
      }
      card.appendChild(el('div', 'price', `ยอดรวม: ${formatBaht(order.totalSatang)}`));

      const actions = NEXT_ACTIONS[order.status] || [];
      if (actions.length > 0) {
        const actionRow = el('div', 'kitchen-actions');
        const busy = state.updatingIds.has(order.id);
        for (const act of actions) {
          const btn = el('button', `btn btn-sm ${act.cls}`, act.label);
          btn.type = 'button';
          btn.disabled = busy;
          btn.addEventListener('click', () => updateStatus(order.id, act.status));
          actionRow.appendChild(btn);
        }
        card.appendChild(actionRow);
      }

      grid.appendChild(card);
    }
  }

  async function fetchOrders() {
    if (!state.user) return;
    setError('kitchen-feedback', '');
    try {
      const qs = state.activeFilter === 'all' ? '' : `?status=${encodeURIComponent(state.activeFilter)}`;
      const res = await fetch(`/api/kitchen/orders${qs}`);
      if (res.status === 401) {
        showLoginView();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError('kitchen-feedback', data.error || 'โหลดรายการออเดอร์ไม่สำเร็จ');
        return;
      }
      state.orders = data.orders || [];
      renderOrders();
    } catch {
      setError('kitchen-feedback', 'ไม่สามารถเชื่อมต่อ server เพื่อดึงรายการออเดอร์ได้');
    }
  }

  async function updateStatus(orderId, nextStatus) {
    if (state.updatingIds.has(orderId)) return;
    state.updatingIds.add(orderId);
    renderOrders();
    setError('kitchen-feedback', '');

    try {
      const res = await fetch(`/api/kitchen/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      if (res.status === 401) {
        showLoginView();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError('kitchen-feedback', data.error || 'อัปเดตสถานะไม่สำเร็จ');
        return;
      }
      await fetchOrders();
    } catch {
      setError('kitchen-feedback', 'เชื่อมต่อ server ไม่ได้ขณะอัปเดตสถานะ');
    } finally {
      state.updatingIds.delete(orderId);
      renderOrders();
    }
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(fetchOrders, 4000);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    setError('login-error', '');
    const username = $('kitchen-username').value.trim();
    const password = $('kitchen-password').value;
    if (!username || !password) {
      setError('login-error', 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
      return;
    }

    const btn = $('login-submit-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังเข้าสู่ระบบ...';
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError('login-error', res.status === 401 ? 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' : (data.error || 'เข้าสู่ระบบไม่สำเร็จ'));
        return;
      }
      $('kitchen-password').value = '';
      showDashboardView(data.user);
    } catch {
      setError('login-error', 'ไม่สามารถเชื่อมต่อ server ได้');
    } finally {
      btn.disabled = false;
      btn.textContent = 'เข้าสู่ระบบ';
    }
  }

  async function handleLogout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    showLoginView();
  }

  async function init() {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) {
        const data = await res.json();
        showDashboardView(data.user);
        return;
      }
    } catch {}
    showLoginView();
  }

  $('login-form').addEventListener('submit', handleLogin);
  $('refresh-orders-btn').addEventListener('click', fetchOrders);
  $('logout-btn').addEventListener('click', handleLogout);

  init();
})();
