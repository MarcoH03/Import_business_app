// Pruebas de los cálculos y de la fusión de la sincronización (sin navegador).
// Uso: node tools/test-logic.mjs
import assert from 'node:assert/strict';
const S = await import('../js/store.js');
const Y = await import('../js/sync.js');
const ok = (m) => console.log('✓', m);
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Precio de un encargo
const o = S.newOrder({ items: [{ desc: 'Zapatos', qty: 1, price: 40 }, { desc: 'Pomos', qty: 2, price: 5 }], weightLb: 3.2, lbPrice: 4.5, lbCost: 2.5 });
let k = S.orderCalc(o);
assert.equal(k.products, 50); assert.equal(k.weight, 14.4); assert.equal(k.fee, 0); assert.equal(k.total, 64.4); assert.equal(k.shipCost, 8); assert.equal(k.profit, 6.4);
o.feeOn = true; o.feePct = 10; o.roundLb = true; o.roundTotal = 1;
k = S.orderCalc(o);
assert.equal(k.lb, 4); assert.equal(k.weight, 18); assert.equal(k.fee, 5); assert.equal(k.total, 73); assert.equal(k.shipCost, 8, 'nuestro costo va con las libras reales');
ok('precio del encargo');
// Remesa
assert.equal(S.remitReceive(100, 1), 101);
const r = { amount: 100, received: 101, deliverCost: 0, receivedAt: '2026-10-01', deliveredAt: '2026-10-02' };
assert.equal(S.remitCalc(r).profit, 1); assert.equal(S.remitCalc(r).doneDate, '2026-10-02');
ok('remesa');
// Métodos de envío: tarifas y días por separado
const air = S.newOrder({ method: 'aereo', weightLb: 10, items: [{ desc: 'x', qty: 1, price: 20 }] });
const sea = S.newOrder({ method: 'maritimo', weightLb: 10, items: [{ desc: 'x', qty: 1, price: 20 }] });
assert.equal(S.orderCalc(air).total, 65); assert.equal(S.orderCalc(air).shipCost, 25);
assert.equal(S.orderCalc(sea).total, 45); assert.equal(S.orderCalc(sea).shipCost, 12);
ok('envío aéreo y marítimo');
// Vuelos de los jueves: un encargo en el almacén el lunes 26/10 sale el jueves 29 y llega 2 días después
{
  const st = S.state;
  const o1 = S.newOrder({ id: 'f1', method: 'aereo', items: [{ desc: 'A', qty: 1, price: 30, w: 2 }, { desc: 'B', qty: 1, price: 10, w: 1 }] });
  assert.equal(S.orderLbs(o1), 3); assert.equal(S.orderCalc(o1).weight, 13.5); assert.equal(S.orderCalc(o1).shipCost, 7.5);
  st.orders.push(o1);
  // Llega solo el producto A: sigue «comprado»; llega B: «en el almacén»
  o1.items[0].arrived = '2026-10-26'; S.syncOrderStatus(o1); assert.equal(o1.status, 'comprado');
  o1.items[1].arrived = '2026-10-26'; S.syncOrderStatus(o1); assert.equal(o1.status, 'almacen');
  assert.equal(S.nextDeparture('aereo', '2026-10-26'), '2026-10-29');
  assert.equal(S.readyItems('aereo').length, 2);
  // Otro encargo de 5 lb en el mismo vuelo. El vuelo pesó 10 lb reales (cajas) y costó 30 USD (a la tarifa serían 20).
  const o2 = S.newOrder({ id: 'f2', method: 'aereo', weightLb: 5, items: [{ desc: 'C', qty: 1, price: 50 }] });
  o2.items[0].arrived = '2026-10-27'; S.syncOrderStatus(o2);
  st.orders.push(o2);
  const fl = { id: 'v1', n: 1, method: 'aereo', date: '2026-10-29', weight: 10, cost: 30, paidFrom: 'tarjeta', eta: '', arrived: null };
  st.flights.push(fl);
  for (const o of [o1, o2]) { for (const it of o.items) it.flight = 'v1'; S.syncOrderStatus(o); }
  S.invalidate();
  assert.equal(o1.status, 'enviado'); assert.equal(o1.dates.shipped, '2026-10-29');
  // Cada encargo cuenta su envío a nuestra tarifa (2.50/lb), no una parte del precio del vuelo.
  assert.equal(S.orderCalc(o1).shipCost, 7.5); assert.equal(S.orderCalc(o2).shipCost, 12.5); assert.equal(S.orderCalc(o1).shipEst, 0);
  assert.equal(S.orderEta(o1).cuba, '2026-10-31');
  const fc = S.flightCalc(fl);
  assert.equal(fc.lbs, 8); assert.equal(fc.extraLb, 2); assert.equal(fc.cost, 30);
  assert.equal(fc.revenue, S.orderCalc(o1).total + S.orderCalc(o2).total);
  assert.equal(fc.estimated, 20);
  assert.equal(fc.profit, round2(fc.revenue - 90 - 30)); assert.equal(fc.doneProfit, 0, 'nadie ha pagado todavía');
  // Para el dinero, cada encargo lleva lo pagado de verdad por sus libras: 30 ÷ 8 lb.
  assert.equal(S.orderCalc(o1).shipPaid, 11.25); assert.equal(S.orderCalc(o2).shipPaid, 18.75);
  // Solo el vuelo descuenta el envío de la tarjeta (los productos ya se descontaron al comprarlos).
  const card = S.moneyEntries('tarjeta').filter((e) => e.kind === 'flight');
  assert.equal(card.length, 1); assert.equal(card[0].amount, -30);
  assert.ok(!S.moneyEntries('tarjeta').some((e) => e.label === 'Envío a Cuba'));
  // Entregar sin cobrar no cuenta; cobrar del todo sí (aunque no se haya entregado).
  o1.status = 'entregado'; o1.dates.delivered = '2026-11-01'; S.invalidate();
  assert.equal(S.flightCalc(fl).doneProfit, 0); assert.equal(S.orderCalc(o1).doneDate, null);
  o1.dates.bought = '2026-10-20'; o2.dates.bought = '2026-10-20';
  o2.payments = [{ id: 'x2', date: '2026-10-30', amount: S.orderCalc(o2).total, account: 'efectivo' }]; S.invalidate();
  assert.equal(S.orderCalc(o2).doneDate, '2026-10-30');
  assert.equal(S.flightCalc(fl).doneProfit, S.orderCalc(o2).profitReal);
  assert.equal(S.stats('2026-10-01', '2026-10-31').E.profit, S.orderCalc(o2).profitReal);
  o1.payments = [{ id: 'x1', date: '2026-11-02', amount: S.orderCalc(o1).total, account: 'efectivo' }]; S.invalidate();
  assert.equal(S.flightCalc(fl).doneProfit, S.flightCalc(fl).profit, 'todo cobrado: ya ganado = ganancia del vuelo');
  assert.equal(round2(S.stats('2026-10-01', '2026-11-30').E.profit), S.flightCalc(fl).profit);
  // Llega el vuelo: el otro encargo pasa a «en Cuba»
  fl.arrived = '2026-10-31'; S.syncOrderStatus(o2); assert.equal(o2.status, 'cuba'); assert.equal(o2.dates.cuba, '2026-10-31');
  // Aportes de un inversionista
  st.workers.push({ id: 'p1', name: 'Tío Juan', kind: 'inversionista' });
  st.capital.push({ id: 'c1', date: '2026-10-01', personId: 'p1', type: 'aporte', amount: 500, account: 'tarjeta' }, { id: 'c2', date: '2026-10-20', personId: 'p1', type: 'devolucion', amount: 200, account: 'efectivo' });
  assert.deepEqual([S.personCapital('p1').put, S.personCapital('p1').back, S.personCapital('p1').owed], [500, 200, 300]);
  const stt = S.stats('2026-10-01', '2026-10-31');
  assert.equal(stt.income.tarjeta, 0, 'un aporte no es un ingreso');
  st.orders.length = 0; st.flights.length = 0; st.workers.length = 0; st.capital.length = 0; S.invalidate();
}
ok('productos, vuelos de los jueves, envío a nuestra tarifa y aportes');
// Reparto exacto: vuelo de 15.60 USD con 4.9 lb de productos (6.5 lb reales con cajas)
{
  const st = S.state;
  const mk = (id, items, extra = {}) => { const o = S.newOrder({ id, method: 'aereo', lbPrice: 5, lbCost: 2.5, items, ...extra }); for (const it of o.items) { it.arrived = '2026-10-27'; it.flight = 'v9'; } st.orders.push(o); return o; };
  const a = mk('t', [{ desc: 'Tablet', qty: 1, price: 109.99, w: 2.1 }], { feeOn: true, feePct: 10 });
  const b = mk('y', [{ desc: 'Crema', qty: 1, price: 21.99, w: 0.6 }, { desc: 'Protector', qty: 2, price: 12.49, w: 0.8 }]);
  const c = mk('l', [{ desc: 'Conjuntos', qty: 2, price: 14.9, w: 1.4 }, { desc: 'Tenis', qty: 1, price: 16.5, w: 1.1 }]);
  delete c.items[1].flight; c.items[1].arrived = '';
  const fl = { id: 'v9', n: 9, method: 'aereo', date: '2026-10-29', weight: 6.5, cost: 15.6, paidFrom: 'tarjeta' };
  st.flights.push(fl); S.invalidate();
  const fc = S.flightCalc(fl);
  // Libras del vuelo: registradas, cobradas y lo que de verdad se pagó.
  assert.equal(fc.lbs, 4.9); assert.equal(fc.weightCharge, 24.5); assert.equal(fc.cost, 15.6); assert.equal(fc.lbProfit, 8.9);
  assert.equal(fc.paidOver, 35.5, 'lo pagado por encima de los productos incluye el 10% de la tablet');
  assert.equal(fc.estimated, 12.25);
  // Ganancia total: lo cobrado a todos (con peso y precio acordado) − productos − lo pagado por el vuelo.
  assert.equal(fc.revenue, 222.26); assert.equal(fc.products, 186.76); assert.equal(fc.profit, 19.9);
  const shares = [a, b, c].flatMap((o) => S.itemShares(o).filter((_, i) => o.items[i].flight));
  assert.equal(round2(fc.items.reduce((x, y) => x + y.net, 0)), fc.profit, 'la ganancia de los productos con lo pagado de verdad suma la del vuelo');
  assert.equal(shares.length, 4);
  // Tablet: 109.99 + 2.1 lb × 2.50 = 115.24 de costo; se cobró 131.49.
  const ka = S.orderCalc(a);
  assert.equal(ka.total, 131.49); assert.equal(ka.shipCost, 5.25); assert.equal(ka.cost, 115.24); assert.equal(ka.profit, 16.25);
  // Encargo que salió en parte: el envío va igual a la tarifa; lo que no salió queda por pagar.
  const kc = S.orderCalc(c);
  assert.equal(kc.shipCost, 6.25); assert.equal(kc.shipEst, 2.75);
  st.orders.length = 0; st.flights.length = 0; S.invalidate();
}
ok('vuelo #9: libras cobradas, pagado y ganancia');
// Cuadre del dinero: lo que hay + lo que te deben − lo aportado = ganancia, y se explica toda.
{
  const st = S.state;
  st.capital.push({ id: 'k1', date: '2026-10-01', personId: 'p', type: 'aporte', amount: 500, account: 'tarjeta' });
  const mk = (id, extra) => { const o = S.newOrder({ id, method: 'aereo', lbPrice: 6, lbCost: 2.6, ...extra }); st.orders.push(o); return o; };
  // Entregado y cobrado: 100 + 1 lb × 6 = 106.
  const a = mk('a', { items: [{ desc: 'A', qty: 1, price: 100, w: 1, arrived: '2026-10-20', flight: 'q1' }], status: 'entregado', dates: { bought: '2026-10-10', delivered: '2026-10-30' }, payments: [{ id: 'pa', date: '2026-10-30', amount: 106, account: 'efectivo' }] });
  // Voló, cobrado por adelantado (con precio acordado y un dólar de más), aún sin entregar.
  const b = mk('b', { items: [{ desc: 'B', qty: 1, price: 50, w: 2, arrived: '2026-10-20', flight: 'q1' }], status: 'cuba', priceOverride: 65, dates: { bought: '2026-10-10' }, payments: [{ id: 'pb', date: '2026-10-15', amount: 66, account: 'tarjeta' }] });
  // Comprado, sin peso todavía y sin cobrar.
  mk('c', { items: [{ desc: 'C', qty: 1, price: 30 }], status: 'comprado', dates: { bought: '2026-11-01' } });
  // Sin comprar: no cuenta como deuda.
  mk('d', { items: [{ desc: 'D', qty: 1, price: 40 }], status: 'pendiente', dates: {} });
  st.flights.push({ id: 'q1', n: 1, method: 'aereo', date: '2026-10-22', weight: 3.5, cost: 9, paidFrom: 'tarjeta' });
  S.invalidate();
  const p = S.pending();
  assert.equal(p.due, 30); assert.equal(p.over, 1); assert.equal(p.unbought, 40); assert.equal(p.unboughtN, 1);
  const m = S.moneyCheck();
  assert.equal(m.card, round2(500 - 100 - 50 - 30 - 9 + 66)); assert.equal(m.cash, 106);
  assert.equal(m.business, round2(m.card + m.cash + 30 - 1)); assert.equal(m.capital, 500);
  // a: 106 − 100 − 2.60 = 3.40 · b: 65 − 50 − 5.20 = 9.80 · vuelo: 7.80 − 9 = −1.20 → 12.00
  // a cobrado: 106 − 100 − 1 lb × (9 ÷ 3 lb) = 3 · b también cobrado (66 ≥ 65): 65 − 50 − 6 = 9 → 12
  assert.equal(m.parts.done, 12); assert.equal(m.parts.open, 0); assert.equal(m.parts.doneN, 2);
  assert.equal(m.gain, 12); assert.equal(m.unexplained, 0);
  const fc = S.flightCalc(st.flights[0]);
  assert.equal(fc.profit, 12); assert.equal(round2(fc.doneProfit + fc.openProfit), fc.profit);
  st.orders.length = 0; st.flights.length = 0; st.capital.length = 0; S.invalidate();
}
ok('cuadre del dinero y por cobrar sin los encargos sin comprar');
// Pagos a trabajadores: se restan una sola vez del total, no de la ganancia de cada negocio.
{
  const st = S.state;
  st.workers.push({ id: 'w1', name: 'Ana', kind: 'trabajador' });
  st.payroll.push({ id: 'pp1', date: '2026-12-05', workerId: 'w1', amount: 40, account: 'efectivo', biz: 'ambos' }, { id: 'pp2', date: '2026-12-06', workerId: 'w1', amount: 10, account: 'efectivo', biz: 'encargos' });
  st.expenses.push({ id: 'ee1', date: '2026-12-05', cat: 'Transporte', amount: 6, account: 'efectivo', biz: 'ambos' });
  st.remits.push({ id: 'rr1', date: '2026-12-01', amount: 100, received: 103, deliverCost: 0, receivedAt: '2026-12-01', deliveredAt: '2026-12-02', recipient: 'X' });
  const s1 = S.stats('2026-12-01', '2026-12-31');
  assert.equal(s1.netR, 0, 'remesas: 3 de comisión − 3 de la mitad de los gastos compartidos; sin pagos');
  assert.equal(s1.netE, -3, 'encargos: solo la mitad de los gastos compartidos');
  assert.equal(s1.payroll, 50); assert.equal(s1.net, -53);
  assert.deepEqual(s1.byWorker.map((w) => [w.name, w.v]), [['Ana', 50]]);
  st.workers.length = 0; st.payroll.length = 0; st.expenses.length = 0; st.remits.length = 0;
}
ok('pagos a trabajadores fuera de la ganancia de cada negocio');
// Lectura de fechas de llegada
const ref = '2026-10-07';
assert.equal(S.parseArrival('Arriving Tuesday, October 14', ref), '2026-10-14');
assert.equal(S.parseArrival('Llega el 9 de oct.', ref), '2026-10-09');
assert.equal(S.parseArrival('Estimated delivery: Oct 12 - Oct 16', ref), '2026-10-16');
assert.equal(S.parseArrival('Arriving tomorrow', ref), '2026-10-08');
assert.equal(S.parseArrival('Entrega estimada 10/15', ref), '2026-10-15');
assert.equal(S.parseArrival('Llega el 3 de enero', ref), '2027-01-03');
assert.equal(S.parseArrival('Arriving Friday', ref), '2026-10-09');
assert.equal(S.guessCarrier('1Z999AA10123456784'), 'UPS');
assert.equal(S.guessCarrier('TBA123456789012'), 'Amazon');
assert.equal(S.guessCarrier('9400111899223197428490'), 'USPS');
ok('fechas y transportistas');

