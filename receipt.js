/* The receipt: as a PDF (in the layout of the society's Word receipts) and as email text. */
(function (global) {
  'use strict';
  var NAVY = [42, 55, 76];

  function money(pence) {
    var neg = pence < 0, p = Math.abs(Math.round(pence));
    var s = '£' + Math.floor(p / 100).toLocaleString('en-GB') + '.' + String(p % 100).padStart(2, '0');
    return neg ? '-' + s : s;
  }
  function ukDate(iso) { var p = iso.split('-'); return p[2] + '.' + p[1] + '.' + p[0]; }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function monthName(key) { var p = key.split('-'); return MONTHS[Number(p[1]) - 1] + ' ' + p[0]; }
  function longDate(iso) { var p = iso.split('-'); return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0]; }
  /* The rehearsal sessions on a receipt, each with its amount (receipts from before 17 December 2026 kept dates only). */
  function sessionsOf(r) {
    if (r.sessions) return r.sessions;
    var d = r.rehearsals || [];
    if (!d.length) return [];
    var each = Math.floor(r.amount / d.length);
    return d.map(function (x, i) { return { date: x, amount: i === d.length - 1 ? r.amount - each * (d.length - 1) : each }; });
  }
  function onlySessions(r) { return !r.months.length && sessionsOf(r).length > 0; }
  function rehearsalDescription(s) {
    return s.rehearsalDescription || (s.feeDescription || 'Membership Fee').replace(/Membership Fee/i, 'Rehearsal Fee');
  }
  /* The receipt's lines: a month each, then a rehearsal session each. The first line of each kind carries its description. */
  function lines(r, s) {
    s = s || {};
    var out = r.months.map(function (m, i) { return { label: monthName(m.month), amount: m.amount, desc: i === 0 ? (s.feeDescription || 'Membership Fee') : '' }; });
    return out.concat(sessionsOf(r).map(function (x, i) { return { label: 'Rehearsal ' + longDate(x.date), amount: x.amount, desc: i === 0 ? rehearsalDescription(s) : '' }; }));
  }

  function pdf(r, s) {
    var J = global.jspdf.jsPDF;
    var doc = new J({ unit: 'mm', format: 'a4' });
    var L = 20, R = 190, y = 26;
    doc.setProperties({ title: 'Receipt ' + r.number, author: s.society || '', subject: s.subtitle || '' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor.apply(doc, NAVY);
    doc.text(s.heading || '', 105, y, { align: 'center' });
    y += 9; doc.setFontSize(11); doc.setTextColor(0, 0, 0);
    doc.text(s.subtitle || '', 105, y, { align: 'center' });
    if (r.status === 'cancelled') {
      y += 9; doc.setTextColor(180, 0, 0); doc.setFontSize(14);
      doc.text('CANCELLED' + (r.cancelReason ? ': ' + r.cancelReason : ''), 105, y, { align: 'center', maxWidth: 170 });
      doc.setTextColor(0, 0, 0);
    }
    y += 16; doc.setFontSize(11); doc.text('Receipt Details', L, y);
    y += 3;
    var rowH = 6.2, mid = 105;
    function header(cols) {
      doc.setFillColor.apply(doc, NAVY); doc.rect(L, y, R - L, rowH, 'F');
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
      cols.forEach(function (c) { doc.text(c[0], c[1] + 1.5, y + 4.3); });
      doc.setTextColor(0, 0, 0); y += rowH;
    }
    header([['Information', L], ['Details', mid]]);
    [['Reference', r.reference], ['Receipt Number', r.number], ['Date of Issue', ukDate(r.date)],
     ['Payment Method', r.method], ['Member Name', r.name]].forEach(function (row) {
      doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.2);
      doc.rect(L, y, mid - L, rowH); doc.rect(mid, y, R - mid, rowH);
      doc.setFont('helvetica', 'bold'); doc.text(row[0], L + 1.5, y + 4.3);
      doc.setFont('helvetica', 'normal'); doc.text(String(row[1] || ''), mid + 1.5, y + 4.3, { maxWidth: R - mid - 3 });
      y += rowH;
    });
    y += 12; doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Payment Summary', L, y);
    y += 3;
    var c1 = L, c2 = 86, c3 = 140;
    header([['Description', c1], [onlySessions(r) ? 'Rehearsal' : (sessionsOf(r).length ? 'For' : 'Month'), c2], ['Amount', c3]]);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    lines(r, s).forEach(function (m) {
      var descLines = m.desc ? doc.splitTextToSize(m.desc, c2 - c1 - 3) : [];
      var h = Math.max(rowH, descLines.length * 4 + 3);
      doc.rect(c1, y, c2 - c1, h); doc.rect(c2, y, c3 - c2, h); doc.rect(c3, y, R - c3, h);
      if (descLines.length) doc.text(descLines, c1 + 1.5, y + 4.3);
      doc.text(m.label, c2 + 1.5, y + h / 2 + 1.3);
      doc.text(money(m.amount), c3 + 1.5, y + h / 2 + 1.3);
      y += h;
    });
    doc.rect(c1, y, c2 - c1, rowH); doc.rect(c2, y, c3 - c2, rowH); doc.rect(c3, y, R - c3, rowH);
    y += rowH + 5;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text('Total Paid: ' + money(r.amount), R, y, { align: 'right' });
    y += 7; doc.setFontSize(8);
    doc.text('Outstanding Balance: ' + money(r.outstanding), R, y, { align: 'right' });
    y += 18; doc.setFontSize(11); doc.text('Issued By', L, y);
    doc.setFontSize(9); y += 2;
    [['Contact Email: ', s.contactEmail], ['Contact Phone: ', s.contactPhone],
     ['Authorised Signature / Initial: ', s.signature]].forEach(function (row) {
      y += 7; doc.setFont('helvetica', 'bold'); doc.text(row[0], L, y);
      var w = doc.getTextWidth(row[0]);
      doc.setFont('helvetica', 'normal'); doc.text(String(row[1] || ''), L + w, y);
    });
    y += 16; doc.setFont('helvetica', 'bolditalic'); doc.setTextColor.apply(doc, NAVY);
    doc.text(s.thanks || '', 105, y, { align: 'center' });
    return doc.output('blob');
  }

  function text(r, s) {
    var first = (r.name || '').split(' ')[0];
    var out = [];
    out.push('Dear ' + first + ',', '');
    if (r.status === 'cancelled') out.push('Please disregard receipt ' + r.number + ': it has been cancelled' + (r.cancelReason ? ' (' + r.cancelReason + ')' : '') + '.', '');
    else out.push('Thank you for your payment. Your receipt is below.', '');
    out.push(s.heading || '', s.subtitle || '', '');
    out.push('Receipt Number: ' + r.number, 'Date of Issue: ' + ukDate(r.date), 'Reference: ' + r.reference,
      'Payment Method: ' + r.method, 'Member Name: ' + r.name, '');
    lines(r, s).forEach(function (m) { out.push(m.label + ': ' + money(m.amount)); });
    out.push('Total Paid: ' + money(r.amount), 'Outstanding Balance: ' + money(r.outstanding), '');
    out.push('Issued by ' + (s.signature || ''));
    if (s.contactEmail) out.push('Contact Email: ' + s.contactEmail);
    if (s.contactPhone) out.push('Contact Phone: ' + s.contactPhone);
    out.push('', s.thanks || '');
    return out.join('\n');
  }

  function fileName(r, s) {
    return ((s.society || 'Receipt') + ' Receipt ' + r.number).replace(/[\\/:*?"<>|]/g, '') + '.pdf';
  }

  global.Receipt = { pdf: pdf, text: text, money: money, ukDate: ukDate, monthName: monthName, longDate: longDate, lines: lines, sessionsOf: sessionsOf, fileName: fileName };
})(this);
