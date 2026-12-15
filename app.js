/* Membership Receipts: the membership secretary's phone app.
   Everything is kept on this phone (localStorage). Payments reach the accounts in a handover file that the
   treasurer imports with Import receipts... in Society Accounts. Money is held in pence. */
(function () {
  'use strict';
  var KEY = 'membership-receipts-v1';
  var R = window.Receipt;
  var METHODS = ['Cash', 'Bank transfer', 'Cheque', 'Card'];
  var view = document.getElementById('view');

  /* ---------- data ---------- */
  function defaults() {
    return {
      settings: { society: '', heading: '', subtitle: 'Official Membership Payment Receipt', feeDescription: 'Membership Fee',
        fee: 0, prefix: '', next: 1, digits: 4, contactEmail: '', contactPhone: '', signature: '', thanks: '',
        treasurerEmail: '', method: 'Cash' },
      members: [], accountPayments: [], payments: [], handovers: [], membersLoaded: null, exported: null
    };
  }
  var db;
  try { db = JSON.parse(localStorage.getItem(KEY)) || defaults(); } catch (e) { db = defaults(); }
  (function upgrade() { var d = defaults(); for (var k in d) if (db[k] === undefined) db[k] = d[k];
    for (var s in d.settings) if (db.settings[s] === undefined) db.settings[s] = d.settings[s]; })();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { alert('This phone would not save the change (' + e.message + '). Save a backup from Settings.'); }
    badge();
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});

  /* ---------- helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return iso(new Date()); }
  function monthOf(isoDate) { return isoDate.slice(0, 7); }
  function addMonths(key, n) { var y = +key.slice(0, 4), m = +key.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + pad(m + 1); }
  function shortMonth(key) { return R.monthName(key).slice(0, 3) + ' ' + key.slice(2, 4); }
  function money(p) { return R.money(p); }
  function pence(text) { var t = String(text).replace(/[^0-9.]/g, ''); if (!t) return NaN;
    return Math.round(parseFloat(t) * 100); }
  function pounds(p) { return (p / 100).toFixed(2); }
  function normal(s) { return String(s || '').toLowerCase().replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim(); }
  function fullName(m) { return (m.forename + ' ' + m.surname).trim(); }
  function member(id) { return db.members.find(function (m) { return m.id === id; }); }
  function payment(id) { return db.payments.find(function (p) { return p.id === id; }); }
  function activeMembers() { return db.members.filter(function (m) { return m.active; })
    .sort(function (a, b) { return (a.surname + a.forename).localeCompare(b.surname + b.forename); }); }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, 2600); }
  function settingsReady() { var s = db.settings; return !!(s.heading && s.prefix && s.fee > 0 && s.next > 0); }
  function nextNumber() { var s = db.settings, n = s.next, num;
    do { num = s.prefix + String(n).padStart(s.digits || 4, '0'); n++; }
    while (db.payments.some(function (p) { return p.number === num; }));
    return { number: num, next: n }; }

  function dialog(html, wire) {
    var d = $('#dlg'); $('#dlgBody').innerHTML = html;
    if (wire) wire(d);
    $$('[data-close]', d).forEach(function (b) { b.onclick = function () { d.close(); }; });
    d.showModal(); return d;
  }
  function confirmBox(text, yes, onYes, danger) {
    dialog('<p>' + text + '</p><button class="btn ' + (danger ? 'bad' : '') + '" id="dYes">' + esc(yes) +
      '</button><button class="btn alt" data-close>Not now</button>', function (d) {
      $('#dYes', d).onclick = function () { d.close(); onYes(); }; });
  }

  /* What each member owes for a month, from the payments taken on this phone. */
  function allocated(memberId, month) {
    var sum = 0;
    db.payments.forEach(function (p) { if (p.memberId === memberId && p.status !== 'cancelled')
      p.months.forEach(function (m) { if (m.month === month) sum += m.amount; }); });
    return sum;
  }
  function remaining(memberId, month) { return Math.max(0, db.settings.fee - allocated(memberId, month)); }
  function accountsFor(m) { return m.no == null ? [] : db.accountPayments.filter(function (a) { return a.no === m.no; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); }); }
  function pendingHandover() {
    return db.payments.filter(function (p) {
      return (p.status === 'issued' && !p.handedOver) || (p.status === 'cancelled' && !p.cancelHandedOver);
    }).sort(function (a, b) { return a.number.localeCompare(b.number); });
  }
  function overdue() { var p = pendingHandover(); if (!p.length) return false;
    var oldest = p.reduce(function (o, x) { return x.createdAt < o ? x.createdAt : o; }, p[0].createdAt);
    return (Date.now() - new Date(oldest).getTime()) > 7 * 864e5; }
  function badge() { var n = pendingHandover().length, b = $('#handBadge');
    b.textContent = n; b.classList.toggle('hidden', n === 0); }
  function reference(months) {
    if (!months.length) return '';
    var a = months[0], b = months[months.length - 1];
    var name = function (k) { return R.monthName(k).split(' ')[0]; };
    if (months.length === 1) return name(a) + ' Membership';
    if (a.slice(0, 4) === b.slice(0, 4)) return (months.length === 2 ? name(a) + ' and ' : name(a) + ' to ') + name(b) + ' Membership';
    return R.monthName(a) + ' to ' + R.monthName(b) + ' Membership';
  }

  /* ---------- files out ---------- */
  function shareOrDownload(blob, name, title, text) {
    var file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: title, text: text }).then(function () { return 'shared'; },
        function (e) { if (e && e.name === 'AbortError') return 'cancelled'; download(blob, name); return 'downloaded'; });
    }
    download(blob, name); return Promise.resolve('downloaded');
  }
  function download(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  function openLink(href) { var a = document.createElement('a'); a.href = href; document.body.appendChild(a); a.click(); a.remove(); }
  function mailto(to, subject, body) {
    openLink('mailto:' + encodeURIComponent(to || '').replace(/%40/g, '@') + '?subject=' + encodeURIComponent(subject) +
      '&body=' + encodeURIComponent(body));
  }
  function sms(to, body) { openLink('sms:' + String(to).replace(/[^0-9+]/g, '') + '?&body=' + encodeURIComponent(body)); }

  /* ---------- navigation ---------- */
  var current = { tab: 'pay', sub: null };
  function go(tab, sub, replace) {
    current = { tab: tab, sub: sub || null };
    var st = { tab: tab, sub: sub || null };
    if (replace) history.replaceState(st, ''); else history.pushState(st, '');
    render();
  }
  window.addEventListener('popstate', function (e) { current = e.state || { tab: 'pay', sub: null }; render(); });
  $$('#tabs button').forEach(function (b) { b.onclick = function () { go(b.dataset.tab); }; });
  $('#settingsBtn').onclick = function () { go('settings'); };

  function render() {
    $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === current.tab); });
    $('#subtitle').textContent = db.settings.society || '';
    window.scrollTo(0, 0);
    if (!settingsReady() && current.tab !== 'settings') { current.tab = 'settings'; }
    var t = current.tab, s = current.sub;
    if (t === 'settings') renderSettings();
    else if (t === 'receipt') renderReceipt(s);
    else if (t === 'member') renderMember(s);
    else if (t === 'receipts') renderReceipts();
    else if (t === 'paid') renderPaid();
    else if (t === 'members') renderMembers();
    else if (t === 'handover') renderHandover();
    else renderPay(s);
    badge();
  }

  /* ---------- take a payment ---------- */
  var form = null;
  function newForm(memberId) {
    return { memberId: memberId || null, date: today(), months: [], amount: '', touched: false, method: db.settings.method || 'Cash',
      reference: '', refTouched: false };
  }
  function defaultMonths(memberId) {
    var now = monthOf(today()), out = [];
    for (var i = -3; i < 0; i++) { var k = addMonths(now, i); if (allocated(memberId, k) > 0 && remaining(memberId, k) > 0) out.push(k); }
    for (var j = 0; j < 24; j++) { var m = addMonths(now, j); if (remaining(memberId, m) > 0) { out.push(m); break; } }
    return out;
  }
  function due() { return form.months.reduce(function (s, k) { return s + remaining(form.memberId, k); }, 0); }

  function renderPay(memberId) {
    if (!form || (memberId && form.memberId !== memberId)) form = newForm(memberId);
    if (form.memberId && !form.months.length) form.months = defaultMonths(form.memberId);
    var m = form.memberId ? member(form.memberId) : null;
    var html = '';
    if (overdue()) html += '<div class="note">Some payments have not been handed over to the treasurer for more than a week. ' +
      '<a href="#" id="goHand">Hand them over</a>.</div>';
    if (!db.members.length) html += '<div class="note info">No members yet. Load them from the accounts, or add them, in <a href="#" id="goMem">Members</a>.</div>';
    html += '<h2>Take a payment</h2><div class="card">';
    html += '<label>Member</label>';
    if (m) html += '<div class="item" style="padding:6px 0"><div class="main"><div class="t">' + esc(fullName(m)) + '</div><div class="s">' +
      esc(m.email || 'no email address') + '</div></div><button class="btn small alt" id="chg">Change</button></div>';
    else html += '<div class="search"><input id="who" placeholder="Type a few letters of the name" autocomplete="off"><div class="suggest hidden" id="sug"></div></div>';
    html += '<div class="row"><div><label>Date</label><input type="date" id="date" value="' + form.date + '"></div>' +
      '<div><label>Method</label><select id="method">' + METHODS.map(function (x) {
        return '<option' + (x === form.method ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div></div>';
    if (m) {
      html += '<label>Months it covers</label><div class="months" id="months">';
      var now = monthOf(today());
      for (var i = -3; i < 12; i++) {
        var k = addMonths(now, i), left = remaining(m.id, k), on = form.months.indexOf(k) >= 0;
        var sub = left === 0 ? 'paid' : (left < db.settings.fee ? 'owes ' + money(left) : '');
        html += '<button data-m="' + k + '" class="' + (on ? 'on' : '') + '"' + (left === 0 ? ' disabled style="opacity:.45"' : '') + '>' +
          shortMonth(k) + (sub ? '<span class="o">' + sub + '</span>' : '') + '</button>';
      }
      html += '</div>';
      var d = due();
      if (!form.touched) form.amount = d ? pounds(d) : '';
      if (!form.refTouched) form.reference = reference(form.months);
      html += '<div class="row"><div><label>Amount paid (&pound;)</label><input id="amount" inputmode="decimal" value="' + esc(form.amount) + '"></div>' +
        '<div><label>Due for these months</label><input disabled value="' + money(d) + '"></div></div>';
      html += '<label>Reference</label><input id="ref" value="' + esc(form.reference) + '">';
      var paid = pence(form.amount);
      if (!isNaN(paid) && paid > 0) {
        var out = Math.max(0, d - paid);
        html += '<div style="margin-top:12px"><div class="summary"><span>Total paid</span><b>' + money(paid) + '</b></div>' +
          '<div class="summary"><span>Outstanding balance</span><span>' + money(out) + '</span></div>' +
          (paid > d ? '<div class="note" style="margin-top:8px">That is ' + money(paid - d) + ' more than is due for the months chosen. Choose another month, or carry on if that is right.</div>' : '') + '</div>';
      }
      html += '<button class="btn" id="make">Make receipt ' + esc(nextNumber().number) + '</button>';
    }
    html += '</div>';
    view.innerHTML = html;
    if ($('#goHand')) $('#goHand').onclick = function (e) { e.preventDefault(); go('handover'); };
    if ($('#goMem')) $('#goMem').onclick = function (e) { e.preventDefault(); go('members'); };
    $('#date').onchange = function () { form.date = this.value || today(); };
    $('#method').onchange = function () { form.method = this.value; };
    if ($('#chg')) $('#chg').onclick = function () { form = newForm(); renderPay(); };
    var who = $('#who');
    if (who) {
      who.oninput = function () {
        var q = normal(who.value), sug = $('#sug');
        if (!q) { sug.classList.add('hidden'); return; }
        var hits = activeMembers().filter(function (x) { return normal(fullName(x)).indexOf(q) >= 0 || normal(x.surname).indexOf(q) === 0; }).slice(0, 12);
        sug.innerHTML = hits.length ? hits.map(function (x) { return '<div data-id="' + x.id + '"><b>' + esc(fullName(x)) + '</b></div>'; }).join('')
          : '<div class="muted">No one of that name. Add them in Members.</div>';
        sug.classList.remove('hidden');
        $$('[data-id]', sug).forEach(function (el) { el.onclick = function () {
          form.memberId = el.dataset.id; form.months = defaultMonths(form.memberId); form.touched = false; form.refTouched = false; renderPay(); }; });
      };
      if (!memberId) setTimeout(function () { who.focus(); }, 50);
    }
    $$('#months button').forEach(function (b) { b.onclick = function () {
      var k = b.dataset.m, i = form.months.indexOf(k);
      if (i >= 0) form.months.splice(i, 1); else form.months.push(k);
      form.months.sort(); form.touched = false; renderPay(); }; });
    if ($('#amount')) $('#amount').onchange = function () { form.amount = this.value; form.touched = true; renderPay(); };
    if ($('#ref')) $('#ref').oninput = function () { form.reference = this.value; form.refTouched = true; };
    if ($('#make')) $('#make').onclick = makeReceipt;
  }

  function makeReceipt() {
    var m = member(form.memberId), paid = pence($('#amount').value);
    form.amount = $('#amount').value; form.reference = $('#ref').value;
    if (!m) return toast('Choose the member.');
    if (!form.months.length) return toast('Choose the month or months it covers.');
    if (isNaN(paid) || paid <= 0) return toast('Enter the amount paid.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return toast('Enter the date.');
    var left = paid, months = form.months.map(function (k) {
      var a = Math.min(remaining(m.id, k), left); left -= a; return { month: k, amount: a }; });
    if (left > 0) months[months.length - 1].amount += left;
    var d = due(), n = nextNumber();
    var p = { id: uid(), number: n.number, date: form.date, memberId: m.id, memberNo: m.no == null ? null : m.no,
      name: fullName(m), email: m.email || '', months: months, reference: form.reference || reference(form.months),
      amount: paid, outstanding: Math.max(0, d - paid), method: form.method, status: 'issued',
      createdAt: new Date().toISOString(), handedOver: null, emailedAt: null };
    db.payments.push(p); db.settings.next = n.next; save();
    form = null;
    go('receipt', p.id, true);
    toast('Receipt ' + p.number + ' made.');
  }

  /* ---------- one receipt ---------- */
  function statusPills(p) {
    var h = '';
    if (p.status === 'cancelled') h += '<span class="pill bad">Cancelled</span> ';
    if (p.handedOver) h += '<span class="pill ok">Handed over</span> '; else if (p.status === 'issued') h += '<span class="pill warn">Not handed over</span> ';
    if (p.emailedAt) h += '<span class="pill grey">Emailed</span>';
    return h;
  }
  function emailReceipt(p) {
    var s = db.settings;
    if (!p.email) return toast('There is no email address for ' + p.name + '. Use Share PDF instead.');
    mailto(p.email, (p.status === 'cancelled' ? 'Cancelled: ' : '') + (s.society || 'Membership') + ' receipt ' + p.number, R.text(p, s));
    p.emailedAt = new Date().toISOString(); save();
  }
  function sharePdf(p) {
    var blob = R.pdf(p, db.settings);
    return shareOrDownload(blob, R.fileName(p, db.settings), 'Receipt ' + p.number, (db.settings.society || '') + ' receipt ' + p.number);
  }
  function renderReceipt(id) {
    var p = payment(id); if (!p) return go('receipts', null, true);
    var html = '<p><a href="#" id="back">&lsaquo; Back</a></p><h2>Receipt ' + esc(p.number) + '</h2><div class="card">' +
      '<div style="margin-bottom:8px">' + statusPills(p) + '</div>' +
      '<div class="summary"><span>Member</span><span>' + esc(p.name) + '</span></div>' +
      '<div class="summary"><span>Date</span><span>' + R.ukDate(p.date) + '</span></div>' +
      '<div class="summary"><span>Reference</span><span>' + esc(p.reference) + '</span></div>' +
      p.months.map(function (m) { return '<div class="summary"><span>' + R.monthName(m.month) + '</span><span>' + money(m.amount) + '</span></div>'; }).join('') +
      '<div class="summary"><span>Total paid (' + esc(p.method) + ')</span><b>' + money(p.amount) + '</b></div>' +
      '<div class="summary"><span>Outstanding balance</span><span>' + money(p.outstanding) + '</span></div>' +
      (p.status === 'cancelled' ? '<div class="note" style="margin-top:10px">Cancelled' + (p.cancelReason ? ': ' + esc(p.cancelReason) : '') + '. The treasurer is told in the next handover.</div>' : '') +
      '</div>' +
      '<button class="btn" id="email"' + (p.email ? '' : ' disabled') + '>Email ' + (p.status === 'cancelled' ? 'cancellation' : 'receipt') + (p.email ? ' to ' + esc(p.email) : ' (no email address)') + '</button>' +
      '<button class="btn alt" id="share">Share PDF</button>' +
      '<button class="btn alt" id="viewpdf">View PDF</button>' +
      (p.status === 'issued' ? '<button class="btn bad" id="cancel">Cancel this receipt</button>' : '') +
      '<p class="muted" style="margin-top:14px">Email opens your mail app with everything filled in: check it and tap Send.</p>';
    view.innerHTML = html;
    $('#back').onclick = function (e) { e.preventDefault(); history.back(); };
    $('#email').onclick = function () { emailReceipt(p); render(); };
    $('#share').onclick = function () { sharePdf(p); };
    $('#viewpdf').onclick = function () { var u = URL.createObjectURL(R.pdf(p, db.settings)); window.open(u, '_blank'); };
    if ($('#cancel')) $('#cancel').onclick = function () {
      dialog('<h2>Cancel ' + esc(p.number) + '?</h2><p class="muted">Its number is kept, marked cancelled, and the treasurer is told. ' +
        'Use this only for a receipt made by mistake.</p><label>Why</label><input id="why" placeholder="e.g. wrong member">' +
        '<button class="btn bad" id="dYes">Cancel the receipt</button><button class="btn alt" data-close>Keep it</button>', function (d) {
        $('#dYes', d).onclick = function () {
          p.status = 'cancelled'; p.cancelReason = $('#why', d).value.trim(); p.cancelledAt = new Date().toISOString();
          p.cancelHandedOver = false; save(); d.close(); render(); toast('Receipt ' + p.number + ' cancelled.'); };
      });
    };
  }

  /* ---------- receipts list ---------- */
  var receiptQuery = '';
  function renderReceipts() {
    var list = db.payments.slice().sort(function (a, b) { return b.number.localeCompare(a.number); });
    var html = '<h2>Receipts</h2><input id="q" placeholder="Search name or number" value="' + esc(receiptQuery) + '" style="margin-bottom:12px">';
    var q = normal(receiptQuery);
    list = list.filter(function (p) { return !q || normal(p.name).indexOf(q) >= 0 || normal(p.number).indexOf(q) >= 0; });
    if (!list.length) html += '<p class="muted">No receipts yet. Take a payment to make one.</p>';
    else html += '<div class="list">' + list.map(function (p) {
      return '<div class="item tap" data-id="' + p.id + '"><div class="main"><div class="t">' + esc(p.name) + '</div><div class="s">' + esc(p.number) +
        ' &middot; ' + R.ukDate(p.date) + ' &middot; ' + esc(p.reference) + '</div><div style="margin-top:4px">' + statusPills(p) + '</div></div>' +
        '<div class="amt"' + (p.status === 'cancelled' ? ' style="text-decoration:line-through;color:var(--muted)"' : '') + '>' + money(p.amount) + '</div></div>';
    }).join('') + '</div>';
    view.innerHTML = html;
    $('#q').oninput = function () { receiptQuery = this.value; var pos = this.selectionStart; renderReceipts(); var i = $('#q'); i.focus(); i.setSelectionRange(pos, pos); };
    $$('[data-id]').forEach(function (el) { el.onclick = function () { go('receipt', el.dataset.id); }; });
  }

  /* ---------- who has paid ---------- */
  var paidMonth = null, paidFilter = 'unpaid';
  function reminderText(m, month, owed) {
    var s = db.settings;
    return 'Hello ' + m.forename + ', a friendly reminder that ' + (owed < s.fee ? 'the balance of ' + money(owed) + ' for ' : 'your ' +
      (s.society ? s.society + ' ' : '') + 'membership (' + money(owed) + ') for ') + R.monthName(month) +
      ' is now due. If you have already paid, thank you, and please ignore this message. ' + (s.signature ? s.signature.split('/')[0].trim() : '');
  }
  function renderPaid() {
    if (!paidMonth) paidMonth = monthOf(today());
    var rows = activeMembers().map(function (m) {
      var owed = remaining(m.id, paidMonth), st = owed === 0 ? 'paid' : (owed < db.settings.fee ? 'part' : 'unpaid');
      return { m: m, owed: owed, st: st, acc: accountsFor(m)[0] };
    });
    var c = { paid: 0, part: 0, unpaid: 0 }; rows.forEach(function (r) { c[r.st]++; });
    var html = '<h2>Who has paid</h2><div class="row" style="align-items:center"><button class="btn small alt" id="prev" style="flex:0">&lsaquo;</button>' +
      '<div style="text-align:center;font-weight:700;font-size:18px">' + R.monthName(paidMonth) + '</div>' +
      '<button class="btn small alt" id="nextM" style="flex:0">&rsaquo;</button></div>' +
      '<div class="counts"><div><b>' + c.paid + '</b>Paid</div><div><b>' + c.part + '</b>Part paid</div><div><b>' + c.unpaid + '</b>Not paid</div></div>' +
      '<div class="seg" style="margin-bottom:12px">' + [['unpaid', 'Not paid'], ['part', 'Part paid'], ['paid', 'Paid'], ['all', 'All']].map(function (f) {
        return '<button data-f="' + f[0] + '" class="' + (paidFilter === f[0] ? 'on' : '') + '">' + f[1] + '</button>'; }).join('') + '</div>';
    var shown = rows.filter(function (r) { return paidFilter === 'all' || r.st === paidFilter; });
    if (paidFilter !== 'paid' && rows.some(function (r) { return r.st !== 'paid' && r.acc; }))
      html += '<p class="muted">"In the accounts" is the last payment the treasurer has recorded (including the old Word receipts), so you can see who may have paid before this app.</p>';
    if (!shown.length) html += '<p class="muted">No one here.</p>';
    else html += '<div class="list">' + shown.map(function (r) {
      var pill = r.st === 'paid' ? '<span class="pill ok">Paid</span>' : r.st === 'part' ? '<span class="pill warn">Owes ' + money(r.owed) + '</span>' : '<span class="pill bad">Not paid</span>';
      var sub = r.acc ? 'In the accounts: ' + R.ukDate(r.acc.date) + ' ' + money(r.acc.amount) : '';
      var acts = r.st === 'paid' ? '' : (r.m.email ? '<button class="btn small alt" data-mail="' + r.m.id + '">Email reminder</button>' : '') +
        (r.m.mobile ? '<button class="btn small alt" data-sms="' + r.m.id + '">Text reminder</button>' : '') +
        '<button class="btn small" data-pay="' + r.m.id + '">Take payment</button>';
      return '<div class="item"><div class="main"><div class="t tap" data-mem="' + r.m.id + '">' + esc(fullName(r.m)) + ' ' + pill + '</div>' +
        (sub ? '<div class="s">' + sub + '</div>' : '') + (acts ? '<div>' + acts + '</div>' : '') + '</div></div>';
    }).join('') + '</div>';
    view.innerHTML = html;
    $('#prev').onclick = function () { paidMonth = addMonths(paidMonth, -1); renderPaid(); };
    $('#nextM').onclick = function () { paidMonth = addMonths(paidMonth, 1); renderPaid(); };
    $$('[data-f]').forEach(function (b) { b.onclick = function () { paidFilter = b.dataset.f; renderPaid(); }; });
    $$('[data-mem]').forEach(function (b) { b.onclick = function () { go('member', b.dataset.mem); }; });
    $$('[data-pay]').forEach(function (b) { b.onclick = function () { form = newForm(b.dataset.pay); form.months = [paidMonth];
      if (remaining(b.dataset.pay, paidMonth) === 0) form.months = defaultMonths(b.dataset.pay); go('pay', b.dataset.pay); }; });
    $$('[data-mail]').forEach(function (b) { b.onclick = function () { var m = member(b.dataset.mail);
      mailto(m.email, (db.settings.society || 'Membership') + ': ' + R.monthName(paidMonth) + ' membership', reminderText(m, paidMonth, remaining(m.id, paidMonth))); }; });
    $$('[data-sms]').forEach(function (b) { b.onclick = function () { var m = member(b.dataset.sms);
      sms(m.mobile, reminderText(m, paidMonth, remaining(m.id, paidMonth))); }; });
  }

  /* ---------- members ---------- */
  var memberQuery = '';
  function renderMembers() {
    var all = activeMembers(), q = normal(memberQuery);
    var list = all.filter(function (m) { return !q || normal(fullName(m)).indexOf(q) >= 0; });
    var left = db.members.length - all.length;
    var html = '<h2>Members</h2>' +
      (db.membersLoaded ? '<p class="muted">' + all.length + ' members. Last loaded from the accounts ' + R.ukDate(db.membersLoaded.slice(0, 10)) + '.</p>'
        : '<div class="note info">Ask the treasurer for the members file (Society Accounts: Subscriptions, <i>Export members for the phone</i>), save it to this phone, then tap <b>Load members from the accounts</b>.</div>') +
      '<div class="row"><button class="btn alt" id="load">Load members from the accounts</button><button class="btn alt" id="add">Add a member</button></div>' +
      '<input type="file" id="file" accept=".json,application/json" class="hidden">' +
      '<input id="q" placeholder="Search" value="' + esc(memberQuery) + '" style="margin:12px 0">';
    html += list.length ? '<div class="list">' + list.map(function (m) {
      return '<div class="item tap" data-id="' + m.id + '"><div class="main"><div class="t">' + esc(m.surname + ', ' + m.forename) + '</div><div class="s">' +
        esc([m.email, m.mobile].filter(Boolean).join(' · ') || 'no email or mobile') + '</div></div>' +
        (m.no == null ? '<span class="pill grey">Added here</span>' : '') + '</div>'; }).join('') + '</div>' : '<p class="muted">No members.</p>';
    if (left) html += '<p class="muted">' + left + ' who are no longer current members are hidden.</p>';
    view.innerHTML = html;
    $('#q').oninput = function () { memberQuery = this.value; var pos = this.selectionStart; renderMembers(); var i = $('#q'); i.focus(); i.setSelectionRange(pos, pos); };
    $$('[data-id]').forEach(function (el) { el.onclick = function () { go('member', el.dataset.id); }; });
    $('#add').onclick = function () { editMember(null); };
    $('#load').onclick = function () { $('#file').click(); };
    $('#file').onchange = function () { var f = this.files[0]; if (!f) return; f.text().then(loadMembersFile).catch(function (e) { alert('That file could not be read: ' + e.message); }); };
  }
  function loadMembersFile(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { return alert('That is not a members file from the accounts.'); }
    if (!data || data.format !== 'society-members' || !Array.isArray(data.members)) return alert('That is not a members file from the accounts.');
    var added = 0, linked = 0, gone = 0, seen = {};
    data.members.forEach(function (x) {
      var no = Number(x.no);
      seen[no] = true;
      var m = db.members.find(function (y) { return y.no === no; });
      if (!m) { m = db.members.find(function (y) { return y.no == null && normal(fullName(y)) === normal(x.forename + ' ' + x.surname); }); if (m) linked++; }
      if (!m) { m = { id: uid() }; db.members.push(m); added++; }
      m.no = no; m.forename = String(x.forename || '').trim(); m.surname = String(x.surname || '').trim();
      m.email = String(x.email || '').trim(); m.mobile = String(x.mobile || '').trim(); m.active = true;
    });
    db.members.forEach(function (m) { if (m.no != null && !seen[m.no] && m.active) { m.active = false; gone++; } });
    db.accountPayments = (data.payments || []).map(function (p) { return { no: Number(p.no), date: String(p.date).slice(0, 10), amount: pence(p.amount) }; });
    db.membersLoaded = new Date().toISOString(); db.exported = data.exported || null;
    if (!db.settings.society && data.society) db.settings.society = data.society;
    save();
    toast(data.members.length + ' members loaded' + (added ? ', ' + added + ' new' : '') + (gone ? ', ' + gone + ' no longer members' : ''));
    if (linked) alert(linked + ' member(s) you added on the phone are now matched to the accounts.');
    render();
  }
  function editMember(id) {
    var m = id ? member(id) : { forename: '', surname: '', email: '', mobile: '' };
    var used = id && db.payments.some(function (p) { return p.memberId === id; });
    dialog('<h2>' + (id ? 'Change details' : 'Add a member') + '</h2>' +
      '<label>First name</label><input id="f1" value="' + esc(m.forename) + '"><label>Surname</label><input id="f2" value="' + esc(m.surname) + '">' +
      '<label>Email</label><input id="f3" type="email" value="' + esc(m.email) + '"><label>Mobile</label><input id="f4" type="tel" value="' + esc(m.mobile) + '">' +
      (id && m.no != null ? '<p class="muted">This changes the phone only. Tell the treasurer so the accounts can be changed too.</p>' : '') +
      (!id ? '<p class="muted">Tell the treasurer about a new member, so they are added to the accounts before your handover is imported.</p>' : '') +
      '<button class="btn" id="dYes">Save</button>' + (id && m.no == null && !used ? '<button class="btn bad" id="del">Remove</button>' : '') +
      '<button class="btn alt" data-close>Cancel</button>', function (d) {
      $('#dYes', d).onclick = function () {
        var f = $('#f1', d).value.trim(), s = $('#f2', d).value.trim();
        if (!f || !s) return toast('Enter the first name and surname.');
        if (!id) { m = { id: uid(), no: null, active: true }; db.members.push(m); }
        m.forename = f; m.surname = s; m.email = $('#f3', d).value.trim(); m.mobile = $('#f4', d).value.trim();
        save(); d.close(); render(); };
      if ($('#del', d)) $('#del', d).onclick = function () { db.members = db.members.filter(function (x) { return x.id !== id; }); save(); d.close(); go('members', null, true); };
    });
  }
  function renderMember(id) {
    var m = member(id); if (!m) return go('members', null, true);
    var hist = db.payments.filter(function (p) { return p.memberId === id; }).map(function (p) { return { d: p.date, p: p }; })
      .concat(accountsFor(m).map(function (a) { return { d: a.date, a: a }; })).sort(function (a, b) { return b.d.localeCompare(a.d); });
    var html = '<p><a href="#" id="back">&lsaquo; Back</a></p><h2>' + esc(fullName(m)) + '</h2><div class="card">' +
      '<div class="summary"><span>Email</span><span>' + esc(m.email || '-') + '</span></div>' +
      '<div class="summary"><span>Mobile</span><span>' + esc(m.mobile || '-') + '</span></div>' +
      '<div class="summary"><span>In the accounts</span><span>' + (m.no == null ? 'Not yet (added on this phone)' : 'Member no. ' + m.no) + '</span></div>' +
      (m.active ? '' : '<div class="note" style="margin-top:8px">No longer a current member in the accounts.</div>') +
      '<button class="btn" id="pay">Take a payment</button><button class="btn alt" id="edit">Change details</button></div>' +
      '<h3>Payments</h3>';
    html += hist.length ? '<div class="list">' + hist.map(function (h) {
      if (h.p) return '<div class="item tap" data-id="' + h.p.id + '"><div class="main"><div class="t">' + esc(h.p.number) + ' &middot; ' + R.ukDate(h.p.date) +
        '</div><div class="s">' + esc(h.p.reference) + (h.p.outstanding ? ' &middot; owes ' + money(h.p.outstanding) : '') + '</div><div>' + statusPills(h.p) + '</div></div><div class="amt">' + money(h.p.amount) + '</div></div>';
      return '<div class="item"><div class="main"><div class="t">' + R.ukDate(h.a.date) + '</div><div class="s">Recorded in the accounts</div></div><div class="amt">' + money(h.a.amount) + '</div></div>';
    }).join('') + '</div>' : '<p class="muted">No payments yet.</p>';
    view.innerHTML = html;
    $('#back').onclick = function (e) { e.preventDefault(); history.back(); };
    $('#pay').onclick = function () { form = newForm(id); go('pay', id); };
    $('#edit').onclick = function () { editMember(id); };
    $$('[data-id]').forEach(function (el) { el.onclick = function () { go('receipt', el.dataset.id); }; });
  }

  /* ---------- handover ---------- */
  function handoverJson(list, cash) {
    var s = db.settings;
    return JSON.stringify({
      format: 'society-handover', version: 1, society: s.society, created: new Date().toISOString(), cashTotal: pounds(cash),
      payments: list.map(function (p) {
        var o = { number: p.number, date: p.date, memberNo: p.memberNo == null ? (member(p.memberId) || {}).no : p.memberNo,
          name: p.name, forename: (member(p.memberId) || {}).forename || '', surname: (member(p.memberId) || {}).surname || '',
          mobile: (member(p.memberId) || {}).mobile || '', email: p.email, months: p.months.map(function (m) { return { month: m.month, amount: pounds(m.amount) }; }),
          reference: p.reference, amount: pounds(p.amount), outstanding: pounds(p.outstanding), method: p.method, status: p.status,
          receipt: 'receipts/' + p.number + '.pdf' };
        if (o.memberNo === undefined) o.memberNo = null;
        if (p.status === 'cancelled') o.cancelReason = p.cancelReason || '';
        return o; })
    }, null, 2);
  }
  function sendHandover(list, isAgain) {
    var cash = list.filter(function (p) { return p.status === 'issued' && p.method === 'Cash'; }).reduce(function (s, p) { return s + p.amount; }, 0);
    var files = [{ name: 'handover.json', data: handoverJson(list, cash) }];
    var pdfs = list.map(function (p) { return R.pdf(p, db.settings).arrayBuffer().then(function (b) { files.push({ name: 'receipts/' + p.number + '.pdf', data: new Uint8Array(b) }); }); });
    Promise.all(pdfs).then(function () {
      var blob = SocietyZip.makeZip(files), s = db.settings;
      var name = ((s.society || 'Society') + ' payments handover ' + today()).replace(/[\\/:*?"<>|]/g, '') + '.zip';
      var text = 'Payments handover: ' + list.length + ' receipt(s), ' + list[0].number + ' to ' + list[list.length - 1].number + '. Cash to hand over: ' + money(cash) + '.';
      shareOrDownload(blob, name, name, text).then(function (how) {
        if (how === 'cancelled') return;
        if (how === 'downloaded' && s.treasurerEmail) {
          dialog('<p>The file <b>' + esc(name) + '</b> is in your downloads. Email it to the treasurer, attaching that file.</p>' +
            '<button class="btn" id="dYes">Open email to the treasurer</button><button class="btn alt" id="dNo">Done</button>', function (d) {
            $('#dYes', d).onclick = function () { mailto(s.treasurerEmail, name.replace('.zip', ''), text + '\n\nThe handover file is attached.'); d.close(); if (!isAgain) askMark(list, cash); };
            $('#dNo', d).onclick = function () { d.close(); if (!isAgain) askMark(list, cash); };
          });
        } else if (!isAgain) askMark(list, cash);
      });
    });
  }
  function askMark(list, cash) {
    confirmBox('Did the handover go to the treasurer? If so, the ' + list.length + ' receipt(s) will be marked as handed over (' + money(cash) + ' cash).',
      'Yes, mark them handed over', function () {
        var hid = uid(), at = new Date().toISOString();
        list.forEach(function (p) { if (p.status === 'issued' || !p.handedOver) p.handedOver = at; if (p.status === 'cancelled') p.cancelHandedOver = true; });
        db.handovers.push({ id: hid, at: at, numbers: list.map(function (p) { return p.number; }), cash: cash });
        save(); render(); toast('Marked as handed over.');
      });
  }
  function renderHandover() {
    var list = pendingHandover();
    var cash = list.filter(function (p) { return p.status === 'issued' && p.method === 'Cash'; }).reduce(function (s, p) { return s + p.amount; }, 0);
    var other = list.filter(function (p) { return p.status === 'issued' && p.method !== 'Cash'; }).reduce(function (s, p) { return s + p.amount; }, 0);
    var html = '<h2>Hand over to the treasurer</h2>';
    if (overdue()) html += '<div class="note">Some of these have waited more than a week.</div>';
    if (!list.length) html += '<div class="card"><p>Everything has been handed over.</p></div>';
    else {
      html += '<div class="card"><div class="muted">Cash to hand over</div><div class="big">' + money(cash) + '</div>' +
        (other ? '<div class="muted">plus ' + money(other) + ' paid by other methods</div>' : '') +
        '<button class="btn" id="send">Send ' + list.length + ' receipt' + (list.length > 1 ? 's' : '') + ' to the treasurer</button>' +
        '<p class="muted" style="margin-top:10px">This makes one file with all of them and their PDF receipts. Send it by email' +
        (db.settings.treasurerEmail ? ' to ' + esc(db.settings.treasurerEmail) : '') + '.</p></div>';
      html += '<div class="list">' + list.map(function (p) {
        return '<div class="item tap" data-id="' + p.id + '"><div class="main"><div class="t">' + esc(p.number) + ' &middot; ' + esc(p.name) + '</div><div class="s">' + R.ukDate(p.date) + ' &middot; ' +
          esc(p.method) + (p.status === 'cancelled' ? ' &middot; <b>cancelled</b>' : '') + '</div></div><div class="amt"' +
          (p.status === 'cancelled' ? ' style="text-decoration:line-through;color:var(--muted)"' : '') + '>' + money(p.amount) + '</div></div>'; }).join('') + '</div>';
    }
    if (db.handovers.length) {
      html += '<h3>Earlier handovers</h3><div class="list">' + db.handovers.slice().reverse().slice(0, 20).map(function (h) {
        return '<div class="item"><div class="main"><div class="t">' + R.ukDate(h.at.slice(0, 10)) + ' &middot; ' + h.numbers.length + ' receipt(s)</div><div class="s">' +
          esc(h.numbers[0]) + (h.numbers.length > 1 ? ' to ' + esc(h.numbers[h.numbers.length - 1]) : '') + ' &middot; cash ' + money(h.cash) + '</div></div>' +
          '<button class="btn small alt" data-again="' + h.id + '">Send again</button></div>'; }).join('') + '</div>' +
        '<p class="muted">Sending again is safe: the accounts never post the same receipt twice.</p>';
    }
    view.innerHTML = html;
    if ($('#send')) $('#send').onclick = function () { sendHandover(list, false); };
    $$('[data-id]').forEach(function (el) { el.onclick = function () { go('receipt', el.dataset.id); }; });
    $$('[data-again]').forEach(function (b) { b.onclick = function () {
      var h = db.handovers.find(function (x) { return x.id === b.dataset.again; });
      var again = db.payments.filter(function (p) { return h.numbers.indexOf(p.number) >= 0; }).sort(function (a, c) { return a.number.localeCompare(c.number); });
      if (again.length) sendHandover(again, true); }; });
  }

  /* ---------- settings ---------- */
  function renderSettings() {
    var s = db.settings;
    var f = function (key, label, type, hint) { return '<label>' + label + '</label><input id="s_' + key + '"' + (type ? ' type="' + type + '"' : '') +
      ' value="' + esc(key === 'fee' ? (s.fee ? pounds(s.fee) : '') : s[key]) + '"' + (hint ? ' placeholder="' + esc(hint) + '"' : '') + '>'; };
    var html = (settingsReady() ? '<p><a href="#" id="back">&lsaquo; Back</a></p>' : '<div class="note info"><b>Welcome.</b> Fill in these details once; they go on every receipt. ' +
      'Copy them from one of your Word receipts.</div>') + '<h2>Settings</h2><div class="card">' +
      f('society', 'Society name (short)', '', 'e.g. Shades of Music') +
      f('heading', 'Receipt heading', '', 'e.g. SHADES OF MUSIC CHOIR') +
      f('subtitle', 'Receipt title') +
      f('feeDescription', 'Description of the fee', '', 'e.g. Shades of Music Choir Membership Fee') +
      '<div class="row"><div>' + f('fee', 'Monthly fee (&pound;)', '', '17.00') + '</div><div>' +
      '<label>Usual method</label><select id="s_method">' + METHODS.map(function (x) { return '<option' + (x === s.method ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="row"><div>' + f('prefix', 'Receipt numbers start', '', 'SOM-2026-') + '</div><div>' + f('next', 'Next number', 'number', '61') + '</div></div>' +
      '<p class="muted" id="numPreview"></p>' +
      f('contactEmail', 'Contact email', 'email') + f('contactPhone', 'Contact phone', 'tel') +
      f('signature', 'Authorised signature / initial', '', 'e.g. SFSpencer / SFS') +
      f('thanks', 'Closing line', '', 'e.g. Thank you for singing with Shades of Music!') +
      f('treasurerEmail', "Treasurer's email (for handovers)", 'email') +
      '<button class="btn" id="saveS">Save</button></div>' +
      '<h3>Your data</h3><div class="card"><p class="muted" style="margin-top:0">Everything is kept only on this phone. Save a backup now and then, and keep it somewhere safe ' +
      '(it holds members’ names and contact details).</p>' +
      '<button class="btn alt" id="backup">Save a backup file</button><button class="btn alt" id="restore">Restore from a backup</button>' +
      '<input type="file" id="rfile" accept=".json,application/json" class="hidden">' +
      '<button class="btn bad" id="wipe">Delete everything on this phone</button>' +
      '<p class="muted" id="persist"></p></div>';
    view.innerHTML = html;
    function preview() { var p = $('#s_prefix').value, n = parseInt($('#s_next').value, 10) || 1;
      $('#numPreview').textContent = 'Next receipt: ' + p + String(n).padStart(s.digits || 4, '0'); }
    $('#s_prefix').oninput = preview; $('#s_next').oninput = preview; preview();
    if ($('#back')) $('#back').onclick = function (e) { e.preventDefault(); go('pay'); };
    $('#saveS').onclick = function () {
      ['society', 'heading', 'subtitle', 'feeDescription', 'prefix', 'contactEmail', 'contactPhone', 'signature', 'thanks', 'treasurerEmail']
        .forEach(function (k) { s[k] = $('#s_' + k).value.trim(); });
      s.method = $('#s_method').value;
      var fee = pence($('#s_fee').value), next = parseInt($('#s_next').value, 10);
      if (isNaN(fee) || fee <= 0) return toast('Enter the monthly fee.');
      if (!(next > 0)) return toast('Enter the next receipt number.');
      if (!s.heading || !s.prefix) return toast('Enter the receipt heading and how receipt numbers start.');
      s.fee = fee; s.next = next; save(); toast('Saved.');
      go(db.members.length ? 'pay' : 'members', null, true);
    };
    $('#backup').onclick = function () {
      var blob = new Blob([JSON.stringify({ format: 'membership-receipts-backup', version: 1, saved: new Date().toISOString(), data: db })], { type: 'application/json' });
      shareOrDownload(blob, 'Membership receipts backup ' + today() + '.json', 'Backup', 'Membership receipts backup');
    };
    $('#restore').onclick = function () { $('#rfile').click(); };
    $('#rfile').onchange = function () { var file = this.files[0]; if (!file) return;
      file.text().then(function (t) { var b = JSON.parse(t);
        if (!b || b.format !== 'membership-receipts-backup') throw new Error('not a backup from this app');
        confirmBox('Replace everything on this phone with the backup saved ' + R.ukDate(b.saved.slice(0, 10)) + ' (' + b.data.payments.length + ' receipts)?',
          'Replace with the backup', function () { db = b.data; save(); render(); toast('Backup restored.'); }, true);
      }).catch(function (e) { alert('That backup could not be read: ' + e.message); }); };
    $('#wipe').onclick = function () {
      var n = pendingHandover().length;
      dialog('<h2>Delete everything?</h2><p>' + (n ? '<b>' + n + ' receipt(s) have not been handed over.</b> ' : '') +
        'All members, receipts and settings will be removed from this phone. Type DELETE to confirm.</p><input id="t">' +
        '<button class="btn bad" id="dYes">Delete everything</button><button class="btn alt" data-close>Cancel</button>', function (d) {
        $('#dYes', d).onclick = function () { if ($('#t', d).value.trim().toUpperCase() !== 'DELETE') return toast('Type DELETE to confirm.');
          db = defaults(); save(); d.close(); go('settings', null, true); }; });
    };
    if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(function (p) {
      $('#persist') && ($('#persist').textContent = p ? 'This phone has agreed to keep the data.' : 'Tip: add this app to your home screen so the phone keeps its data.'); });
  }

  /* ---------- start ---------- */
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  history.replaceState(current, '');
  render();
  window.__app = { db: function () { return db; }, go: go, loadMembersFile: loadMembersFile };
})();