// Seguimiento de cambios y fusión entre dos teléfonos
const st = S.state;
Y.resetSnapshot();
st.orders.push({ ...o, id: 'A' });
st.expenses.push({ id: 'E1', date: ref, amount: 5, cat: 'Otros', account: 'efectivo', biz: 'ambos' });
assert.equal(Y.track(), 2);
assert.ok(st.orders[0].upd > 0);
const phone1 = JSON.parse(JSON.stringify(st));
const phone2 = JSON.parse(JSON.stringify(st));
// teléfono 1 edita el encargo y borra el gasto; teléfono 2 añade una remesa y cambia la libra
await new Promise((res) => setTimeout(res, 5));
phone1.orders[0].note = 'editado'; phone1.orders[0].upd = Date.now();
phone1.expenses = []; phone1.tombs.push({ id: 'E1', col: 'expenses', upd: Date.now() });
phone2.remits.push({ id: 'R1', amount: 100, received: 101, upd: Date.now() });
phone2.settings.airPrice = 5; phone2.meta.supd.airPrice = Date.now();
phone1.settings.seaPrice = 3; phone1.meta.supd.seaPrice = Date.now();
const m12 = Y.mergeStates(phone1, phone2);
const m21 = Y.mergeStates(phone2, phone1);
assert.equal(Y.signature(m12), Y.signature(m21));
assert.equal(m12.orders[0].note, 'editado');
assert.equal(m12.expenses.length, 0);
assert.equal(m12.remits.length, 1);
assert.equal(m12.settings.airPrice, 5);
assert.equal(m12.settings.seaPrice, 3);
assert.equal(Y.signature(Y.mergeStates(m12, m21)), Y.signature(m12));
ok('fusión: conmutativa, idempotente, respeta borrados y ajustes');
// Dos cierres del mismo día → queda uno
const c1 = JSON.parse(JSON.stringify(m12)); c1.closures.push({ id: 'C1', date: ref, upd: 1 }); c1.moves.push({ id: 'C1-dif', type: 'cierre', ref: 'C1', date: ref, account: 'efectivo', amount: -2, upd: 1 });
const c2 = JSON.parse(JSON.stringify(m12)); c2.closures.push({ id: 'C2', date: ref, upd: 2 });
const mc = Y.mergeStates(c1, c2);
assert.equal(mc.closures.length, 1); assert.equal(mc.closures[0].id, 'C2'); assert.equal(mc.moves.filter((x) => x.type === 'cierre').length, 0);
ok('un solo cierre por día');
// Cifrado
const key = Y.newKey();
const sealed = await Y.seal({ hola: 'mundo', n: [1, 2, 3] }, key);
assert.deepEqual(await Y.unseal(sealed, key), { hola: 'mundo', n: [1, 2, 3] });
await assert.rejects(() => Y.unseal(sealed, Y.newKey()));
const code = Y.encodeCode({ g: 'abc123', t: 'ghp_x', k: key });
assert.deepEqual(Y.decodeCode(code), { g: 'abc123', t: 'ghp_x', k: key });
ok('cifrado y código del grupo');
// Datos de la versión 1.0 (una sola tarifa) se convierten al abrir
const ce = console.error;
console.error = () => {}; // en Node no hay IndexedDB: el guardado falla, pero la conversión se hace igual
await S.replaceState({ settings: { lbPrice: 5.5, lbCost: 3, cubaDays: 15 }, orders: [{ id: 'v1', items: [], dates: {}, lbPrice: 5.5, lbCost: 3 }] });
console.error = ce;
assert.equal(S.state.settings.airPrice, 5.5); assert.equal(S.state.settings.airCost, 3); assert.equal(S.state.settings.seaPrice, 2.5);
assert.equal(S.state.settings.lbPrice, undefined); assert.equal(S.state.orders[0].method, 'aereo');
ok('migración de la tarifa única a la aérea');
console.log('Todo bien');
