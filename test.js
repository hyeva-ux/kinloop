// Kinloop tests. Run: node test.js
const assert = require('assert');
const K = require('./kin.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
t('kinloop: red flags come from fixed words, not a model', () => { assert.strictEqual(K.redFlag('I had a fall in the night'), 'a fall'); assert.strictEqual(K.redFlag('I fell asleep early'), null); assert.strictEqual(K.redFlag('a bit of chest pain this morning'), 'chest pain'); assert.strictEqual(K.redFlag('the boiler is banging'), null); });
t('kinloop: a model reply is cut down to a safe shape', () => { const c = K.cleanCheckin({ ate: 'maybe', meds: 'running_out', mood: 9, needs: [{ what: 'x'.repeat(300), kind: 'surgery', urgency: 'now' }, { what: '' }], summary: 'ok', diagnosis: 'flu' }, '');
  assert.strictEqual(c.ate, 'unknown'); assert.strictEqual(c.mood, null); assert.strictEqual(c.needs.length, 1); assert.strictEqual(c.needs[0].kind, 'other'); assert.ok(c.needs[0].what.length <= 150); assert.ok(!('diagnosis' in c)); });
t('kinloop: jobs are shared out, not piled on the nearest child', () => { const now = new Date('2026-12-05T09:02:00').getTime(), fam = [{ name: 'Emma', minutes: 45, load: 1 }, { name: 'Sophie', minutes: 10, load: 1 }, { name: 'James', minutes: 200, load: 0 }];
  const c = K.cleanCheckin({ ate: 'yes', meds: 'running_out', needs: [{ what: 'Boiler banging', kind: 'home', urgency: 'this_week' }, { what: 'Milk and bread', kind: 'shopping', urgency: 'today' }] }, '');
  const shown = [K.cleanShown({ kind: 'letter', date: '2026-12-10', time: '10:40', need: { what: 'Lift to the eye clinic', kind: 'transport', urgency: 'this_week' } })], tasks = K.assign(K.merge(c, shown), fam, now);
  assert.strictEqual(tasks.length, 4); assert.strictEqual(tasks.find(x => x.kind === 'home').owner, 'James'); assert.strictEqual(tasks.find(x => x.kind === 'pharmacy').owner, 'Sophie'); assert.ok(new Set(tasks.map(x => x.owner)).size >= 2);
  assert.strictEqual(new Date(tasks.find(x => x.kind === 'transport').due).getHours(), 10); const d = K.digest('Margaret', c, tasks, now); assert.ok(/^📞 09:02 call with Margaret: she picked up\.\nFollow-ups:\n1\. .*\n2\. .*\n3\. Milk and bread\.\n4\. .*\nKinloop is organising /i.test(d), d); assert.ok(/BEGIN:VEVENT[\s\S]*SUMMARY:For Mum/.test(K.ics(tasks[0], 'Mum'))); });
const later = [];
t('kinloop: patterns count mornings, mark today\'s task instead of doubling it, and carry over what nobody confirmed', () => { const now = new Date('2026-12-05T10:00').getTime(), h = K.cleanHistory(K.seedWeek(now).map((r, i) => Object.assign(r, { ate: i > 3 ? 'no' : 'yes', sleep: i > 2 ? 'poor' : 'good', mood: i === 5 ? 2 : 3 }, i === 5 ? { open: [{ what: 'Get someone to look at the boiler: it is banging', kind: 'home' }] } : {})), now);
  const c = K.cleanCheckin({ ate: 'no', sleep: 'poor', mood: 2, needs: [{ what: 'Bring milk', kind: 'shopping' }] }, ''), p = K.patterns(h, c, now), tasks = K.assign(K.withPatterns(c, p), [{ name: 'A', minutes: 10, load: 0 }, { name: 'B', minutes: 60, load: 0 }], now);
  assert.deepStrictEqual(p.map(x => x.key), ['food', 'mood', 'sleep', 'open']); assert.strictEqual(p[0].text, 'Third morning this week without breakfast');
  assert.strictEqual(tasks.filter(x => x.kind === 'shopping').length, 1); assert.strictEqual(tasks.find(x => x.kind === 'shopping').note, p[0].text); assert.ok(tasks.some(x => x.kind === 'home' && /Carried over/.test(x.note))); assert.ok(!tasks.some(x => x.kind === 'company'));
  assert.deepStrictEqual(K.patterns([], c, now), []); assert.strictEqual(K.cleanHistory([{ d: K.dayKey(now), ate: 'no' }, { d: 'x' }, { d: '2020-01-01' }], now).length, 0); assert.strictEqual(K.record(c, tasks, now).open.length, tasks.length); });
t('kinloop: an agent is only ever briefed to look things up, and only with a real postcode', () => { const task = { what: 'Fix the boiler "now" `rm`', kind: 'home' };
  assert.strictEqual(K.agentBrief(task, 'nowhere'), null); assert.strictEqual(K.agentBrief({ what: 'Ring her', kind: 'company' }, 'E2 8DY'), null); assert.strictEqual(K.cleanPostcode('e28dy'), 'E2 8DY');
  const b = K.agentBrief(task, 'e2 8dy'); assert.ok(/Never sign in, create an account, type any personal details, pay, order, book, or submit/.test(b.text) && /E2 8DY/.test(b.text) && !/`/.test(b.text)); assert.strictEqual(K.cleanAnswer('**A**\n\n\nb\nc\nd\ne\nf\ng'), 'A\nb\nc\nd\ne\nf'); assert.strictEqual(K.cleanSees({ sees: 'an elderly woman eating' }), ''); assert.strictEqual(K.cleanSees({ sees: 'eating crisps' }), 'eating crisps'); assert.ok(/tulip/.test(K.recall(K.cleanHistory(K.seedWeek(Date.now()), Date.now())))); });
t('kinloop: talk about someone else is not an emergency, talk about yourself is', () => {
  assert.strictEqual(K.redFlag('Did you hear, Doreen next door had a fall last week'), null); assert.strictEqual(K.redFlag('I was watching that hospital programme, a man came in with chest pain'), null);
  assert.strictEqual(K.redFlag('I tripped on the rug and fell down but I\'m all right'), 'a fall'); assert.strictEqual(K.redFlag('My arm has gone numb and my speech feels slurred'), 'possible stroke signs'); assert.strictEqual(K.redFlag('My sister says I had a fall'), 'a fall'); });
t('kinloop: the call is measured in counts and compared with her own usual', () => { const at = i => 1e6 + i * 3000, turns = [['agent', 'Morning'], ['user', 'Hello love, not bad at all thank you'], ['agent', 'Breakfast?'], ['user', 'Porridge and tea'], ['agent', 'Tablets?'], ['user', 'Yes']].map(([role, message], i) => ({ role, message, at: at(i) }));
  const m = K.measure(turns); assert.deepStrictEqual([m.words, m.reply], [12, 4]); assert.strictEqual(K.measure(turns.slice(0, 2)), null);
  const u = { words: 100, reply: 10 }, notes = K.compareVoice(m, u); assert.ok(notes.some(n => n.text === 'Talked much less than usual' && n.flag)); assert.deepStrictEqual(K.compareVoice({ words: 95, reply: 11 }, u).map(n => n.text), ['Talked much as usual']); assert.deepStrictEqual(K.compareVoice(m, null), []); });
t('kinloop: an agent result is checked against what was asked and cut to a fixed shape', () => { assert.ok(/Hovis wholemeal/.test(K.checkPrompt({ what: 'Buy a Hovis wholemeal loaf' }, 'Basket: Hovis white')));
  const c = K.cleanCheck({ headline: 'Basket ready', lines: ['a', 'b', 'c', 'd', 'e'], matches: false, issue: 'asked for wholemeal, got white', next: 'Pay' }); assert.deepStrictEqual([c.lines.length, c.matches, c.issue], [4, false, 'asked for wholemeal, got white']);
  assert.strictEqual(K.cleanCheck({ matches: true, issue: 'ignored' }).issue, ''); assert.strictEqual(K.cleanCheck(null).matches, true); });

t('kinloop: the button says what the person agrees to, and only her usual shop under the limit is pre-approved', () => { assert.strictEqual(K.actionWords('transport'), 'I\'ll take her'); assert.strictEqual(K.actionWords('nonsense'), 'I\'ve got it');
  const ok = { matches: true, headline: 'Basket ready, 3 items, £5.80' }; assert.strictEqual(K.priceOf(ok, ''), 5.8); assert.strictEqual(K.priceOf({}, 'Basket total: £12.40'), 12.4);
  assert.ok(K.preApproved({ kind: 'shopping' }, ok, '', 25)); assert.ok(!K.preApproved({ kind: 'shopping' }, ok, '', 0)); assert.ok(!K.preApproved({ kind: 'shopping' }, Object.assign({}, ok, { matches: false }), '', 25));
  assert.ok(!K.preApproved({ kind: 'pharmacy' }, ok, '', 25)); assert.ok(!K.preApproved({ kind: 'shopping' }, { matches: true, headline: 'Basket ready, £31.20' }, '', 25)); assert.ok(!K.preApproved({ kind: 'shopping' }, { matches: true, headline: 'Basket ready' }, '', 25)); });

t('kinloop: she is told what is done and what is still open, and the family hears when she does not pick up', () => {
  const tasks = [{ what: 'Order milk', owner: 'James', by: 'James', state: 'confirmed', kind: 'shopping' }, { what: 'Arrange for someone to fix Margaret\'s boiler', owner: 'Emma', state: 'assigned', kind: 'home' }];
  const r = K.report('Margaret', tasks); assert.ok(/where things are/.test(r) && /Not sorted yet: arrange for someone to fix your boiler/.test(r) && /Emma has been asked/.test(r) && !/in hand/.test(r));
  assert.ok(/Not sorted yet/.test(K.updateFacts('Margaret', tasks))); tasks[1].state = 'confirmed'; assert.ok(/in hand/.test(K.report('Margaret', tasks)));
  assert.strictEqual(K.missedNote('Margaret', ['10:00', '10:10', '10:20']), '📵 Margaret didn\'t pick up any of Kinloop\'s 3 calls (10:00, 10:10 and 10:20). Can someone check on her now?');
  const told = K.report('Margaret', [{ what: 'Order milk', owner: 'James', by: 'James', state: 'confirmed' }, { what: 'Collect a repeat of Propranolol', short: 'a Propranolol refill', owner: 'Emma', state: 'assigned' }], { told: true }); assert.ok(/Kinloop with an update/.test(told) && /Emma has been told about a Propranolol refill/.test(told) && !/Not sorted/.test(told), told);
  const sat = new Date('2026-12-05T09:00:00Z').getTime(); assert.strictEqual(K.supply({ left: 3, perDay: 1, meds: 'taken' }, sat), 'She has 3 left, one a day: enough for 3 days (until Tuesday).'); assert.strictEqual(K.supply({ left: 3, perDay: 1, meds: 'missed' }, sat), 'She has 3 left, one a day: enough for 3 days (until Monday).');
  assert.strictEqual(K.supply({ left: 3, perDay: null }, sat), ''); assert.strictEqual(K.supply({ left: 1, perDay: 2, meds: 'taken' }, sat), 'She has 1 left, two a day: she needs more by tomorrow.'); assert.strictEqual(K.cleanCheckin({ meds_left: '3', per_day: 1.5 }, '').perDay, null);
  const p = K.pharmacyNote('Margaret', 'Emma', {}, { item: 'Propranolol 40mg', place: 'Boots, 210 Roman Road', hours: '9:00-18:00' }, K.supply({ left: 3, perDay: 1, meds: 'taken' }, sat)); assert.ok(/enough for 3 days \(until Tuesday\)/.test(p)); assert.ok(/Emma, Margaret's running low on Propranolol 40mg/.test(p) && /Her pharmacy: Boots, 210 Roman Road, open 9:00-18:00/.test(p)); });

t('kinloop: signed in, the shop agent fills her own trolley and is told never to check out; signed out, nothing changes', () => {
  const t = { what: 'Buy milk', kind: 'shopping' }, a = K.agentBrief(t, 'E2 8DY', { signedIn: true }), b = K.agentBrief(t, 'E2 8DY', {});
  assert.ok(a.signedIn && /trolley/.test(a.text) && /Never press Checkout, Place order, Pay, Book or Reserve/.test(a.text) && !/do not sign in/i.test(a.text));
  assert.ok(!b.signedIn && /Never sign in/.test(b.text)); assert.ok(!K.agentBrief({ what: 'x', kind: 'pharmacy' }, 'E2 8DY', { signedIn: true }).signedIn); });

// The server end to end, with the model and Telegram replaced by stand-ins.
const { server, deps } = require('./server.js');
const out = [], check = (name, ok) => out.push((ok ? 'ok   ' : 'FAIL ') + 'server: ' + name);
server.listen(0, async () => { const base = 'http://localhost:' + server.address().port;
  try {
    check('the home page leads to Kinloop', (await fetch(base + '/', { redirect: 'manual' })).status === 302 && (await fetch(base + '/kin')).status === 200 && (await fetch(base + '/kin/mum')).status === 200 && (await fetch(base + '/kin/family')).status === 200);
{ const sent = []; deps.env = { FEATHERLESS_API_KEY: 'test', TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '-100' };
  deps.fetch = async (u, o) => { if (String(u).includes('api.telegram.org')) { sent.push(String(u).split('/').pop()); return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) }; }
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ ate: 'yes', meds: 'running_out', sleep: 'good', mood: 3, needs: [{ what: 'Boiler is banging', kind: 'home', urgency: 'this_week', quote: 'banging noise' }], summary: 'Fine, but cold.' }) } }] }) }; };
  const kp = (n, b) => fetch(base + '/api/kin/' + n, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const sid = (await (await kp('session', { parent: 'Mum', child: 'Emma', family: [{ name: 'Emma', minutes: 45, load: 1 }, { name: 'James', minutes: 200, load: 0 }] })).json()).id;
  await kp('turn', { s: sid, role: 'agent', message: 'How did you sleep?' }); await kp('turn', { s: sid, role: 'user', message: 'Fine. The boiler is banging and I am nearly out of tablets.' }); await kp('finish', { s: sid });
  let st; for (let i = 0; i < 20; i++) { st = await (await kp('state', { s: sid })).json(); if (st.state === 'ready') break; await new Promise(r => setTimeout(r, 30)); }
  check('kinloop: a call becomes tasks with owners', st.state === 'ready' && st.tasks.length === 2 && st.tasks.every(x => x.owner) && st.checkin.meds === 'running_out');
  const afterSend = await (await kp('send', { s: sid })).json(), afterChase = await (await kp('chase', { s: sid, task: st.tasks[0].id })).json(), afterOk = await (await kp('confirm', { s: sid, task: st.tasks[1].id, name: 'Emma' })).json();
  check('kinloop: the family is told, an unclaimed task is passed on, a claimed one is recorded', afterSend.sent && sent.filter(x => x === 'sendMessage').length === 3 && afterChase.tasks[0].state === 'chased' && afterChase.tasks[0].owner !== st.tasks[0].owner && afterOk.tasks[1].state === 'confirmed');
  check('kinloop: an unknown check-in and a foreign webhook are refused', (await kp('state', { s: 'nope' })).status === 404 && (await kp('telegram', { message: { text: '/start', chat: { id: 1 } } })).status === 403 && (await fetch(base + '/api/kin/ics?s=' + sid + '&t=' + st.tasks[0].id)).status === 200);
  deps.env = { FEATHERLESS_API_KEY: 'test' }; }
    { deps.env = { FEATHERLESS_API_KEY: 'test' }; deps.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ ate: 'yes', needs: [{ what: 'Buy milk', kind: 'shopping' }], summary: 's', message: 'Margaret, it\'s Kinloop. All sorted. James will bring your milk.' }) } }] }) });
      const kp = (n, b) => fetch(base + '/api/kin/' + n, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
      const { id } = await kp('session', { parent: 'Margaret', child: 'Emma', played: true, family: [{ name: 'James', minutes: 15, load: 0 }] }); await kp('finish', { s: id, transcript: 'Margaret: I need milk' });
      let st; for (let i = 0; i < 20; i++) { st = await kp('state', { s: id }); if (st.state === 'ready') break; await new Promise(r => setTimeout(r, 30)); }
      await kp('confirm', { s: id, task: st.tasks[0].id, name: 'James' }); let told = ''; for (let i = 0; i < 20 && !told; i++) { told = (await kp('state', { s: id })).told; await new Promise(r => setTimeout(r, 30)); }
      check('when every task is taken, Margaret is told', /in hand/.test(told));
      check('a sample call never rings her phone', !(await kp('next', {})).s); }
    { const sent = []; deps.env = { FEATHERLESS_API_KEY: 'test', TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '-100' };
      deps.fetch = async (u, o) => { if (String(u).includes('api.telegram.org')) { sent.push(JSON.parse(o.body).text || ''); return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }) }; }
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ ate: 'yes', needs: [{ what: 'Buy milk', kind: 'shopping' }, { what: 'Arrange for someone to fix the boiler', kind: 'home' }], summary: 's' }) } }] }) }; };
      const kp = (n, b) => fetch(base + '/api/kin/' + n, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
      const fam = [{ name: 'James', minutes: 15, load: 0 }, { name: 'Emma', minutes: 45, load: 0 }];
      const clk0 = deps.now, T0 = Date.now(), at = sec => { deps.now = () => T0 + sec * 1000; };
      at(0); const a = await kp('session', { parent: 'Margaret', child: 'Emma', family: fam, retryMins: 1 }); const seen = [];
      for (const sec of [5, 21, 50, 82, 95, 103, 165, 186, 400]) { at(sec); const r = await kp('ring', { s: a.id }); seen.push(r.phase + r.n); }
      deps.now = clk0;
      check('no answer: each ring lasts 20s, three rings a minute apart, then the family is told once', seen.join(' ') === 'ringing1 gap1 gap1 ringing2 ringing2 gap2 ringing3 gave_up3 gave_up3' && sent.filter(x => /didn't pick up any of Kinloop's 3 calls/.test(x)).length === 1);
      { const p = await kp('session', { parent: 'Margaret', child: 'Emma', family: fam, retryMins: 1 }); await kp('pickup', { s: p.id }); deps.now = () => Date.now() + 60000; const r = await kp('ring', { s: p.id }); deps.now = clk0;
        check('once she picks up, no ring is counted as missed', r.phase === 'answered'); }
      await kp('turn', { s: a.id, role: 'user', message: 'hello' }); const realNow = deps.now; const b = await kp('session', { parent: 'Margaret', child: 'Emma', family: fam, updateMins: 5, quiet: true, waitReplies: true }); await kp('finish', { s: b.id, transcript: 'Margaret: I need milk and the boiler is banging' });
      let st; for (let i = 0; i < 20; i++) { st = await kp('state', { s: b.id }); if (st.state === 'ready') break; await new Promise(r => setTimeout(r, 30)); }
      await kp('confirm', { s: b.id, task: st.tasks[0].id, name: st.tasks[0].owner }); const early = await kp('state', { s: b.id });
      const t0 = Date.now(); deps.now = () => t0 + 6 * 60000; let late; for (let i = 0; i < 20; i++) { late = await kp('state', { s: b.id }); if (late.told) break; await new Promise(r => setTimeout(r, 30)); }
      const nx = await kp('next', {}); await kp('confirm', { s: b.id, task: st.tasks[1].id, name: st.tasks[1].owner }); let fin; for (let i = 0; i < 20; i++) { fin = await kp('state', { s: b.id }); if (fin.told && !fin.partial) break; await new Promise(r => setTimeout(r, 30)); }
      const nx2 = await kp('next', {}); deps.now = realNow;
      check('the update comes when time is up, says what is still open, and a second one follows once it is sorted', !early.told && late.partial && /Not sorted yet/.test(late.told) && nx.partial && /:1$/.test(nx.key) && !fin.partial && /in hand/.test(fin.told) && /:2$/.test(nx2.key));
      { const sent2 = []; deps.env = { FEATHERLESS_API_KEY: 'test', TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '-100' };
        deps.fetch = async (u, o) => { if (String(u).includes('api.telegram.org')) { sent2.push(JSON.parse(o.body).text || ''); return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }) }; }
          return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ ate: 'yes', meds: 'running_out', needs: [{ what: 'Collect a repeat prescription for Propranolol (2 left)', short: 'a Propranolol refill (2 left)', kind: 'pharmacy' }], summary: 's' }) } }] }) }; };
        const c = await kp('session', { parent: 'Margaret', child: 'Emma', family: fam }); await kp('finish', { s: c.id, transcript: 'Margaret: two tablets left' });
        let ct = ''; for (let i = 0; i < 30 && !ct; i++) { ct = (await kp('state', { s: c.id })).told; await new Promise(r => setTimeout(r, 30)); }
        check('without waiting for replies, she hears back once the family has been told, and the note is short', /has been told about a Propranolol refill/.test(ct) && sent2.some(x => /^📞 .* call with Margaret: she picked up\.\nFollow-ups:\n1\. Collect a repeat prescription for Propranolol \(2 left\)\./.test(x)) && sent2.some(x => /I'll call Margaret now to update her/.test(x)) && sent2.length === 2); }
      deps.env = { FEATHERLESS_API_KEY: 'test' }; }
    { const sent = [], crypto = require('crypto'); deps.env = { FEATHERLESS_API_KEY: 'test', TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '-100' };
      deps.fetch = async (u, o) => { if (String(u).includes('api.telegram.org')) { sent.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }) }; }
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Her milk arrives tomorrow between 9 and 11am.' }) } }] }) }; };
      const hook = b => fetch(base + '/api/kin/telegram', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': crypto.createHash('sha256').update('kinloop:tok').digest('hex').slice(0, 32) }, body: JSON.stringify(b) });
      await hook({ message: { message_id: 5, text: 'Kinloop, when does the milk arrive?', chat: { id: -100 }, from: { first_name: 'James' } } }); await hook({ message: { message_id: 6, text: 'nice weather', chat: { id: -100 }, from: { first_name: 'James' } } }); await new Promise(r => setTimeout(r, 60));
      check('the family can ask Kinloop in the group, and it only answers when spoken to', sent.length === 1 && sent[0].reply_to_message_id === 5 && /9 and 11am/.test(sent[0].text));
      deps.env = { FEATHERLESS_API_KEY: 'test' }; }
    { const sent = []; deps.env = { FEATHERLESS_API_KEY: 'test', TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '-100' };
      deps.fetch = async (u, o) => { if (String(u).includes('api.telegram.org')) { sent.push(JSON.parse(o.body).text || ''); return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }) }; }
        const body = JSON.parse(o.body), ask = JSON.stringify(body.messages || '');
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(/catalogue/.test(ask) ? { items: [{ product_id: 'P003', quantity: 1 }], reason: 'two pints of semi-skimmed' } : { ate: 'yes', mood: 4, needs: [{ what: 'Buy semi-skimmed milk, 2 pints', short: 'semi-skimmed milk', kind: 'shopping' }], summary: 's' }) } }] }) }; };
      const kp = (n, b) => fetch(base + '/api/kin/' + n, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
      const run = async limit => { const a = await kp('session', { parent: 'Margaret', child: 'Emma', family: [{ name: 'James', minutes: 15, load: 0 }], shopLimit: limit }); await kp('finish', { s: a.id, transcript: 'Margaret: I am out of milk, I need two pints' });
        let st; for (let i = 0; i < 40; i++) { st = await kp('state', { s: a.id }); if (st.state === 'ready' && st.tasks[0] && st.tasks[0].agent && st.tasks[0].agent.state !== 'working') break; await new Promise(r => setTimeout(r, 30)); } await new Promise(r => setTimeout(r, 60)); return kp('state', { s: a.id }); };
      const ok = await run(25), over = await run(0);
      check('the demo shop: Kinloop picks, pays within the limit and orders, and the family hears it; over the limit it asks instead', ok.tasks[0].state === 'confirmed' && /Ordered: £0\.95/.test(ok.tasks[0].agent.answer) && sent.some(x => /🛒 Ordered: Semi Skimmed Milk 1\.136L \(2 pints\), £0\.95, paid within the £25 pre-approved budget\. Arrives tomorrow between 9 and 11am/.test(x)) && /ordered and arrives tomorrow/.test(ok.told) && over.tasks[0].state !== 'confirmed' && sent.some(x => /over the £0 limit/.test(x)));
      deps.env = { FEATHERLESS_API_KEY: 'test' }; }
  } catch (e) { out.push('FAIL server: ' + e.message); }
  server.close(); out.forEach(l => console.log(l)); const failed = out.filter(l => l.startsWith('FAIL')).length;
  console.log(n + ' tests passed, ' + (out.length - failed) + ' of ' + out.length + ' server checks passed'); if (failed) process.exit(1); });
