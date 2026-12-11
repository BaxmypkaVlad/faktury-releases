/*
 * Vykreslení faktury jako A4 listu (náhled i tisk/PDF).
 * Pracuje jen se snímky dodavatele a odběratele uloženými ve faktuře,
 * takže pozdější změna nastavení nezmění už vystavené faktury.
 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function lines(arr) {
    return arr.filter(Boolean).map(esc).join('<br>');
  }

  function addressLines(p) {
    return [p.street, [p.zip, p.city].filter(Boolean).join(' ')];
  }

  function qrSvg(text) {
    if (typeof qrcode !== 'function') return '';
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true, alt: 'QR Platba' });
  }

  function render(inv) {
    const sup = inv.supplier || {};
    const cli = inv.client || {};
    const total = Core.invoiceTotal(inv);
    const iban = Core.czAccountToIban(sup.account || '');
    const vs = Core.variableSymbol(inv.number);
    const byTransfer = !inv.payment || inv.payment === 'transfer';

    const rows = (inv.items || [])
      .filter((it) => it.desc || Number(it.price))
      .map(
        (it) => `
        <tr>
          <td class="c-desc">${esc(it.desc)}</td>
          <td class="c-num">${esc(Core.formatQty(it.qty))}</td>
          <td class="c-unit">${esc(it.unit)}</td>
          <td class="c-num">${Core.formatNumber(it.price)}</td>
          <td class="c-num c-strong">${Core.formatNumber(Core.lineTotal(it))}</td>
        </tr>`
      )
      .join('');

    let qrBlock = '';
    if (byTransfer && iban && total > 0) {
      const spd = Core.spdString({
        iban,
        amount: total,
        vs,
        dueDate: inv.dueDate,
        recipient: sup.name,
        message: 'Faktura ' + inv.number,
      });
      qrBlock = `
        <div class="qr">
          <div class="qr-code">${qrSvg(spd)}</div>
          <div class="qr-caption">QR Platba</div>
        </div>`;
    }

    const payRows = byTransfer
      ? `
        <dt>Bankovní účet</dt><dd class="strong">${esc(sup.account)}</dd>
        ${iban ? `<dt>IBAN</dt><dd>${esc(Core.formatIban(iban))}</dd>` : ''}
        <dt>Variabilní symbol</dt><dd class="strong">${esc(vs)}</dd>
        <dt>Způsob platby</dt><dd>převodem</dd>`
      : `<dt>Variabilní symbol</dt><dd class="strong">${esc(vs)}</dd>
        <dt>Způsob platby</dt><dd>${esc(Core.PAYMENT_LABELS[inv.payment] || inv.payment)}</dd>`;

    const contact = [sup.phone && 'Tel.: ' + sup.phone, sup.email, sup.web].filter(Boolean);

    return `
    <article class="sheet" aria-label="Faktura ${esc(inv.number)}">
      <header class="sheet-head">
        <div class="sheet-brand">
          <span class="sheet-mark" aria-hidden="true">
            <svg viewBox="0 0 64 64"><g fill="currentColor"><ellipse cx="32" cy="41" rx="12" ry="10"/><circle cx="17" cy="28" r="5"/><circle cx="26" cy="19" r="5"/><circle cx="38" cy="19" r="5"/><circle cx="47" cy="28" r="5"/></g></svg>
          </span>
          <span>${esc(sup.brand || '')}</span>
        </div>
        <div class="sheet-title">
          <h1>Faktura</h1>
          <div class="sheet-no">č. ${esc(inv.number)}</div>
        </div>
      </header>

      <section class="parties">
        <div class="party">
          <h2>Dodavatel</h2>
          <p class="party-name">${esc(sup.name)}</p>
          <p>${lines(addressLines(sup))}</p>
          <p>${sup.ico ? 'IČO: ' + esc(sup.ico) + '<br>' : ''}Neplátce DPH</p>
          ${contact.length ? `<p class="muted">${lines(contact)}</p>` : ''}
        </div>
        <div class="party party-client">
          <h2>Odběratel</h2>
          <p class="party-name">${esc(cli.name)}</p>
          <p>${lines(addressLines(cli))}</p>
          ${cli.ico || cli.dic ? `<p>${cli.ico ? 'IČO: ' + esc(cli.ico) : ''}${cli.ico && cli.dic ? '<br>' : ''}${cli.dic ? 'DIČ: ' + esc(cli.dic) : ''}</p>` : ''}
          ${cli.email ? `<p class="muted">${esc(cli.email)}</p>` : ''}
        </div>
      </section>

      <section class="meta">
        <dl class="meta-list">
          ${payRows}
        </dl>
        <dl class="meta-list">
          <dt>Datum vystavení</dt><dd>${esc(Core.formatDate(inv.issueDate))}</dd>
          <dt>Datum splatnosti</dt><dd class="strong">${esc(Core.formatDate(inv.dueDate))}</dd>
        </dl>
      </section>

      ${inv.subject ? `<p class="subject">${esc(inv.subject)}</p>` : ''}

      <table class="items">
        <thead>
          <tr>
            <th class="c-desc">Popis</th>
            <th class="c-num">Množství</th>
            <th class="c-unit">Jedn.</th>
            <th class="c-num">Cena/jedn.</th>
            <th class="c-num">Celkem</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="5" class="muted">Zatím žádné položky</td></tr>'}</tbody>
      </table>

      <section class="sum">
        ${qrBlock}
        <div class="sum-box">
          <span>${!byTransfer && inv.paidAt ? 'Celkem uhrazeno' : 'Celkem k úhradě'}</span>
          <strong>${Core.formatMoney(total)}</strong>
        </div>
      </section>

      ${!byTransfer && inv.paidAt ? `<p class="paid-stamp">Uhrazeno ${esc(Core.PAYMENT_LABELS[inv.payment])} dne ${esc(Core.formatDate(inv.paidAt))}. Neplaťte prosím znovu.</p>` : ''}

      ${inv.note ? `<p class="note">${esc(inv.note).replace(/\n/g, '<br>')}</p>` : ''}

      <footer class="sheet-foot">
        <p>${esc(sup.registry || '')} Dodavatel není plátcem DPH.</p>
        <p>Vystavil(a): ${esc(sup.name)}</p>
      </footer>
    </article>`;
  }

  window.Sheet = { render, esc };
})();
