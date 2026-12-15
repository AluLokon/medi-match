// MEDI-MATCH AI: full-stack server. No npm dependencies. Needs Node 22.5+.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const pgx = require('./pgx');

// Load .env (simple KEY=VALUE lines)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const uid = () => crypto.randomUUID();

function createApp(dbFile) {
  const db = new DatabaseSync(dbFile);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reference TEXT NOT NULL, condition TEXT, age INTEGER CHECK (age BETWEEN 0 AND 120),
      sex TEXT CHECK (sex IN ('female','male','other')),
      consent_given INTEGER NOT NULL CHECK (consent_given = 1),
      profile_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS assessments (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      diplotype TEXT NOT NULL, drug TEXT NOT NULL, result_json TEXT NOT NULL, rule_version TEXT NOT NULL,
      ai_status TEXT NOT NULL DEFAULT 'not_requested', ai_explanation TEXT, ai_model TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, action TEXT NOT NULL,
      entity_type TEXT, entity_id TEXT, ts TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS idx_patients_user ON patients(user_id);
    CREATE INDEX IF NOT EXISTS idx_assess_user ON assessments(user_id);
  `);

  try { db.exec('ALTER TABLE patients ADD COLUMN condition TEXT'); } catch {} // upgrade older databases
  try { db.exec("ALTER TABLE patients ADD COLUMN profile_json TEXT NOT NULL DEFAULT '{}'"); } catch {} // patient profile PDF fields

  const audit = (userId, action, type, id) =>
    db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?,?,?,?)').run(userId || null, action, type || null, id || null);

  // ---- helpers ----
  const hits = new Map();
  const limited = (key, max, windowMs) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { count: 1, reset: now + windowMs }); return false; }
    return ++h.count > max;
  };
  const send = (res, status, obj, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(obj));
  };
  const readJson = (req) => new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 50_000) { reject(new Error('too_large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad_json')); } });
  });
  const getCookie = (req, name) => {
    const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? m[1] : null;
  };
  const getUser = (req) => {
    const t = getCookie(req, 'sid');
    if (!t) return null;
    return db.prepare('SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').get(sha(t), Date.now()) || null;
  };
  const cookieAttrs = () => 'Path=/; HttpOnly; SameSite=Lax' + (process.env.NODE_ENV === 'production' ? '; Secure' : '');
  const startSession = (res, userId) => {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(sha(token), userId, Date.now() + 7 * 864e5);
    return { 'Set-Cookie': `sid=${token}; Max-Age=${7 * 86400}; ${cookieAttrs()}` };
  };
  const hashPw = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex'); };
  const checkPw = (pw, stored) => {
    const [salt, hash] = stored.split(':');
    const a = Buffer.from(hash, 'hex'), b = crypto.scryptSync(pw, salt, 64);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const shapeAssessment = (r) => ({
    id: r.id, patientId: r.patient_id, patientReference: r.reference,
    patient: { reference: r.reference, age: r.p_age, sex: r.p_sex, condition: r.p_condition, profile: (() => { try { return JSON.parse(r.p_profile_json || '{}'); } catch { return {}; } })() }, diplotype: r.diplotype, drug: r.drug,
    result: JSON.parse(r.result_json), ruleVersion: r.rule_version,
    ai: { status: r.ai_status, explanation: r.ai_explanation, model: r.ai_model }, createdAt: r.created_at,
  });
  const loadAssessment = (id, userId) => {
    const r = db.prepare('SELECT a.*, p.reference, p.age AS p_age, p.sex AS p_sex, p.condition AS p_condition, p.profile_json AS p_profile_json FROM assessments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ? AND a.user_id = ?').get(id, userId);
    return r ? shapeAssessment(r) : null;
  };

  
  // ---- Gemini AI explanation (explanatory layer only) ----
  const aiAvailable = () => !!process.env.GEMINI_API_KEY;
  const aiModel = () => process.env.AI_MODEL || 'gemini-3.8-flash';

  async function explain(result) {
    const system =
      'You explain pharmacogenomic results in simple language for a general audience. ' +
      'Use ONLY the facts provided. Do not invent guidelines, statistics, percentages or references. ' +
      'Always attribute recommendations to the supplied guideline. ' +
      'Never give your own dose advice or tell anyone to start, change or stop medicine. ' +
      'Tell the reader to consult their clinician or pharmacist. ' +
      'Explain genotype, phenotype, guideline meaning and limitations. ' +
      'Keep it under 220 words. Plain text, no markdown.';

    const facts = JSON.stringify({
      gene: result.gene,
      diplotype: result.diplotype,
      phenotype: result.phenotype,
      medication: result.drug,
      useContext: result.context,
      guidelineStatement: result.recommendation,
      strength: result.strength,
      source: result.evidence.citation,
      limitations: result.limitations
    });

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${aiModel()}:generateContent`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: system }]
          },
          contents: [{
            role: 'user',
            parts: [{ text: 'Explain this result:\n' + facts }]
          }],
          generationConfig: {
            maxOutputTokens: 600,
            temperature: 0.3
          }
        })
      }
    );

    
