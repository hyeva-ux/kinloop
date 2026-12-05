// Kinloop server: serves the three screens and holds the keys.
//   GET  /             the family's screen (the stage)
//   GET  /kin/mum      the parent's phone: rings, answers, video call
//   GET  /kin/family   a family member's phone: their jobs and an Approve button
//   GET  /health       health check
//   POST /api/kin/*    the check-in itself (see kin-server.js)
// Keys are read from the environment and never sent to a browser.
'use strict';
const http = require('http');
const K = require('./kin.js');
const PORT = process.env.PORT || 3000;
const MODEL_URL = process.env.MODEL_BASE_URL || 'https://api.featherless.ai/v1';
const MODEL = process.env.MODEL_NAME || 'google/gemma-4-31B-it';
const deps = { fetch: (...a) => fetch(...a), now: () => Date.now(), env: process.env };

function readBody(req, limit) {
  return new Promise((resolve, reject) => { let size = 0; const parts = [];
    req.on('data', d => { size += d.length; if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', reject); });
}
// One call to the language model. Returns the first JSON object in its reply; the caller cuts it to shape.
async function askModel(content, maxTokens) {
  const key = deps.env.FEATHERLESS_API_KEY;
  if (!key) throw Object.assign(new Error('no model key'), { status: 503 });
  const res = await deps.fetch(MODEL_URL + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(170000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content }], max_tokens: maxTokens, temperature: 0.2 }) });
  if (!res.ok) { let why = ''; try { why = (await res.text()).slice(0, 300); } catch (e) {} console.log('Model call failed', res.status, why); throw Object.assign(new Error('model error'), { status: 502, upstream: res.status, why }); }
  const data = await res.json();
  return K.parseJson(data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content);
}
const send = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const kin = require('./kin-server.js')(deps, (content, maxTokens) => askModel(content, maxTokens));
const admin = require('./admin.js')(deps);

const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  try {
    if (req.method === 'GET' && url === '/') { res.writeHead(302, { Location: '/kin' }); return res.end(); }
    if (req.method === 'GET' && url === '/health') return send(res, 200, { ok: true });
    if (url.startsWith('/api/admin/')) { if (await admin.handle(req, res, url, readBody, send)) return; }
    if (url === '/kin' || url === '/kin.js' || url.startsWith('/kin/') || url.startsWith('/api/kin/')) { if (await kin.handle(req, res, url, readBody, send)) return; }
    send(res, 404, { error: 'Not found' });
  } catch (e) { console.log('Request failed', url, e.message); if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' }); }
});
if (require.main === module) server.listen(PORT, () => { console.log('Kinloop listening on ' + PORT); kin.connectTelegram(); });
module.exports = { server, deps, kin };
