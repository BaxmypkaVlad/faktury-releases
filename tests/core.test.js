const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');

test('IBAN z čísla účtu (vzorový příklad ČNB)', () => {
  assert.equal(C.czAccountToIban('19-2000145399/0800'), 'CZ6508000000192000145399');
  assert.equal(C.formatIban('CZ6508000000192000145399'), 'CZ65 0800 0000 1920 0014 5399');
});

test('neplatný účet → null', () => {
  assert.equal(C.czAccountToIban('19-2000145398/0800'), null);
  assert.equal(C.czAccountToIban('abc'), null);
  assert.equal(C.czAccountToIban('2000145399/080'), null);
});

test('účet bez předčíslí', () => {
  const iban = C.czAccountToIban('2000145399/0800');
  assert.match(iban, /^CZ\d{2}08000000002000145399$/);
});

test('součty a zaokrouhlení', () => {
  const inv = { items: [{ qty: 3, price: 350 }, { qty: 1.5, price: 99.99 }] };
  assert.equal(C.lineTotal(inv.items[1]), 149.99);
  assert.equal(C.invoiceTotal(inv), 1199.99);
});

test('SPD řetězec pro QR Platbu', () => {
  const s = C.spdString({
    iban: 'CZ6508000000192000145399',
    amount: 1500,
    vs: '2026001',
    message: 'Faktura 2026001 – hlídání*psa',
    recipient: 'Světlana Nováková',
    dueDate: '2026-11-10',
  });
  assert.equal(
    s,
    'SPD*1.0*ACC:CZ6508000000192000145399*AM:1500.00*CC:CZK*DT:20261110*X-VS:2026001*RN:Svetlana Novakova*MSG:Faktura 2026001 – hlidani psa'
  );
});

test('číslování faktur po rocích bez kolizí', () => {
  const invs = [
    { number: '2025001', issueDate: '2025-12-30' },
    { number: '2026001', issueDate: '2026-01-05' },
    { number: '2026002', issueDate: '2026-02-01' },
  ];
  assert.equal(C.nextInvoiceNumber(invs, '{YYYY}{NNN}', 2026), '2026003');
  assert.equal(C.nextInvoiceNumber([], '{YYYY}{NNN}', 2027), '2027001');
  assert.equal(C.buildNumber('FA{YY}-{NNNN}', 2026, 7), 'FA26-0007');
  // smazaná faktura uprostřed: nesmí vzniknout duplicita
  const gap = [{ number: '2026002', issueDate: '2026-02-01' }];
  assert.equal(C.nextInvoiceNumber(gap, '{YYYY}{NNN}', 2026), '2026003');
  assert.equal(C.variableSymbol('FA26-0007'), '260007');
});

test('data', () => {
  assert.equal(C.addDays('2026-10-27', 14), '2026-11-10');
  assert.equal(C.addDays('2026-12-25', 14), '2027-01-08');
  assert.equal(C.formatDate('2026-03-05'), '5. 3. 2026');
});

test('stavy a roční souhrn', () => {
  const invs = [
    { issueDate: '2026-01-10', dueDate: '2026-01-24', paidAt: '2026-01-20', items: [{ qty: 1, price: 1000 }] },
    { issueDate: '2026-02-10', dueDate: '2026-02-24', paidAt: null, items: [{ qty: 2, price: 500 }] },
    { issueDate: '2026-10-20', dueDate: '2026-11-03', paidAt: null, items: [{ qty: 1, price: 300 }] },
    { issueDate: '2025-05-01', dueDate: '2025-05-15', paidAt: null, items: [{ qty: 1, price: 9999 }] },
  ];
  const today = '2026-10-27';
  assert.equal(C.invoiceStatus(invs[0], today), 'paid');
  assert.equal(C.invoiceStatus(invs[1], today), 'overdue');
  assert.equal(C.invoiceStatus(invs[2], today), 'issued');
  const s = C.yearSummary(invs, 2026, today);
  assert.deepEqual(
    { count: s.count, issued: s.issued, paid: s.paid, unpaid: s.unpaid, overdue: s.overdue },
    { count: 3, issued: 2300, paid: 1000, unpaid: 1300, overdue: 1000 }
  );
  assert.equal(s.months[1], 1000);
});

test('formátování částek a vstupů', () => {
  assert.equal(C.formatMoney(1234.5), '1 234,50 Kč');
  assert.equal(C.formatMoney(-50), '-50,00 Kč');
  assert.equal(C.formatQty(2), '2');
  assert.equal(C.formatQty(1.5), '1,5');
  assert.equal(C.parseDecimal('1 234,5'), 1234.5);
  assert.equal(C.parseDecimal(''), 0);
});

