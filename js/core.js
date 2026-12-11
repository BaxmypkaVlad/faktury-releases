/*
 * Čistá logika fakturace (bez DOM) — sdílí ji aplikace v prohlížeči i testy v Node.
 * Vše, co jde spočítat deterministicky, je tady: účet → IBAN, QR Platba (SPD),
 * číslování faktur, součty, stavy, formátování.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PREFIX_WEIGHTS = [10, 5, 8, 4, 2, 1];
  const NUMBER_WEIGHTS = [6, 3, 7, 9, 10, 5, 8, 4, 2, 1];

  function digitsOnly(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '');
  }

  function weightedMod11(digits, weights) {
    const padded = digits.padStart(weights.length, '0');
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += Number(padded[i]) * weights[i];
    return sum % 11;
  }

  /** Rozparsuje „19-2000145399/0800“ na části. Vrací null, pokud formát nesedí. */
  function parseCzAccount(text) {
    const m = digitsOnly(text).match(/^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/);
    if (!m) return null;
    return { prefix: m[1] || '', number: m[2], bankCode: m[3] };
  }

  /** Kontrola čísla účtu podle vyhlášky ČNB (modulo 11). */
  function isValidCzAccount(acc) {
    if (!acc) return false;
    if (acc.prefix && (!/^\d{1,6}$/.test(acc.prefix) || weightedMod11(acc.prefix, PREFIX_WEIGHTS) !== 0)) return false;
    if (!/^\d{2,10}$/.test(acc.number) || weightedMod11(acc.number, NUMBER_WEIGHTS) !== 0) return false;
    return /^\d{4}$/.test(acc.bankCode);
  }

  function mod97(numeric) {
    let rem = 0;
    for (const ch of numeric) rem = (rem * 10 + Number(ch)) % 97;
    return rem;
  }

  /** České číslo účtu → IBAN (bez mezer). Neplatný účet → null. */
  function czAccountToIban(text) {
    const acc = typeof text === 'string' ? parseCzAccount(text) : text;
    if (!isValidCzAccount(acc)) return null;
    const bban = acc.bankCode + acc.prefix.padStart(6, '0') + acc.number.padStart(10, '0');
    // C=12, Z=35, kontrolní číslice 00
    const check = 98 - mod97(bban + '123500');
    return 'CZ' + String(check).padStart(2, '0') + bban;
  }

  function formatIban(iban) {
    return String(iban || '').replace(/(.{4})/g, '$1 ').trim();
  }

  function stripDiacritics(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  function round2(n) {
    // Přes desítkový zápis, aby 1,5 × 99,99 = 149,985 → 149,99 (ne 149,98 kvůli binární chybě)
    const x = parseFloat((Number(n) || 0).toPrecision(12));
    return Number(Math.round(Number(x + 'e2')) + 'e-2');
  }

  function lineTotal(item) {
    return round2((Number(item.qty) || 0) * (Number(item.price) || 0));
  }

  function invoiceTotal(invoice) {
    return round2((invoice.items || []).reduce((s, it) => s + lineTotal(it), 0));
  }

  /** Text pro QR Platbu (Short Payment Descriptor, standard ČBA). */
  function spdString({ iban, amount, vs, message, recipient, dueDate }) {
    const clean = (s, max) =>
      stripDiacritics(s).replace(/\*/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    const parts = ['SPD', '1.0', 'ACC:' + iban, 'AM:' + round2(amount).toFixed(2), 'CC:CZK'];
    if (dueDate) parts.push('DT:' + String(dueDate).replace(/-/g, ''));
    if (vs) parts.push('X-VS:' + String(vs).replace(/\D/g, '').slice(0, 10));
    if (recipient) parts.push('RN:' + clean(recipient, 35));
    if (message) parts.push('MSG:' + clean(message, 60));
    return parts.join('*');
  }

  /* ---------- data a čísla faktur ---------- */

  function todayIso(d) {
    const x = d ? new Date(d) : new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
  }

  function addDays(iso, days) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0)));
    return dt.toISOString().slice(0, 10);
  }

  function formatDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return Number(d) + '. ' + Number(m) + '. ' + y;
  }

  /**
   * Číslo faktury podle vzoru: {YYYY} rok, {YY} dvojčíslí roku, {N…} pořadí
   * s doplněním nul (počet N = počet číslic). Pořadí se počítá zvlášť pro každý rok.
   */
  /**
   * Opraví vzor zadaný „po lidsku“: {2026} → {YYYY}, {26} → {YY}, {01}/{001} → {NN}/{NNN}.
   * Když ve vzoru chybí pořadí {N…}, doplní {NNN} — jinak by všechna čísla byla stejná.
   */
  function normalizePattern(pattern) {
    let p = String(pattern || '').trim() || '{YYYY}{NNN}';
    p = p.replace(/\{(\d+)\}/g, (_, d) => {
      if (/^(19|20)\d\d$/.test(d)) return '{YYYY}';
      return '{' + 'N'.repeat(Math.max(d.length, 1)) + '}';
    });
    if (!/\{N+\}/.test(p)) p += '{NNN}';
    return p;
  }

  function buildNumber(pattern, year, seq) {
    return normalizePattern(pattern)
      .replace('{YYYY}', String(year))
      .replace('{YY}', String(year).slice(-2))
      .replace(/\{(N+)\}/, (_, n) => String(seq).padStart(n.length, '0'));
  }

  function nextInvoiceNumber(invoices, pattern, year) {
    const taken = new Set((invoices || []).map((i) => String(i.number)));
    let seq = 1;
    (invoices || []).forEach((inv) => {
      if (String(inv.issueDate || '').slice(0, 4) === String(year)) seq++;
    });
    let candidate = buildNumber(pattern, year, seq);
    // Pojistka proti nekonečné smyčce (např. při podivném vzoru)
    for (let guard = 0; taken.has(candidate) && guard < 100000; guard++) {
      candidate = buildNumber(pattern, year, ++seq);
    }
    return candidate;
  }

  /** Variabilní symbol = číslice z čísla faktury (max. 10). */
  function variableSymbol(number) {
    return String(number || '').replace(/\D/g, '').slice(-10);
  }

  function invoiceStatus(inv, today) {
    if (inv.paidAt) return 'paid';
    if (inv.dueDate && inv.dueDate < (today || todayIso())) return 'overdue';
    return 'issued';
  }

  const STATUS_LABELS = { paid: 'Zaplaceno', overdue: 'Po splatnosti', issued: 'Čeká na platbu' };

  /** Součty za rok: vystaveno / zaplaceno / nezaplaceno + rozpad po měsících (podle data vystavení). */
  function yearSummary(invoices, year, today) {
    const months = Array.from({ length: 12 }, () => 0);
    let issued = 0, paid = 0, unpaid = 0, overdue = 0, count = 0;
    (invoices || []).forEach((inv) => {
      if (String(inv.issueDate || '').slice(0, 4) !== String(year)) return;
      const total = invoiceTotal(inv);
      count++;
      issued += total;
      months[Number(inv.issueDate.slice(5, 7)) - 1] += total;
      const st = invoiceStatus(inv, today);
      if (st === 'paid') paid += total;
      else {
        unpaid += total;
        if (st === 'overdue') overdue += total;
      }
    });
    return {
      count,
      issued: round2(issued),
      paid: round2(paid),
      unpaid: round2(unpaid),
      overdue: round2(overdue),
      months: months.map(round2),
    };
  }

  /* ---------- formátování ---------- */

  const NBSP = ' ';

  function formatNumber(n, decimals) {
    const d = decimals == null ? 2 : decimals;
    const fixed = round2(n).toFixed(d);
    const [int, frac] = fixed.split('.');
    const sign = int.startsWith('-') ? '-' : '';
    const grouped = int.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
    return sign + grouped + (frac ? ',' + frac : '');
  }

  function formatMoney(n) {
    return formatNumber(n, 2) + NBSP + 'Kč';
  }

  /** Množství bez zbytečných nul: 2 → „2“, 1.5 → „1,5“. */
  function formatQty(n) {
    const v = round2(n);
    return Number.isInteger(v) ? String(v) : String(v).replace('.', ',');
  }

  /** Převod uživatelského vstupu „1 234,5“ → 1234.5 */
  function parseDecimal(s) {
    if (typeof s === 'number') return s;
    const v = parseFloat(String(s || '').replace(/\s| /g, '').replace(',', '.'));
    return Number.isFinite(v) ? v : 0;
  }

  /**
   * Zapamatuje si položky z faktury jako služby pro rychlé přidání:
   * nové názvy přidá (s jednotkou a cenou), u známých zvýší počet použití.
   * Vrací nové pole služeb a seznam nově přidaných názvů.
   */
  function rememberServices(services, items, makeId) {
    const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const out = (services || []).map((s) => ({ ...s }));
    const added = [];
    (items || []).forEach((it) => {
      const name = String(it.desc || '').trim().replace(/\s+/g, ' ');
      if (!name) return;
      const found = out.find((s) => norm(s.name) === norm(name));
      if (found) {
        found.uses = (found.uses || 0) + 1;
      } else {
        out.push({ id: makeId ? makeId() : uid(), name, unit: it.unit || 'ks', price: Number(it.price) || 0, uses: 1 });
        added.push(name);
      }
    });
    return { services: out, added };
  }

  /** Pořadí rychlých tlačítek: nejpoužívanější první, jinak původní pořadí. */
  function servicesByUse(services) {
    return (services || [])
      .map((s, i) => ({ s, i }))
      .sort((a, b) => (b.s.uses || 0) - (a.s.uses || 0) || a.i - b.i)
      .map((x) => x.s);
  }

  /**
   * Statistika za rok (year = null → za celé období): součty podle klienta,
   * služby (podle popisu položky) a zvířete. Řazeno od největší částky.
   */
  function breakdown(invoices, year) {
    const inYear = (invoices || []).filter((i) => !year || String(i.issueDate || '').slice(0, 4) === String(year));
    const add = (map, key, label, amount) => {
      const k = String(key || '').toLowerCase();
      if (!k) return;
      const e = map.get(k) || { label, total: 0, count: 0 };
      e.total = round2(e.total + amount);
      e.count++;
      map.set(k, e);
    };
    const byClient = new Map(), byService = new Map(), byPet = new Map();
    inYear.forEach((inv) => {
      const total = invoiceTotal(inv);
      add(byClient, inv.clientId || (inv.client && inv.client.name), inv.client && inv.client.name, total);
      (inv.items || []).forEach((it) => add(byService, String(it.desc || '').trim(), String(it.desc || '').trim(), lineTotal(it)));
      (inv.pets || []).forEach((p) => add(byPet, p, p, round2(total / inv.pets.length)));
    });
    const sorted = (m) => [...m.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.total - a.total);
    const total = round2(inYear.reduce((s, i) => s + invoiceTotal(i), 0));
    return {
      total,
      count: inYear.length,
      average: inYear.length ? round2(total / inYear.length) : 0,
      clients: sorted(byClient),
      services: sorted(byService),
      pets: sorted(byPet),
    };
  }

  /* ---------- daně: OSVČ ve vedlejší činnosti, výdajový paušál ---------- */

  // Parametry podle roku. rozhodnáČástka = hranice zisku, od které se ve vedlejší
  // činnosti platí sociální pojištění (40 % průměrné mzdy × 6).
  const TAX_PARAMS = {
    2025: { slevaPoplatnik: 30840, rozhodnaCastka: 111736 },
    2026: { slevaPoplatnik: 30840, rozhodnaCastka: 117521 },
  };

  function taxParams(year) {
    const years = Object.keys(TAX_PARAMS).map(Number).sort((a, b) => a - b);
    const y = years.filter((x) => x <= year).pop() || years[0];
    return { year: y, ...TAX_PARAMS[y] };
  }

  /**
   * Počet měsíců činnosti v roce. Rozhodná částka se krátí za každý celý kalendářní
   * měsíc, kdy činnost netrvala — měsíc zahájení se počítá celý.
   * start = 'YYYY-MM' (nebo 'YYYY-MM-DD'), prázdné = celý rok.
   */
  function activeMonths(start, year) {
    if (!start) return 12;
    const sy = Number(String(start).slice(0, 4));
    const sm = Number(String(start).slice(5, 7)) || 1;
    if (sy < year) return 12;
    if (sy > year) return 0;
    return 13 - sm;
  }

  /** Příjmy pro daň = co bylo skutečně zaplaceno v daném roce (daňová evidence). */
  function paidIncome(invoices, year) {
    return round2((invoices || [])
      .filter((i) => i.paidAt && i.paidAt.slice(0, 4) === String(year))
      .reduce((s, i) => s + invoiceTotal(i), 0));
  }

  /**
   * Odhad daně a pojistného za rok.
   * opts: income, year, expenseRate (0.6 = 60 %), applySleva (slevu na poplatníka
   * neuplatňuje zaměstnavatel), secondary (vedlejší činnost).
   */
  function taxEstimate(opts) {
    const p = taxParams(opts.year);
    const income = round2(opts.income);
    const rate = opts.expenseRate == null ? 0.6 : Number(opts.expenseRate);
    const expenses = round2(Math.min(income * rate, 2000000 * rate));
    const profit = Math.max(0, round2(income - expenses));

    const taxBase = Math.floor(profit / 100) * 100; // základ daně zaokrouhlený dolů na stovky
    const taxRaw = round2(taxBase * 0.15);
    const sleva = opts.applySleva ? Math.min(taxRaw, p.slevaPoplatnik) : 0;
    const tax = Math.round(taxRaw - sleva);

    const months = opts.months == null ? 12 : opts.months;
    const threshold = Math.ceil(round2((p.rozhodnaCastka * months) / 12));
    const socialRequired = !opts.secondary || profit > threshold;
    const socialBase = Math.ceil(round2(profit * 0.55));
    const social = socialRequired ? Math.ceil(round2(socialBase * 0.292)) : 0;
    const healthBase = Math.ceil(round2(profit * 0.5));
    const health = Math.ceil(round2(healthBase * 0.135));

    return {
      params: p,
      income,
      expenses,
      profit,
      taxBase,
      taxRaw,
      sleva,
      tax,
      socialRequired,
      socialBase,
      social,
      healthBase,
      health,
      total: tax + social + health,
      months,
      threshold,
      remainingToThreshold: Math.max(0, round2(threshold - profit)),
    };
  }

  /* ---------- hromadné vložení z textu ---------- */

  function titleCase(s) {
    return s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  }

  /** Stejné jméno bez ohledu na pořadí slov, velikost písmen a diakritiku: „Cherepanova Ekaterina“ = „Ekaterina Cherepanova“. */
  function nameKey(name) {
    return stripDiacritics(name).toLowerCase().split(/[\s,]+/).filter(Boolean).sort().join(' ');
  }

  function sameName(a, b) {
    return nameKey(a) === nameKey(b);
  }

  const PAYMENT_WORDS = {
    card: /^(karta|kartou|kartu|card|карта|картой)$/i,
    cash: /^(hotovost|hotově|hotove|v hotovosti|cash|наличные|наличка|нал)$/i,
    transfer: /^(převod|převodem|prevod|prevodem|účet|ucet|перевод|переводом)$/i,
  };

  /** Slovo → způsob platby ('card' | 'cash' | 'transfer') nebo '' */
  function paymentFromWord(w) {
    const t = String(w || '').trim().replace(/[.,;:!]+$/, '');
    return Object.keys(PAYMENT_WORDS).find((k) => PAYMENT_WORDS[k].test(t)) || '';
  }

  const PAYMENT_LABELS = { transfer: 'převodem', cash: 'v hotovosti', card: 'platební kartou' };

  function formatZip(z) {
    const d = String(z).replace(/\D/g, '');
    return d.length === 5 ? d.slice(0, 3) + ' ' + d.slice(3) : String(z).trim();
  }

  /** „Gorazdova 1971/8, 12000 Praha“ → { street, zip, city } */
  function parseAddress(line) {
    const m = line.match(/^(.*?),?\s*(\d{3}\s?\d{2})\s+(.+)$/);
    if (m) return { street: m[1].replace(/,\s*$/, '').trim(), zip: formatZip(m[2]), city: m[3].trim() };
    const parts = line.split(',');
    return { street: parts[0].trim(), zip: '', city: parts.slice(1).join(',').trim() };
  }

  /**
   * Rozebere text ve tvaru (bloky oddělené prázdným řádkem):
   *   Jméno Příjmení
   *   20.02.2026
   *   1200 Kč
   *   Ulice 12/3, 12000 Praha
   * Řádky z hlavičky chatu („Jméno, [27. 10. 2026, 20:58:54]:“) se přeskočí.
   * Vrací pole { name, date (ISO), amount, street, zip, city, errors[] }.
   */
  function parseBulk(text) {
    const blocks = String(text || '')
      .replace(/\r/g, '')
      .split(/\n\s*\n/)
      .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
      .map((lines) => lines.filter((l) => !/\[\d{1,2}\.\s?\d{1,2}\.\s?\d{4},\s*\d{1,2}:\d{2}(:\d{2})?\]/.test(l)))
      .filter((lines) => lines.length);

    return blocks.map((lines) => {
      const rec = { name: '', date: '', amount: 0, payment: 'transfer', street: '', zip: '', city: '', errors: [] };
      const rest = [];
      lines.forEach((l) => {
        const dm = l.match(/^(\d{1,2})\s*\.\s*(\d{1,2})\s*\.\s*(\d{4})$/);
        // částka, volitelně měna a způsob platby na stejném řádku: „500 Kč hotovost“
        const am = l.match(/^(\d[\d\s .]*(?:,\d{1,2})?)\s*(kč|kc|czk|,-)?\s*[,;/-]?\s*(\p{L}[\p{L} ]*)?$/iu);
        const payInline = am && am[3] ? paymentFromWord(am[3]) : '';
        if (dm && !rec.date) {
          rec.date = dm[3] + '-' + dm[2].padStart(2, '0') + '-' + dm[1].padStart(2, '0');
        } else if (paymentFromWord(l)) {
          rec.payment = paymentFromWord(l);
        } else if (am && !rec.amount && (!am[3] || payInline) && (am[2] || am[3] || !/^\d{3}\s?\d{2}$/.test(l))) {
          rec.amount = parseDecimal(am[1].replace(/\.(?=\d{3}\b)/g, ''));
          if (payInline) rec.payment = payInline;
        } else {
          rest.push(l);
        }
      });
      const addrIdx = rest.findIndex((l) => /\d{3}\s?\d{2}\s+\S/.test(l) || (/,/.test(l) && /\d/.test(l)));
      if (addrIdx >= 0) Object.assign(rec, parseAddress(rest.splice(addrIdx, 1)[0]));
      rec.name = rest.join(' ').trim();
      if (rec.name && rec.name === rec.name.toUpperCase()) rec.name = titleCase(rec.name);

      if (!rec.name) rec.errors.push('chybí jméno');
      if (!rec.date) rec.errors.push('chybí datum');
      else if (isNaN(new Date(rec.date).getTime()) || Number(rec.date.slice(5, 7)) > 12) rec.errors.push('neplatné datum');
      if (!rec.amount) rec.errors.push('chybí částka');
      return rec;
    });
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  return {
    parseCzAccount,
    isValidCzAccount,
    czAccountToIban,
    formatIban,
    stripDiacritics,
    round2,
    lineTotal,
    invoiceTotal,
    spdString,
    todayIso,
    addDays,
    formatDate,
    normalizePattern,
    buildNumber,
    nextInvoiceNumber,
    variableSymbol,
    invoiceStatus,
    STATUS_LABELS,
    yearSummary,
    formatNumber,
    formatMoney,
    formatQty,
    parseDecimal,
    rememberServices,
    servicesByUse,
    breakdown,
    taxParams,
    paidIncome,
    activeMonths,
    taxEstimate,
    parseBulk,
    paymentFromWord,
    sameName,
    PAYMENT_LABELS,
    uid,
  };
});
