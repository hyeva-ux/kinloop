// Tools for making the demo video, switched on only when KINLOOP_ADMIN is set, and only for requests that carry that password.
// Each route does one fixed job; none of them passes an arbitrary request on to another service.
'use strict';
const crypto = require('crypto');
module.exports = function (deps) {
  const env = () => deps.env;
  const ok = b => { const want = String(env().KINLOOP_ADMIN || ''), got = String(b && b.token || ''); return want.length >= 16 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)); };
  const fail = (status, say) => Object.assign(new Error(say), { status, say });
  const id = x => String(x || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 80);
  async function eleven(path, opts) { const key = env().ELEVENLABS_API_KEY; if (!key) throw fail(503, 'ELEVENLABS_API_KEY is not set.');
    const res = await deps.fetch('https://api.elevenlabs.io' + path, Object.assign({ signal: AbortSignal.timeout(90000) }, opts, { headers: Object.assign({ 'xi-api-key': key }, opts && opts.headers) }));
    if (!res.ok) { const t = (await res.text().catch(() => '')).slice(0, 300); throw fail(502, 'ElevenLabs ' + res.status + ': ' + t); } return res; }
  async function h(path) { const key = env().HAI_API_KEY; if (!key) throw fail(503, 'HAI_API_KEY is not set.');
    const res = await deps.fetch('https://agp.eu.hcompany.ai/api/v2' + path, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw fail(502, 'H Company ' + res.status + ': ' + (await res.text().catch(() => '')).slice(0, 300)); return res; }
  const audio = async res => ({ mp3: Buffer.from(await res.arrayBuffer()).toString('base64') });
  const routes = {
    // The voice the Kinloop agent speaks with.
    // The last few voice calls and one call's transcript with timings, to find where a call lagged or cut out.
    econvs: async b => { const j = await (await eleven('/v1/convai/conversations?page_size=' + Math.min(20, +b.size || 6) + '&agent_id=' + id(env().ELEVENLABS_AGENT_ID))).json();
      return { items: (j.conversations || []).map(c => ({ id: c.conversation_id, start: c.start_time_unix_secs, secs: c.call_duration_secs, status: c.status, msgs: c.message_count })) }; },
    econv: async b => { const j = await (await eleven('/v1/convai/conversations/' + id(b.id))).json();
      return { status: j.status, metadata: j.metadata || null, analysis: j.analysis ? { summary: j.analysis.transcript_summary } : null, transcript: (j.transcript || []).map(t => ({ role: t.role, at: t.time_in_call_secs, text: t.message, interrupted: t.interrupted || false, metrics: t.conversation_turn_metrics || null })) }; },
    // Stop her voice cutting the agent off: remove the 'interruption' client event (b.on=true puts it back).
    nointerrupt: async b => { const path = '/v1/convai/agents/' + id(env().ELEVENLABS_AGENT_ID); const a = await (await eleven(path)).json();
      const ev = (((a.conversation_config || {}).conversation || {}).client_events || []).filter(e => e !== 'interruption'); if (b.on) ev.push('interruption');
      await eleven(path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversation_config: { conversation: { client_events: ev } } }) });
      const after = await (await eleven(path)).json(); return { client_events: ((after.conversation_config || {}).conversation || {}).client_events || [] }; },
    agentvoice: async () => { const a = await (await eleven('/v1/convai/agents/' + id(env().ELEVENLABS_AGENT_ID))).json(); const tts = (a.conversation_config || {}).tts || {}; return { voice_id: tts.voice_id || '', model_id: tts.model_id || '' }; },
    // Voices to choose a narrator and Margaret from: the account's own, and the shared library filtered by words.
    voices: async b => { const mine = await (await eleven('/v1/voices')).json(); const q = new URLSearchParams({ page_size: '30', search: String(b.search || '').slice(0, 60) }); if (b.gender) q.set('gender', String(b.gender).slice(0, 10)); if (b.age) q.set('age', String(b.age).slice(0, 12)); if (b.accent) q.set('accent', String(b.accent).slice(0, 20));
      const shared = await (await eleven('/v1/shared-voices?' + q)).json().catch(() => ({ voices: [] }));
      const pick = v => ({ voice_id: v.voice_id, name: v.name, labels: v.labels || { gender: v.gender, age: v.age, accent: v.accent, descriptive: v.descriptive, use_case: v.use_case }, description: String(v.description || '').slice(0, 160), owner: v.public_owner_id || '' });
      return { mine: (mine.voices || []).map(pick), shared: (shared.voices || []).map(pick) }; },
    // One line of speech.
    tts: async b => { const text = String(b.text || '').slice(0, 1200); if (!text) throw fail(400, 'No text.'); const s = b.settings && typeof b.settings === 'object' ? b.settings : {};
      return audio(await eleven('/v1/text-to-speech/' + id(b.voice) + '?output_format=mp3_44100_128', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, model_id: id(b.model) || 'eleven_multilingual_v2', voice_settings: { stability: +s.stability || 0.5, similarity_boost: +s.similarity_boost || 0.75, style: +s.style || 0.2, use_speaker_boost: true } }) })); },
    // A short sound, such as the opening chime.
    sound: async b => audio(await eleven('/v1/sound-generation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: String(b.text || '').slice(0, 300), duration_seconds: Math.max(0.5, Math.min(10, +b.seconds || 2)), prompt_influence: 0.5 }) })),
    // The web agents' recent sessions, and the events of one, for the "agents at work" scene.
    hsessions: async b => (await h('/sessions?size=' + Math.min(50, Math.max(1, +b.size || 20)))).json(),
    hsession: async b => (await h('/sessions/' + id(b.id))).json(),
    // One of the agent's own screenshots. Only addresses inside H Company's trajectory store are fetched.
    himage: async b => { const u = String(b.url || ''); if (!/^https:\/\/agp\.eu\.hcompany\.ai\/api\/v1\/trajectories\/[A-Za-z0-9\-]+\/resources\/[A-Za-z0-9._\-\/%]+$/.test(u)) throw fail(400, 'Not a trajectory image.');
      const res = await deps.fetch(u, { headers: { Authorization: 'Bearer ' + env().HAI_API_KEY }, signal: AbortSignal.timeout(60000) }); if (!res.ok) throw fail(502, 'H Company ' + res.status); return { png: Buffer.from(await res.arrayBuffer()).toString('base64') }; },
    hevents: async b => (await h('/sessions/' + id(b.id) + '/events?size=' + Math.min(200, Math.max(1, +b.size || 100)) + '&page=' + Math.max(1, +b.page || 1))).json(),
  };
  async function handle(req, res, url, readBody, send) { if (req.method !== 'POST' || !url.startsWith('/api/admin/')) return false;
    try { if (!env().KINLOOP_ADMIN) return send(res, 404, { error: 'Not found' }), true; const body = await readBody(req, 64 * 1024); if (!ok(body)) return send(res, 403, { error: 'Not allowed.' }), true;
      const r = routes[url.slice('/api/admin/'.length)]; if (!r) return send(res, 404, { error: 'Not found' }), true; send(res, 200, await r(body)); }
    catch (e) { send(res, e.status || 500, { error: e.say || 'Something went wrong.' }); } return true; }
  return { handle };
};
