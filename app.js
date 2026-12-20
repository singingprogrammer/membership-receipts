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
        rehearsalDescription: '',
        fee: 0, prefix: '', next: 1, digits: 4, contactEmail: '', contactPhone: '', signature: '', thanks: '',
        treasurerEmail: '', method: 'Cash', sessionFee: 500 },
      members: [], accountPayments: [], accountMonths: [], payments: [], handovers: [], membersLoaded: null, exported: null,
      cash: { opening: 0, openingDate: null, out: [] }, registers: []
    };
  }
  var db;
  try { db = JSON.parse(localStorage.getItem(KEY)) || defaults(); } catch (e) { db = defaults(); }
  (function upgrade() { var d = defaults(); for (var k in d) if (db[k] === undefined) db[k] = d[k];
    for (var s in d.settings) if (db.settings[s] === undefined) db.settings[s] = d.settings[s];
    if (!db.cash.out) db.cash.out = []; })();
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
    var sum = 0, m0 = member(memberId), mine = {};
    db.payments.forEach(function (p) { mine[p.number] = true; if (p.memberId === memberId && p.status !== 'cancelled')
      p.months.forEach(function (m) { if (m.month === month) sum += m.amount; }); });
    /* Months the accounts know were paid (old Word receipts, and handovers already imported), not counted twice. */
    if (m0 && m0.no != null) db.accountMonths.forEach(function (a) {
      if (a.no === m0.no && a.month === month && !(a.receipt && mine[a.receipt])) sum += a.amount; });
    return sum;
  }
  function perRehearsal(m) { return !!(m && m.rehearsalFee > 0); }
  function rehearsalDescription() { var s = db.settings;
    return s.rehearsalDescription || (s.feeDescription || 'Membership Fee').replace(/Membership Fee/i, 'Rehearsal Fee'); }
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
  function pendingOut() { return db.cash.out.filter(function (o) { return !o.handedOver; }).sort(function (a, b) { return a.date.localeCompare(b.date); }); }
  function badge() { var n = pendingHandover().length + pendingOut().length + pendingRegisters().length, b = $('#handBadge');
    b.textContent = n; b.classList.toggle('hidden', n === 0); }
  function monthsReference(months) {
    if (!months.length) return '';
    var a = months[0], b = months[months.length - 1];
    var name = function (k) { return R.monthName(k).split(' ')[0]; };
    if (months.length === 1) return name(a) + ' Membership';
    if (a.slice(0, 4) === b.slice(0, 4)) return (months.length === 2 ? name(a) + ' and ' : name(a) + ' to ') + name(b) + ' Membership';
    return R.monthName(a) + ' to ' + R.monthName(b) + ' Membership';
  }
  function reference(months, sessions) {
    sessions = sessions || [];
    var r = monthsReference(months);
    if (!sessions.length) return r;
    var t = sessions.length === 1 ? 'Rehearsal ' + R.longDate(sessions[0]) : sessions.length + ' rehearsals';
    return r ? r + ' and ' + (sessions.length === 1 ? 'rehearsal ' + R.longDate(sessions[0]) : t) : t;
  }


  /* ---------- files out ---------- */
  function shareOrDownload(blob, name, title, text) { return shareFiles([{ blob: blob, name: name }], title, text); }
  /* Shares files to another app (email); where the phone cannot, saves them to its downloads. */
  function shareFiles(list, title, text) {
    var files = list.map(function (f) { return new File([f.blob], f.name, { type: f.blob.type }); });
    if (navigator.canShare && navigator.canShare({ files: files })) {
      return navigator.share({ files: files, title: title, text: text }).then(function () { return 'shared'; },
        function (e) { if (e && e.name === 'AbortError') return 'cancelled'; list.forEach(function (f) { download(f.blob, f.name); }); return 'downloaded'; });
    }
    list.forEach(function (f, i) { setTimeout(function () { download(f.blob, f.name); }, i * 400); });
    return Promise.resolve('downloaded');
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
    else if (t === 'cash') renderCash();
    else if (t === 'register') renderRegister();
    else renderPay(s);
    badge();
  }

  /* ---------- take a payment ---------- */
  var form = null;
  function newForm(memberId) {
    return { memberId: memberId || null, date: today(), months: [], amount: '', touched: false, method: db.settings.method || 'Cash',
      reference: '', refTouched: false, sessions: [] };
  }
  /* The fee for one rehearsal session: the member's own, else the society's. */
  function sessionFee(m) { return perRehearsal(m) ? m.rehearsalFee : (db.settings.sessionFee || 500); }
  function defaultMonths(memberId) {
    var now = monthOf(today()), out = [];
    for (var i = -3; i < 0; i++) { var k = addMonths(now, i); if (allocated(memberId, k) > 0 && remaining(memberId, k) > 0) out.push(k); }
    for (var j = 0; j < 24; j++) { var m = addMonths(now, j); if (remaining(memberId, m) > 0) { out.push(m); break; } }
    return out;
  }
  function due() { var m = member(form.memberId);
    return form.months.reduce(function (s, k) { return s + remaining(form.memberId, k); }, 0) + form.sessions.length * sessionFee(m); }

  function renderPay(memberId) {
    if (!form || (memberId && form.memberId !== memberId)) form = newForm(memberId);
    var m = form.memberId ? member(form.memberId) : null;
    if (m && !perRehearsal(m) && !form.months.length && !form.sessions.length && !form.cleared) form.months = defaultMonths(form.memberId);
    if (m && perRehearsal(m) && !form.sessions.length && !form.cleared) form.sessions = [form.date];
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
      var reh = perRehearsal(m), fee = sessionFee(m);
      if (reh) html += '<div class="note info" style="margin-top:12px">' + esc(m.forename) + ' pays ' + money(fee) + ' for each rehearsal they attend.</div>';
      else {
        html += '<label>Months it covers</label><div class="months" id="months">';
        var now = monthOf(today());
        for (var i = -3; i < 12; i++) {
          var k = addMonths(now, i), left = remaining(m.id, k), on = form.months.indexOf(k) >= 0;
          var sub = left === 0 ? 'paid' : (left < db.settings.fee ? 'owes ' + money(left) : '');
          html += '<button data-m="' + k + '" class="' + (on ? 'on' : '') + '"' + (left === 0 ? ' disabled style="opacity:.45"' : '') + '>' +
            shortMonth(k) + (sub ? '<span class="o">' + sub + '</span>' : '') + '</button>';
        }
        html += '</div>';
      }
      html += '<label>' + (reh ? 'Rehearsals it covers' : 'Rehearsal sessions as well (' + money(fee) + ' each)') + '</label><div class="months" id="sessions">' +
        form.sessions.map(function (d, i) { return '<button class="on" data-s="' + i + '">' + R.longDate(d) + '<span class="o">tap to remove</span></button>'; }).join('') +
        '</div><div class="row" style="margin-top:8px;align-items:center"><input type="date" id="sdate" value="' + form.date + '">' +
        '<button class="btn small alt" id="sadd" style="flex:0 0 auto;margin:0">Add session</button></div>';
      var d = due();
      if (!form.touched) form.amount = d ? pounds(d) : '';
      if (!form.refTouched) form.reference = reference(form.months, form.sessions);
      html += '<div class="row"><div><label>Amount paid (&pound;)</label><input id="amount" inputmode="decimal" value="' + esc(form.amount) + '"></div>' +
        '<div><label>Due</label><input disabled value="' + money(d) + '"></div></div>';
      html += '<label>Reference</label><input id="ref" value="' + esc(form.reference) + '">';
      var paid = pence(form.amount);
      if (!isNaN(paid) && paid > 0) {
        var out = Math.max(0, d - paid);
        html += '<div style="margin-top:12px"><div class="summary"><span>Total paid</span><b>' + money(paid) + '</b></div>' +
          '<div class="summary"><span>Outstanding balance</span><span>' + money(out) + '</span></div>' +
          (paid > d ? '<div class="note" style="margin-top:8px">That is ' + money(paid - d) + ' more than is due. Add a month or a session, or carry on if that is right.</div>' : '') + '</div>';
      }
      html += '<button class="btn" id="make">Make receipt ' + esc(nextNumber().number) + '</button>';
    }
    html += '</div>';
    view.innerHTML = html;
    if ($('#goHand')) $('#goHand').onclick = function (e) { e.preventDefault(); go('handover'); };
    if ($('#goMem')) $('#goMem').onclick = function (e) { e.preventDefault(); go('members'); };
    $('#date').onchange = function () { var old = form.date; form.date = this.value || today();
      if (m && perRehearsal(m) && form.sessions.length === 1 && form.sessions[0] === old) form.sessions = [form.date];
      renderPay(); };
    $$('#sessions button').forEach(function (b) { b.onclick = function () { form.sessions.splice(+b.dataset.s, 1); form.cleared = true; form.touched = false; renderPay(); }; });
    if ($('#sadd')) $('#sadd').onclick = function () { var v = $('#sdate').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return toast('Choose the rehearsal date.');
      if (form.sessions.indexOf(v) >= 0) return toast('That session is already on.');
      form.sessions.push(v); form.sessions.sort(); form.touched = false; renderPay(); };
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
          form.memberId = el.dataset.id; form.months = []; form.sessions = []; form.cleared = false; form.touched = false; form.refTouched = false; renderPay(); }; });
      };
      if (!memberId) setTimeout(function () { who.focus(); }, 50);
    }
    $$('#months button').forEach(function (b) { b.onclick = function () {
      var k = b.dataset.m, i = form.months.indexOf(k);
      if (i >= 0) form.months.splice(i, 1); else form.months.push(k);
      form.months.sort(); form.cleared = true; form.touched = false; renderPay(); }; });
    if ($('#amount')) $('#amount').onchange = function () { form.amount = this.value; form.touched = true; renderPay(); };
    if ($('#ref')) $('#ref').oninput = function () { form.reference = this.value; form.refTouched = true; };
    if ($('#make')) $('#make').onclick = makeReceipt;
  }

  function makeReceipt() {
    var m = member(form.memberId), paid = pence($('#amount').value);
    form.amount = $('#amount').value; form.reference = $('#ref').value;
    if (!m) return toast('Choose the member.');
    if (!form.months.length && !form.sessions.length) return toast('Choose the months or rehearsal sessions it covers.');
    if (isNaN(paid) || paid <= 0) return toast('Enter the amount paid.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return toast('Enter the date.');
    /* Sessions are paid first (they were attended), then the months in order; anything over goes to the last line. */
    var fee = sessionFee(m), left = paid;
    var sessions = form.sessions.map(function (d) { var a = Math.min(fee, left); left -= a; return { date: d, amount: a }; });
    var months = form.months.map(function (k) { var a = Math.min(remaining(m.id, k), left); left -= a; return { month: k, amount: a }; });
    if (left > 0) { if (months.length) months[months.length - 1].amount += left; else sessions[sessions.length - 1].amount += left; }
    var d = due(), n = nextNumber();
    var p = { id: uid(), number: n.number, date: form.date, memberId: m.id, memberNo: m.no == null ? null : m.no,
      name: fullName(m), email: m.email || '', months: months, sessions: sessions,
      reference: form.reference || reference(form.months, form.sessions),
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
      R.lines(p).map(function (l) { return '<div class="summary"><span>' + esc(l.label) + '</span><span>' + money(l.amount) + '</span></div>'; }).join('') +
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
    var rehearsalMembers = activeMembers().filter(perRehearsal);
    var rows = activeMembers().filter(function (m) { return !perRehearsal(m); }).map(function (m) {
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
    if (!shown.length && !(paidFilter === 'all' && rehearsalMembers.length)) html += '<p class="muted">No one here.</p>';
    else html += '<div class="list">' + shown.map(function (r) {
      var pill = r.st === 'paid' ? '<span class="pill ok">Paid</span>' : r.st === 'part' ? '<span class="pill warn">Owes ' + money(r.owed) + '</span>' : '<span class="pill bad">Not paid</span>';
      var sub = r.acc ? 'In the accounts: ' + R.ukDate(r.acc.date) + ' ' + money(r.acc.amount) : '';
      var acts = r.st === 'paid' ? '' : (r.m.email ? '<button class="btn small alt" data-mail="' + r.m.id + '">Email reminder</button>' : '') +
        (r.m.mobile ? '<button class="btn small alt" data-sms="' + r.m.id + '">Text reminder</button>' : '') +
        '<button class="btn small" data-pay="' + r.m.id + '">Take payment</button>';
      return '<div class="item"><div class="main"><div class="t tap" data-mem="' + r.m.id + '">' + esc(fullName(r.m)) + ' ' + pill + '</div>' +
        (sub ? '<div class="s">' + sub + '</div>' : '') + (acts ? '<div>' + acts + '</div>' : '') + '</div></div>';
    }).join('') + '</div>';
    if (rehearsalMembers.length) {
      html += '<h3>Pay per rehearsal</h3><p class="muted">' + rehearsalMembers.length + ' member(s) pay for each rehearsal they attend, so they are not in the counts above.</p>';
      if (paidFilter === 'all') html += '<div class="list">' + rehearsalMembers.map(function (m) {
        var last = db.payments.filter(function (p) { return p.memberId === m.id && p.status !== 'cancelled'; }).sort(function (a, b) { return b.date.localeCompare(a.date); })[0];
        return '<div class="item tap" data-mem="' + m.id + '"><div class="main"><div class="t">' + esc(fullName(m)) + ' <span class="pill grey">' + money(m.rehearsalFee) +
          ' a rehearsal</span></div><div class="s">' + (last ? 'Last paid ' + R.ukDate(last.date) : 'No rehearsal paid on this phone yet') + '</div></div></div>'; }).join('') + '</div>';
    }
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
      m.rehearsalFee = x.rehearsalFee ? pence(x.rehearsalFee) || 0 : 0;
    });
    db.members.forEach(function (m) { if (m.no != null && !seen[m.no] && m.active) { m.active = false; gone++; } });
    db.accountPayments = (data.payments || []).map(function (p) { return { no: Number(p.no), date: String(p.date).slice(0, 10), amount: pence(p.amount) }; });
    db.accountMonths = (data.months || []).map(function (a) { return { no: Number(a.no), month: String(a.month).slice(0, 7), amount: pence(a.amount), receipt: String(a.receipt || '') }; });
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
      (!id || m.no == null ? '<label>Pays</label><select id="f5"><option value="">A monthly subscription</option><option value="r"' + (perRehearsal(m) ? ' selected' : '') +
        '>For each rehearsal</option></select><div id="f6w"' + (perRehearsal(m) ? '' : ' class="hidden"') + '><label>Fee for each rehearsal (&pound;)</label><input id="f6" inputmode="decimal" value="' +
        (perRehearsal(m) ? pounds(m.rehearsalFee) : '5.00') + '"></div>' : '') +
      (id && m.no != null ? '<p class="muted">This changes the phone only. Tell the treasurer so the accounts can be changed too.</p>' : '') +
      (!id ? '<p class="muted">Tell the treasurer about a new member, so they are added to the accounts before your handover is imported.</p>' : '') +
      '<button class="btn" id="dYes">Save</button>' + (id && m.no == null && !used ? '<button class="btn bad" id="del">Remove</button>' : '') +
      '<button class="btn alt" data-close>Cancel</button>', function (d) {
      $('#dYes', d).onclick = function () {
        var f = $('#f1', d).value.trim(), s = $('#f2', d).value.trim();
        if (!f || !s) return toast('Enter the first name and surname.');
        var fee = 0;
        if ($('#f5', d) && $('#f5', d).value === 'r') { fee = pence($('#f6', d).value); if (!(fee > 0)) return toast('Enter the fee for each rehearsal.'); }
        if (!id) { m = { id: uid(), no: null, active: true }; db.members.push(m); }
        m.forename = f; m.surname = s; m.email = $('#f3', d).value.trim(); m.mobile = $('#f4', d).value.trim();
        if ($('#f5', d)) m.rehearsalFee = fee;
        save(); d.close(); render(); };
      if ($('#f5', d)) $('#f5', d).onchange = function () { $('#f6w', d).classList.toggle('hidden', this.value !== 'r'); };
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
      '<div class="summary"><span>Pays</span><span>' + (perRehearsal(m) ? money(m.rehearsalFee) + ' for each rehearsal' : 'A monthly subscription') + '</span></div>' +
      (m.active ? '' : '<div class="note" style="margin-top:8px">No longer a current member in the accounts.</div>') +
      '<button class="btn" id="pay">Take a payment</button><button class="btn alt" id="edit">Change details</button></div>' +
      (function () { var d = attendedDates(id); return '<h3>Rehearsals attended</h3><p class="muted">' + (d.length ? d.length + ': ' +
        d.slice(0, 8).map(function (x) { return R.ukDate(x); }).join(', ') + (d.length > 8 ? ' and earlier' : '') : 'None on the register yet.') + '</p>'; })() +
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
  function handoverJson(list, cash, outs, regs) {
    var s = db.settings;
    return JSON.stringify({
      attendance: (regs || []).map(function (r) { return { date: r.date, present: r.present.map(function (id) {
        var m = member(id) || { forename: '?', surname: '' };
        return { memberNo: m.no == null ? null : m.no, name: fullName(m), firstFree: r.free.indexOf(id) >= 0 }; }) }; }),
      format: 'society-handover', version: 1, society: s.society, created: new Date().toISOString(), cashTotal: pounds(cash),
      paidOut: outs.map(function (o) { return { date: o.date, what: o.what, amount: pounds(o.amount) }; }),
      cashInHand: pounds(cashInHand()),
      payments: list.map(function (p) {
        var o = { number: p.number, date: p.date, memberNo: p.memberNo == null ? (member(p.memberId) || {}).no : p.memberNo,
          name: p.name, forename: (member(p.memberId) || {}).forename || '', surname: (member(p.memberId) || {}).surname || '',
          mobile: (member(p.memberId) || {}).mobile || '', rehearsalFee: pounds((member(p.memberId) || {}).rehearsalFee || 0),
          sessions: R.sessionsOf(p).map(function (x) { return { date: x.date, amount: pounds(x.amount) }; }), email: p.email, months: p.months.map(function (m) { return { month: m.month, amount: pounds(m.amount) }; }),
          reference: p.reference, amount: pounds(p.amount), outstanding: pounds(p.outstanding), method: p.method, status: p.status,
          receipt: R.fileName(p, s) };
        if (o.memberNo === undefined) o.memberNo = null;
        if (p.status === 'cancelled') o.cancelReason = p.cancelReason || '';
        return o; })
    }, null, 2);
  }
  /* One file for the treasurer: the receipts (with their PDFs) and any cash paid out. */
  function sendHandover(list, outs, isAgain, regs) {
    regs = regs || [];
    var st = db.settings;
    var cash = list.filter(function (p) { return p.status === 'issued' && p.method === 'Cash'; }).reduce(function (t, p) { return t + p.amount; }, 0);
    var paidOut = outs.reduce(function (t, o) { return t + o.amount; }, 0);
    /* The handover (a .txt: Android will not share a .zip or .json) and each receipt's PDF, as separate attachments. */
    var name = ((st.society || 'Society') + ' payments handover ' + today()).replace(/[\\/:*?"<>|]/g, '') + '.txt';
    var files = [{ name: name, blob: new Blob([handoverJson(list, cash, outs, regs)], { type: 'text/plain' }) }];
    list.forEach(function (p) { files.push({ name: R.fileName(p, st), blob: R.pdf(p, st) }); });
    var text = 'Payments handover: ' + (list.length ? list.length + ' receipt(s), ' + list[0].number + (list.length > 1 ? ' to ' + list[list.length - 1].number : '') + '. ' : '') +
      'Cash taken: ' + money(cash) + '.' + (outs.length ? ' Cash paid out: ' + money(paidOut) + ' (' + outs.length + ' item(s)).' : '') +
      ' Cash in hand now: ' + money(cashInHand()) + '.' + (regs.length ? ' Registers: ' + regs.map(function (r) { return R.ukDate(r.date) + ' (' + r.present.length + ')'; }).join(', ') + '.' : '');
    shareFiles(files, name.replace('.txt', ''), text).then(function (how) {
      if (how === 'cancelled') return;
      if (how === 'downloaded') {
        dialog('<p>Your phone saved ' + files.length + ' file(s) to its downloads instead: <b>' + esc(name) + '</b>' + (list.length ? ' and the PDF receipts' : '') +
          '. Email them all to the treasurer, attaching every one.</p>' +
          '<button class="btn" id="dYes">Open email to the treasurer</button><button class="btn alt" id="dNo">Done</button>', function (d) {
          $('#dYes', d).onclick = function () { mailto(st.treasurerEmail || '', name.replace('.txt', ''), text + '\n\nThe handover and the receipts are attached.'); d.close(); if (!isAgain) askMark(list, outs, cash, regs); };
          $('#dNo', d).onclick = function () { d.close(); if (!isAgain) askMark(list, outs, cash, regs); };
        });
      } else if (!isAgain) askMark(list, outs, cash, regs);
    });
  }
  function askMark(list, outs, cash, regs) {
    regs = regs || [];
    confirmBox('Did the handover go to the treasurer? If so, ' + (list.length ? 'the ' + list.length + ' receipt(s)' : '') + (list.length && outs.length ? ' and ' : '') +
      (outs.length ? outs.length + ' cash payment(s) out' : '') + ((list.length || outs.length) && regs.length ? ' and ' : '') +
      (regs.length ? regs.length + ' register(s)' : '') + ' will be marked as handed over.',
      'Yes, mark them handed over', function () {
        var hid = uid(), at = new Date().toISOString();
        list.forEach(function (p) { if (p.status === 'issued' || !p.handedOver) p.handedOver = at; if (p.status === 'cancelled') p.cancelHandedOver = true; });
        outs.forEach(function (o) { o.handedOver = at; o.handover = hid; });
        regs.forEach(function (r) { r.handedOverAt = at; });
        db.handovers.push({ id: hid, at: at, numbers: list.map(function (p) { return p.number; }), outs: outs.map(function (o) { return o.id; }), cash: cash });
        save(); render(); toast('Marked as handed over.');
      });
  }
  function renderHandover() {
    var list = pendingHandover(), outs = pendingOut(), regs = pendingRegisters();
    var paidOut = outs.reduce(function (s, o) { return s + o.amount; }, 0);
    var cash = list.filter(function (p) { return p.status === 'issued' && p.method === 'Cash'; }).reduce(function (s, p) { return s + p.amount; }, 0);
    var other = list.filter(function (p) { return p.status === 'issued' && p.method !== 'Cash'; }).reduce(function (s, p) { return s + p.amount; }, 0);
    var html = '<h2>Hand over to the treasurer</h2>';
    if (overdue()) html += '<div class="note">Some of these have waited more than a week.</div>';
    if (!list.length && !outs.length && !regs.length) html += '<div class="card"><p>Everything has been handed over.</p><p class="muted">Cash you should have in hand: ' + money(cashInHand()) + '.</p></div>';
    else {
      html += '<div class="card"><div class="summary"><span>Cash taken</span><b>' + money(cash) + '</b></div>' +
        (outs.length ? '<div class="summary"><span>Cash paid out</span><span>&minus;' + money(paidOut) + '</span></div>' : '') +
        (other ? '<div class="summary"><span>Paid by other methods</span><span>' + money(other) + '</span></div>' : '') +
        '<div class="summary"><span>Cash you should have in hand</span><b>' + money(cashInHand()) + '</b></div>' +
        '<button class="btn" id="send">Send to the treasurer</button>' +
        '<p class="muted" style="margin-top:10px">This sends the handover and each PDF receipt together. Choose your email app and send them' +
        (db.settings.treasurerEmail ? ' to ' + esc(db.settings.treasurerEmail) : '') + '.</p></div>';
      html += '<div class="list">' + list.map(function (p) {
        return '<div class="item tap" data-id="' + p.id + '"><div class="main"><div class="t">' + esc(p.number) + ' &middot; ' + esc(p.name) + '</div><div class="s">' + R.ukDate(p.date) + ' &middot; ' +
          esc(p.method) + (p.status === 'cancelled' ? ' &middot; <b>cancelled</b>' : '') + '</div></div><div class="amt"' +
          (p.status === 'cancelled' ? ' style="text-decoration:line-through;color:var(--muted)"' : '') + '>' + money(p.amount) + '</div></div>'; }).join('') +
        outs.map(function (o) { return '<div class="item"><div class="main"><div class="t">Paid out &middot; ' + esc(o.what) + '</div><div class="s">' + R.ukDate(o.date) +
          '</div></div><div class="amt" style="color:var(--bad)">&minus;' + money(o.amount) + '</div></div>'; }).join('') +
        regs.map(function (r) { return '<div class="item"><div class="main"><div class="t">Register &middot; ' + R.longDate(r.date) + '</div><div class="s">' +
          r.present.length + ' present' + (r.handedOverAt ? ' (changed since it was handed over)' : '') + '</div></div></div>'; }).join('') + '</div>';
    }
    if (db.handovers.length) {
      html += '<h3>Earlier handovers</h3><div class="list">' + db.handovers.slice().reverse().slice(0, 20).map(function (h) {
        return '<div class="item"><div class="main"><div class="t">' + R.ukDate(h.at.slice(0, 10)) + ' &middot; ' + h.numbers.length + ' receipt(s)' +
          ((h.outs || []).length ? ', ' + h.outs.length + ' paid out' : '') + '</div><div class="s">' +
          (h.numbers.length ? esc(h.numbers[0]) + (h.numbers.length > 1 ? ' to ' + esc(h.numbers[h.numbers.length - 1]) : '') + ' &middot; ' : '') + 'cash ' + money(h.cash) + '</div></div>' +
          '<button class="btn small alt" data-again="' + h.id + '">Send again</button></div>'; }).join('') + '</div>' +
        '<p class="muted">Sending again is safe: the accounts never post the same receipt twice.</p>';
    }
    view.innerHTML = html;
    if ($('#send')) $('#send').onclick = function () { sendHandover(list, outs, false, regs); };
    $$('[data-id]').forEach(function (el) { el.onclick = function () { go('receipt', el.dataset.id); }; });
    $$('[data-again]').forEach(function (b) { b.onclick = function () {
      var h = db.handovers.find(function (x) { return x.id === b.dataset.again; });
      var again = db.payments.filter(function (p) { return h.numbers.indexOf(p.number) >= 0; }).sort(function (a, c) { return a.number.localeCompare(c.number); });
      var againOuts = db.cash.out.filter(function (o) { return (h.outs || []).indexOf(o.id) >= 0; });
      if (again.length || againOuts.length) sendHandover(again, againOuts, true); }; });
  }

  /* ---------- the register ---------- */
  /* db.registers: one per rehearsal date: { date, present: [memberId], free: [memberId], updatedAt, handedOverAt }.
     A register changed after its last handover goes to the treasurer in the next one, and replaces the one the
     accounts had for that date. */
  function register(date, make) {
    var r = db.registers.find(function (x) { return x.date === date; });
    if (!r && make) { r = { date: date, present: [], free: [], updatedAt: null, handedOverAt: null }; db.registers.push(r); }
    return r;
  }
  function pendingRegisters() { return db.registers.filter(function (r) { return r.updatedAt && (!r.handedOverAt || r.updatedAt > r.handedOverAt); })
    .sort(function (a, b) { return a.date.localeCompare(b.date); }); }
  function sessionPaid(memberId, date) {
    return db.payments.some(function (p) { return p.memberId === memberId && p.status !== 'cancelled' &&
      R.sessionsOf(p).some(function (x) { return x.date === date; }); });
  }
  function attendedDates(memberId) { return db.registers.filter(function (r) { return r.present.indexOf(memberId) >= 0; })
    .map(function (r) { return r.date; }).sort().reverse(); }
  var regDate = null, regQuery = '';
  function renderRegister() {
    if (!regDate) regDate = today();
    var r = register(regDate, false) || { present: [], free: [] };
    var q = normal(regQuery), month = monthOf(regDate);
    var list = activeMembers().filter(function (m) { return !q || normal(fullName(m)).indexOf(q) >= 0; });
    var html = '<h2>Register</h2><div class="card"><div class="row" style="align-items:flex-end"><div><label>Rehearsal on</label>' +
      '<input type="date" id="rdate" value="' + regDate + '"></div><div style="flex:0 0 auto;text-align:center"><div class="big">' + r.present.length +
      '</div><div class="muted">present</div></div></div>' +
      '<input id="rq" placeholder="Search" value="' + esc(regQuery) + '" style="margin-top:12px"></div>';
    html += '<p class="muted">Tap a name to mark them present. ' + R.monthName(month).split(' ')[0] + ' shows whether their subscription is paid.</p>';
    html += '<div class="list">' + list.map(function (m) {
      var here = r.present.indexOf(m.id) >= 0, free = r.free.indexOf(m.id) >= 0, info = '', acts = '';
      if (perRehearsal(m)) {
        if (free) info = '<span class="pill grey">First session, free</span>';
        else if (sessionPaid(m.id, regDate)) info = '<span class="pill ok">' + money(m.rehearsalFee) + ' paid</span>';
        else if (here) { info = '<span class="pill warn">' + money(m.rehearsalFee) + ' to pay</span>';
          acts = '<button class="btn small" data-take="' + m.id + '">Take ' + money(m.rehearsalFee) + '</button>'; }
        else info = '<span class="pill grey">' + money(m.rehearsalFee) + ' a rehearsal</span>';
      } else {
        var owed = remaining(m.id, month);
        if (free) info = '<span class="pill grey">First session, free</span>';
        else info = owed === 0 ? '<span class="pill ok">' + shortMonth(month) + ' paid</span>' : owed < db.settings.fee ?
          '<span class="pill warn">' + shortMonth(month) + ' owes ' + money(owed) + '</span>' : '<span class="pill bad">' + shortMonth(month) + ' not paid</span>';
        if (here && owed > 0 && !free) acts = '<button class="btn small alt" data-pay="' + m.id + '">Take payment</button>';
      }
      /* First session free: only for someone with no payment yet. */
      var newcomer = !db.payments.some(function (p) { return p.memberId === m.id && p.status !== 'cancelled'; }) && !accountsFor(m).length;
      if (here && (free || (newcomer && !sessionPaid(m.id, regDate))))
        acts += '<button class="btn small alt" data-free="' + m.id + '">' + (free ? 'Not free after all' : 'First session, free') + '</button>';
      return '<div class="item" style="display:block"><div class="tap" data-tick="' + m.id + '" style="display:flex;gap:12px;align-items:center">' +
        '<span style="width:26px;height:26px;border-radius:7px;flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;font-weight:700;' +
        (here ? 'background:var(--navy);color:#fff">&#10003;' : 'border:2px solid var(--line)">') + '</span>' +
        '<div style="min-width:0;flex:1"><div class="t">' + esc(fullName(m)) + '</div><div>' + info + '</div></div></div>' +
        (acts ? '<div style="margin-left:38px">' + acts + '</div>' : '') + '</div>';
    }).join('') + '</div>';
    html += '<button class="btn alt" id="radd">Someone new: add a member</button>';
    var past = db.registers.filter(function (x) { return x.present.length; }).sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 12);
    if (past.length) html += '<h3>Earlier registers</h3><div class="list">' + past.map(function (x) {
      return '<div class="item tap" data-day="' + x.date + '"><div class="main"><div class="t">' + R.longDate(x.date) + '</div><div class="s">' + x.present.length + ' present' +
        (x.free.length ? ', ' + x.free.length + ' free' : '') + (x.handedOverAt && x.updatedAt <= x.handedOverAt ? ' &middot; handed over' : ' &middot; not handed over') + '</div></div></div>'; }).join('') + '</div>';
    view.innerHTML = html;
    $('#rdate').onchange = function () { regDate = this.value || today(); renderRegister(); };
    $('#rq').oninput = function () { regQuery = this.value; var pos = this.selectionStart; renderRegister(); var i = $('#rq'); i.focus(); i.setSelectionRange(pos, pos); };
    $$('[data-tick]').forEach(function (el) { el.onclick = function () {
      var x = register(regDate, true), id = el.dataset.tick, i = x.present.indexOf(id);
      if (i >= 0) { x.present.splice(i, 1); x.free = x.free.filter(function (f) { return f !== id; }); } else x.present.push(id);
      x.updatedAt = new Date().toISOString(); save(); renderRegister(); }; });
    $$('[data-free]').forEach(function (el) { el.onclick = function () {
      var x = register(regDate, true), id = el.dataset.free, i = x.free.indexOf(id);
      if (i >= 0) x.free.splice(i, 1); else x.free.push(id);
      x.updatedAt = new Date().toISOString(); save(); renderRegister(); }; });
    $$('[data-take]').forEach(function (el) { el.onclick = function () {
      form = newForm(el.dataset.take); form.date = regDate; form.sessions = [regDate]; go('pay', el.dataset.take); }; });
    $$('[data-pay]').forEach(function (el) { el.onclick = function () { form = newForm(el.dataset.pay); form.months = [month];
      if (remaining(el.dataset.pay, month) === 0) form.months = defaultMonths(el.dataset.pay); go('pay', el.dataset.pay); }; });
    $$('[data-day]').forEach(function (el) { el.onclick = function () { regDate = el.dataset.day; regQuery = ''; renderRegister(); }; });
    $('#radd').onclick = function () { editMember(null); };
  }

  /* ---------- cash in hand ---------- */
  /* What she should be holding: the cash in hand when she started (db.cash.opening, at the start of
     db.cash.openingDate), plus every cash receipt dated on or after that day, less cash paid out. */
  function cashReceipts() {
    var from = db.cash.openingDate || '0000-00-00';
    return db.payments.filter(function (p) { return p.status === 'issued' && p.method === 'Cash' && p.date >= from; });
  }
  function cashMovements() {
    var rows = [];
    cashReceipts().forEach(function (p) { rows.push({ date: p.date, at: p.createdAt, text: p.name + ' (' + p.number + ')', amount: p.amount, receipt: p.id }); });
    db.cash.out.forEach(function (o) { rows.push({ date: o.date, at: o.createdAt, text: o.what, amount: -o.amount, out: o.id, handedOver: o.handedOver }); });
    rows.sort(function (a, b) { return a.date === b.date ? String(a.at).localeCompare(String(b.at)) : a.date.localeCompare(b.date); });
    var bal = db.cash.opening || 0;
    rows.forEach(function (r) { bal += r.amount; r.balance = bal; });
    return rows;
  }
  function cashInHand() { var r = cashMovements(); return r.length ? r[r.length - 1].balance : (db.cash.opening || 0); }
  var counted = '';
  function renderCash() {
    var rows = cashMovements(), have = cashInHand();
    var html = '<h2>Cash in hand</h2><div class="card"><div class="muted">You should have</div><div class="big">' + money(have) + '</div>' +
      '<label>Cash you have counted (&pound;)</label><input id="count" inputmode="decimal" placeholder="Count it and enter the total" value="' + esc(counted) + '">' +
      '<div id="diff" style="margin-top:8px"></div>' +
      '<div class="row"><button class="btn alt" id="out">Record cash paid out</button><button class="btn alt" id="open">Starting cash</button></div></div>';
    html += '<h3>Cash in and out</h3><div class="list">';
    html += rows.slice().reverse().map(function (r) {
      return '<div class="item' + (r.receipt || r.out ? ' tap' : '') + '"' + (r.receipt ? ' data-r="' + r.receipt + '"' : '') + (r.out ? ' data-o="' + r.out + '"' : '') + '>' +
        '<div class="main"><div class="t">' + esc(r.text) + '</div><div class="s">' + R.ukDate(r.date) + (r.out ? ' &middot; paid out' + (r.handedOver ? ' &middot; handed over' : '') : '') +
        ' &middot; then ' + money(r.balance) + '</div></div><div class="amt"' + (r.amount < 0 ? ' style="color:var(--bad)"' : '') + '>' +
        (r.amount < 0 ? '&minus;' + money(-r.amount) : '+' + money(r.amount)) + '</div></div>'; }).join('');
    html += '<div class="item"><div class="main"><div class="t">Starting cash</div><div class="s">' +
      (db.cash.openingDate ? 'At the start of ' + R.ukDate(db.cash.openingDate) : 'Not set: tap Starting cash') + '</div></div><div class="amt">' + money(db.cash.opening || 0) + '</div></div></div>';
    html += '<p class="muted">Only cash counts here: payments by other methods are not in the tin. Cancelled receipts are left out.</p>';
    view.innerHTML = html;
    function diff() {
      var c = pence($('#count').value), el = $('#diff'); counted = $('#count').value;
      if (isNaN(c)) { el.innerHTML = ''; return; }
      var d = c - have;
      el.innerHTML = d === 0 ? '<span class="pill ok">That matches</span>' : d > 0 ? '<span class="pill warn">' + money(d) + ' more than there should be</span>'
        : '<span class="pill bad">' + money(-d) + ' short</span>';
    }
    $('#count').oninput = diff; diff();
    $('#out').onclick = function () { editOut(null); };
    $('#open').onclick = function () {
      dialog('<h2>Starting cash</h2><p class="muted">The cash you held at the start of a day, before any receipt from this app dated that day or later ' +
        '(for example, what you had from the Word receipts).</p><label>At the start of</label><input type="date" id="od" value="' + esc(db.cash.openingDate || today()) + '">' +
        '<label>Cash held then (&pound;)</label><input id="oa" inputmode="decimal" value="' + (db.cash.openingDate ? pounds(db.cash.opening || 0) : '') + '">' +
        '<button class="btn" id="dYes">Save</button><button class="btn alt" data-close>Cancel</button>', function (d) {
        $('#dYes', d).onclick = function () {
          var a = pence($('#oa', d).value), dt = $('#od', d).value;
          if (isNaN(a) || a < 0) return toast('Enter the cash held, or 0.');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return toast('Choose the date.');
          db.cash.opening = a; db.cash.openingDate = dt; save(); d.close(); render(); };
      });
    };
    $$('[data-r]').forEach(function (el) { el.onclick = function () { go('receipt', el.dataset.r); }; });
    $$('[data-o]').forEach(function (el) { el.onclick = function () { editOut(el.dataset.o); }; });
  }
  function editOut(id) {
    var o = id ? db.cash.out.find(function (x) { return x.id === id; }) : { date: today(), what: '', amount: 0 };
    var locked = id && o.handedOver;
    dialog('<h2>' + (id ? 'Cash paid out' : 'Record cash paid out') + '</h2>' +
      (locked ? '<p class="muted">This has been handed over to the treasurer, so it cannot be changed here.</p>' : '<p class="muted">Money taken out of the cash: what it was for. Keep the receipt or note for the treasurer.</p>') +
      '<label>Date</label><input type="date" id="o1" value="' + esc(o.date) + '"' + (locked ? ' disabled' : '') + '>' +
      '<label>What for</label><input id="o2" value="' + esc(o.what) + '" placeholder="e.g. Hall hire, 10 December"' + (locked ? ' disabled' : '') + '>' +
      '<label>Amount (&pound;)</label><input id="o3" inputmode="decimal" value="' + (o.amount ? pounds(o.amount) : '') + '"' + (locked ? ' disabled' : '') + '>' +
      (locked ? '' : '<button class="btn" id="dYes">Save</button>') + (id && !locked ? '<button class="btn bad" id="del">Remove</button>' : '') +
      '<button class="btn alt" data-close>' + (locked ? 'Close' : 'Cancel') + '</button>', function (d) {
      if ($('#dYes', d)) $('#dYes', d).onclick = function () {
        var a = pence($('#o3', d).value), what = $('#o2', d).value.trim(), dt = $('#o1', d).value;
        if (!what) return toast('Say what it was for.');
        if (isNaN(a) || a <= 0) return toast('Enter the amount.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return toast('Choose the date.');
        if (!id) { o = { id: uid(), createdAt: new Date().toISOString(), handedOver: null }; db.cash.out.push(o); }
        o.date = dt; o.what = what; o.amount = a; save(); d.close(); render(); toast('Saved. It goes to the treasurer with your next handover.'); };
      if ($('#del', d)) $('#del', d).onclick = function () { db.cash.out = db.cash.out.filter(function (x) { return x.id !== id; }); save(); d.close(); render(); };
    });
  }

  /* ---------- settings ---------- */
  function renderSettings() {
    var s = db.settings;
    var f = function (key, label, type, hint) { return '<label>' + label + '</label><input id="s_' + key + '"' + (type ? ' type="' + type + '"' : '') +
      ' value="' + esc(key === 'fee' || key === 'sessionFee' ? (s[key] ? pounds(s[key]) : '') : s[key]) + '"' + (hint ? ' placeholder="' + esc(hint) + '"' : '') + '>'; };
    var html = (settingsReady() ? '<p><a href="#" id="back">&lsaquo; Back</a></p>' : '<div class="note info"><b>Welcome.</b> Fill in these details once; they go on every receipt. ' +
      'Copy them from one of your Word receipts.</div>') + '<h2>Settings</h2><div class="card">' +
      f('society', 'Society name (short)', '', 'e.g. Shades of Music') +
      f('heading', 'Receipt heading', '', 'e.g. SHADES OF MUSIC CHOIR') +
      f('subtitle', 'Receipt title') +
      f('feeDescription', 'Description of the fee', '', 'e.g. Shades of Music Choir Membership Fee') +
      f('rehearsalDescription', 'Description of the rehearsal fee', '', rehearsalDescription()) +
      f('sessionFee', 'Fee for one rehearsal session (&pound;)', '', '5.00') +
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
      ['society', 'heading', 'subtitle', 'feeDescription', 'rehearsalDescription', 'prefix', 'contactEmail', 'contactPhone', 'signature', 'thanks', 'treasurerEmail']
        .forEach(function (k) { s[k] = $('#s_' + k).value.trim(); });
      s.method = $('#s_method').value;
      var fee = pence($('#s_fee').value), next = parseInt($('#s_next').value, 10);
      if (isNaN(fee) || fee <= 0) return toast('Enter the monthly fee.');
      if (!(next > 0)) return toast('Enter the next receipt number.');
      if (!s.heading || !s.prefix) return toast('Enter the receipt heading and how receipt numbers start.');
      /* SOM-2026 followed by 0062 would read SOM-20260062: keep the number apart. */
      if (/[0-9A-Za-z]$/.test(s.prefix)) s.prefix += '-';
      var sf = pence($('#s_sessionFee').value);
      if (isNaN(sf) || sf <= 0) return toast('Enter the fee for one rehearsal session.');
      s.fee = fee; s.next = next; s.sessionFee = sf; save(); toast('Saved.');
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