test('zapamatování nových položek jako služeb', () => {
  const svcs = [{ id: 'a', name: 'Venčení psa (60 min)', unit: 'hod', price: 250 }];
  let n = 0;
  const { services, added } = C.rememberServices(
    svcs,
    [
      { desc: '  venčení psa  (60 min) ', qty: 2, unit: 'hod', price: 300 },
      { desc: 'Koupání psa', qty: 1, unit: 'ks', price: 400 },
      { desc: 'koupání psa', qty: 1, unit: 'ks', price: 400 },
      { desc: '', qty: 1, unit: 'den', price: 0 },
    ],
    () => 'new' + ++n
  );
  assert.deepEqual(added, ['Koupání psa']);
  assert.equal(services.length, 2);
  assert.equal(services[0].uses, 1);
  assert.equal(services[0].price, 250, 'cena známé služby se nemění');
  assert.deepEqual(services[1], { id: 'new1', name: 'Koupání psa', unit: 'ks', price: 400, uses: 2 });
  assert.equal(svcs[0].uses, undefined, 'vstup se nemutuje');
  assert.deepEqual(C.servicesByUse(services).map((s) => s.id), ['new1', 'a']);
});

test('vzor čísla zadaný „po lidsku“ nezpůsobí zacyklení', () => {
  assert.equal(C.normalizePattern('{2026}{01}'), '{YYYY}{NN}');
  assert.equal(C.normalizePattern('FA-{001}'), 'FA-{NNN}');
  assert.equal(C.normalizePattern('2026'), '2026{NNN}');
  assert.equal(C.normalizePattern(''), '{YYYY}{NNN}');
  // dřív: nekonečná smyčka, když vzor nemá {N…} a číslo už existuje
  const invs = [{ number: '202601', issueDate: '2026-02-11' }];
  assert.equal(C.nextInvoiceNumber(invs, '{2026}{01}', 2026), '202602');
  assert.equal(C.nextInvoiceNumber([{ number: 'X', issueDate: '2026-01-01' }], 'X', 2026), 'X002');
});

test('statistika podle klientů, služeb a zvířat', () => {
  const invs = [
    { clientId: 'a', client: { name: 'Jana' }, issueDate: '2026-01-05', pets: ['Rex'], items: [{ desc: 'Venčení', qty: 2, price: 250 }] },
    { clientId: 'a', client: { name: 'Jana' }, issueDate: '2026-03-05', pets: ['Rex', 'Micka'], items: [{ desc: 'Venčení', qty: 1, price: 250 }, { desc: 'Návštěva kočky', qty: 1, price: 350 }] },
    { clientId: 'b', client: { name: 'Petr' }, issueDate: '2026-04-01', items: [{ desc: 'Hlídání', qty: 1, price: 600 }] },
    { clientId: 'b', client: { name: 'Petr' }, issueDate: '2025-04-01', items: [{ desc: 'Hlídání', qty: 9, price: 600 }] },
  ];
  const s = C.breakdown(invs, 2026);
  assert.equal(s.total, 1700);
  assert.equal(s.count, 3);
  assert.equal(s.average, 566.67);
  assert.deepEqual(s.clients.map((c) => [c.label, c.total, c.count]), [['Jana', 1100, 2], ['Petr', 600, 1]]);
  assert.deepEqual(s.services.map((c) => [c.label, c.total]), [['Venčení', 750], ['Hlídání', 600], ['Návštěva kočky', 350]]);
  assert.deepEqual(s.pets.map((c) => [c.label, c.total]), [['Rex', 800], ['Micka', 300]]);
  assert.equal(C.breakdown(invs, null).total, 7100);
});

test('odhad daně – vedlejší činnost pod rozhodnou částkou', () => {
  const t = C.taxEstimate({ income: 150000, year: 2026, expenseRate: 0.6, secondary: true, applySleva: false });
  assert.equal(t.expenses, 90000);
  assert.equal(t.profit, 60000);
  assert.equal(t.tax, 9000);
  assert.equal(t.socialRequired, false);
  assert.equal(t.social, 0);
  assert.equal(t.health, 4050); // 30 000 × 13,5 %
  assert.equal(t.total, 13050);
  assert.equal(t.remainingToThreshold, 57521);
});

test('odhad daně – nad rozhodnou částkou a se slevou', () => {
  const t = C.taxEstimate({ income: 400000, year: 2026, expenseRate: 0.6, secondary: true, applySleva: true });
  assert.equal(t.profit, 160000);
  assert.equal(t.tax, 0, 'sleva 30 840 pokryje daň 24 000');
  assert.equal(t.socialRequired, true);
  assert.equal(t.social, 25696);
  assert.equal(t.health, 10800);
  assert.equal(C.taxParams(2031).year, 2026);
});

