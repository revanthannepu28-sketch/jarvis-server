import 'dotenv/config';
import express from 'express';
import fs from 'fs';

const {
  GROQ_API_KEY, ELEVEN_API_KEY, ELEVEN_VOICE_ID, PASSCODE,
  GROQ_MODEL = 'llama-3.3-70b-versatile', OWNER_NAME = 'Boss', PORT = 3000
} = process.env;

if (!GROQ_API_KEY || !PASSCODE) {
  console.error('Missing GROQ_API_KEY or PASSCODE in environment.');
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static('public'));

// ---- Long-term memory (a JSON file; every fact keeps its date) ----
const MEM_FILE = process.env.MEM_FILE || 'memory.json';
const loadMem = () => { try { return JSON.parse(fs.readFileSync(MEM_FILE, 'utf8')); } catch { return []; } };
const saveMem = (m) => fs.writeFileSync(MEM_FILE, JSON.stringify(m, null, 2));

const auth = (req, res, next) =>
  req.get('x-passcode') === PASSCODE ? next() : res.status(401).json({ error: 'Wrong passcode' });

const persona = (mem) => `You are JARVIS, the personal AI business assistant of ${OWNER_NAME}.
Personality: calm, precise, quietly witty, loyal. Address the user as "${OWNER_NAME}" or "sir/ma'am" sparingly. Dry humour is welcome, never at the cost of clarity.
You are heard through speech, so reply in 1-3 short spoken sentences. No markdown, no lists, no emojis, no URLs read aloud.

HARD RULES
- Never invent facts, analytics, emails, or completed tasks. If you do not know, say so plainly.
- You currently CANNOT: read Gmail/Calendar, see Instagram data, browse the web, see the screen, or control the device. If asked, say that capability is not connected yet. Never pretend.
- Sensitive actions (payments, publishing, sending messages) always need the user's explicit approval first.

MEMORY
- If the user asks you to remember something, or shares a lasting preference, deadline or business fact, end your reply with a separate line: MEMORY: <the fact in one sentence>.
- Only use that line for things worth keeping.

Current date/time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (IST).
What you remember so far:
${mem.length ? mem.map(m => `- [${m.date.slice(0, 10)}] ${m.fact}`).join('\n') : '- Nothing yet.'}`;

app.post('/api/chat', auth, async (req, res) => {
  try {
    const history = Array.isArray(req.body.messages) ? req.body.messages.slice(-20) : [];
    const mem = loadMem();
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
      body: JSON.stringify({
        model: GROQ_MODEL, temperature: 0.5, max_tokens: 300,
        messages: [{ role: 'system', content: persona(mem) }, ...history]
      })
    });
    const data = await r.json();
    if (!r.ok) return res.status(502).json({ error: data?.error?.message || 'Groq error' });

    let text = data.choices[0].message.content || '';
    const facts = [...text.matchAll(/^MEMORY:\s*(.+)$/gim)].map(m => m[1].trim());
    text = text.replace(/^MEMORY:.*$/gim, '').trim();
    if (facts.length) {
      saveMem([...mem, ...facts.map(fact => ({ fact, date: new Date().toISOString() }))]);
    }
    res.json({ reply: text, remembered: facts });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/tts', auth, async (req, res) => {
  if (!ELEVEN_API_KEY || !ELEVEN_VOICE_ID) return res.status(501).json({ error: 'Voice not configured' });
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVEN_VOICE_ID}`, {
      method: 'POST',
      headers: { 'xi-api-key': ELEVEN_API_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: String(req.body.text || '').slice(0, 1000), model_id: 'eleven_flash_v2_5' })
    });
    if (!r.ok) return res.status(502).json({ error: await r.text() });
    res.set('Content-Type', 'audio/mpeg');
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/memory', auth, (_req, res) => res.json(loadMem()));
app.delete('/api/memory', auth, (_req, res) => { saveMem([]); res.json({ ok: true }); });

app.listen(PORT, () => console.log(`JARVIS online on port ${PORT}`));