if (!response.ok) {
  const errorDetails = await response.text();
  throw new Error(
    'Gemini API HTTP ' + response.status + ': ' + errorDetails
  );
}


    const data = await response.json();

    const text = (data.candidates?.[0]?.content?.parts || [])
      .filter(part => part.text)
      .map(part => part.text)
      .join('\n')
      .trim();

    if (!text) throw new Error('Empty Gemini response');

    return text;
  }


  // ---- router ----
  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const ip = req.socket.remoteAddress || 'ip';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'");

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
    }
    if (req.method === 'GET' && p === '/hero-medical.png') {
      const imagePath = path.join(__dirname, 'public', 'hero-medical.png');
      if (!fs.existsSync(imagePath)) return send(res, 404, { error: 'Image not found' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(imagePath).pipe(res);
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    // CSRF: reject cross-origin state-changing requests
    if (req.method !== 'GET' && req.headers.origin) {
      let oh; try { oh = new URL(req.headers.origin).host; } catch {}
      if (oh !== req.headers.host) return send(res, 403, { error: 'Cross-origin request blocked' });
    }

    if (p === '/api/health' && req.method === 'GET') {
      try { db.prepare('SELECT 1').get(); return send(res, 200, { ok: true, database: 'connected', ai: aiAvailable() ? 'configured' : 'not_configured' }); }
      catch { return send(res, 500, { ok: false, database: 'error' }); }
    }
    if (p === '/api/config' && req.method === 'GET') {
      return send(res, 200, { alleles: pgx.SUPPORTED_ALLELES, alleleFunctions: pgx.ALLELE_FUNCTION, genotypes: pgx.GENOTYPES, phenotypes: pgx.PHENOTYPES, medications: pgx.MEDICATIONS, genes: ['CYP2C19','CYP2D6','CYP2C9'], extraGenes: pgx.EXTRA_GENES, aiAvailable: aiAvailable() });
    }

    // --- auth ---
    if (p === '/api/register' && req.method === 'POST') {
      if (limited('reg:' + ip, 10, 60_000)) return send(res, 429, { error: 'Too many attempts. Try again in a minute.' });
      const b = await readJson(req);
      const name = String(b.name || '').trim(), email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
      if (!name || name.length > 80) return send(res, 400, { error: 'Name is required (max 80 characters).' });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email.' });
      if (pw.length < 8) return send(res, 400, { error: 'Password must be at least 8 characters.' });
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return send(res, 409, { error: 'An account with this email already exists.' });
      const id = uid();
      db.prepare('INSERT INTO users (id,name,email,password_hash) VALUES (?,?,?,?)').run(id, name, email, hashPw(pw));
      audit(id, 'register', 'user', id);
      return send(res, 201, { user: { id, name, email } }, startSession(res, id));
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (limited('login:' + ip, 10, 60_000)) return send(res, 429, { error: 'Too many attempts. Try again in a minute.' });
      const b = await readJson(req);
      const u = db.prepare('SELECT * FROM users WHERE email = ?').get(String(b.email || '').trim().toLowerCase());
      if (!u || !checkPw(String(b.password || ''), u.password_hash)) return send(res, 401, { error: 'Wrong email or password.' });
      audit(u.id, 'login', 'user', u.id);
      return send(res, 200, { user: { id: u.id, name: u.name, email: u.email } }, startSession(res, u.id));
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const t = getCookie(req, 'sid');
      if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(t));
      return send(res, 200, { ok: true }, { 'Set-Cookie': `sid=; Max-Age=0; ${cookieAttrs()}` });
    }

    // --- everything below needs login ---
    const user = getUser(req);
    if (p === '/api/me' && req.method === 'GET') return send(res, 200, { user });
    if (!user) return send(res, 401, { error: 'Please sign in.' });

    if (p === '/api/patients' && req.method === 'GET') {
      return send(res, 200, { patients: db.prepare('SELECT id, reference, age, sex, condition, profile_json, created_at FROM patients WHERE user_id = ? ORDER BY created_at DESC').all(user.id).map(row => ({ ...row, profile: (() => { try { return JSON.parse(row.profile_json || '{}'); } catch { return {}; } })() })) });
    }
    const readPatient = (b) => {
      const age = Number(b.age);
      const condition = String(b.condition || '').trim();
      if (!Number.isInteger(age) || age < 0 || age > 120) return { error: 'Age must be a whole number from 0 to 120.' };
      if (!['female', 'male', 'other'].includes(b.sex)) return { error: 'Select a sex.' };
      if (condition.length > 120) return { error: 'Condition is too long (max 120 characters).' };
      const source = b.profile && typeof b.profile === 'object' && !Array.isArray(b.profile) ? b.profile : {};
      const allowed = ['name','heightCm','weightKg','bloodGroup','bloodPressure','heartRate','pulseRate','temperatureF','spo2','livingWith','healthInsurance','chiefComplaint','presentIllness','pastHistory','familyHistory','drugAllergies','tobaccoUse','alcoholUse','caffeine','cyp2c19','cyp2c9','cyp2d6','currentMedicine'];
      const profile = {};
      for (const key of allowed) {
        const value = String(source[key] ?? '').trim();
        if (value.length > 250) return { error: `Profile field ${key} is too long (max 250 characters).` };
        profile[key] = value;
      }
      const numeric = [['heightCm',30,250],['weightKg',1,500],['heartRate',1,300],['temperatureF',80,115],['spo2',0,100]];
      for (const [key,min,max] of numeric) if (profile[key] !== '') {
        const n = Number(profile[key]);
        if (!Number.isFinite(n) || n < min || n > max) return { error: `${key} must be between ${min} and ${max}.` };
        profile[key] = String(n);
      }
      return { age, sex: b.sex, condition: condition || null, profile };
    };
    if (p === '/api/patients' && req.method === 'POST') {
      const b = await readJson(req);
      if (b.consent !== true) return send(res, 400, { error: 'Consent is required before saving genetic information.' });
      const v2 = readPatient(b);
      if (v2.error) return send(res, 400, { error: v2.error });
      const id = uid();
      const reference = /^MM-\d{4}-\d{4}$/.test(String(b.reference || '')) ? b.reference : 'MM-' + new Date().getFullYear() + '-' + String(crypto.randomInt(0, 10000)).padStart(4, '0');
      db.prepare('INSERT INTO patients (id,user_id,reference,age,sex,condition,consent_given,profile_json) VALUES (?,?,?,?,?,?,1,?)').run(id, user.id, reference, v2.age, v2.sex, v2.condition, JSON.stringify(v2.profile));
      audit(user.id, 'create_patient', 'patient', id);
      return send(res, 201, { patient: { id, reference, age: v2.age, sex: v2.sex, condition: v2.condition, profile: v2.profile } });
    }
    let m = p.match(/^\/api\/patients\/([\w-]+)$/);
    if (m && req.method === 'PUT') {
      const b = await readJson(req);
      const v2 = readPatient(b);
      if (v2.error) return send(res, 400, { error: v2.error });
      const existing = db.prepare('SELECT profile_json FROM patients WHERE id = ? AND user_id = ?').get(m[1], user.id);
      const profileJson = b.profile && typeof b.profile === 'object' && !Array.isArray(b.profile) ? JSON.stringify(v2.profile) : (existing?.profile_json || '{}');
      const r = db.prepare('UPDATE patients SET age = ?, sex = ?, condition = ?, profile_json = ? WHERE id = ? AND user_id = ?').run(v2.age, v2.sex, v2.condition, profileJson, m[1], user.id);
      if (!r.changes) return send(res, 404, { error: 'Not found' });
      audit(user.id, 'update_patient', 'patient', m[1]);
      const row = db.prepare('SELECT id, reference, age, sex, condition, profile_json FROM patients WHERE id = ?').get(m[1]);
      return send(res, 200, { patient: { ...row, profile: (() => { try { return JSON.parse(row.profile_json || '{}'); } catch { return {}; } })() } });
    }
    if (m && req.method === 'DELETE') {
      const r = db.prepare('DELETE FROM patients WHERE id = ? AND user_id = ?').run(m[1], user.id);
      if (!r.changes) return send(res, 404, { error: 'Not found' });
      audit(user.id, 'delete_patient', 'patient', m[1]);
      return send(res, 200, { ok: true });
    }

    if (p === '/api/assessments' && req.method === 'GET') {
      const rows = db.prepare('SELECT a.*, p.reference, p.age AS p_age, p.sex AS p_sex, p.condition AS p_condition, p.profile_json AS p_profile_json FROM assessments a JOIN patients p ON p.id = a.patient_id WHERE a.user_id = ? ORDER BY a.created_at DESC').all(user.id);
      return send(res, 200, { assessments: rows.map(shapeAssessment) });
    }
    if (p === '/api/assessments' && req.method === 'POST') {
      const b = await readJson(req);
      const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND user_id = ?').get(String(b.patientId || ''), user.id);
      if (!patient) return send(res, 404, { error: 'Patient not found.' });
      const result = pgx.assess(b.diplotype, b.drug, b.gene || 'CYP2C19');
      if (result.status !== 'ok') return send(res, 422, { error: result.message, status: result.status });
      const id = uid();
      db.prepare('INSERT INTO assessments (id,user_id,patient_id,diplotype,drug,result_json,rule_version) VALUES (?,?,?,?,?,?,?)')
        .run(id, user.id, patient.id, result.diplotype, result.drug, JSON.stringify(result), result.ruleVersion);
      audit(user.id, 'create_assessment', 'assessment', id);
      return send(res, 201, { assessment: loadAssessment(id, user.id) });
    }
    m = p.match(/^\/api\/assessments\/([\w-]+)$/);
    if (m && req.method === 'GET') {
      const a = loadAssessment(m[1], user.id);
      return a ? send(res, 200, { assessment: a }) : send(res, 404, { error: 'Not found' });
    }
    m = p.match(/^\/api\/assessments\/([\w-]+)\/explain$/);
    if (m && req.method === 'POST') {
      const a = loadAssessment(m[1], user.id);
      if (!a) return send(res, 404, { error: 'Not found' });
      if (limited('ai:' + user.id, 10, 60_000)) return send(res, 429, { error: 'Too many AI requests. Wait a minute.' });
      if (!aiAvailable()) {
        db.prepare("UPDATE assessments SET ai_status='unavailable' WHERE id = ?").run(a.id);
        return send(res, 200, { assessment: loadAssessment(a.id, user.id) });
      }
      try {
        const text = await explain(a.result);
        db.prepare("UPDATE assessments SET ai_status='ok', ai_explanation=?, ai_model=? WHERE id = ?").run(text, aiModel(), a.id);
        audit(user.id, 'ai_explanation', 'assessment', a.id);
      } catch (e) {
        console.error('AI error:', e.message); // no patient data in logs
        db.prepare("UPDATE assessments SET ai_status='failed' WHERE id = ?").run(a.id);
      }
      return send(res, 200, { assessment: loadAssessment(a.id, user.id) });
    }
    return send(res, 404, { error: 'Not found' });
  }

  return http.createServer(async (req, res) => {
    try { await handle(req, res); }
    catch (e) {
      if (e.message === 'bad_json') return send(res, 400, { error: 'Invalid JSON.' });
      if (e.message === 'too_large') return send(res, 413, { error: 'Request too large.' });
      console.error('Server error:', e.message);
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' });
    }
  });
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createApp(process.env.DB_FILE || path.join(__dirname, 'data.db')).listen(port, () => {
    console.log(`MEDI-MATCH AI running at http://localhost:${port}`);
    console.log(process.env.GEMINI_API_KEY
  ? 'AI explanations: configured'
  : 'AI explanations: NOT configured (add GEMINI_API_KEY to .env)');
  });
}
