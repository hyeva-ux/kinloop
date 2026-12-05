'use strict';
// A simulated grocery shop, ported from the team's "Mock Tesco API" (app.py) so it runs inside Kinloop.
// Nothing here is real: no retailer, card or delivery is ever contacted. Kinloop's choices are real; the shop is a demo.
const crypto = require('crypto');

const CATALOGUE = [
  ['P001', 'Semi Skimmed Milk 2.272L (4 pints)', 1.45, 'dairy', true, null],
  ['P002', 'Whole Milk 2.272L (4 pints)', 1.45, 'dairy', true, null],
  ['P003', 'Semi Skimmed Milk 1.136L (2 pints)', 0.95, 'dairy', true, null],
  ['P004', 'Medium White Sliced Bread 800g', 1.10, 'bakery', true, 'P005'],
  ['P005', 'Medium Wholemeal Sliced Bread 800g', 1.10, 'bakery', true, null],
  ['P006', 'Free Range Large Eggs x6', 2.40, 'eggs', true, 'P007'],
  ['P007', 'Free Range Medium Eggs x6', 1.95, 'eggs', true, null],
  ['P008', 'Salted Butter 250g', 1.89, 'dairy', true, null],
  ['P009', 'Mature Cheddar 400g', 3.25, 'dairy', true, null],
  ['P010', 'Bananas Loose (per kg)', 0.78, 'fruit', true, null],
  ['P011', 'Gala Apples x6', 1.50, 'fruit', true, null],
  ['P012', 'Baked Beans 400g', 0.75, 'cupboard', true, null],
  ['P013', 'Chicken Breast Fillets 650g', 5.49, 'meat', true, null],
  ['P014', 'Pasta Penne 500g', 0.95, 'cupboard', true, null],
  ['P015', 'Chopped Tomatoes 400g', 0.55, 'cupboard', true, null],
  ['P016', 'Orange Juice 1L', 1.35, 'drinks', true, null],
  ['P017', 'Tea Bags x80', 2.50, 'drinks', true, null],
  ['P018', 'Free Range Large Eggs x12', 3.90, 'eggs', false, 'P006'], // out of stock on purpose, with a substitute
].reduce((m, [id, name, price, category, in_stock, substitute_id]) => (m[id] = { id, name, price, category, in_stock, substitute_id }, m), {});