test('příjmy pro daň podle data zaplacení', () => {
  const invs = [
    { paidAt: '2026-01-10', issueDate: '2025-12-20', items: [{ qty: 1, price: 1000 }] },
    { paidAt: null, issueDate: '2026-02-01', items: [{ qty: 1, price: 500 }] },
    { paidAt: '2025-12-31', issueDate: '2025-12-01', items: [{ qty: 1, price: 700 }] },
  ];
  assert.equal(C.paidIncome(invs, 2026), 1000);
});

test('zahájení činnosti v průběhu roku krátí rozhodnou částku', () => {
  assert.equal(C.activeMonths('2026-02', 2026), 11);
  assert.equal(C.activeMonths('2026-02', 2027), 12);
  assert.equal(C.activeMonths('2026-02', 2025), 0);
  assert.equal(C.activeMonths('', 2026), 12);
  const t = C.taxEstimate({ income: 270000, year: 2026, expenseRate: 0.6, secondary: true, months: 11 });
  assert.equal(t.threshold, 107728);
  assert.equal(t.profit, 108000);
  assert.equal(t.socialRequired, true, '108 000 > 107 728 → už platí');
  const full = C.taxEstimate({ income: 270000, year: 2026, expenseRate: 0.6, secondary: true });
  assert.equal(full.socialRequired, false, 'při celém roce by neplatila');
});

test('hromadné vložení z textu (formát z chatu)', () => {
  const text = `Любимая🦊❤️, [27. 10. 2026, 20:58:54]:
Veronika Dukanich
20.02.2026
1200 Kč
Gorazdova 1971/8, 12000 Praha


CHEREPANOVA EKATERINA
08.04.2026
500Kč
Orelska 741/11, 10100 Praha

Oleg Batulin
30.03.2026 
7 000 Kč
Přecechtělova 2394/18, 155 00 Praha 13-Stodůlky

Bez data
1000 Kč
`;
  const r = C.parseBulk(text);
  assert.equal(r.length, 4);
  assert.deepEqual(r[0], { name: 'Veronika Dukanich', date: '2026-02-20', amount: 1200, payment: 'transfer', street: 'Gorazdova 1971/8', zip: '120 00', city: 'Praha', errors: [] });
  assert.equal(r[1].name, 'Cherepanova Ekaterina');
  assert.equal(r[1].amount, 500);
  assert.equal(r[1].zip, '101 00');
  assert.equal(r[2].amount, 7000);
  assert.equal(r[2].city, 'Praha 13-Stodůlky');
  assert.deepEqual(r[3].errors, ['chybí datum']);
});

test('hromadné vložení – adresa bez PSČ a částka s tečkou', () => {
  const [a] = C.parseBulk('Jan Novák\n1.3.2026\n1.500 Kč\nKettnerova 14, Praha 13');
  assert.equal(a.date, '2026-03-01');
  assert.equal(a.amount, 1500);
  assert.equal(a.street, 'Kettnerova 14');
  assert.equal(a.city, 'Praha 13');
});

test('hromadné vložení – způsob platby za částkou', () => {
  const r = C.parseBulk(`Anna A\n1.5.2026\n1000 Kč\nkarta\nUlice 1, 12000 Praha

Boris B\n2.5.2026\n500 Kč hotovost\nUlice 2, 12000 Praha

Cyril C\n3.5.2026\n700Kč\nHotově\n

Dana D\n4.5.2026\n800 Kč\nUlice 4, 12000 Praha`);
  assert.deepEqual(r.map((x) => [x.name, x.amount, x.payment]), [
    ['Anna A', 1000, 'card'],
    ['Boris B', 500, 'cash'],
    ['Cyril C', 700, 'cash'],
    ['Dana D', 800, 'transfer'],
  ]);
  assert.equal(r[0].street, 'Ulice 1');
  assert.equal(C.paymentFromWord('Kartou.'), 'card');
});

test('stejné jméno v jiném pořadí slov', () => {
  assert.equal(C.sameName('Cherepanova Ekaterina', 'Ekaterina  Cherepanova'), true);
  assert.equal(C.sameName('CHEREPANOVA EKATERINA', 'Ekaterina Cherepanova'), true);
  assert.equal(C.sameName('Kočergina Darja', 'Kocergina Darja'), true);
  assert.equal(C.sameName('Ekaterina Cherepanova', 'Ekaterina Petrova'), false);
});
