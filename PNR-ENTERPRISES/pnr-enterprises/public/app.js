(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  const r2 = (n) => Math.round(n * 100) / 100;

  // Only harmless preferences live in the browser (shop mode and cart contents). The server re-checks everything.
  const ls = {
    get(k, d) { try { const v = localStorage.getItem('pnr_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('pnr_' + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } }
  };

  const S = {
    ready: false, bootError: '', cfg: null, products: [], session: null,
    mode: ls.get('mode', 'retail') === 'wholesale' ? 'wholesale' : 'retail',
    cart: ls.get('cart', { retail: {}, wholesale: {} }),
    cat: 'All', q: '', view: 'shop', tab: 'overview',
    cartOpen: false, loginOpen: false, lrole: 'user', lmode: 'login',
    addr: '', pay: '', cartErr: '', placed: null, confirmDel: null,
    data: {}, loadErr: {}
  };
  if (!S.cart || typeof S.cart !== 'object') S.cart = {};
  if (!S.cart.retail) S.cart.retail = {};
  if (!S.cart.wholesale) S.cart.wholesale = {};
  const pending = {};

  /* ---------- talking to the server ---------- */
  class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  async function api(method, path, body) {
    let res;
    try {
      res = await fetch('/api' + path, {
        method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw new ApiError(0, 'Cannot reach the server. Check your internet connection and try again.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) {
      if (res.status === 401 && S.session && path.indexOf('/auth/') !== 0) {
        S.session = null; S.data = {}; S.loadErr = {};
        toast('Your session ended. Please log in again.');
        renderAll();
      }
      throw new ApiError(res.status, (data && data.error) || 'Something went wrong. Please try again.');
    }
    return data;
  }
  function need(key, path, pick) {
    if (S.data[key] !== undefined || pending[key] || S.loadErr[key]) return;
    pending[key] = true;
    api('GET', path).then((r) => { S.data[key] = pick(r); })
      .catch((e) => { S.loadErr[key] = e.message; })
      .finally(() => { pending[key] = false; renderMain(); });
  }
  const loading = (key) => S.loadErr[key]
    ? `<div class="retry"><p class="note">${esc(S.loadErr[key])}</p><button class="btn" data-act="retry" data-v="${key}">Try again</button></div>`
    : '<p class="empty">Loading…</p>';
  async function loadProducts() {
    try { S.products = (await api('GET', '/products')).products; } catch (e) { /* keep the old list */ }
    renderMain(); renderCart(); renderHeader();
  }

  let tt;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 2600); }
  const fmt = (ts) => new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  /* ---------- cart ---------- */
  const prod = (id) => S.products.find((p) => p.id === id);
  const cartMap = () => S.cart[S.mode];
  const priceOf = (p) => (S.mode === 'wholesale' ? p.wholesalePrice : p.price);
  function cartLines() {
    const out = [], m = cartMap();
    Object.keys(m).forEach((k) => {
      const p = prod(Number(k));
      if (p) out.push({ id: p.id, name: p.name, unit: p.unit, icon: p.icon, qty: m[k], price: priceOf(p) });
    });
    return out;
  }
  const cartCount = () => cartLines().reduce((a, l) => a + l.qty, 0);
  function bill(mode, sub) {
    const p = S.cfg.pricing[mode];
    sub = r2(sub);
    const fee = sub === 0 ? 0 : sub >= p.freeAbove ? 0 : p.fee;
    return { sub, fee, total: r2(sub + fee), free: p.freeAbove, min: p.minOrder || 0 };
  }
  const subOf = (lines) => lines.reduce((a, l) => a + l.price * l.qty, 0);
  function setQty(id, q) {
    const p = prod(id), c = cartMap();
    if (!p) return;
    const min = S.mode === 'wholesale' ? p.moq : 1;
    if (q > p.stock) { toast('Only ' + p.stock + ' in stock'); q = p.stock; }
    if (q < min) q = 0;
    if (q <= 0) delete c[id]; else c[id] = q;
    S.cartErr = '';
    ls.set('cart', S.cart);
    renderCart(); renderHeader();
    if (S.view === 'shop') renderMain();
  }
  const nextQty = (id) => { const p = prod(id), q = cartMap()[id] || 0; return q ? q + 1 : (S.mode === 'wholesale' ? p.moq : 1); };

  /* ---------- shop ---------- */
  const stepper = (id, q) => `<div class="step"><button data-act="dec" data-id="${id}" aria-label="Remove one">−</button><span>${q}</span><button data-act="inc" data-id="${id}" aria-label="Add one">+</button></div>`;
  function card(p) {
    const w = S.mode === 'wholesale', q = cartMap()[p.id] || 0;
    const save = w ? Math.round((1 - p.wholesalePrice / p.price) * 100) : 0;
    const out = p.stock <= 0 || (w && p.stock < p.moq);
    return `<article class="card"><div class="art" aria-hidden="true">${esc(p.icon)}${save > 0 ? `<span class="tag">Save ${save}%</span>` : ''}</div>
      <div class="pn">${esc(p.name)}</div><div class="pu">${esc(p.unit)}</div>
      ${w ? `<div class="pm">Min ${p.moq} units</div>` : (p.stock < S.cfg.lowStock && p.stock > 0 ? `<div class="pm">Only ${p.stock} left</div>` : '')}
      <div class="pr"><div class="price">${inr(priceOf(p))}${w ? `<s>Retail ${inr(p.price)}</s>` : ''}</div>
      ${out ? '<button class="add" disabled>Sold out</button>' : (q ? stepper(p.id, q) : `<button class="add" data-act="add" data-id="${p.id}">ADD</button>`)}</div></article>`;
  }
  function categories() {
    const set = S.cfg.categories.slice();
    S.products.forEach((p) => { if (set.indexOf(p.category) < 0) set.push(p.category); });
    return set.filter((c) => S.products.some((p) => p.category === c));
  }
  function shopView() {
    const w = S.mode === 'wholesale', q = S.q.trim().toLowerCase(), pr = S.cfg.pricing, cats = categories();
    const list = S.products.filter((p) => (S.cat === 'All' || p.category === S.cat) && (!q || (p.name + ' ' + p.category).toLowerCase().indexOf(q) > -1));
    let body;
    if (!S.products.length) body = '<p class="empty">The shelves are being stocked. Please check back soon.</p>';
    else if (!list.length) body = `<p class="empty">Nothing matches “${esc(S.q)}”. Try another word or pick a different aisle.</p>`;
    else if (S.cat === 'All' && !q) body = cats.map((c) => { const it = list.filter((p) => p.category === c); return it.length ? `<section class="sec"><h2>${esc(c)}</h2><div class="grid">${it.map(card).join('')}</div></section>` : ''; }).join('');
    else body = `<div class="grid" style="margin-top:14px">${list.map(card).join('')}</div>`;
    const facts = w
      ? ['Minimum order ' + inr(pr.wholesale.minOrder), 'Free delivery above ' + inr(pr.wholesale.freeAbove), 'GST invoice on every order']
      : ['Delivery in 10–15 min', 'Free above ' + inr(pr.retail.freeAbove) + ', else ' + inr(pr.retail.fee), 'UPI or cash on delivery'];
    return `<div class="hero"><h1>${w ? 'Bulk rates for shops, hotels and offices.' : 'Groceries at your door in minutes.'}</h1><div class="facts">${facts.map((f) => `<span class="fact">${esc(f)}</span>`).join('')}</div></div>
      <div class="chips" role="group" aria-label="Aisles">${['All'].concat(cats).map((c) => `<button class="chip${S.cat === c ? ' on' : ''}" data-act="cat" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      ${body}<p class="foot">PNR ENTERPRISES · Retail and wholesale supplies</p>`;
  }

  /* ---------- customer orders ---------- */
  const pillCls = (s) => 's' + Math.max(0, S.cfg.statuses.indexOf(s));
  const modePill = (m) => `<span class="pill ${m === 'wholesale' ? 'w' : ''}">${m === 'wholesale' ? 'Wholesale' : 'Retail'}</span>`;
  function passForm(min) {
    return `<form class="pan stack" id="fPass" style="max-width:none;margin-top:16px"><h3>Change password</h3>
      <label>Current password<input class="in" id="pcur" name="current" type="password" autocomplete="current-password" required></label>
      <label>New password<input class="in" id="pnew" name="next" type="password" autocomplete="new-password" placeholder="At least ${min} characters" required></label>
      <p class="note">Changing it signs you out on your other devices.</p>
      <p class="err" id="perr"></p><button class="btn pri" type="submit">Save new password</button></form>`;
  }
  function ordersView() {
    if (!S.session || S.session.role !== 'customer') {
      return '<div class="gate"><h1>Your orders</h1><p class="note">Log in with your customer account to see your orders.</p><button class="btn pri" data-act="openLogin">Log in</button></div>';
    }
    need('myOrders', '/orders/mine', (r) => r.orders);
    const mine = S.data.myOrders;
    if (mine === undefined) return `<div class="pg"><h1>Your orders</h1>${loading('myOrders')}</div>`;
    if (!mine.length) return '<div class="pg"><h1>Your orders</h1><p class="empty">No orders yet. Your first one will show up here.</p><p style="text-align:center"><a class="btn pri" href="#shop">Start shopping</a></p>' + passForm(8) + '</div>';
    return '<div class="pg"><h1>Your orders</h1>' + mine.map((o) => {
      const idx = S.cfg.statuses.indexOf(o.status);
      return `<div class="ocard"><div class="oh"><b>${esc(o.id)}</b><span>${modePill(o.mode)} <span class="pill ${pillCls(o.status)}">${esc(o.status)}</span></span></div>
        <div class="prog">${S.cfg.statuses.map((s, i) => `<i class="${i <= idx ? 'on' : ''}"></i>`).join('')}</div>
        <div class="pl">${S.cfg.statuses.map((s) => `<span>${esc(s)}</span>`).join('')}</div>
        <div class="note">${o.items.map((l) => esc(l.name) + ' × ' + l.qty).join(', ')}</div>
        <div class="row"><span class="note">${fmt(o.createdAt)} · ${esc(o.payment)}</span><b>${inr(o.total)}</b></div></div>`;
    }).join('') + passForm(8) + '</div>';
  }

  /* ---------- admin ---------- */
  function adminView() {
    if (!S.session || S.session.role !== 'admin') {
      return '<div class="gate"><h1>Admin only</h1><p class="note">Log in with the admin account to manage products and orders.</p><button class="btn pri" data-act="adminGate">Admin login</button></div>';
    }
    const tabs = [['overview', 'Overview'], ['orders', 'Orders'], ['products', 'Products'], ['activity', 'Activity'], ['settings', 'Settings']];
    const body = { orders: admOrders, products: admProducts, activity: admActivity, settings: admSettings }[S.tab] || admOverview;
    return `<div class="pg"><h1>Dashboard</h1><div class="tabs" role="tablist">${tabs.map((t) => `<button class="${S.tab === t[0] ? 'on' : ''}" data-act="atab" data-v="${t[0]}">${t[1]}</button>`).join('')}</div>${body()}</div>`;
  }
  function admOverview() {
    need('aStats', '/admin/stats', (r) => r);
    const s = S.data.aStats;
    if (!s) return loading('aStats');
    const wp = s.revenue ? Math.round(s.wholesaleRevenue / s.revenue * 100) : 0;
    return `<div class="tiles"><div class="tile"><small>Orders</small><div>${s.orders}</div></div><div class="tile"><small>Revenue</small><div>${inr(s.revenue)}</div></div><div class="tile"><small>Open orders</small><div>${s.openOrders}</div></div><div class="tile"><small>Low stock</small><div>${s.lowStock.length}</div></div></div>
      <div class="pan" style="margin-bottom:12px"><h3>Retail and wholesale split</h3><div class="split"><i style="width:${100 - wp}%"></i><i style="width:${wp}%"></i></div><div class="row note"><span>Retail ${100 - wp}%</span><span>Wholesale ${wp}%</span></div></div>
      <div class="two"><div class="pan"><h3>Orders to handle</h3>${s.openList.length ? s.openList.map((o) => `<div class="li"><span><b>${esc(o.id)}</b> · ${esc(o.customerName)}</span><span class="pill ${pillCls(o.status)}">${esc(o.status)}</span></div>`).join('') : '<p class="note">Everything is delivered.</p>'}</div>
      <div class="pan"><h3>Running low</h3>${s.lowStock.length ? s.lowStock.map((p) => `<div class="li"><span>${esc(p.icon)} ${esc(p.name)}</span><b>${p.stock} left</b></div>`).join('') : '<p class="note">All items are well stocked.</p>'}</div></div>`;
  }
  function admOrders() {
    need('aOrders', '/admin/orders', (r) => r.orders);
    const O = S.data.aOrders;
    if (!O) return loading('aOrders');
    if (!O.length) return '<p class="empty">No orders yet.</p>';
    return '<div class="tw"><table><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Placed</th><th>Status</th></tr></thead><tbody>' + O.map((o) =>
      `<tr><td><b>${esc(o.id)}</b><br>${modePill(o.mode)}</td><td>${esc(o.customerName)}<br><span class="note">${esc(o.customerUid)}</span><br><span class="note">${esc(o.address)}</span></td>
      <td class="note" style="max-width:240px">${o.items.map((l) => esc(l.name) + ' × ' + l.qty).join(', ')}</td><td><b>${inr(o.total)}</b><br><span class="note">${esc(o.payment)}</span></td><td class="note">${fmt(o.createdAt)}</td>
      <td><select class="in" data-oid="${esc(o.id)}" aria-label="Status for ${esc(o.id)}">${S.cfg.statuses.map((s) => `<option${s === o.status ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></td></tr>`).join('') + '</tbody></table></div>';
  }
  function admProducts() {
    need('aProducts', '/admin/products', (r) => r.products);
    const P = S.data.aProducts;
    if (!P) return loading('aProducts');
    const f = `<form class="addf" id="fAdd"><h3>Add a product</h3>
      <label>Name<input class="in" name="name" id="anm" maxlength="80" required></label>
      <label>Aisle<select class="in" name="category" id="acat">${S.cfg.categories.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
      <label>Icon<input class="in" name="icon" id="aic" value="📦" maxlength="4" required></label>
      <label>Pack size<input class="in" name="unit" id="aun" placeholder="1 kg" maxlength="30" required></label>
      <label>Retail ₹<input class="in" name="price" id="apr" type="number" min="0.01" step="0.01" required></label>
      <label>Wholesale ₹<input class="in" name="wholesalePrice" id="awp" type="number" min="0.01" step="0.01" required></label>
      <label>Min units<input class="in" name="moq" id="amq" type="number" min="1" step="1" value="10" required></label>
      <label>Stock<input class="in" name="stock" id="ast" type="number" min="0" step="1" value="50" required></label>
      <p class="err" id="aerr" style="grid-column:1/-1"></p><button class="btn pri" type="submit">Add product</button></form>`;
    const num = (p, fl, step) => `<td><input class="in" type="number" min="${fl === 'moq' ? 1 : 0}" step="${step}" value="${p[fl]}" data-pid="${p.id}" data-f="${fl}" aria-label="${esc(p.name)} ${fl}"></td>`;
    const rows = P.map((p) => `<tr><td>${esc(p.icon)} <b>${esc(p.name)}</b><br><span class="note">${esc(p.unit)} · ${esc(p.category)}</span></td>${num(p, 'price', '0.01')}${num(p, 'wholesalePrice', '0.01')}${num(p, 'moq', 1)}${num(p, 'stock', 1)}
      <td>${S.confirmDel === p.id ? `<button class="btn sm bad" data-act="delYes" data-id="${p.id}">Confirm</button>` : `<button class="btn sm" data-act="delAsk" data-id="${p.id}">Remove</button>`}</td></tr>`).join('');
    return f + `<div class="tw"><table><thead><tr><th>Product</th><th>Retail ₹</th><th>Wholesale ₹</th><th>Min units</th><th>Stock</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function admActivity() {
    need('aAudit', '/admin/audit', (r) => r.entries);
    const E = S.data.aAudit;
    if (!E) return loading('aAudit');
    if (!E.length) return '<p class="empty">No activity yet.</p>';
    return '<p class="note" style="margin-top:0">The last 100 sign-ins, failed attempts and changes made by admins.</p><div class="tw"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th><th>Device IP</th></tr></thead><tbody>' +
      E.map((e) => `<tr><td class="note">${fmt(e.createdAt)}</td><td>${esc(e.userName || '—')}</td><td><b>${esc(String(e.action).replace(/_/g, ' '))}</b></td><td class="note">${esc(e.detail || '')}</td><td class="note">${esc(e.ip || '')}</td></tr>`).join('') + '</tbody></table></div>';
  }
  function admSettings() {
    return `<div class="stack" style="max-width:520px"><p class="note" style="margin:0">Signed in as <b>${esc(S.session.uid)}</b>. Admin accounts are created on the server with <code>npm run create-admin</code>.</p>${passForm(12)}</div>`;
  }

  /* ---------- cart drawer + login modal ---------- */
  function cartHTML() {
    const w = S.mode === 'wholesale';
    const head = `<div class="dh"><h2>${w ? 'Wholesale cart' : 'Your cart'}</h2><button class="x" data-act="closeCart" aria-label="Close cart">×</button></div>`;
    if (S.placed) {
      return head + `<div class="db"><div class="done"><div class="tick">✓</div><h3>${esc(S.placed.id)} is confirmed</h3><p class="note">${S.placed.mode === 'wholesale' ? 'We will dispatch it with a GST invoice.' : 'Your order will reach you in 10–15 minutes.'}</p><a class="btn pri" href="#orders" data-act="closeCart">Track order</a></div></div>`;
    }
    const lines = cartLines(), b = bill(S.mode, subOf(lines));
    if (!lines.length) return head + '<div class="db"><p class="empty">Your cart is empty. Add something from the shelves.</p></div>';
    const user = S.session && S.session.role === 'customer';
    const pays = S.cfg.payments[S.mode];
    if (pays.indexOf(S.pay) < 0) S.pay = pays[0];
    return head + `<div class="db">${lines.map((l) => `<div class="line"><div class="art" aria-hidden="true">${esc(l.icon)}</div><div><div class="pn">${esc(l.name)}</div><div class="pu">${esc(l.unit)} · ${inr(l.price)}</div></div>${stepper(l.id, l.qty)}</div>`).join('')}
      <div class="box"><div class="row"><span>Items</span><span>${inr(b.sub)}</span></div><div class="row"><span>Delivery</span><span>${b.fee ? inr(b.fee) : 'Free'}</span></div>
      <div class="row t"><span>To pay</span><span>${inr(b.total)}</span></div>
      ${b.fee ? `<div class="note">Add ${inr(r2(b.free - b.sub))} more for free delivery.</div>` : ''}
      ${w && b.sub < b.min ? `<div class="note" style="color:var(--warn)">Wholesale orders start at ${inr(b.min)}. Add ${inr(r2(b.min - b.sub))} more.</div>` : ''}
      <div class="note">The final amount is confirmed by our server when you place the order.</div></div>
      <label>Delivery address<textarea class="in" id="addr" maxlength="300" placeholder="House or shop no., street, area, pincode">${esc(S.addr)}</textarea></label>
      <label>Payment<select class="in" id="pay">${pays.map((p) => `<option${S.pay === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <p class="err" role="alert">${esc(S.cartErr)}</p></div>
      <div class="dfoot"><button class="btn pri" data-act="place">${user ? 'Place order · ' + inr(b.total) : 'Log in to place order'}</button></div>`;
  }
  function loginHTML() {
    const adm = S.lrole === 'admin', su = !adm && S.lmode === 'signup';
    let f = '<form id="fLogin">';
    if (adm) {
      f += '<label>Admin email<input class="in" id="luid" name="uid" type="email" autocomplete="username" required></label><label>Password<input class="in" id="lpass" name="pass" type="password" autocomplete="current-password" required></label>' +
        '<p class="note">Admin accounts are created by the shop owner on the server. Too many wrong attempts lock the account for 15 minutes.</p>';
    } else {
      if (su) f += '<label>Your name<input class="in" id="lname" name="name" autocomplete="name" maxlength="80" required></label>';
      f += '<label>Phone or email<input class="in" id="luid" name="uid" autocomplete="username" required></label>' +
        `<label>Password<input class="in" id="lpass" name="pass" type="password" autocomplete="${su ? 'new-password' : 'current-password'}"${su ? ' minlength="8" placeholder="At least 8 characters"' : ''} required></label>`;
      if (su) f += '<div class="radios" role="group" aria-label="Account type"><label><input type="radio" name="type" value="Retail" checked> Retail</label><label><input type="radio" name="type" value="Business"> Business</label></div>' +
        '<label>GST number (optional)<input class="in" id="lgst" name="gst" maxlength="15" placeholder="For wholesale invoices"></label>';
    }
    f += `<p class="err" id="lerr" role="alert"></p><button class="btn pri" type="submit" style="padding:12px">${adm ? 'Log in as admin' : su ? 'Create account' : 'Log in'}</button>`;
    if (!adm) f += `<button type="button" class="switch" data-act="lmode" data-v="${su ? 'login' : 'signup'}">${su ? 'I already have an account' : 'New here? Create an account'}</button>`;
    f += '</form>';
    return `<div class="backdrop" data-act="closeLogin"></div><div class="panel" role="dialog" aria-modal="true" aria-label="Login"><div class="dh"><h2>${adm ? 'Admin login' : su ? 'Create account' : 'Customer login'}</h2><button class="x" data-act="closeLogin" aria-label="Close">×</button></div>
      <div class="seg2"><button class="${!adm ? 'on' : ''}" data-act="lrole" data-v="user">Customer</button><button class="${adm ? 'on' : ''}" data-act="lrole" data-v="admin">Admin</button></div>${f}</div>`;
  }

  /* ---------- render ---------- */
  function renderHeader() {
    $('#mR').classList.toggle('on', S.mode === 'retail'); $('#mW').classList.toggle('on', S.mode === 'wholesale');
    $('#mR').setAttribute('aria-pressed', S.mode === 'retail'); $('#mW').setAttribute('aria-pressed', S.mode === 'wholesale');
    const n = S.ready ? cartCount() : 0, b = $('#cartN');
    b.textContent = n; b.hidden = !n;
    const s = S.session;
    $('#acct').innerHTML = s
      ? `<span class="hi">Hi, ${esc(s.name)}</span>${s.role === 'admin' ? '<a class="lnk" href="#admin">Dashboard</a>' : '<a class="lnk" href="#orders">My orders</a>'}<button class="btn ghost sm" data-act="logout">Logout</button>`
      : '<button class="btn ghost" data-act="openLogin">Login</button>';
    $('#searchrow').hidden = S.view !== 'shop';
  }
  function renderFloat() {
    const f = $('#float'), n = S.ready ? cartCount() : 0, show = n > 0 && !S.cartOpen && S.view === 'shop';
    f.hidden = !show;
    if (show) f.innerHTML = `<button class="floatbtn" data-act="openCart"><span>${n} item${n > 1 ? 's' : ''}</span><span>${inr(bill(S.mode, subOf(cartLines())).sub)} · View cart</span></button>`;
  }
  function renderMain() {
    const app = $('#app');
    if (S.bootError) { app.innerHTML = `<div class="retry"><p class="note">${esc(S.bootError)}</p><button class="btn pri" data-act="reboot">Try again</button></div>`; renderFloat(); return; }
    if (!S.ready) { app.innerHTML = '<p class="empty">Loading the shelves…</p>'; return; }
    app.innerHTML = S.view === 'orders' ? ordersView() : S.view === 'admin' ? adminView() : shopView();
    renderFloat();
  }
  function renderCart() {
    let html = '';
    if (S.ready && S.cartOpen) html += `<div class="backdrop" data-act="closeCart"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Cart">${cartHTML()}</aside>`;
    if (S.loginOpen) html += `<div class="modal">${loginHTML()}</div>`;
    $('#layer').innerHTML = html;
    if (S.loginOpen) { const i = $('#luid'); if (i) i.focus(); }
    renderFloat();
  }
  const renderAll = () => { renderHeader(); renderMain(); renderCart(); };
  function route() {
    const h = location.hash.replace('#', '');
    S.view = h === 'orders' || h === 'admin' ? h : 'shop';
    S.data = {}; S.loadErr = {}; S.confirmDel = null;
    renderHeader(); renderMain(); window.scrollTo(0, 0);
  }

  /* ---------- actions ---------- */
  function setSession(user) {
    S.session = user; S.data = {}; S.loadErr = {}; S.loginOpen = false; S.addr = (user && user.address) || S.addr;
    renderAll();
  }
  async function doLogin(form, btn) {
    const v = (n) => (form.elements[n] ? form.elements[n].value.trim() : '');
    const err = (m) => { $('#lerr').textContent = m; if (btn) btn.disabled = false; };
    const pass = form.elements.pass.value;
    try {
      if (S.lrole === 'admin') {
        const r = await api('POST', '/auth/admin-login', { uid: v('uid'), password: pass });
        setSession(r.user); toast('Logged in as admin'); location.hash = 'admin';
      } else if (S.lmode === 'signup') {
        const t = form.querySelector('input[name=type]:checked');
        const r = await api('POST', '/auth/signup', { name: v('name'), uid: v('uid'), password: pass, accountType: t ? t.value : 'Retail', gst: v('gst') });
        setSession(r.user); toast('Welcome, ' + r.user.name);
      } else {
        const r = await api('POST', '/auth/login', { uid: v('uid'), password: pass });
        setSession(r.user); toast('Logged in as ' + r.user.name);
      }
    } catch (e) { err(e.message); }
  }
  async function placeOrder() {
    const lines = cartLines();
    if (!lines.length) return;
    if (!S.session) { S.cartOpen = false; S.loginOpen = true; S.lrole = 'user'; S.lmode = 'login'; renderCart(); return; }
    if (S.session.role !== 'customer') { S.cartErr = 'You are logged in as admin. Log in with a customer account to place orders.'; renderCart(); return; }
    if (S.addr.trim().length < 8) { S.cartErr = 'Enter a full delivery address.'; renderCart(); return; }
    const btn = document.querySelector('[data-act=place]'); if (btn) btn.disabled = true;
    try {
      const r = await api('POST', '/orders', { mode: S.mode, items: lines.map((l) => ({ productId: l.id, qty: l.qty })), address: S.addr.trim(), payment: S.pay });
      S.cart[S.mode] = {}; ls.set('cart', S.cart); S.cartErr = ''; S.placed = r.order; S.data = {};
      renderAll(); loadProducts();
    } catch (e) {
      S.cartErr = e.message; renderCart();
      if (e.status === 409) loadProducts();
    }
  }
  async function logout() {
    try { await api('POST', '/auth/logout', {}); } catch (e) { /* cookie may already be gone */ }
    S.session = null; S.addr = ''; S.data = {}; S.loadErr = {};
    if (S.view !== 'shop') location.hash = 'shop';
    renderAll(); toast('Logged out');
  }
  async function boot() {
    S.bootError = ''; renderMain();
    try {
      const [cfg, prods, me] = await Promise.all([api('GET', '/config'), api('GET', '/products'), api('GET', '/auth/me')]);
      S.cfg = cfg; S.products = prods.products; S.session = me.user; S.addr = (me.user && me.user.address) || '';
      S.pay = cfg.payments[S.mode][0]; S.ready = true;
    } catch (e) { S.bootError = e.message; }
    renderAll(); route();
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]'); if (!t) return;
    const a = t.dataset.act, v = t.dataset.v, id = Number(t.dataset.id);
    if (a === 'mode') { S.mode = v; S.placed = null; S.cartErr = ''; ls.set('mode', v); renderAll(); }
    else if (a === 'cat') { S.cat = v; renderMain(); }
    else if (a === 'add' || a === 'inc') setQty(id, nextQty(id));
    else if (a === 'dec') setQty(id, (cartMap()[id] || 0) - 1);
    else if (a === 'openCart') { S.cartOpen = true; S.placed = null; renderCart(); }
    else if (a === 'closeCart') { S.cartOpen = false; S.placed = null; renderCart(); }
    else if (a === 'openLogin') { S.loginOpen = true; S.lrole = 'user'; renderCart(); }
    else if (a === 'adminGate') { S.loginOpen = true; S.lrole = 'admin'; renderCart(); }
    else if (a === 'closeLogin') { S.loginOpen = false; renderCart(); }
    else if (a === 'lrole') { S.lrole = v; renderCart(); }
    else if (a === 'lmode') { S.lmode = v; renderCart(); }
    else if (a === 'logout') logout();
    else if (a === 'place') placeOrder();
    else if (a === 'reboot') boot();
    else if (a === 'retry') { delete S.loadErr[v]; renderMain(); }
    else if (a === 'atab') { S.tab = v; S.data = {}; S.loadErr = {}; S.confirmDel = null; renderMain(); }
    else if (a === 'delAsk') { S.confirmDel = id; renderMain(); }
    else if (a === 'delYes') {
      api('DELETE', '/admin/products/' + id).then(() => { S.confirmDel = null; delete S.data.aProducts; toast('Product removed'); loadProducts(); })
        .catch((er) => { S.confirmDel = null; toast(er.message); renderMain(); });
    }
  });

  document.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, btn = e.submitter;
    if (f.id === 'fLogin') { if (btn) btn.disabled = true; doLogin(f, btn); }
    else if (f.id === 'fAdd') {
      const g = (n) => f.elements[n].value.trim();
      if (btn) btn.disabled = true;
      api('POST', '/admin/products', { name: g('name'), category: g('category'), icon: g('icon'), unit: g('unit'), price: Number(g('price')), wholesalePrice: Number(g('wholesalePrice')), moq: Number(g('moq')), stock: Number(g('stock')) })
        .then(() => { delete S.data.aProducts; toast('Product added'); loadProducts(); })
        .catch((er) => { $('#aerr').textContent = er.message; if (btn) btn.disabled = false; });
    } else if (f.id === 'fPass') {
      if (btn) btn.disabled = true;
      api('POST', '/auth/password', { current: f.elements.current.value, next: f.elements.next.value })
        .then(() => { f.reset(); $('#perr').textContent = ''; toast('Password changed. Other devices were signed out.'); if (btn) btn.disabled = false; })
        .catch((er) => { $('#perr').textContent = er.message; if (btn) btn.disabled = false; });
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.oid) {
      api('PATCH', '/admin/orders/' + encodeURIComponent(t.dataset.oid), { status: t.value })
        .then(() => { delete S.data.aStats; delete S.data.aOrders; toast(t.dataset.oid + ' marked ' + t.value); })
        .catch((er) => { toast(er.message); delete S.data.aOrders; renderMain(); });
    } else if (t.dataset && t.dataset.pid) {
      const body = {}; body[t.dataset.f] = Number(t.value);
      api('PATCH', '/admin/products/' + t.dataset.pid, body)
        .then((r) => { const i = (S.data.aProducts || []).findIndex((p) => p.id === r.product.id); if (i > -1) S.data.aProducts[i] = r.product; t.value = r.product[t.dataset.f]; delete S.data.aStats; toast('Saved ' + r.product.name); loadProducts(); })
        .catch((er) => { toast(er.message); delete S.data.aProducts; renderMain(); });
    } else if (t.id === 'pay') S.pay = t.value;
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'addr') S.addr = e.target.value;
    else if (e.target.id === 'q') { S.q = e.target.value; renderMain(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (S.cartOpen || S.loginOpen)) { S.cartOpen = false; S.loginOpen = false; S.placed = null; renderCart(); }
  });
  window.addEventListener('hashchange', route);

  renderHeader();
  boot();
})();