const NAME = 'Demo shop';
const baskets = new Map(), payments = new Map(), orders = new Map();
const id = p => p + '-' + crypto.randomBytes(4).toString('hex').toUpperCase();
const money = x => Math.round(x * 100) / 100;
const iso = d => new Date(Math.floor(d / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const keep = (m, k, v) => { m.set(k, v); if (m.size > 500) m.delete(m.keys().next().value); return v; };

function products(q, inStockOnly) { const n = String(q || '').toLowerCase().trim(); let r = Object.values(CATALOGUE);
  if (n) r = r.filter(p => p.name.toLowerCase().includes(n) || p.category.includes(n)); if (inStockOnly) r = r.filter(p => p.in_stock); return r; }

function basket(items) { const lines = [], substitutions = [], unavailable = []; let subtotal = 0;
  for (const it of items || []) { let p = CATALOGUE[it.product_id]; const qty = Math.max(1, Math.min(20, Math.round(+it.quantity || 1)));
    if (!p) { unavailable.push({ product_id: it.product_id, reason: 'not_found' }); continue; }
    let from = null; if (!p.in_stock) { const sub = p.substitute_id && CATALOGUE[p.substitute_id];
      if (sub && sub.in_stock) { substitutions.push({ requested: { id: p.id, name: p.name }, substitute: { id: sub.id, name: sub.name } }); from = p.id; p = sub; } else { unavailable.push({ product_id: p.id, reason: 'out_of_stock' }); continue; } }
    const line = money(p.price * qty); subtotal = money(subtotal + line); lines.push({ product_id: p.id, name: p.name, unit_price: p.price, quantity: qty, line_total: line, substituted_from: from }); }
  if (!lines.length) return { error: 'No orderable items in basket.', unavailable };
  const b = { basket_id: id('BSK'), items: lines, subtotal, total: subtotal, currency: 'GBP', substitutions, unavailable, created_at: iso(Date.now()), status: 'open' };
  return keep(baskets, b.basket_id, b); }

function pay(basketId, limit) { const b = baskets.get(basketId); if (!b) return { error: 'Basket not found.' };
  if (limit != null && b.total > limit) return { payment_id: null, status: 'declined', reason: 'spending_limit_exceeded', amount: b.total, spending_limit: limit, currency: 'GBP' };
  const p = { payment_id: id('PAY'), basket_id: basketId, status: 'authorised', amount: b.total, currency: 'GBP', card_last4: '4242', spending_limit: limit, authorised_at: iso(Date.now()) };
  return keep(payments, p.payment_id, p); }

function order(basketId, paymentId, now) { const b = baskets.get(basketId), p = payments.get(paymentId);
  if (!b) return { error: 'Basket not found.' }; if (!p) return { error: 'Payment not found.' }; if (p.status !== 'authorised') return { error: 'Payment is not authorised.' }; if (p.basket_id !== basketId) return { error: 'Payment does not match this basket.' };
  // Next-day delivery, 9 to 11am London time, as in the team's mock.
  const day = new Date((now || Date.now()) + 86400000), ymd = day.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  const o = { order_id: id('ORD'), basket_id: basketId, payment_id: paymentId, status: 'confirmed', total: b.total, currency: 'GBP', delivery_slot: { date: ymd, start: '09:00', end: '11:00' }, placed_at: iso(Date.now()) };
  b.status = 'ordered'; return keep(orders, o.order_id, o); }

function delivery(orderId) { const o = orders.get(orderId); if (!o) return { error: 'Order not found.' };
  return { order_id: orderId, status: 'scheduled', delivery_slot: o.delivery_slot, driver: 'Simulated driver' }; }

// The prompt Kinloop's model uses to choose from the catalogue: only these ids, sensible quantities.
function pickPrompt(need) { return 'A family needs this shopping for their elderly mum: "' + String(need || '').slice(0, 200).replace(/["`<>{}]/g, '') + '".\nHere is the shop\'s catalogue as JSON:\n' +
  JSON.stringify(Object.values(CATALOGUE).map(p => ({ id: p.id, name: p.name, price: p.price, in_stock: p.in_stock }))) +
  '\nChoose the products that best match what was asked, with the closest size, one of each unless a number was asked for. Choose only from the catalogue ids. Reply with JSON only: {"items":[{"product_id":"P003","quantity":1}],"reason":"at most 15 words"}'; }
function cleanPick(v) { const items = (v && Array.isArray(v.items) ? v.items : []).filter(x => x && CATALOGUE[x.product_id]).slice(0, 8).map(x => ({ product_id: x.product_id, quantity: Math.max(1, Math.min(6, Math.round(+x.quantity || 1))) }));
  return { items, reason: String(v && v.reason || '').slice(0, 120) }; }
// Without the model: the first in-stock match for each word that names a product.
function fallbackPick(need) { const n = String(need || '').toLowerCase(), out = [];
  for (const w of ['milk', 'bread', 'eggs', 'butter', 'cheddar', 'bananas', 'apples', 'beans', 'chicken', 'pasta', 'tomatoes', 'juice', 'tea']) if (n.includes(w.replace(/s$/, ''))) { const p = products(w, true)[0]; if (p) out.push({ product_id: p.id, quantity: 1 }); }
  return { items: out, reason: 'matched by name' }; }

module.exports = { NAME, CATALOGUE, products, basket, pay, order, delivery, pickPrompt, cleanPick, fallbackPick };
