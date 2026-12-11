/*
 * Aplikace: směrování podle #hash, obrazovky (faktury, editor, detail,
 * klienti, služby, nastavení), dialogy a tisk.
 */
(function () {
  'use strict';

  const $app = document.getElementById('app');
  const $dialog = document.getElementById('dialog');
  const $toast = document.getElementById('toast');
  const esc = Sheet.esc;
  const S = () => Store.state;
  const D = Store.desktop; // aplikace pro Windows (Electron), jinak null

  /* ---------- drobnosti ---------- */

  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
  }

  function persist(msg) {
    if (Store.save()) {
      if (msg) toast(msg);
    } else {
      toast('Uložení se nezdařilo — prohlížeč blokuje úložiště.');
    }
  }

  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  function field(label, input, hint) {
    return `<label class="field"><span class="field-label">${label}</span>${input}${hint ? `<span class="field-hint">${hint}</span>` : ''}</label>`;
  }

  function input(name, value, attrs) {
    return `<input name="${name}" value="${esc(value)}" ${attrs || ''}>`;
  }

  function nFaktur(n) {
    return n + ' ' + (n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur');
  }

  function badge(status) {
    return `<span class="badge badge-${status}">${Core.STATUS_LABELS[status]}</span>`;
  }

  function clientById(id) {
    return S().clients.find((c) => c.id === id);
  }

  function invoiceById(id) {
    return S().invoices.find((i) => i.id === id);
  }

  function readForm(form) {
    const out = {};
    new FormData(form).forEach((v, k) => (out[k] = typeof v === 'string' ? v.trim() : v));
    return out;
  }

  /* ---------- dialogy ---------- */

  function openDialog(html, onMount) {
    $dialog.innerHTML = `<div class="dialog-body">${html}</div>`;
    $dialog.showModal();
    $dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => $dialog.close()));
    if (onMount) onMount($dialog);
    const first = $dialog.querySelector('input, select, textarea');
    if (first) first.focus();
  }

  function confirmDialog(text, okLabel) {
    return new Promise((resolve) => {
      openDialog(
        `<p class="dialog-text">${esc(text)}</p>
         <div class="actions">
           <button class="btn" data-close>Zpět</button>
           <button class="btn btn-danger" data-ok>${esc(okLabel || 'Smazat')}</button>
         </div>`,
        (d) => {
          let answered = false;
          d.querySelector('[data-ok]').addEventListener('click', () => {
            answered = true;
            d.close();
            resolve(true);
          });
          d.addEventListener('close', () => answered || resolve(false), { once: true });
        }
      );
    });
  }

  /** „Rex (pes), Micka (kočka)“ → [{name:'Rex', species:'pes'}, …] */
  function parsePets(text) {
    return String(text || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const m = s.match(/^(.*?)\s*\((.*)\)\s*$/);
        return { id: Core.uid(), name: m ? m[1] : s, species: m ? m[2] : '', note: '' };
      });
  }

  function petLabel(p) {
    return p.name + (p.species ? ' (' + p.species + ')' : '');
  }

  function clientDialog(existing, onSaved) {
    const c = existing || {};
    openDialog(
      `<h2>${existing ? 'Upravit klienta' : 'Nový klient'}</h2>
       <form class="form" id="client-form">
         ${field('Jméno a příjmení / firma *', input('name', c.name, 'required autocomplete="off"'))}
         ${field('Ulice a č. p.', input('street', c.street))}
         <div class="row-2">
           ${field('PSČ', input('zip', c.zip, 'inputmode="numeric"'))}
           ${field('Obec', input('city', c.city))}
         </div>
         <div class="row-2">
           ${field('IČO', input('ico', c.ico, 'inputmode="numeric"'), 'jen u firem')}
           ${field('DIČ', input('dic', c.dic))}
         </div>
         ${field('E-mail', input('email', c.email, 'type="email"'))}
         ${existing ? '' : field('Zvířata', input('petsText', '', 'placeholder="např. Rex (pes), Micka (kočka)"'), 'oddělte čárkou; podrobnosti doplníte v kartě klienta')}
         ${field('Poznámka', `<textarea name="note" rows="2">${esc(c.note || '')}</textarea>`, 'klíče, kód od domu, alergie… — jen pro vás')}
         <div class="actions">
           <button type="button" class="btn" data-close>Zrušit</button>
           <button class="btn btn-primary">Uložit</button>
         </div>
       </form>`,
      (d) => {
        d.querySelector('#client-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const data = readForm(e.target);
          if (!existing) {
            data.pets = parsePets(data.petsText);
          }
          delete data.petsText;
          let client;
          if (existing) {
            Object.assign(existing, data);
            client = existing;
          } else {
            client = { id: Core.uid(), ...data };
            S().clients.push(client);
          }
          persist('Klient uložen');
          d.close();
          if (onSaved) onSaved(client);
        });
      }
    );
  }

  /* ---------- obrazovka: seznam faktur ---------- */

  const listUi = { year: new Date().getFullYear(), filter: 'all', q: '' };

  function viewInvoices() {
    const today = Core.todayIso();
    const all = S().invoices;
    const years = new Set([new Date().getFullYear(), ...all.map((i) => Number(i.issueDate.slice(0, 4)))]);
    const yearList = [...years].sort((a, b) => b - a);
    const sum = Core.yearSummary(all, listUi.year, today);
    const q = listUi.q.toLowerCase();

    const rows = all
      .filter((i) => i.issueDate.slice(0, 4) === String(listUi.year))
      .filter((i) => listUi.filter === 'all' || Core.invoiceStatus(i, today) === listUi.filter ||
        (listUi.filter === 'unpaid' && Core.invoiceStatus(i, today) !== 'paid'))
      .filter((i) => !q || (i.number + ' ' + (i.client && i.client.name) + ' ' + (i.subject || '')).toLowerCase().includes(q))
      .sort((a, b) => (b.issueDate + b.number).localeCompare(a.issueDate + a.number));

    const banners = [];
    if (!Store.isConfigured()) {
      banners.push(`<div class="banner">
        <div><strong>Vítejte!</strong> Než vystavíte první fakturu, vyplňte své údaje — jméno, IČO a číslo účtu.</div>
        <a class="btn btn-primary" href="#/nastaveni">Vyplnit údaje</a></div>`);
    }
    if (Store.file.status === 'needs-permission') {
      banners.push(`<div class="banner banner-soft">
        <div>Automatické ukládání do souboru čeká na povolení.</div>
        <button class="btn btn-primary" data-file-grant>Povolit</button></div>`);
    }
    const lb = S().lastBackupAt;
    const autoFile = Store.file.status === 'ok' || Boolean(D);
    if (!autoFile && all.length && (!lb || Date.now() - new Date(lb).getTime() > 30 * 864e5)) {
      banners.push(`<div class="banner banner-soft">
        <div>Data jsou uložená jen v tomto prohlížeči. ${lb ? 'Poslední záloha: ' + Core.formatDate(lb.slice(0, 10)) + '.' : 'Zatím jste nezálohovali.'}</div>
        <button class="btn" data-backup>Stáhnout zálohu</button></div>`);
    }

    const filters = [
      ['all', 'Vše'],
      ['unpaid', 'Nezaplacené'],
      ['overdue', 'Po splatnosti'],
      ['paid', 'Zaplacené'],
    ];

    $app.innerHTML = `
      <div class="page">
        ${banners.join('')}
        <div class="page-head">
          <h1>Faktury</h1>
          <a class="btn btn-small btn-ml" href="#/import">Vložit z textu</a>
          <select class="year-select" data-year aria-label="Rok">
            ${yearList.map((y) => `<option ${y === listUi.year ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
        </div>

        <section class="stats">
          <div class="stat"><span>Vystaveno za ${listUi.year}</span><strong>${Core.formatMoney(sum.issued)}</strong><em>${sum.count} ${sum.count === 1 ? 'faktura' : sum.count >= 2 && sum.count <= 4 ? 'faktury' : 'faktur'}</em></div>
          <div class="stat stat-ok"><span>Zaplaceno</span><strong>${Core.formatMoney(sum.paid)}</strong></div>
          <div class="stat stat-wait"><span>Čeká na platbu</span><strong>${Core.formatMoney(sum.unpaid - sum.overdue)}</strong></div>
          <div class="stat stat-late"><span>Po splatnosti</span><strong>${Core.formatMoney(sum.overdue)}</strong></div>
        </section>

        <div class="toolbar">
          <div class="chips" role="group" aria-label="Filtr">
            ${filters.map(([k, l]) => `<button class="chip ${listUi.filter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}
          </div>
          <input class="search" type="search" placeholder="Hledat klienta nebo číslo…" value="${esc(listUi.q)}" data-search>
        </div>

        ${
          rows.length
            ? `<ul class="inv-list">
            ${rows
              .map((i) => {
                const st = Core.invoiceStatus(i, today);
                return `<li class="inv-row">
                  <a class="inv-main" href="#/faktura/${i.id}">
                    <span class="inv-no">${esc(i.number)}</span>
                    <span class="inv-client">${esc(i.client ? i.client.name : '—')}<small>${esc(i.subject || '')}</small></span>
                    <span class="inv-date">${Core.formatDate(i.issueDate)}<small>splatná ${Core.formatDate(i.dueDate)}</small></span>
                    <span class="inv-amount">${Core.formatMoney(Core.invoiceTotal(i))}</span>
                    ${badge(st)}
                  </a>
                  ${st !== 'paid' ? `<button class="btn btn-small btn-ok" data-pay="${i.id}" title="Označit jako zaplacenou">✓ Přišla platba</button>` : '<span class="inv-spacer"></span>'}
                </li>`;
              })
              .join('')}
          </ul>`
            : `<div class="empty">
              <p>${all.length ? 'Nic neodpovídá filtru.' : 'Zatím tu není žádná faktura.'}</p>
              ${all.length ? '' : '<a class="btn btn-primary" href="#/faktura/nova">Vystavit první fakturu</a>'}
            </div>`
        }
      </div>`;

    $app.querySelector('[data-year]').addEventListener('change', (e) => {
      listUi.year = Number(e.target.value);
      viewInvoices();
    });
    $app.querySelectorAll('[data-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        listUi.filter = b.dataset.filter;
        viewInvoices();
      })
    );
    const search = $app.querySelector('[data-search]');
    search.addEventListener('input', () => {
      listUi.q = search.value;
      const pos = search.selectionStart;
      viewInvoices();
      const s2 = $app.querySelector('[data-search]');
      s2.focus();
      s2.setSelectionRange(pos, pos);
    });
    $app.querySelectorAll('[data-pay]').forEach((b) =>
      b.addEventListener('click', () => {
        const inv = invoiceById(b.dataset.pay);
        inv.paidAt = Core.todayIso();
        persist('Faktura ' + inv.number + ' je zaplacená 🎉');
        viewInvoices();
      })
    );
    const fg = $app.querySelector('[data-file-grant]');
    if (fg) fg.addEventListener('click', async () => {
      await Store.file.grant();
      viewInvoices();
    });
    const bk = $app.querySelector('[data-backup]');
    if (bk) bk.addEventListener('click', () => {
      Store.exportJson();
      viewInvoices();
    });
  }

  /* ---------- obrazovka: editor faktury ---------- */

  function snapshotSupplier() {
    const s = S().settings;
    return {
      brand: s.brand, name: s.name, street: s.street, city: s.city, zip: s.zip, ico: s.ico,
      account: s.account, email: s.email, phone: s.phone, web: s.web, registry: s.registry,
    };
  }

  function snapshotClient(c) {
    if (!c) return {};
    return { name: c.name, street: c.street, city: c.city, zip: c.zip, ico: c.ico, dic: c.dic, email: c.email };
  }

  /** Hlavní služba — každá nová faktura s ní začíná (i když ji smažete z ceníku). */
  const MAIN_SERVICE = 'Petsitting';

  function firstServiceItem() {
    const svc = S().services.find((x) => x.name.trim().toLowerCase() === MAIN_SERVICE.toLowerCase());
    return svc
      ? { desc: svc.name, qty: 1, unit: svc.unit, price: svc.price }
      : { desc: MAIN_SERVICE, qty: 1, unit: 'služba', price: 0 };
  }

  /** Rychlá tlačítka: hlavní služba vždy první, ostatní podle četnosti. */
  function quickServices() {
    const all = Core.servicesByUse(S().services);
    const isMain = (x) => x.name.trim().toLowerCase() === MAIN_SERVICE.toLowerCase();
    return [...all.filter(isMain), ...all.filter((x) => !isMain(x))];
  }

  function newDraft(template) {
    const s = S().settings;
    const issueDate = Core.todayIso();
    const dueDays = Number(s.dueDays) || 14;
    return {
      id: null,
      number: Core.nextInvoiceNumber(S().invoices, s.numberPattern, new Date().getFullYear()),
      clientId: template ? template.clientId : '',
      issueDate,
      dueDays,
      dueDate: Core.addDays(issueDate, dueDays),
      payment: template ? template.payment : 'transfer',
      subject: template ? template.subject : '',
      items: template
        ? template.items.map((it) => ({ ...it }))
        : [firstServiceItem()],
      note: template ? template.note : s.defaultNote,
      pets: template ? (template.pets || []).slice() : [],
      paidAt: null,
    };
  }

  function viewEditor(id, opts) {
    if (!Store.isConfigured()) {
      toast('Nejdřív vyplňte své údaje v Nastavení.');
      go('#/nastaveni');
      return;
    }
    const existing = id ? invoiceById(id) : null;
    if (id && !existing) return go('#/faktury');
    const draft = existing
      ? JSON.parse(JSON.stringify(existing))
      : newDraft(opts && opts.from ? invoiceById(opts.from) : null);
    if (draft.dueDays == null) draft.dueDays = 14;

    const services = quickServices();

    $app.innerHTML = `
      <div class="page page-wide">
        <div class="page-head">
          <h1>${existing ? 'Upravit fakturu' : 'Nová faktura'}</h1>
        </div>
        <div class="editor">
          <form class="form editor-form" id="inv-form" autocomplete="off">
            <fieldset>
              <legend>Odběratel</legend>
              <div class="client-pick">
                <select name="clientId" required>
                  <option value="">— vyberte klienta —</option>
                  ${S().clients
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name, 'cs'))
                    .map((c) => `<option value="${c.id}" ${c.id === draft.clientId ? 'selected' : ''}>${esc(c.name)}${(c.pets || []).length ? ' · ' + esc(c.pets.map((p) => p.name).join(', ')) : ''}</option>`)
                    .join('')}
                </select>
                <button type="button" class="btn" data-new-client>+ Nový</button>
              </div>
              <div class="pet-pick" data-pets></div>
            </fieldset>

            <fieldset>
              <legend>Údaje faktury</legend>
              <div class="row-2">
                ${field('Číslo faktury', input('number', draft.number, 'required'), 'zároveň variabilní symbol')}
                ${field('Způsob platby', `<select name="payment">
                    <option value="transfer" ${draft.payment !== 'cash' ? 'selected' : ''}>Převodem (s QR kódem)</option>
                    <option value="cash" ${draft.payment === 'cash' ? 'selected' : ''}>V hotovosti</option>
                    <option value="card" ${draft.payment === 'card' ? 'selected' : ''}>Kartou</option>
                  </select>`)}
              </div>
              <div class="row-3">
                ${field('Vystaveno', input('issueDate', draft.issueDate, 'type="date" required'))}
                ${field('Splatnost (dní)', input('dueDays', draft.dueDays, 'type="number" min="0" max="120" inputmode="numeric"'))}
                ${field('Splatná do', input('dueDate', draft.dueDate, 'type="date" required'))}
              </div>
              ${field('Předmět / období', input('subject', draft.subject, 'placeholder="např. Hlídání psa Rexe 1.–7. 11. 2026"'), 'nepovinné, zobrazí se nad položkami')}
            </fieldset>

            <fieldset>
              <legend>Položky</legend>
              <div class="quick">
                <span class="quick-label">Rychle přidat:</span>
                ${services.map((s) => `<button type="button" class="chip" data-quick="${s.id}">${esc(s.name)}</button>`).join('')}
              </div>
              <div class="items-edit" data-items></div>
              <button type="button" class="btn btn-ghost" data-add-item>+ Přidat prázdnou položku</button>
              <div class="editor-total">Celkem: <strong data-total></strong></div>
            </fieldset>

            <fieldset>
              <legend>Poznámka na faktuře</legend>
              <textarea name="note" rows="3">${esc(draft.note)}</textarea>
            </fieldset>

            <div class="actions actions-sticky">
              <a class="btn" href="${existing ? '#/faktura/' + existing.id : '#/faktury'}">Zrušit</a>
              <button class="btn btn-primary">Uložit fakturu</button>
            </div>
          </form>

          <aside class="editor-preview" aria-label="Náhled">
            <div class="preview-scale" data-preview></div>
          </aside>
        </div>
      </div>`;

    const form = $app.querySelector('#inv-form');
    const $items = $app.querySelector('[data-items]');
    const $preview = $app.querySelector('[data-preview]');
    const $total = $app.querySelector('[data-total]');

    function currentInvoice() {
      return { ...draft, supplier: snapshotSupplier(), client: snapshotClient(clientById(draft.clientId)) };
    }

    function refreshPreview() {
      $preview.innerHTML = Sheet.render(currentInvoice());
      $total.textContent = Core.formatMoney(Core.invoiceTotal(draft));
    }

    function renderItems() {
      $items.innerHTML = draft.items
        .map(
          (it, i) => `
        <div class="item-row" data-i="${i}">
          <input class="it-desc" data-k="desc" value="${esc(it.desc)}" placeholder="Popis služby" list="svc-list" aria-label="Popis">
          <input class="it-qty" data-k="qty" value="${esc(Core.formatQty(it.qty))}" inputmode="decimal" aria-label="Množství">
          <input class="it-unit" data-k="unit" value="${esc(it.unit)}" aria-label="Jednotka">
          <input class="it-price" data-k="price" value="${it.price ? esc(String(it.price).replace('.', ',')) : ''}" inputmode="decimal" placeholder="Cena" aria-label="Cena za jednotku">
          <span class="it-total">${Core.formatMoney(Core.lineTotal(it))}</span>
          <button type="button" class="icon-btn" data-del="${i}" aria-label="Odebrat položku" title="Odebrat">×</button>
        </div>`
        )
        .join('') +
        `<datalist id="svc-list">${services.map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist>`;
    }

    function addService(svc) {
      const empty = draft.items.find((it) => !it.desc && !Number(it.price));
      const item = { desc: svc.name, qty: 1, unit: svc.unit, price: svc.price };
      if (empty) Object.assign(empty, item);
      else draft.items.push(item);
      renderItems();
      refreshPreview();
      const rows = $items.querySelectorAll('.item-row');
      const idx = draft.items.indexOf(empty || item);
      if (rows[idx]) rows[idx].querySelector('.it-qty').select();
    }

    $items.addEventListener('input', (e) => {
      const row = e.target.closest('.item-row');
      if (!row) return;
      const it = draft.items[Number(row.dataset.i)];
      const k = e.target.dataset.k;
      it[k] = k === 'qty' || k === 'price' ? Core.parseDecimal(e.target.value) : e.target.value;
      if (k === 'desc') {
        const svc = services.find((s) => s.name === e.target.value);
        if (svc && !Number(it.price)) {
          it.unit = svc.unit;
          it.price = svc.price;
          row.querySelector('.it-unit').value = svc.unit;
          row.querySelector('.it-price').value = String(svc.price).replace('.', ',');
        }
      }
      row.querySelector('.it-total').textContent = Core.formatMoney(Core.lineTotal(it));
      refreshPreview();
    });

    $items.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (!del) return;
      draft.items.splice(Number(del.dataset.del), 1);
      if (!draft.items.length) draft.items.push({ desc: '', qty: 1, unit: 'den', price: 0 });
      renderItems();
      refreshPreview();
    });

    $app.querySelector('[data-add-item]').addEventListener('click', () => {
      draft.items.push({ desc: '', qty: 1, unit: 'den', price: 0 });
      renderItems();
      $items.querySelector('.item-row:last-of-type .it-desc').focus();
    });

    $app.querySelectorAll('[data-quick]').forEach((b) =>
      b.addEventListener('click', () => addService(services.find((s) => s.id === b.dataset.quick)))
    );

    form.addEventListener('input', (e) => {
      const n = e.target.name;
      if (!n) return;
      if (n === 'issueDate' || n === 'dueDays') {
        draft[n] = n === 'dueDays' ? Number(e.target.value) || 0 : e.target.value;
        if (draft.issueDate) {
          draft.dueDate = Core.addDays(draft.issueDate, draft.dueDays);
          form.dueDate.value = draft.dueDate;
        }
      } else {
        draft[n] = e.target.value;
      }
      refreshPreview();
    });

    const $pets = $app.querySelector('[data-pets]');
    function renderPets() {
      const c = clientById(draft.clientId);
      const pets = (c && c.pets) || [];
      $pets.innerHTML = pets.length
        ? '<span class="quick-label">Za které zvíře:</span>' +
          pets.map((p) => `<label class="pet-check"><input type="checkbox" value="${esc(p.name)}" ${(draft.pets || []).includes(p.name) ? 'checked' : ''}> 🐾 ${esc(petLabel(p))}</label>`).join('')
        : '';
    }
    $pets.addEventListener('change', () => {
      draft.pets = [...$pets.querySelectorAll('input:checked')].map((i) => i.value);
    });
    function selectClient(id) {
      draft.clientId = id;
      const c = clientById(id);
      draft.pets = c && c.pets ? c.pets.map((p) => p.name) : [];
      renderPets();
      refreshPreview();
    }
    renderPets();

    form.clientId.addEventListener('change', () => selectClient(form.clientId.value));

    $app.querySelector('[data-new-client]').addEventListener('click', () =>
      clientDialog(null, (c) => {
        const opt = new Option(c.name, c.id, true, true);
        form.clientId.add(opt);
        selectClient(c.id);
      })
    );

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const client = clientById(draft.clientId);
      if (!client) return toast('Vyberte odběratele.');
      draft.items = draft.items.filter((it) => it.desc || Number(it.price));
      if (!draft.items.length) {
        draft.items.push({ desc: '', qty: 1, unit: 'den', price: 0 });
        renderItems();
        return toast('Přidejte alespoň jednu položku.');
      }
      draft.number = draft.number.trim();
      if (!draft.number) return toast('Vyplňte číslo faktury.');
      if (S().invoices.some((i) => i.number === draft.number && i.id !== draft.id)) {
        return toast('Faktura s číslem ' + draft.number + ' už existuje.');
      }
      if (draft.dueDate < draft.issueDate) return toast('Splatnost nemůže být před datem vystavení.');

      const inv = { ...currentInvoice(), id: draft.id || Core.uid(), updatedAt: new Date().toISOString() };
      // Nové položky si zapamatujeme jako rychlá tlačítka; při úpravě počítáme jen nově přidané řádky
      const before = existing ? new Set(existing.items.map((it) => it.desc)) : new Set();
      const mem = Core.rememberServices(S().services, inv.items.filter((it) => !before.has(it.desc)));
      S().services = mem.services;

      if (existing) Object.assign(existing, inv);
      else S().invoices.push({ ...inv, createdAt: inv.updatedAt });
      persist(
        'Faktura ' + inv.number + ' uložena' +
          (mem.added.length ? ' · nové služby v rychlé nabídce: ' + mem.added.join(', ') : '')
      );
      go('#/faktura/' + inv.id);
    });

    renderItems();
    refreshPreview();
  }

  /* ---------- obrazovka: detail faktury ---------- */

  function mailtoFor(inv) {
    const total = Core.formatMoney(Core.invoiceTotal(inv)).replace(/ /g, ' ');
    const sup = inv.supplier;
    const lines = [
      'Dobrý den,',
      '',
      'v příloze posílám fakturu č. ' + inv.number + (inv.subject ? ' (' + inv.subject + ')' : '') + '.',
      '',
      'Částka: ' + total,
    ];
    if (!inv.payment || inv.payment === 'transfer') {
      lines.push('Číslo účtu: ' + sup.account, 'Variabilní symbol: ' + Core.variableSymbol(inv.number));
    }
    lines.push('Splatnost: ' + Core.formatDate(inv.dueDate), '', 'Děkuji a přeji hezký den,', sup.name);
    if (sup.brand) lines.push(sup.brand);
    const subject = 'Faktura ' + inv.number + (sup.brand ? ' – ' + sup.brand : '');
    return 'mailto:' + encodeURIComponent(inv.client.email || '') +
      '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(lines.join('\n'));
  }

  function printInvoice(inv) {
    const prev = document.title;
    // Název dokumentu = název souboru při „Uložit jako PDF“
    document.title = 'Faktura ' + inv.number + ' - ' + (inv.client.name || '');
    window.addEventListener('afterprint', () => (document.title = prev), { once: true });
    window.print();
  }

  function viewDetail(id) {
    const inv = invoiceById(id);
    if (!inv) return go('#/faktury');
    const st = Core.invoiceStatus(inv);

    $app.innerHTML = `
      <div class="page page-wide">
        <div class="page-head no-print">
          <a class="back" href="#/faktury">← Faktury</a>
          <h1>Faktura ${esc(inv.number)} ${badge(st)}</h1>
        </div>
        <div class="detail">
          <div class="detail-actions no-print">
            ${D
              ? '<button class="btn btn-primary" data-pdf>Uložit PDF</button><button class="btn" data-print>Tisk</button>'
              : '<button class="btn btn-primary" data-print>Tisk / uložit PDF</button>'}
            ${inv.client.email ? `<a class="btn" href="${mailtoFor(inv)}">Poslat e-mailem</a>` : `<span class="btn btn-disabled" title="Klient nemá e-mail">Poslat e-mailem</span>`}
            ${st === 'paid'
              ? `<button class="btn" data-unpay>Zrušit „zaplaceno“</button><p class="paid-note">Zaplaceno ${Core.formatDate(inv.paidAt)}</p>`
              : `<button class="btn btn-ok" data-pay>✓ Označit jako zaplacenou</button>`}
            <a class="btn" href="#/faktura/${inv.id}/upravit">Upravit</a>
            <a class="btn" href="#/faktura/nova?z=${inv.id}">Duplikovat</a>
            <button class="btn btn-ghost-danger" data-delete>Smazat</button>
            <p class="hint">${D ? 'PDF se uloží do Dokumenty → Faktury. Pak ho přiložte k e-mailu.' : 'PDF: v okně tisku zvolte „Uložit jako PDF“. Pak ho přiložte k e-mailu.'}</p>
          </div>
          <div class="detail-sheet">${Sheet.render(inv)}</div>
        </div>
      </div>`;

    $app.querySelector('[data-print]').addEventListener('click', () => printInvoice(inv));
    const pdfBtn = $app.querySelector('[data-pdf]');
    if (pdfBtn) pdfBtn.addEventListener('click', async () => {
      const prev = document.title;
      document.title = 'Faktura ' + inv.number;
      try {
        const file = await D.savePdf('Faktura ' + inv.number + ' - ' + (inv.client.name || ''));
        if (file) toast('PDF uloženo');
      } catch (e) {
        toast('PDF se nepodařilo uložit: ' + e.message);
      } finally {
        document.title = prev;
      }
    });
    const pay = $app.querySelector('[data-pay]');
    if (pay) pay.addEventListener('click', () => {
      inv.paidAt = Core.todayIso();
      persist('Zaplaceno 🎉');
      viewDetail(id);
    });
    const unpay = $app.querySelector('[data-unpay]');
    if (unpay) unpay.addEventListener('click', () => {
      inv.paidAt = null;
      persist('Faktura je znovu nezaplacená');
      viewDetail(id);
    });
    $app.querySelector('[data-delete]').addEventListener('click', async () => {
      if (await confirmDialog('Opravdu smazat fakturu ' + inv.number + '? Tohle nejde vrátit.')) {
        S().invoices = S().invoices.filter((i) => i.id !== id);
        persist('Faktura smazána');
        go('#/faktury');
      }
    });
  }

  /* ---------- obrazovka: klienti ---------- */

  function viewClients() {
    const today = Core.todayIso();
    const clients = S().clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'cs'));
    const stats = (c) => {
      const invs = S().invoices.filter((i) => i.clientId === c.id);
      const total = invs.reduce((s, i) => s + Core.invoiceTotal(i), 0);
      const unpaid = invs.filter((i) => Core.invoiceStatus(i, today) !== 'paid').reduce((s, i) => s + Core.invoiceTotal(i), 0);
      return { count: invs.length, total, unpaid };
    };

    $app.innerHTML = `
      <div class="page">
        <div class="page-head">
          <h1>Klienti</h1>
          <button class="btn btn-primary" data-add>+ Nový klient</button>
        </div>
        ${clients.length
          ? `<ul class="cards">${clients
              .map((c) => {
                const st = stats(c);
                return `<li class="card">
                  <div class="card-main">
                    <a class="card-title" href="#/klient/${c.id}">${esc(c.name)}</a>
                    ${(c.pets || []).length ? `<span class="pet">🐾 ${esc(c.pets.map(petLabel).join(', '))}</span>` : ''}
                    <span class="muted">${esc([c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</span>
                    ${c.email ? `<span class="muted">${esc(c.email)}</span>` : ''}
                    <span class="card-stats">${nFaktur(st.count)} · ${Core.formatMoney(st.total)}${st.unpaid ? ` · <b class="late">nezaplaceno ${Core.formatMoney(st.unpaid)}</b>` : ''}</span>
                  </div>
                  <div class="card-actions">
                    <a class="btn btn-small btn-primary" href="#/faktura/nova?klient=${c.id}">Fakturovat</a>
                    <a class="btn btn-small" href="#/klient/${c.id}">Karta klienta</a>
                    <button class="btn btn-small btn-ghost-danger" data-del="${c.id}">Smazat</button>
                  </div>
                </li>`;
              })
              .join('')}</ul>`
          : `<div class="empty"><p>Zatím žádní klienti. Přidejte prvního — nebo ho založte rovnou při psaní faktury.</p></div>`}
      </div>`;

    $app.querySelector('[data-add]').addEventListener('click', () => clientDialog(null, viewClients));
    $app.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => clientDialog(clientById(b.dataset.edit), viewClients))
    );
    $app.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const c = clientById(b.dataset.del);
        if (await confirmDialog('Smazat klienta ' + c.name + '? Už vystavené faktury zůstanou beze změny.')) {
          S().clients = S().clients.filter((x) => x.id !== c.id);
          persist('Klient smazán');
          viewClients();
        }
      })
    );
  }

  /* ---------- obrazovka: služby (ceník) ---------- */

  function viewServices() {
    const svcs = S().services;
    $app.innerHTML = `
      <div class="page">
        <div class="page-head">
          <h1>Služby a ceník</h1>
        </div>
        <p class="lead">Služby se nabízejí jako rychlé tlačítko při psaní faktury. Cenu na faktuře můžete vždy upravit.</p>
        <form class="svc-table" id="svc-form">
          <div class="svc-head"><span>Název služby</span><span>Jednotka</span><span>Cena (Kč)</span><span></span></div>
          ${svcs
            .map(
              (s) => `<div class="svc-row" data-id="${s.id}">
                <input data-k="name" value="${esc(s.name)}" aria-label="Název">
                <input data-k="unit" value="${esc(s.unit)}" aria-label="Jednotka">
                <input data-k="price" value="${esc(String(s.price).replace('.', ','))}" inputmode="decimal" aria-label="Cena">
                <button type="button" class="icon-btn" data-del="${s.id}" aria-label="Smazat službu" title="Smazat">×</button>
              </div>`
            )
            .join('')}
        </form>
        <button class="btn" data-add>+ Přidat službu</button>
      </div>`;

    const form = $app.querySelector('#svc-form');
    form.addEventListener('change', (e) => {
      const row = e.target.closest('.svc-row');
      const s = svcs.find((x) => x.id === row.dataset.id);
      const k = e.target.dataset.k;
      s[k] = k === 'price' ? Core.parseDecimal(e.target.value) : e.target.value.trim();
      persist('Uloženo');
    });
    form.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (!del) return;
      S().services = svcs.filter((x) => x.id !== del.dataset.del);
      persist('Služba smazána');
      viewServices();
    });
    $app.querySelector('[data-add]').addEventListener('click', () => {
      svcs.push({ id: Core.uid(), name: 'Nová služba', unit: 'ks', price: 0 });
      persist();
      viewServices();
      const last = $app.querySelector('.svc-row:last-of-type input');
      last.focus();
      last.select();
    });
  }

  /* ---------- obrazovka: nastavení ---------- */

  function viewSettings() {
    const s = S().settings;
    const sample = Core.buildNumber(s.numberPattern, new Date().getFullYear(), 1);
    $app.innerHTML = `
      <div class="page">
        <div class="page-head"><h1>Nastavení</h1></div>
        <form class="form panel" id="set-form" autocomplete="on">
          <h2>Moje údaje (dodavatel)</h2>
          ${field('Název / značka', input('brand', s.brand), 'zobrazí se v hlavičce faktury, např. Paws Prague')}
          ${field('Jméno a příjmení *', input('name', s.name, 'required autocomplete="name"'))}
          ${field('Ulice a č. p. *', input('street', s.street, 'required autocomplete="street-address"'))}
          <div class="row-2">
            ${field('PSČ *', input('zip', s.zip, 'required inputmode="numeric" autocomplete="postal-code"'))}
            ${field('Obec *', input('city', s.city, 'required autocomplete="address-level2"'))}
          </div>
          ${field('IČO *', input('ico', s.ico, 'required inputmode="numeric" pattern="\\d{8}" title="8 číslic"'), '8 číslic, najdete na výpisu z živnostenského rejstříku')}
          ${field('Číslo účtu *', input('account', s.account, 'required placeholder="123456789/0800"'), '<span data-iban></span>')}
          <div class="row-2">
            ${field('Telefon', input('phone', s.phone, 'type="tel" autocomplete="tel"'))}
            ${field('E-mail', input('email', s.email, 'type="email" autocomplete="email"'))}
          </div>
          ${field('Web', input('web', s.web))}
          ${field('Zápis v rejstříku', input('registry', s.registry), 'povinný údaj u fyzické osoby — doplňte např. „…, vede ÚMČ Praha 2“')}

          <h2>Faktury</h2>
          <div class="row-2">
            ${field('Výchozí splatnost (dní)', input('dueDays', s.dueDays, 'type="number" min="0" max="120"'))}
            ${field('Vzor čísla faktury', input('numberPattern', s.numberPattern), '{YYYY} = rok, {NN} = pořadí (počet N = počet číslic). Příští číslo: <b data-sample>' + esc(sample) + '</b>')}
          </div>
          ${field('Výchozí poznámka', `<textarea name="defaultNote" rows="2">${esc(s.defaultNote)}</textarea>`)}

          <div class="actions">
            <button class="btn btn-primary">Uložit nastavení</button>
          </div>
        </form>

        ${D ? `<section class="panel">
          <h2>Aplikace Faktury ${esc(D.version || '')}</h2>
          <p class="lead">Nové verze se stahují samy. Až bude nová verze připravená, nahoře se objeví tlačítko „Restartovat a aktualizovat“.</p>
          <div class="actions actions-left"><button class="btn" data-upd-check>Zkontrolovat aktualizace</button></div>
          <p class="hint" data-upd-status>${esc(updText())}</p>
        </section>

        <section class="panel">
          <h2>Data v počítači</h2>
          <p class="lead">Všechno se ukládá do souboru v počítači. Při každém spuštění aplikace se udělá automatická kopie (posledních 30).</p>
          <div class="actions actions-left">
            <button class="btn" data-open-dir>Otevřít složku s daty</button>
            <select data-autobackup aria-label="Automatická kopie"><option value="">Obnovit z automatické kopie…</option>
              ${D.listBackups().map((b) => `<option value="${esc(b.name)}">${esc(b.label)}</option>`).join('')}
            </select>
          </div>
        </section>` : `<section class="panel">
          <h2>Automatické ukládání do souboru</h2>
          <div data-file></div>
        </section>`}

        <section class="panel">
          <h2>Záloha dat</h2>
          <p class="lead">${D
            ? 'Občas stáhněte zálohu i jinam (flash disk, cloud) — kdyby se počítač pokazil, data z ní obnovíte. Zálohou z prohlížeče sem také přenesete data z webové verze.'
            : 'Faktury jsou uložené jen v tomto prohlížeči. Jednou za měsíc stáhněte zálohu (třeba na iCloud Drive) — kdyby se prohlížeč vymazal, data z ní obnovíte.'}</p>
          <div class="actions actions-left">
            <button class="btn" data-export>Stáhnout zálohu (.json)</button>
            <label class="btn">Obnovit ze zálohy<input type="file" accept="application/json,.json" data-import hidden></label>
          </div>
          ${S().lastBackupAt ? `<p class="hint">Poslední záloha: ${Core.formatDate(S().lastBackupAt.slice(0, 10))}</p>` : ''}
        </section>
      </div>`;

    const form = $app.querySelector('#set-form');
    const $iban = $app.querySelector('[data-iban]');
    const $sample = $app.querySelector('[data-sample]');
    function checkAccount() {
      const v = form.account.value.trim();
      if (!v) {
        $iban.textContent = 've tvaru předčíslí-číslo/kód banky';
        $iban.className = '';
        return true;
      }
      const iban = Core.czAccountToIban(v);
      $iban.textContent = iban ? '✓ IBAN: ' + Core.formatIban(iban) : '✗ Číslo účtu nevypadá správně — zkontrolujte ho.';
      $iban.className = iban ? 'ok' : 'err';
      return Boolean(iban);
    }
    form.account.addEventListener('input', checkAccount);
    form.numberPattern.addEventListener('input', () => {
      $sample.textContent = Core.buildNumber(form.numberPattern.value, new Date().getFullYear(), 1);
    });
    checkAccount();

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!checkAccount()) {
        form.account.focus();
        return toast('Zkontrolujte číslo účtu.');
      }
      const data = readForm(form);
      data.dueDays = Number(data.dueDays) || 14;
      data.account = data.account.replace(/\s+/g, '');
      data.numberPattern = Core.normalizePattern(data.numberPattern);
      form.numberPattern.value = data.numberPattern;
      Object.assign(S().settings, data);
      persist('Nastavení uloženo');
      if (!S().invoices.length) go('#/faktury');
    });

    if (D) {
      $app.querySelector('[data-upd-check]').addEventListener('click', () => D.checkUpdates());
      $app.querySelector('[data-open-dir]').addEventListener('click', () => D.openDataDir());
      $app.querySelector('[data-autobackup]').addEventListener('change', async (e) => {
        const name = e.target.value;
        if (!name) return;
        const label = e.target.selectedOptions[0].textContent;
        e.target.value = '';
        if (!(await confirmDialog('Obnovit data z automatické kopie ' + label + '? Současná data se nahradí (předtím se uloží kopie).', 'Obnovit'))) return;
        try {
          Store.importJson(D.readBackup(name));
          toast('Data obnovena');
          go('#/faktury');
        } catch (err) {
          toast(err.message || 'Kopii se nepodařilo načíst.');
        }
      });
    }

    const $file = $app.querySelector('[data-file]');
    function renderFile() {
      if (!$file) return;
      const f = Store.file;
      if (!f.supported) {
        $file.innerHTML = '<p class="lead">Tento prohlížeč neumí ukládat do souboru (funguje v Chrome na počítači). Data jsou uložená v aplikaci — stahujte zálohu níže.</p>';
        return;
      }
      const st = {
        off: '<p class="lead">Vyberte soubor (ideálně v iCloud Drive) — aplikace do něj po každé změně sama uloží všechny klienty, zvířata a faktury. I kdyby se prohlížeč vymazal, nic se neztratí.</p><button class="btn btn-primary" data-file-choose>Vybrat soubor pro ukládání</button>',
        ok: '<p class="ok-note">✓ Ukládá se automaticky do souboru <b>' + esc(f.name) + '</b>' + (S().lastFileSaveAt ? ' · naposledy ' + new Date(S().lastFileSaveAt).toLocaleString('cs-CZ') : '') + '</p><div class="actions actions-left"><button class="btn" data-file-choose>Změnit soubor</button><button class="btn btn-ghost-danger" data-file-stop>Vypnout</button></div>',
        'needs-permission': '<p class="banner banner-soft">Prohlížeč potřebuje znovu povolit zápis do <b>' + esc(f.name) + '</b>.</p><button class="btn btn-primary" data-file-grant>Povolit ukládání</button>',
        error: '<p class="banner banner-soft">Do souboru se nepodařilo uložit. Vyberte ho prosím znovu.</p><button class="btn btn-primary" data-file-choose>Vybrat soubor</button>',
      };
      $file.innerHTML = st[f.status] || st.off;
      const on = (sel, fn) => { const el = $file.querySelector(sel); if (el) el.addEventListener('click', async () => { try { await fn(); } catch (e) { if (e.name !== 'AbortError') toast('Nepodařilo se: ' + e.message); } renderFile(); }); };
      on('[data-file-choose]', async () => { await Store.file.choose(); Store.save(); toast('Automatické ukládání zapnuto'); });
      on('[data-file-grant]', () => Store.file.grant());
      on('[data-file-stop]', () => Store.file.stop());
    }
    Store.file.ready.then(renderFile);

    $app.querySelector('[data-export]').addEventListener('click', () => {
      Store.exportJson();
      toast('Záloha stažena');
      viewSettings();
    });
    $app.querySelector('[data-import]').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!(await confirmDialog('Obnovit data ze zálohy „' + file.name + '“? Současná data se nahradí.', 'Obnovit'))) return;
      try {
        Store.importJson(await file.text());
        toast('Data obnovena ze zálohy');
        go('#/faktury');
      } catch (err) {
        toast(err.message || 'Soubor se nepodařilo načíst.');
      }
    });
  }

  /* ---------- obrazovka: karta klienta ---------- */

  function viewClient(id) {
    const c = clientById(id);
    if (!c) return go('#/klienti');
    c.pets = c.pets || [];
    const today = Core.todayIso();
    const invs = S().invoices.filter((i) => i.clientId === id).sort((a, b) => b.issueDate.localeCompare(a.issueDate));
    const total = invs.reduce((s, i) => s + Core.invoiceTotal(i), 0);
    const unpaid = invs.filter((i) => !i.paidAt).reduce((s, i) => s + Core.invoiceTotal(i), 0);
    const b = Core.breakdown(invs, null);

    $app.innerHTML = `
      <div class="page">
        <div class="page-head">
          <a class="back" href="#/klienti">← Klienti</a>
          <h1>${esc(c.name)}</h1>
          <div class="card-actions">
            <a class="btn btn-primary" href="#/faktura/nova?klient=${c.id}">+ Faktura</a>
            <button class="btn" data-edit>Upravit údaje</button>
          </div>
        </div>
        <section class="stats">
          <div class="stat"><span>Celkem vyfakturováno</span><strong>${Core.formatMoney(total)}</strong><em>${nFaktur(invs.length)}</em></div>
          <div class="stat stat-late"><span>Nezaplaceno</span><strong>${Core.formatMoney(unpaid)}</strong></div>
          <div class="stat"><span>Průměrná faktura</span><strong>${Core.formatMoney(b.average)}</strong></div>
          <div class="stat"><span>Poslední faktura</span><strong>${invs[0] ? Core.formatDate(invs[0].issueDate) : '—'}</strong></div>
        </section>
        <div class="two-col">
          <section class="panel">
            <h2>Kontakt</h2>
            <p>${esc([c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')) || '<span class="muted">adresa nevyplněna</span>'}</p>
            ${c.email ? `<p><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p>` : ''}
            ${c.ico ? `<p>IČO: ${esc(c.ico)}</p>` : ''}
            ${c.note ? `<p class="note-box">${esc(c.note).replace(/\n/g, '<br>')}</p>` : ''}
          </section>
          <section class="panel">
            <h2>Zvířata</h2>
            <div class="pets-edit" data-pets>
              ${c.pets.map((p) => `<div class="pet-row" data-id="${p.id}">
                <input data-k="name" value="${esc(p.name)}" placeholder="Jméno" aria-label="Jméno">
                <input data-k="species" value="${esc(p.species)}" placeholder="Druh / plemeno" aria-label="Druh">
                <input data-k="note" value="${esc(p.note)}" placeholder="Poznámka (léky, krmení…)" aria-label="Poznámka">
                <button type="button" class="icon-btn" data-del="${p.id}" aria-label="Odebrat" title="Odebrat">×</button>
              </div>`).join('') || '<p class="muted">Zatím žádné zvíře.</p>'}
            </div>
            <button class="btn btn-ghost" data-add-pet>+ Přidat zvíře</button>
          </section>
        </div>
        ${b.services.length ? `<section class="panel"><h2>Nejčastější služby</h2>${bars(b.services.slice(0, 6))}</section>` : ''}
        <section class="panel">
          <h2>Historie faktur</h2>
          ${invs.length ? `<ul class="inv-list">${invs.map((i) => {
            const st = Core.invoiceStatus(i, today);
            return `<li class="inv-row"><a class="inv-main inv-main-short" href="#/faktura/${i.id}">
              <span class="inv-no">${esc(i.number)}</span>
              <span class="inv-client">${esc(i.subject || (i.items[0] && i.items[0].desc) || '')}<small>${esc((i.pets || []).join(', '))}</small></span>
              <span class="inv-date">${Core.formatDate(i.issueDate)}</span>
              <span class="inv-amount">${Core.formatMoney(Core.invoiceTotal(i))}</span>
              ${badge(st)}</a></li>`;
          }).join('')}</ul>` : '<p class="muted">Zatím žádné faktury.</p>'}
        </section>
      </div>`;

    $app.querySelector('[data-edit]').addEventListener('click', () => clientDialog(c, () => viewClient(id)));
    const $p = $app.querySelector('[data-pets]');
    $p.addEventListener('change', (e) => {
      const row = e.target.closest('.pet-row');
      if (!row) return;
      const pet = c.pets.find((x) => x.id === row.dataset.id);
      pet[e.target.dataset.k] = e.target.value.trim();
      persist('Uloženo');
    });
    $p.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (!del) return;
      c.pets = c.pets.filter((x) => x.id !== del.dataset.del);
      persist('Zvíře odebráno');
      viewClient(id);
    });
    $app.querySelector('[data-add-pet]').addEventListener('click', () => {
      c.pets.push({ id: Core.uid(), name: '', species: '', note: '' });
      persist();
      viewClient(id);
      const rows = $app.querySelectorAll('.pet-row input[data-k=name]');
      rows[rows.length - 1].focus();
    });
  }

  /* ---------- obrazovka: statistiky ---------- */

  function bars(rows) {
    const max = Math.max(1, ...rows.map((r) => r.total));
    return `<ul class="bars">${rows.map((r) => `<li>
      <span class="bar-label">${esc(r.label)}<small>${r.count}×</small></span>
      <span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, (r.total / max) * 100)}%"></span></span>
      <span class="bar-value">${Core.formatMoney(r.total)}</span></li>`).join('')}</ul>`;
  }

  const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
  const statsUi = { year: new Date().getFullYear() };

  function yearOptions(sel) {
    const years = new Set([new Date().getFullYear(), ...S().invoices.map((i) => Number(i.issueDate.slice(0, 4)))]);
    return [...years].sort((a, b) => b - a).map((y) => `<option ${y === sel ? 'selected' : ''}>${y}</option>`).join('');
  }

  function viewStats() {
    const y = statsUi.year;
    const sum = Core.yearSummary(S().invoices, y);
    const b = Core.breakdown(S().invoices, y);
    const months = sum.months.map((total, i) => ({ label: MONTHS[i], total, count: S().invoices.filter((inv) => inv.issueDate.slice(0, 7) === y + '-' + String(i + 1).padStart(2, '0')).length }));
    const allTime = Core.breakdown(S().invoices, null);

    $app.innerHTML = `
      <div class="page">
        <div class="page-head">
          <h1>Statistiky</h1>
          <select class="year-select" data-year aria-label="Rok">${yearOptions(y)}</select>
        </div>
        <section class="stats">
          <div class="stat"><span>Vyfakturováno ${y}</span><strong>${Core.formatMoney(b.total)}</strong><em>${nFaktur(b.count)}</em></div>
          <div class="stat stat-ok"><span>Zaplaceno</span><strong>${Core.formatMoney(sum.paid)}</strong></div>
          <div class="stat"><span>Průměrná faktura</span><strong>${Core.formatMoney(b.average)}</strong></div>
          <div class="stat"><span>Klientů</span><strong>${b.clients.length}</strong><em>celkem v adresáři ${S().clients.length}</em></div>
        </section>
        <section class="panel"><h2>Po měsících</h2>${bars(months)}</section>
        <div class="two-col">
          <section class="panel"><h2>Klienti</h2>${b.clients.length ? bars(b.clients) : '<p class="muted">Žádná data.</p>'}</section>
          <section class="panel"><h2>Služby</h2>${b.services.length ? bars(b.services) : '<p class="muted">Žádná data.</p>'}</section>
        </div>
        <section class="panel"><h2>Zvířata</h2>${b.pets.length ? bars(b.pets) : '<p class="muted">U faktur zatím nejsou vybraná zvířata.</p>'}</section>
        <p class="hint">Za celou dobu: ${Core.formatMoney(allTime.total)} · ${nFaktur(allTime.count)}.</p>
      </div>`;
    $app.querySelector('[data-year]').addEventListener('change', (e) => {
      statsUi.year = Number(e.target.value);
      viewStats();
    });
  }

  /* ---------- obrazovka: daně ---------- */

  const taxUi = { year: new Date().getFullYear() };

  function viewTaxes() {
    const s = S().settings;
    const y = taxUi.year;
    const income = Core.paidIncome(S().invoices, y);
    const unpaid = S().invoices.filter((i) => !i.paidAt && i.issueDate.slice(0, 4) === String(y)).reduce((a, i) => a + Core.invoiceTotal(i), 0);
    const t = Core.taxEstimate({ income, year: y, expenseRate: Number(s.expenseRate), secondary: s.secondary !== false, applySleva: Boolean(s.applySleva), months: Core.activeMonths(s.activityStart, y) });
    const M = Core.formatMoney;
    const row = (label, value, cls) => `<div class="tax-row ${cls || ''}"><span>${label}</span><strong>${value}</strong></div>`;

    $app.innerHTML = `
      <div class="page">
        <div class="page-head">
          <h1>Daně a pojištění</h1>
          <select class="year-select" data-year aria-label="Rok">${yearOptions(y)}</select>
        </div>
        <section class="tax-hero">
          <span>Odhad k zaplacení za rok ${y}</span>
          <strong>${M(t.total)}</strong>
          <em>daň ${M(t.tax)} · sociální ${M(t.social)} · zdravotní ${M(t.health)}</em>
        </section>
        <div class="two-col">
          <section class="panel">
            <h2>Výpočet</h2>
            ${row('Příjmy (zaplacené faktury v ' + y + ')', M(t.income))}
            ${row('Výdaje paušálem ' + Math.round(Number(s.expenseRate) * 100) + ' %', '− ' + M(t.expenses))}
            ${row('Zisk (dílčí základ daně)', M(t.profit), 'tax-sum')}
            <h3>Daň z příjmů</h3>
            ${row('Základ daně (zaokrouhleno na stovky)', M(t.taxBase))}
            ${row('Daň 15 %', M(t.taxRaw))}
            ${s.applySleva ? row('Sleva na poplatníka', '− ' + M(t.sleva)) : ''}
            ${row('Daň k zaplacení', M(t.tax), 'tax-sum')}
            <h3>Sociální pojištění (ČSSZ)</h3>
            ${t.socialRequired
              ? `<p class="hint">Zisk přesáhl rozhodnou částku ${M(t.threshold)}${t.months < 12 ? ' (krácenou na ' + t.months + ' měs.)' : ''} — pojistné se platí.</p>` + row('Vyměřovací základ 55 % zisku', M(t.socialBase)) + row('Pojistné 29,2 %', M(t.social), 'tax-sum')
              : `<p class="ok-note">✓ Neplatíte — zisk z vedlejší činnosti je pod rozhodnou částkou ${M(t.threshold)}${t.months < 12 ? ` (krácená na ${t.months} ${t.months >= 5 ? 'měsíců' : 'měsíce'} činnosti)` : ''}. Do hranice zbývá ${M(t.remainingToThreshold)}.</p>`}
            <h3>Zdravotní pojištění</h3>
            ${row('Vyměřovací základ 50 % zisku', M(t.healthBase))}
            ${row('Pojistné 13,5 %', M(t.health), 'tax-sum')}
          </section>
          <section class="panel">
            <h2>Nastavení výpočtu</h2>
            <form class="form" id="tax-form">
              ${field('Zahájení činnosti', `<input type="month" name="activityStart" value="${esc(s.activityStart || '')}">`, 'měsíc, od kterého máte živnost — v prvním roce se podle něj krátí rozhodná částka')}
              <label class="check"><input type="checkbox" name="secondary" ${s.secondary !== false ? 'checked' : ''}> Vedlejší samostatná činnost (mám zaměstnání)</label>
              ${field('Výdajový paušál', `<select name="expenseRate">
                ${[[0.6, '60 % — živnost volná (hlídání zvířat)'], [0.8, '80 % — řemeslná živnost'], [0.4, '40 % — svobodná povolání']].map(([v, l]) => `<option value="${v}" ${Number(s.expenseRate) === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>`)}
              <label class="check"><input type="checkbox" name="applySleva" ${s.applySleva ? 'checked' : ''}> Uplatnit slevu na poplatníka (${M(t.params.slevaPoplatnik)})</label>
              <p class="hint">Nezaškrtávejte, pokud slevu už uplatňuje zaměstnavatel (podepsané „Prohlášení poplatníka“).</p>
            </form>
            <h3>Pozor</h3>
            <ul class="tax-notes">
              <li>Počítá se jen s <b>zaplacenými</b> fakturami (podle data zaplacení). Nezaplaceno z ${y}: ${M(unpaid)}.</li>
              <li>Je to orientační odhad bez daňového poradenství. Výsledná daň závisí i na příjmech ze zaměstnání a dalších slevách.</li>
              <li>Přehledy pro ČSSZ a zdravotní pojišťovnu a daňové přiznání se podávají do 1. 4. (elektronicky do 2. 5.) následujícího roku.</li>
              ${s.activityStart && Number(s.activityStart.slice(0, 4)) === y ? `<li>První rok činnosti: zálohy na pojištění se zatím neplatí, vše se vyúčtuje v přehledech za rok ${y}. Výsledek určí zálohy na další rok.</li>` : ''}
              <li>Parametry roku ${t.params.year}: rozhodná částka ${M(t.params.rozhodnaCastka)}, sleva ${M(t.params.slevaPoplatnik)} — ověřte na webu Finanční správy / ČSSZ.</li>
            </ul>
          </section>
        </div>
      </div>`;

    $app.querySelector('[data-year]').addEventListener('change', (e) => {
      taxUi.year = Number(e.target.value);
      viewTaxes();
    });
    $app.querySelector('#tax-form').addEventListener('change', (e) => {
      const f = e.currentTarget;
      s.secondary = f.secondary.checked;
      s.applySleva = f.applySleva.checked;
      s.expenseRate = Number(f.expenseRate.value);
      s.activityStart = f.activityStart.value;
      persist('Uloženo');
      viewTaxes();
    });
  }

  /* ---------- obrazovka: vložení faktur z textu ---------- */

  const importUi = { text: '', paid: true };
  const PAY_SHORT = { transfer: 'převod', cash: 'hotovost', card: 'karta' };

  function isDuplicate(rec) {
    return S().invoices.some(
      (i) => i.client && Core.sameName(i.client.name, rec.name) &&
        i.issueDate === rec.date && Core.invoiceTotal(i) === rec.amount
    );
  }

  function createFromRecord(rec, paid) {
    const st = S();
    let c = st.clients.find((x) => Core.sameName(x.name, rec.name));
    if (!c) {
      c = { id: Core.uid(), name: rec.name, street: rec.street, zip: rec.zip, city: rec.city, ico: '', dic: '', email: '', note: '', pets: [] };
      st.clients.push(c);
    } else if (!c.street && rec.street) {
      // Doplníme adresu, pokud ji klient ještě nemá
      Object.assign(c, { street: rec.street, zip: rec.zip, city: rec.city });
    }
    const item = firstServiceItem();
    item.price = rec.amount;
    const now = new Date().toISOString();
    const inv = {
      id: Core.uid(),
      number: Core.nextInvoiceNumber(st.invoices, st.settings.numberPattern, Number(rec.date.slice(0, 4))),
      clientId: c.id,
      issueDate: rec.date,
      dueDays: Number(st.settings.dueDays) || 14,
      dueDate: Core.addDays(rec.date, Number(st.settings.dueDays) || 14),
      payment: rec.payment || 'transfer',
      subject: '',
      items: [item],
      note: st.settings.defaultNote,
      pets: (c.pets || []).map((p) => p.name),
      paidAt: paid ? rec.date : null,
      supplier: snapshotSupplier(),
      client: snapshotClient(c),
      createdAt: now,
      updatedAt: now,
    };
    st.invoices.push(inv);
    return inv;
  }

  function viewImport() {
    if (!Store.isConfigured()) {
      toast('Nejdřív vyplňte své údaje v Nastavení.');
      return go('#/nastaveni');
    }
    $app.innerHTML = `
      <div class="page">
        <div class="page-head">
          <a class="back" href="#/faktury">← Faktury</a>
          <h1>Vložit faktury z textu</h1>
        </div>
        <p class="lead">Vložte text — každá faktura jako blok řádků (jméno, datum, částka, adresa), bloky oddělte prázdným řádkem. Pod částku napište řádek <b>hotovost</b> nebo <b>převodem</b> (když chybí, bere se převodem). Stačí zkopírovat zprávu z chatu.</p>
        <div class="two-col">
          <section class="panel">
            <textarea class="bulk-text" data-text rows="14" placeholder="Veronika Dukanich&#10;20.02.2026&#10;1200 Kč&#10;hotovost&#10;Gorazdova 1971/8, 12000 Praha&#10;&#10;Egor Shamardin&#10;28.02.2026&#10;500 Kč&#10;převodem&#10;Ruská 1343/200, 10000 Praha">${esc(importUi.text)}</textarea>
            <label class="check"><input type="checkbox" data-paid ${importUi.paid ? 'checked' : ''}> Označit jako zaplacené (k datu vystavení)</label>
            <p class="hint">Služba: <b>${esc(firstServiceItem().desc)}</b>. Noví klienti se založí automaticky, existující se použijí.</p>
          </section>
          <section class="panel">
            <h2>Náhled</h2>
            <div data-preview></div>
          </section>
        </div>
      </div>`;

    const $text = $app.querySelector('[data-text]');
    const $prev = $app.querySelector('[data-preview]');
    const $paid = $app.querySelector('[data-paid]');

    function analyse() {
      return Core.parseBulk(importUi.text).map((r) => {
        const dup = !r.errors.length && isDuplicate(r);
        const known = S().clients.some((c) => Core.sameName(c.name, r.name));
        return { ...r, dup, known, ok: !r.errors.length && !dup };
      });
    }

    function render() {
      const recs = analyse();
      const ok = recs.filter((r) => r.ok);
      if (!recs.length) {
        $prev.innerHTML = '<p class="muted">Sem se zobrazí, co aplikace z textu přečetla.</p>';
        return;
      }
      $prev.innerHTML = `
        <ul class="bulk-list">
          ${recs.map((r) => `<li class="bulk-item ${r.ok ? '' : 'bulk-bad'}">
            <div class="bulk-top"><strong>${esc(r.name || '—')}</strong><span>${r.amount ? Core.formatMoney(r.amount) : '—'}<small class="pay pay-${r.payment}">${esc(PAY_SHORT[r.payment])}</small></span></div>
            <div class="muted">${r.date ? Core.formatDate(r.date) : '—'} · ${esc([r.street, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'bez adresy')}</div>
            <div class="bulk-tags">
              ${r.errors.map((e) => `<span class="badge badge-overdue">${esc(e)}</span>`).join('')}
              ${r.dup ? '<span class="badge badge-overdue">už existuje — přeskočí se</span>' : ''}
              ${r.ok ? (r.known ? '<span class="badge badge-issued">existující klient</span>' : '<span class="badge badge-paid">nový klient</span>') : ''}
            </div>
          </li>`).join('')}
        </ul>
        <div class="actions">
          <button class="btn btn-primary" data-create ${ok.length ? '' : 'disabled'}>Vytvořit ${nFaktur(ok.length)}</button>
        </div>`;
      const btn = $prev.querySelector('[data-create]');
      if (btn) btn.addEventListener('click', () => {
        const created = ok
          .slice()
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((r) => createFromRecord(r, importUi.paid));
        importUi.text = '';
        persist('Vytvořeno: ' + nFaktur(created.length) + ' (' + created.map((i) => i.number).join(', ') + ')');
        go('#/faktury');
      });
    }

    $text.addEventListener('input', () => {
      importUi.text = $text.value;
      render();
    });
    $paid.addEventListener('change', () => (importUi.paid = $paid.checked));
    render();
    $text.focus();
  }

  /* ---------- směrování ---------- */

  function route() {
    const hash = location.hash || '#/faktury';
    const [path, query] = hash.slice(1).split('?');
    const params = new URLSearchParams(query || '');
    const parts = path.split('/').filter(Boolean);
    const tab = parts[0] === 'faktura' || parts[0] === 'import' ? 'faktury' : parts[0] === 'klient' ? 'klienti' : parts[0];

    document.querySelectorAll('[data-tab]').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
    window.scrollTo(0, 0);

    if (parts[0] === 'faktura' && parts[1] === 'nova') {
      viewEditor(null, { from: params.get('z') });
      const cid = params.get('klient');
      if (cid && $app.querySelector('select[name=clientId]')) {
        const sel = $app.querySelector('select[name=clientId]');
        sel.value = cid;
        sel.dispatchEvent(new Event('change'));
      }
    } else if (parts[0] === 'faktura' && parts[2] === 'upravit') viewEditor(parts[1]);
    else if (parts[0] === 'faktura' && parts[1]) viewDetail(parts[1]);
    else if (parts[0] === 'klienti') viewClients();
    else if (parts[0] === 'klient' && parts[1]) viewClient(parts[1]);
    else if (parts[0] === 'statistiky') viewStats();
    else if (parts[0] === 'import') viewImport();
    else if (parts[0] === 'dane') viewTaxes();
    else if (parts[0] === 'sluzby') viewServices();
    else if (parts[0] === 'nastaveni') viewSettings();
    else viewInvoices();
  }

  /* ---------- aplikace pro Windows: aktualizace, e-mail ---------- */

  let upd = { state: 'idle' };
  function updText() {
    switch (upd.state) {
      case 'checking': return 'Hledám novou verzi…';
      case 'none': return 'Máte nejnovější verzi.';
      case 'available': return 'Stahuje se verze ' + upd.version + '…';
      case 'progress': return 'Stahuje se nová verze… ' + Math.round(upd.percent || 0) + ' %';
      case 'ready': return 'Verze ' + upd.version + ' je připravená.';
      case 'error': return 'Aktualizace se nepodařilo zkontrolovat (jste připojeni k internetu?).';
      case 'dev': return 'Vývojová verze — aktualizace jsou vypnuté.';
      default: return '';
    }
  }
  if (D) {
    document.body.classList.add('desktop');
    D.onUpdate((u) => {
      upd = u;
      const el = document.querySelector('[data-upd-status]');
      if (el) el.textContent = updText();
      if (u.manual && (u.state === 'none' || u.state === 'error')) toast(updText());
      if (u.state === 'ready' && !document.querySelector('.update-bar')) {
        const bar = document.createElement('div');
        bar.className = 'update-bar no-print';
        bar.innerHTML = `<span>Nová verze ${esc(u.version)} je připravená.</span><button class="btn btn-primary btn-small">Restartovat a aktualizovat</button>`;
        bar.querySelector('button').addEventListener('click', () => D.installUpdate());
        document.body.prepend(bar);
      }
    });
    // odkazy mailto: a https: otevřít v poštovním programu / prohlížeči, ne v okně aplikace
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (/^(mailto:|https:\/\/)/i.test(href)) {
        e.preventDefault();
        D.openExternal(href);
      }
    });
  }

  window.addEventListener('hashchange', route);
  route();
  Store.file.ready.then(() => {
    if (Store.file.status === 'needs-permission' && /^#?\/?(faktury)?$/.test(location.hash.replace('#/', ''))) route();
  });
})();
