// Kinloop server side: holds each check-in while it happens, reads what was said and shown, and talks to the family's Telegram group.
// Nothing is written to disk. A check-in lives in memory for a few hours and is then dropped.
'use strict';
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const K = require('./kin.js'), SHOP = require('./shop.js');

module.exports = function (deps, askModel) {
  const sessions = new Map(), hits = new Map(); let lastTg = '';
  // Each ring lasts RING_MS. No answer: a gap of retryMins, then the next ring; after the third, the family group is told.
  const RING_MS = 20000;
  function miss(s) { const r = s.ring; s.tries = s.tries || []; s.tries.push(hhmm(now())); s.log.push({ at: now(), text: 'No answer to call ' + r.n + ' of 3 (' + s.tries[s.tries.length - 1] + ')' });
    if (s.tries.length < 3) { r.phase = 'gap'; r.next = now() + Math.round(s.retryMins * 60000); return; }
    r.phase = 'gave_up'; tg(s, K.missedNote(s.parent, s.tries)); s.log.push({ at: now(), text: 'Family told ' + s.parent + ' did not answer' }); }
  function ringClock(s) { const r = s.ring; if (!r || s.state !== 'waiting' || s.played) return; const t = now();
    if (r.phase === 'ringing' && t - r.at >= RING_MS) miss(s); else if (r.phase === 'gap' && t >= r.next) { r.n++; r.phase = 'ringing'; r.at = t; } }
  setInterval(() => { for (const s of sessions.values()) try { ringClock(s); } catch (e) {} }, 1000).unref();
  const env = () => deps.env, now = () => deps.now();
  const fail = (status, say) => Object.assign(new Error(say), { status, say });
  const tgSecret = () => crypto.createHash('sha256').update('kinloop:' + (env().TELEGRAM_BOT_TOKEN || '')).digest('hex').slice(0, 32);

  function limit(ip, kind, max) { const k = kind + ':' + ip, t = now(), h = (hits.get(k) || []).filter(x => t - x < 3600000); if (h.length >= max) throw fail(429, 'Too many requests. Try again later.'); h.push(t); hits.set(k, h); }
  function get(id) { const s = sessions.get(String(id || '').slice(0, 24)); if (!s) throw fail(404, 'That check-in has expired. Start a new one.'); return s; }
  function sweep() { const t = now(); for (const [id, s] of sessions) if (t - s.at > 4 * 3600000) sessions.delete(id); while (sessions.size > 40) sessions.delete(sessions.keys().next().value); }
  const view = s => ({ state: s.state, parent: s.parent, child: s.child, family: s.family.map(p => ({ name: p.name, minutes: p.minutes })), turns: s.turns, photos: s.photos.map(p => ({ id: p.id, kind: p.kind, read: p.read || null })), checkin: s.checkin || null, tasks: (s.tasks || []).map(t => Object.assign({}, t, { agent: t.agent ? { state: t.agent.state, label: t.agent.label, answer: t.agent.answer || '', url: t.agent.url || '', check: t.agent.check || null, steps: t.agent.steps || [] } : null })), told: s.told || '', notes: s.notes || [], story: s.checkin && !s.short ? K.story(s.parent, s.checkin, s.tasks, { now: now() }) : '', partial: !!s.partial, missed: (s.tries || []).length, ring: s.ring ? { n: s.ring.n, phase: s.ring.phase, wait: s.ring.phase === 'gap' ? Math.max(0, s.ring.next - now()) : Math.max(0, RING_MS - (now() - s.ring.at)) } : null, callback: s.callback || '', frame: s.frameN || 0, sees: s.sees || '', sent: !!s.sent, error: s.error || '', log: s.log,
    patterns: s.patterns || [], week: s.checkin ? K.week(s.history, s.checkin, s.readAt || now()) : [], record: s.checkin ? K.record(s.checkin, s.tasks, s.readAt || now(), s.voice) : null, voice: s.voice || null, voiceNotes: s.voiceNotes || [], usualVoice: K.usual(s.history), sample: !!s.sample });

  async function telegram(method, payload, form) {
    const token = env().TELEGRAM_BOT_TOKEN; if (!token) throw fail(503, 'The family group is not connected yet.');
    const res = await deps.fetch('https://api.telegram.org/bot' + token + '/' + method, form ? { method: 'POST', body: form, signal: AbortSignal.timeout(20000) } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20000) });
    const j = await res.json().catch(() => ({})); if (!res.ok || j.ok === false) { console.log('Telegram refused', method, res.status, j.description); lastTg = method + ': ' + String(j.description || res.status).slice(0, 160); throw fail(502, 'Telegram refused the message: ' + String(j.description || res.status).slice(0, 160)); } return j.result;
  }
  // The family group. One note when the jobs are given out, one message to the right person when their agent has finished, and one when Margaret has been told.
  const short = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).replace(/[\s,]+\S*$/, '') + '…' : t; };
  const keyboard = s => ({ inline_keyboard: s.tasks.map(t => [{ text: t.state === 'confirmed' ? '✅ ' + (t.by || t.owner) + ': ' + short(t.what, 30) : t.owner + ' · ' + K.actionWords(t.kind) + ': ' + short(t.what, 26), callback_data: 'c:' + s.id + ':' + t.id }]) });
  // Buttons on the second message: one row per job that needs a person, so they take it from their phone; once taken it shows who.
  const personTasks = s => (s.tasks || []).filter(t => !t.ordered && !(t.kind === 'shopping' && t.auto));
  const keyboard2 = s => ({ inline_keyboard: personTasks(s).map(t => t.state === 'confirmed' ? [{ text: '✅ ' + (t.by || t.owner) + ': ' + K.actionWords(t.kind).replace(/^I'll /, 'will '), callback_data: 'c:' + s.id + ':' + t.id }]
    : [{ text: K.actionWords(t.kind) + ' (' + t.owner + ')', callback_data: 'c:' + s.id + ':' + t.id }, { text: 'Pass it on', callback_data: 'p:' + s.id + ':' + t.id }]) });
  const taskButtons = (s, t) => ({ inline_keyboard: [[{ text: K.actionWords(t.kind), callback_data: 'c:' + s.id + ':' + t.id }, { text: 'Pass it on', callback_data: 'p:' + s.id + ':' + t.id }]] });
  const groupOn = () => !!(env().TELEGRAM_BOT_TOKEN && env().TELEGRAM_CHAT_ID);
  function tg(s, text, markup) { if (!groupOn() || s.quiet) return Promise.resolve(null); return telegram('sendMessage', Object.assign({ chat_id: env().TELEGRAM_CHAT_ID, text }, markup ? { reply_markup: markup } : {})).catch(e => { console.log('Group message not sent', e.message); return null; }); }
  async function sendNote(s) { if (s.sent || !groupOn() || s.quiet) return; s.sent = true; const m = await tg(s, K.digest(s.parent, s.checkin, s.tasks, now())); if (m) s.log.push({ at: now(), text: 'Note sent to the family group' }); maybeUpdate(s); closeLoop(s); }
  // The second and last message: sent once every agent is back (or when the call-back is about to ring anyway).
  function maybeUpdate(s, force) { if (s.updateSent || !s.sent || s.quiet || !groupOn() || !s.tasks || !s.tasks.length) return;
    const pending = s.tasks.some(t => t.agent && (t.agent.state === 'working' || t.agent.state === 'queued' || (t.agent.state === 'done' && !t.agent.check))); if (pending && !force) return;
    s.updateSent = true; tg(s, K.familyUpdate(s.parent, s.tasks, { now: now(), limit: s.shopLimit, store: 'Ocado', priceOf: t => t.agent && t.agent.check ? K.priceOf(t.agent.check, t.agent.raw) : 0, supply: K.supply(s.checkin, s.readAt || now()) }), personTasks(s).length ? keyboard2(s) : null).then(m => { if (m) { s.msg = m.message_id; s.log.push({ at: now(), text: 'Update sent to the family group' }); } }); }
  function agentNote(s, t) { const a = t.agent, c = a.check || {}, lines = (c.lines || []).map(l => '• ' + l).join('\n');
    if (t.kind === 'pharmacy') return tg(s, K.pharmacyNote(s.parent, t.owner, t, c, K.supply(s.checkin, s.readAt || now())), taskButtons(s, t));
    if (t.auto) return tg(s, '🛒 ' + t.owner + ', ' + s.parent + '\'s usual shop is ' + (a.signedIn ? 'in her Ocado trolley' : 'ready') + ' and pre-approved (under £' + s.shopLimit + ').\n' + lines + (a.signedIn ? '\nCheck out in the Ocado app when you can.' : '\nCheck out on Ocado when you can.'));
    return tg(s, '🔎 ' + t.owner + ', for ' + s.parent + ': ' + t.what + '\n\n' + (c.headline || 'The agent has finished') + (lines ? '\n' + lines : '') + (c.issue ? '\n⚠️ Check: ' + c.issue : '') + (c.next ? '\nNext: ' + c.next : ''), taskButtons(s, t)); }
  const refreshNote = s => { if (s.msg && groupOn()) telegram('editMessageReplyMarkup', { chat_id: env().TELEGRAM_CHAT_ID, message_id: s.msg, reply_markup: keyboard2(s) }).catch(() => {}); };

  // Reads the call and anything held up to the camera, then decides who does what.
  async function process(s) {
    try {
      s.state = 'processing'; const text = s.transcript || K.toText(s.turns, s.parent), words = K.parentWords(text);
      const jobs = [askModel(K.extractPrompt(text, s.parent, s.usuals), 700).then(v => K.cleanCheckin(v, words))];
      s.photos.filter(p => p.kind === 'show').forEach(p => jobs.push(readShown(p)));
      const [checkin, ...shown] = await Promise.all(jobs);
      s.readAt = now(); s.voice = K.measure(s.turns); s.voiceNotes = K.compareVoice(s.voice, K.usual(s.history)); const said = K.merge(checkin, shown); s.patterns = K.patterns(s.history, said, s.readAt).map(p => ({ key: p.key, text: p.text, good: !!p.good }));
      // A call that was cut off before she said anything real creates no jobs, carries nothing over, and sends the family nothing.
      const herWords = String(words || '').replace(/\b(answer|hello|hi|yes|yeah|ok|okay|hiya|morning)\b/gi, ' ').split(/\s+/).filter(Boolean).length;
      if (herWords < 2 && !shown.length) { s.checkin = Object.assign({}, said, { needs: [], summary: 'The call was cut off before ' + s.parent + ' could say much. Nothing was sent to the family.' }); s.tasks = []; s.short = true; s.state = 'ready'; s.log.push({ at: now(), text: 'Call cut short: no tasks, nothing sent' }); return; }
      s.checkin = K.withPatterns(said, K.patterns(s.history, said, s.readAt)); s.tasks = K.assign(s.checkin, s.family, s.readAt); s.state = 'ready'; startAgents(s); sendNote(s); if (s.tasks.length) setTimeout(() => closeLoop(s, true), s.updateMins * 60000).unref?.(); s.log.push({ at: now(), text: 'Call read: ' + s.tasks.length + ' task' + (s.tasks.length === 1 ? '' : 's') + ' assigned' });
    } catch (e) { s.state = 'failed'; s.error = e.say || (e.status === 503 ? 'The model is not switched on.' : 'The call could not be read. Try again.'); console.log('Kin process failed', e.message, e.why || ''); }
  }


  // Agents that start the work. One web agent per task that can be looked up, three at most, each told to look and report only.
  const H_API = 'https://agp.eu.hcompany.ai/api/v2', H_DONE = ['completed', 'idle', 'failed', 'timed_out', 'interrupted'];
  async function hcall(pathname, body) { const key = env().HAI_API_KEY; if (!key) throw fail(503, 'Agents are not switched on.');
    const res = await deps.fetch(H_API + pathname, { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + key }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000) });
    const j = await res.json().catch(() => ({})); if (!res.ok) { console.log('Agent call refused', pathname.replace(/[a-f0-9-]{20,}/, ':id'), res.status, JSON.stringify(j).slice(0, 300)); throw fail(502, 'The agent service refused the request (' + res.status + ').'); } return j; }
  // Her shopping goes to the demo shop: Kinloop chooses the products, builds the basket, pays within the family's limit and orders, with nobody's approval.
  // The shop is simulated (ported from the team's mock API); the choices and the limit check are real.
  async function runShop(s, t) { const a = t.agent = { state: 'working', shop: true, label: 'Ordering from the demo shop', at: now(), checked: now(), steps: [] }, step = x => { a.steps.push(x); s.log.push({ at: now(), text: 'Shop: ' + x }); };
    try { let pick = SHOP.cleanPick(await askModel(SHOP.pickPrompt(t.what), 250).catch(() => null)); if (!pick.items.length) pick = SHOP.fallbackPick(t.what);
      if (!pick.items.length) throw new Error('Nothing in the shop matched.');
      const b = SHOP.basket(pick.items); if (b.error) throw new Error(b.error); step('Chose ' + b.items.map(i => i.name + (i.quantity > 1 ? ' x' + i.quantity : '') + ' £' + i.line_total.toFixed(2)).join(', '));
      b.substitutions.forEach(x => step('Swapped ' + x.requested.name + ' for ' + x.substitute.name + ' (out of stock)')); step('Basket ' + b.basket_id + ': £' + b.total.toFixed(2));
      const pay = SHOP.pay(b.basket_id, s.shopLimit > 0 ? s.shopLimit : 0); if (pay.error) throw new Error(pay.error);
      if (pay.status !== 'authorised') { step('Payment declined: £' + b.total.toFixed(2) + ' is over the £' + s.shopLimit + ' limit'); t.over = b.total;
        Object.assign(a, { state: 'done', answer: 'Over the £' + s.shopLimit + ' limit (£' + b.total.toFixed(2) + '), so not paid. Needs a yes.', check: { matches: true, headline: 'Over the limit: £' + b.total.toFixed(2), lines: b.items.map(i => i.name) }, took: Math.round((now() - a.at) / 1000) }); }
      else { step('Paid £' + pay.amount.toFixed(2) + ' within the £' + s.shopLimit + ' limit (' + pay.payment_id + ')'); const o = SHOP.order(b.basket_id, pay.payment_id, now()); if (o.error) throw new Error(o.error); const d = SHOP.delivery(o.order_id);
        step('Order ' + o.order_id + ' confirmed. Delivery ' + K.slotWords(d.delivery_slot, now()));
        t.ordered = { id: o.order_id, total: o.total, slot: d.delivery_slot, items: b.items.map(i => i.name) }; t.state = 'confirmed'; t.by = 'Kinloop'; t.auto = true; t.at = now();
        Object.assign(a, { state: 'done', answer: 'Ordered: £' + o.total.toFixed(2) + ', arrives ' + K.slotWords(d.delivery_slot, now()) + '. Order ' + o.order_id + ' (demo shop).', check: { matches: true, headline: 'Ordered: £' + o.total.toFixed(2), lines: b.items.map(i => i.name) }, took: Math.round((now() - a.at) / 1000) }); } }
    catch (e) { Object.assign(a, { state: 'failed', answer: 'The demo shop couldn\'t take the order: ' + String(e.message || e).slice(0, 120) }); step('Stopped: ' + a.answer); }
    maybeUpdate(s); closeLoop(s); }
  function startAgents(s) { s.tasks.filter(t => t.kind === 'shopping').forEach(t => { runShop(s, t); }); if (!env().HAI_API_KEY) return;
    s.tasks.filter(t => t.kind !== 'shopping').forEach(t => { const brief = K.agentBrief(t, s.postcode, { signedIn: s.signedIn }); if (brief) t.agent = { state: 'queued', label: brief.label, text: brief.text, signedIn: !!brief.signedIn, local: !!brief.signedIn }; }); pump(s); }
  // The same web agent, given a browser that keeps the family's own sign-ins (they signed in themselves, once). Used only for her usual shop.
  // The family's vault in H Company, found by its name ("Ocado" in it) unless HAI_VAULT_ID is set. Only its id is read; the logins in it never come here.
  let vaultId = null; const findVault = async () => { const set = env().HAI_VAULT_ID || ''; if (/^[0-9a-f-]{36}$/i.test(set)) return set; if (vaultId !== null) return vaultId;
    try { const j = await hcall('/vaults'); const list = Array.isArray(j) ? j : (j.items || j.data || j.vaults || []); const v = list.find(x => /ocado/i.test(String(x.name || ''))); vaultId = v ? String(v.id) : ''; } catch (e) { console.log('Vault lookup failed: ' + e.message); return ''; }
    if (vaultId) console.log('Using the Ocado vault ' + vaultId); return vaultId; };
  const SHOPPER = (start, vid) => ({ name: 'kinloop-shopper', description: 'Fills the family\'s own Ocado trolley; never checks out.', model: 'holo4-35b-a3b', environments: [Object.assign({ id: 'browser', kind: 'web', start_url: start, use_default_browser_profile: true }, vid ? { vault_id: vid } : {})] });
  // If the signed-in browser is refused, the shop is still looked up the usual way, signed out.
  const startSession = (s, t, brief) => !brief.signedIn ? hcall('/sessions', { agent: 'h/web-surfer-flash', messages: brief.text, max_time_s: 360 })
    : findVault().then(vid => hcall('/sessions', { agent: SHOPPER('https://www.ocado.com', vid), messages: brief.text, max_time_s: 360 })).catch(e => { const b = K.agentBrief(t, s.postcode, {}); if (!b) throw e; console.log('Signed-in shopper refused; using the signed-out agent');
      Object.assign(t.agent, { label: b.label, text: b.text, signedIn: false }); return hcall('/sessions', { agent: 'h/web-surfer-flash', messages: b.text, max_time_s: 360 }); });
  // Three agents at a time; the rest wait their turn.
  function pump(s) { let n = s.tasks.filter(t => t.agent && t.agent.state === 'working').length;
    s.tasks.forEach(t => { if (!t.agent || t.agent.local || t.agent.state !== 'queued' || n >= 3) return; n++; const brief = t.agent; Object.assign(t.agent, { state: 'working', at: now(), checked: now() });
      startSession(s, t, brief).then(j => { t.agent.id = String(j.id || ''); t.agent.url = /^https:\/\/platform\.(eu\.)?hcompany\.ai\//.test(j.agent_view_url || '') ? j.agent_view_url : ''; s.log.push({ at: now(), text: 'Agent started: ' + brief.label.toLowerCase() + ' for ' + t.owner }); if (!t.agent.id) throw new Error('no id'); },
        e => { throw e; }).catch(e => { t.agent.state = 'failed'; t.agent.answer = e.say || 'The agent could not start.'; pump(s); }); }); }
  // Called while someone is watching the check-in. Looks at each working agent at most every four seconds.
  // An agent has finished, in H Company's cloud or in the family's own Chrome: check what it found against what she asked, then tell the family.
  function finished(s, t, a, text, ok) { a.answer = text || 'The agent finished without an answer.'; a.state = text && ok ? 'done' : 'failed'; a.took = Math.round((now() - a.at) / 1000);
    if (a.state === 'done') { askModel(K.checkPrompt(t, a.raw, a.label), 350).then(v => { a.check = K.cleanCheck(v);
      if (t.state !== 'confirmed' && K.preApproved(t, a.check, a.raw, s.shopLimit)) { t.state = 'confirmed'; t.by = t.owner; t.auto = true; t.at = now(); s.log.push({ at: now(), text: 'Usual shop £' + K.priceOf(a.check, a.raw).toFixed(2) + ' pre-approved; ' + t.owner + ' checks out' }); refreshNote(s); closeLoop(s); }
      s.log.push({ at: now(), text: (a.check.matches ? 'Checked: matches what she asked' : 'Checked: ' + a.check.issue) }); maybeUpdate(s); closeLoop(s); }, () => { a.check = { matches: false, issue: 'could not be checked', lines: [] }; maybeUpdate(s); }); }
    s.log.push({ at: now(), text: (a.state === 'done' ? 'Agent finished in ' + a.took + ' seconds: ' : 'Agent stopped: ') + a.label.toLowerCase() });
    if (a.state !== 'done') maybeUpdate(s);
    pump(s); closeLoop(s); }
  // Called while someone is watching the check-in. Looks at each working agent at most every four seconds.
  function checkAgents(s) { (s.tasks || []).forEach(t => { const a = t.agent; if (a && a.local && a.state === 'working' && now() - a.at > 600000) { a.state = 'failed'; a.answer = 'The shopping helper on the laptop did not finish.'; }
    if (!a || a.local || a.state !== 'working' || !a.id || a.busy || now() - a.checked < 4000) return; a.busy = true; a.checked = now();
    hcall('/sessions/' + encodeURIComponent(a.id) + '/status').then(async st => { const status = String((st && (st.status && st.status.status || st.status)) || '');
      if (H_DONE.includes(status)) { const full = await hcall('/sessions/' + encodeURIComponent(a.id)), text = K.cleanAnswer(full.latest_answer); a.raw = K.answerText(full.latest_answer).slice(0, 2000); finished(s, t, a, text, status === 'completed' || status === 'idle'); }
      else if (now() - a.at > 420000) { a.state = 'failed'; a.answer = 'The agent took too long.'; pump(s); } })
      .catch(() => { if (now() - a.at > 420000) { a.state = 'failed'; a.answer = 'The agent could not be reached.'; } }).then(() => { a.busy = false; }); }); }
  // The shopping helper on the family's laptop: its own key, made from the admin password, that can only fetch and return shopping jobs.
  const helperKey = () => { const k = String(env().KINLOOP_ADMIN || ''); return k.length >= 16 ? crypto.createHmac('sha256', k).update('kinloop-helper').digest('hex').slice(0, 40) : ''; };
  const helperOk = b => { const want = helperKey(), got = String(b && b.key || ''); return !!want && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)); };


  // Trials: fixed, pre-written agent runs used to find out which real sites an agent can get through without an account.
  // Only the prompts below can be run, and only a few an hour, so this cannot be used to send an agent anywhere else.
  const STOP = ' Rules: do not sign in or create an account, do not type any personal details, never pay, order, book or submit a form. Accept only essential cookies. If the site demands a login, an address, or a robot check before you can continue, stop there. Finish by reporting, in plain text: how far you got, what blocked you if anything, each item in the basket with its price, the basket total, and the address of the page you ended on.';
  const BASKET = site => 'Go to ' + site + '. Search for and add to the basket: one 2-pint (1.13 litre) bottle of semi-skimmed milk, one Hovis wholemeal medium sliced loaf (800g), and one box of Yorkshire Tea 80 tea bags. Then open the basket page.' + STOP;
  const TRIALS = { ocado: BASKET('https://www.ocado.com'), sainsburys: BASKET('https://www.sainsburys.co.uk/gol-ui/groceries'), tesco: BASKET('https://www.tesco.com/groceries'), morrisons: BASKET('https://groceries.morrisons.com'), waitrose: BASKET('https://www.waitrose.com'), asda: BASKET('https://groceries.asda.com'), iceland: BASKET('https://www.iceland.co.uk'), amazon: BASKET('https://www.amazon.co.uk'), coop: BASKET('https://shop.coop.co.uk'),
    boiler_bg: 'Go to https://www.britishgas.co.uk and find the one-off boiler repair booking. Go through the booking steps for a gas boiler that is making a banging noise and giving lukewarm water, at postcode E2 8DY, as far as you can.' + STOP.replace('each item in the basket with its price, the basket total', 'the price quoted and the earliest appointment offered'),
    boiler_ct: 'Go to https://www.checkatrade.com and search for boiler repair near E2 8DY. Open the best-reviewed result and open its "request a quote" or contact form, without filling it in.' + STOP.replace('each item in the basket with its price, the basket total', 'the trader\'s name, review score and phone number, and which fields the form asks for'),
    journey: 'Go to https://tfl.gov.uk/plan-a-journey and plan a journey from E2 8DY to Moorfields Eye Hospital, City Road, arriving by 10:25 on the coming Thursday.' + STOP.replace('each item in the basket with its price, the basket total', 'the leaving time, each step of the route and the total journey time') };
  const trials = new Map();

  // When every task has been taken, the parent is told what was sorted. Her phone page shows it and reads it out.
  function readShown(p) { if (!p.reading) p.reading = askModel([{ type: 'text', text: K.readPrompt() }, { type: 'image_url', image_url: { url: p.data } }], 400).then(v => { p.read = K.cleanShown(v); return p.read; }, () => { p.read = K.cleanShown(null); return p.read; }); return p.reading; }
  // She hears back when everything has someone on it, or when the family's time limit is up, whichever comes first.
  // If something is still open she is told so, and who has been asked; when it is sorted later, Kinloop rings her again.
  function closeLoop(s, force) { if (s.telling || !s.tasks || !s.tasks.length) return; const all = s.tasks.every(t => t.state === 'confirmed');
    const toldOnly = !s.waitReplies && !all && !!s.sent;
    if (s.told && (!s.partial || !all)) return; if (!s.told && !all && !force && !toldOnly) return;
    if (s.told && (s.callback === 'ringing' || s.callback === 'talking')) return void setTimeout(() => closeLoop(s, force), 10000);
    s.telling = true; const start = now(), ready = () => !s.tasks.some(t => t.agent && (t.agent.state === 'working' || t.agent.state === 'queued' || (t.agent.state === 'done' && !t.agent.check)));
    const go = () => { if (!ready() && now() - start < (toldOnly ? 360000 : 90000)) return setTimeout(go, 3000); maybeUpdate(s, true); const full = s.tasks.every(t => t.state === 'confirmed');
      const told = !s.waitReplies && !full && !!s.sent; s.told = K.report(s.parent, s.tasks, { told, now: now() }); s.facts = K.updateFacts(s.parent, s.tasks, { told, now: now() }); s.partial = !full && !told; s.round = (s.round || 0) + 1; s.callback = ''; s.toldAt = now(); s.telling = false;
      s.log.push({ at: now(), text: full ? s.parent + ' told what has been sorted' : s.parent + ' told what is sorted and what is still open' }); };
    go(); }
  // Live notes: refreshed after she speaks, at most every few seconds, never two at once.
  function refreshNotes(s) { if (s.notesBusy) { s.notesAgain = true; return; } const wait = 3500 - (now() - (s.notesAt || 0)); if (wait > 0) { if (!s.notesTimer) s.notesTimer = setTimeout(() => { s.notesTimer = null; refreshNotes(s); }, wait); return; }
    if (!s.turns.some(t => t.role === 'user')) return; s.notesBusy = true; s.notesAt = now(); const shown = s.photos.filter(p => p.read && p.read.title).map(p => p.read.title + (p.read.details ? ': ' + p.read.details : '')).join('; ');
    askModel(K.notesPrompt(K.toText(s.turns, s.parent), s.parent, shown), 300).then(v => { const n = K.cleanNotes(v); if (n.length) s.notes = n; }, () => {}).then(() => { s.notesBusy = false; if (s.notesAgain) { s.notesAgain = false; refreshNotes(s); } }); }
  const hhmm = t => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });

  const routes = {
    config: async () => ({ agentId: /^[A-Za-z0-9_]{8,64}$/.test(env().ELEVENLABS_AGENT_ID || '') ? env().ELEVENLABS_AGENT_ID : '', telegram: !!(env().TELEGRAM_BOT_TOKEN && env().TELEGRAM_CHAT_ID), bot: !!env().TELEGRAM_BOT_TOKEN, model: !!env().FEATHERLESS_API_KEY, agents: !!env().HAI_API_KEY, groupError: lastTg }),
    session: async (b, ip) => { limit(ip, 'session', 80); sweep(); const id = crypto.randomBytes(9).toString('hex'), family = K.cleanFamily(b.family); if (!family.length) throw fail(400, 'Add at least one family member.');
      sessions.set(id, { id, at: now(), state: 'waiting', parent: String(b.parent || 'Mum').replace(/[^\p{L} '\-]/gu, '').trim().slice(0, 24) || 'Mum', child: String(b.child || '').replace(/[^\p{L} '\-]/gu, '').trim().slice(0, 24) || 'your family', family, history: K.cleanHistory(b.history, now()), sample: b.sample === true, postcode: K.cleanPostcode(b.postcode), quiet: b.quiet === true, shopLimit: Math.max(0, Math.min(200, Math.round(+b.shopLimit) || 0)), usuals: K.cleanUsuals(b.usuals), played: b.played === true, signedIn: b.signedIn === true, updateMins: Math.max(1, Math.min(240, Math.round(+b.updateMins) || 30)), retryMins: Math.max(0.25, Math.min(60, +b.retryMins || 10)), waitReplies: b.waitReplies === true, ring: { n: 1, phase: 'ringing', at: now(), synced: false }, turns: [], photos: [], log: [] }); return { id }; },
    hello: async b => { const s = get(b.s); return { parent: s.parent, child: s.child, state: s.state, last: K.recall(s.history), usuals: s.usuals || 'Not known yet.' }; },
    turn: async b => { const s = get(b.s); if (s.state !== 'waiting' && s.state !== 'live') return { ok: true }; s.state = 'live'; const m = String(b.message || '').trim().slice(0, 600); if (m && s.turns.length < 80) s.turns.push({ role: b.role === 'agent' ? 'agent' : 'user', message: m, at: now() }); if (b.role !== 'agent' && m) refreshNotes(s); return { ok: true }; },
    photo: async b => { const s = get(b.s), d = String(b.image || ''); if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d) || d.length > 700000) throw fail(400, 'That photo could not be used.'); if (s.photos.length >= 5) throw fail(400, 'That is enough photos for one call.');
      s.photos.push({ id: 'p' + (s.photos.length + 1), kind: b.kind === 'wave' ? 'wave' : 'show', data: d }); if (s.state === 'waiting') s.state = 'live'; return { ok: true, id: 'p' + s.photos.length }; },
    finish: async (b, ip) => { limit(ip, 'finish', 60); const s = get(b.s); if (s.state === 'processing') return { ok: true }; if (typeof b.transcript === 'string' && b.transcript.trim()) s.transcript = b.transcript.slice(0, 6000); if (!s.transcript && !s.turns.some(t => t.role === 'user')) throw fail(400, 'Nothing was said on the call yet.'); process(s); return { ok: true }; },
    // Setup: opens a browser for the family to sign in to Ocado themselves, once. The sign-in is kept in that browser's profile; Kinloop never sees the password.
    connect: async (b, ip) => { limit(ip, 'connect', 4); const vid = await findVault(); const j = await hcall('/sessions', { agent: SHOPPER('https://www.ocado.com', vid), messages: vid ? 'Open https://www.ocado.com and go to its sign-in page. Sign in using the saved Ocado login from the vault; never type a password or email yourself. If the page asks for a code or a robot check, stop and reply: Needs a person. When you can see you are signed in, reply only: Signed in.' : 'Open https://www.ocado.com and go to its sign-in page, then stop and wait. A person will sign in themselves. Do not click, type or fill in anything. Reply only: Ready for sign-in.', max_time_s: 900, idle_timeout_s: 900 });
      return { url: /^https:\/\/platform\.(eu\.)?hcompany\.ai\//.test(j.agent_view_url || '') ? j.agent_view_url : '', id: String(j.id || '') }; },
    // The helper asks for the next shopping job, and later hands back what it found.
    localjob: async (b, ip) => { limit(ip, 'localjob', 900); if (!helperOk(b)) throw fail(403, 'Wrong helper key.');
      for (const s of sessions.values()) for (const t of s.tasks || []) if (t.agent && t.agent.local && t.agent.state === 'queued') { Object.assign(t.agent, { state: 'working', at: now() }); s.log.push({ at: now(), text: 'Shopping helper started: ' + t.agent.label.toLowerCase() + ' for ' + t.owner }); return { s: s.id, t: t.id, text: t.agent.text }; }
      return {}; },
    localdone: async (b, ip) => { limit(ip, 'localdone', 120); if (!helperOk(b)) throw fail(403, 'Wrong helper key.'); const s = get(b.s), t = (s.tasks || []).find(x => x.id === b.t); if (!t || !t.agent || !t.agent.local || t.agent.state !== 'working') return { ok: false };
      const raw = String(b.answer || '').slice(0, 4000), ok = b.ok === true; if (!ok) console.log('Shopping helper failed: ' + raw.slice(0, 300)); t.agent.raw = raw.slice(0, 2000); finished(s, t, t.agent, ok ? K.cleanAnswer(raw) : 'The shopping helper on the laptop couldn\'t finish this time. The family can still order it.', ok); return { ok: true }; },
    trial: async (b, ip) => { limit(ip, 'trial', 24); const text = TRIALS[b.id]; if (!text) throw fail(404, 'No such trial.'); const j = await hcall('/sessions', { agent: 'h/web-surfer-flash', messages: text, max_time_s: 420 }); trials.set(String(j.id), { id: b.id, at: now() }); return { run: j.id, url: j.agent_view_url || '' }; },
    trialstate: async b => { const t = trials.get(String(b.run)); if (!t) throw fail(404, 'No such run.'); const st = await hcall('/sessions/' + encodeURIComponent(b.run) + '/status'), status = String((st && (st.status && st.status.status || st.status)) || ''); if (!H_DONE.includes(status)) return { status, secs: Math.round((now() - t.at) / 1000) }; const full = await hcall('/sessions/' + encodeURIComponent(b.run)); return { status, done: true, secs: Math.round((now() - t.at) / 1000), answer: String(full.latest_answer || '').slice(0, 2500), steps: full.status && full.status.steps }; },
    latest: async () => { let best = null; for (const s of sessions.values()) if (s.state !== 'waiting' && (!best || s.at > best.at)) best = s; return best ? { s: best.id } : {}; },
    next: async () => { let best = null, told = null; for (const s of sessions.values()) { if (s.state === 'waiting' && !s.played && !(s.ring && (s.ring.phase === 'gave_up' || s.ring.phase === 'gap')) && now() - s.at < 15 * 60000 && (!best || s.at > best.at)) best = s; if (s.told && now() - s.toldAt < 30 * 60000 && (!told || s.toldAt > told.toldAt)) told = s; } if (best && best.ring && !best.ring.synced && best.ring.phase === 'ringing') { best.ring.synced = true; best.ring.at = now(); } return best ? { s: best.id } : told ? { said: told.told, facts: told.facts || '', key: told.id + ':' + (told.round || 1), partial: !!told.partial } : {}; },
    look: async b => { const s = get(b.s); if (!s.frame || s.state !== 'live' || s.looking || now() - (s.lookAt || 0) < 7000) return { sees: s.sees || '' }; s.looking = true; s.lookAt = now();
      try { const v = K.cleanSees(await askModel([{ type: 'text', text: K.lookPrompt() }, { type: 'image_url', image_url: { url: s.frame } }], 60)); if (v) s.sees = v; } catch (e) {} s.looking = false; return { sees: s.sees || '' }; },
    callback: async b => { const s = get(b.s), p = ['ringing', 'talking', 'done'].includes(b.phase) ? b.phase : ''; if (p && s.told && s.callback !== 'done') { s.callback = p;  s.log.push({ at: now(), text: p === 'ringing' ? 'Calling ' + s.parent + ' back' : p === 'talking' ? s.parent + ' answered the call-back' : s.parent + ' has heard the update' }); } return { ok: true }; },
    shown: async b => { const s = get(b.s), p = s.photos.find(x => x.id === b.p); if (!p) throw fail(404, 'Not found.'); const r = await readShown(p); refreshNotes(s); return { title: r.title, details: r.details, kind: r.kind }; },
    frame: async b => { const s = get(b.s), d = String(b.image || ''); if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d) || d.length > 120000) throw fail(400, 'That picture could not be used.'); if (s.state === 'waiting' || s.state === 'live') { s.frame = d; s.frameN = (s.frameN || 0) + 1; } return { ok: true }; },
    state: async b => { const s = get(b.s); ringClock(s); checkAgents(s); if (s.readAt && !s.told && now() - s.readAt > s.updateMins * 60000) closeLoop(s, true); else if (s.state === 'ready') { maybeUpdate(s); closeLoop(s); } return view(s); },
    // Her phone asks where the ringing stands: the server keeps the clock, so a closed or silent phone still counts as a missed call.
    ring: async b => { const s = get(b.s); ringClock(s); const r = s.ring || {}; return { phase: s.state === 'waiting' ? r.phase || 'ringing' : 'answered', n: r.n || 1, wait: r.phase === 'gap' ? Math.max(0, r.next - now()) : Math.max(0, RING_MS - (now() - (r.at || now()))) }; },
    pickup: async b => { const s = get(b.s); if (s.state === 'waiting' && !(s.ring && s.ring.phase === 'gave_up')) { s.state = 'live'; s.log.push({ at: now(), text: s.parent + ' picked up' + (s.ring && s.ring.n > 1 ? ' on call ' + s.ring.n : '') }); } return { ok: true }; },
    missed: async b => { const s = get(b.s); if (s.state === 'waiting' && s.ring && s.ring.phase === 'ringing') miss(s); return {}; },
    confirm: async b => { const s = get(b.s), t = (s.tasks || []).find(x => x.id === b.task); if (!t) throw fail(404, 'That task was not found.'); t.state = 'confirmed'; t.by = String(b.name || t.owner).slice(0, 24); t.at = now(); s.log.push({ at: now(), text: t.by + ' confirmed: ' + t.what }); refreshNote(s); closeLoop(s); return view(s); },
    send: async (b, ip) => { limit(ip, 'send', 20); const s = get(b.s), chat = env().TELEGRAM_CHAT_ID; if (!s.tasks || s.state !== 'ready') throw fail(400, 'The call has not been read yet.'); if (!chat) throw fail(503, 'The family group is not connected yet.'); if (s.sent) return view(s);
      const wave = s.photos.find(p => p.kind === 'wave');
      if (wave) { const f = new FormData(); f.append('chat_id', chat); f.append('caption', s.parent + ' this morning 👋'); f.append('photo', new Blob([Buffer.from(wave.data.split(',')[1], 'base64')], { type: 'image/jpeg' }), 'hello.jpg'); await telegram('sendPhoto', null, f).catch(e => console.log('wave photo not sent', e.message)); }
      const m = await telegram('sendMessage', { chat_id: chat, text: K.digest(s.parent, s.checkin, s.tasks, now()), reply_markup: keyboard(s) }); s.sent = true; s.msg = m && m.message_id; s.log.push({ at: now(), text: 'Note sent to the family group' }); return view(s); },
    chase: async (b, ip) => { limit(ip, 'send', 20); const s = get(b.s), t = (s.tasks || []).find(x => x.id === b.task); if (!t) throw fail(404, 'That task was not found.'); if (t.state === 'confirmed') return view(s);
      const text = K.chase(s.parent, t); t.owner = t.next; t.state = 'chased'; if (env().TELEGRAM_CHAT_ID && env().TELEGRAM_BOT_TOKEN) { await telegram('sendMessage', { chat_id: env().TELEGRAM_CHAT_ID, text }); if (s.msg) telegram('editMessageReplyMarkup', { chat_id: env().TELEGRAM_CHAT_ID, message_id: s.msg, reply_markup: keyboard(s) }).catch(() => {}); }
      s.log.push({ at: now(), text: 'Passed to ' + t.owner + ': ' + t.what }); return view(s); } };

  // A family member's question, answered from today's call only.
  let botName = ''; const latest = () => [...sessions.values()].filter(x => x.checkin && !x.quiet).sort((a, b) => (b.readAt || 0) - (a.readAt || 0))[0];
  async function answerFamily(msg) { const s = latest(), who = String((msg.from && msg.from.first_name) || 'someone').slice(0, 24);
    const facts = s ? K.familyFacts(s.parent, s.checkin, s.tasks, { now: now(), story: K.story(s.parent, s.checkin, s.tasks, { now: now() }), supply: K.supply(s.checkin, s.readAt || now()), told: s.told, callback: s.callback, at: s.readAt }) : 'There has been no call yet today.';
    const v = await askModel(K.askPrompt(facts, who, msg.text), 250).catch(() => null), reply = String(v && v.reply || '').slice(0, 600) || 'Sorry, I couldn\'t work that out just now.';
    await telegram('sendMessage', { chat_id: msg.chat.id, text: reply, reply_to_message_id: msg.message_id }); }
  // Telegram calls this when someone types in the group or taps a task button.
  async function webhook(req, body) {
    if (req.headers['x-telegram-bot-api-secret-token'] !== tgSecret()) throw fail(403, 'Not allowed.');
    const msg = body.message, cb = body.callback_query;
    // The family can ask Kinloop about today: reply to one of its messages, mention it, or start with "Kinloop".
    if (msg && msg.chat && msg.text && !/^\/start/.test(msg.text) && !(msg.from && msg.from.is_bot) && String(msg.chat.id) === String(env().TELEGRAM_CHAT_ID)) {
      const asked = (msg.reply_to_message && msg.reply_to_message.from && msg.reply_to_message.from.is_bot) || /\bkinloop\b|^\/ask\b/i.test(msg.text) || (botName && msg.text.includes('@' + botName));
      if (asked) { try { limit('tg' + msg.chat.id, 'ask', 40); await answerFamily(msg); } catch (e) { console.log('Family question not answered', e.message); } } return { ok: true }; }
    if (msg && msg.chat && /^\/start/.test(msg.text || '')) await telegram('sendMessage', { chat_id: msg.chat.id, text: 'Kinloop is in this group.\n\nGroup ID: ' + msg.chat.id + '\n\nAdd it in Render as TELEGRAM_CHAT_ID, then save and deploy.' }).catch(() => {});
    if (cb && cb.data) { const parts = String(cb.data).split(':'), act = parts.length === 3 ? parts[0] : 'c', sid = parts[parts.length - 2], tid = parts[parts.length - 1], s = sessions.get(sid), t = s && (s.tasks || []).find(x => x.id === tid), tapper = String((cb.from && cb.from.first_name) || '').slice(0, 24), who = t ? ((s.family.find(p => p.name.toLowerCase() === tapper.toLowerCase()) || {}).name || t.owner) : tapper;
      if (t && act === 'p' && t.state !== 'confirmed') { const text = K.chase(s.parent, t); t.owner = t.next; t.state = 'chased'; s.log.push({ at: now(), text: 'Passed to ' + t.owner + ': ' + t.what }); refreshNote(s); telegram('sendMessage', { chat_id: cb.message.chat.id, text, reply_markup: taskButtons(s, t) }).catch(() => {}); telegram('answerCallbackQuery', { callback_query_id: cb.id, text: 'Passed to ' + t.owner }).catch(() => {}); return { ok: true }; }
      if (t && t.state !== 'confirmed') { t.state = 'confirmed'; t.by = who; t.at = now(); s.log.push({ at: now(), text: who + ' confirmed: ' + t.what }); closeLoop(s); refreshNote(s);
        if (cb.message.message_id !== s.msg) telegram('editMessageReplyMarkup', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [[{ text: '✅ ' + who + ': ' + K.actionWords(t.kind), callback_data: 'x' }]] } }).catch(() => {});
      }
      telegram('answerCallbackQuery', { callback_query_id: cb.id, text: t ? 'Yours. Thank you.' : 'That check-in has expired.' }).catch(() => {}); }
    return { ok: true };
  }
  // Tells Telegram where to send group activity. Runs once at start-up when the bot token and public address are known.
  async function connectTelegram() { const base = env().RENDER_EXTERNAL_URL; if (!env().TELEGRAM_BOT_TOKEN || !base) return false;
    try { telegram('getMe', {}).then(r => { botName = String(r && r.username || ''); }).catch(() => {}); await telegram('setWebhook', { url: base.replace(/\/$/, '') + '/api/kin/telegram', secret_token: tgSecret(), allowed_updates: ['message', 'callback_query'] }); console.log('Telegram connected'); return true; } catch (e) { console.log('Telegram not connected', e.message); return false; } }

  const page = (res, file, type) => { res.writeHead(200, { 'Content-Type': type || 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(fs.readFileSync(path.join(__dirname, file))); };
  // Returns true when the request was one of Kinloop's.
  async function handle(req, res, url, readBody, send) {
    if (req.method === 'GET') {
      if (url === '/kin') return page(res, 'kin.html'), true;
      if (url === '/kin/call' || url === '/kin/mum') return page(res, 'kin-call.html'), true;
      if (url === '/kin/family') return page(res, 'kin-family.html'), true;
      if (url === '/kin/sample.jpg') return page(res, 'kin-sample.jpg', 'image/jpeg'), true;
      if (url === '/api/kin/frame') { const s = sessions.get(new URLSearchParams(req.url.split('?')[1] || '').get('s') || ''); if (!s || !s.frame) return send(res, 404, { error: 'Not found' }), true; res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }); res.end(Buffer.from(s.frame.split(',')[1], 'base64')); return true; }
      if (url === '/kin.js') return page(res, 'kin.js', 'text/javascript; charset=utf-8'), true;
      const q = new URLSearchParams(req.url.split('?')[1] || '');
      if (url === '/api/kin/photo') { const s = sessions.get(q.get('s') || ''), p = s && s.photos.find(x => x.id === q.get('p')); if (!p) return send(res, 404, { error: 'Not found' }), true; res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=600' }); res.end(Buffer.from(p.data.split(',')[1], 'base64')); return true; }
      if (url === '/api/kin/ics') { const s = sessions.get(q.get('s') || ''), t = s && (s.tasks || []).find(x => x.id === q.get('t')); if (!t) return send(res, 404, { error: 'Not found' }), true; res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="kinloop-task.ics"' }); res.end(K.ics(t, s.parent)); return true; }
      return false;
    }
    if (req.method !== 'POST' || !url.startsWith('/api/kin/')) return false;
    const name = url.slice('/api/kin/'.length), ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    try { const body = await readBody(req, 900 * 1024);
      if (name === 'telegram') return send(res, 200, await webhook(req, body)), true;
      if (!routes[name]) return send(res, 404, { error: 'Not found' }), true;
      send(res, 200, await routes[name](body, ip)); }
    catch (e) { send(res, e.status || 500, { error: e.say || (e.status === 413 ? 'That photo is too large.' : 'Something went wrong.') }); }
    return true;
  }
  return { handle, connectTelegram, sessions };
};
