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
  const usePostgres = !!process.env.DATABASE_URL && dbFile !== ':memory:';
  if (process.env.NODE_ENV === 'production' && !usePostgres) {
    throw new Error('DATABASE_URL is required in production. Configure PostgreSQL before deploying.');
  }

  let db;
  let ready;
  if (usePostgres) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
    const pgSql = (sql) => {
      let i = 0;
      return sql.replace(/\?/g, () => `$${++i}`);
    };
    db = {
      get: async (sql, ...args) => (await pool.query(pgSql(sql), args)).rows[0] || null,
      all: async (sql, ...args) => (await pool.query(pgSql(sql), args)).rows,
      run: async (sql, ...args) => {
        const r = await pool.query(pgSql(sql), args);
        return { changes: r.rowCount };
      },
      close: () => pool.end()
    };
    ready = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS patients (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          reference TEXT NOT NULL, condition TEXT, age INTEGER CHECK (age BETWEEN 0 AND 120),
          sex TEXT CHECK (sex IN ('female','male','other')),
          consent_given INTEGER NOT NULL CHECK (consent_given = 1),
          profile_json TEXT NOT NULL DEFAULT '{}',
          created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS assessments (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
          diplotype TEXT NOT NULL, drug TEXT NOT NULL, result_json TEXT NOT NULL, rule_version TEXT NOT NULL,
          ai_status TEXT NOT NULL DEFAULT 'not_requested', ai_explanation TEXT, ai_model TEXT,
          created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS audit_logs (
          id BIGSERIAL PRIMARY KEY, user_id TEXT, action TEXT NOT NULL,
          entity_type TEXT, entity_id TEXT, ts TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS hospitals (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE, city TEXT, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS admissions (
          id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
          hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL,
          admission_reason TEXT NOT NULL, admitted_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
          status TEXT NOT NULL DEFAULT 'admitted'
        );
        CREATE TABLE IF NOT EXISTS therapies (
          id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
          hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL,
          therapy_name TEXT NOT NULL, notes TEXT, created_by TEXT, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_admissions_patient ON admissions(patient_id);
        CREATE INDEX IF NOT EXISTS idx_therapies_patient ON therapies(patient_id);
        CREATE INDEX IF NOT EXISTS idx_patients_user ON patients(user_id);
        CREATE INDEX IF NOT EXISTS idx_assess_user ON assessments(user_id);
      `);
    })();
  } else {
    const sqlite = new DatabaseSync(dbFile || path.join(__dirname, 'data.db'));
    sqlite.exec(`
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
        CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS hospitals (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE, city TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS admissions (
        id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL,
        admission_reason TEXT NOT NULL, admitted_at TEXT DEFAULT CURRENT_TIMESTAMP, status TEXT NOT NULL DEFAULT 'admitted');
      CREATE TABLE IF NOT EXISTS therapies (
        id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL,
        therapy_name TEXT NOT NULL, notes TEXT, created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE INDEX IF NOT EXISTS idx_admissions_patient ON admissions(patient_id);
      CREATE INDEX IF NOT EXISTS idx_therapies_patient ON therapies(patient_id);
      CREATE INDEX IF NOT EXISTS idx_patients_user ON patients(user_id);
      CREATE INDEX IF NOT EXISTS idx_assess_user ON assessments(user_id);
    `);
    try { sqlite.exec('ALTER TABLE patients ADD COLUMN condition TEXT'); } catch {}
    try { sqlite.exec("ALTER TABLE patients ADD COLUMN profile_json TEXT NOT NULL DEFAULT '{}'"); } catch {}
    try { sqlite.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'"); } catch {}
    try { sqlite.exec('ALTER TABLE users ADD COLUMN hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL'); } catch {}
    db = {
      get: async (sql, ...args) => sqlite.prepare(sql).get(...args) || null,
      all: async (sql, ...args) => sqlite.prepare(sql).all(...args),
      run: async (sql, ...args) => {
        const r = sqlite.prepare(sql).run(...args);
        return { changes: r.changes };
      },
      close: () => sqlite.close()
    };
    ready = Promise.resolve();
  }

  const audit = async (userId, action, type, id) =>
    db.run('INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?,?,?,?)', userId || null, action, type || null, id || null);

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
  const getUser = async (req) => {
    const t = getCookie(req, 'sid');
    if (!t) return null;
    return await db.get('SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', sha(t), Date.now());
  };
  const getAdmin = async (req) => {
    const t = getCookie(req, 'admin_sid');
    if (!t) return null;
    return await db.get('SELECT email FROM admin_sessions WHERE token_hash = ? AND expires_at > ?', sha(t), Date.now());
  };
  const startAdminSession = async (res, email) => {
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO admin_sessions VALUES (?,?,?)', sha(token), email, Date.now() + 4 * 3600 * 1000);
    return { 'Set-Cookie': `admin_sid=${token}; Max-Age=14400; ${cookieAttrs()}` };
  };
  const adminRequired = async (req, res) => {
    const admin = await getAdmin(req);
    if (!admin) { send(res, 401, { error: 'Super Admin sign-in required.' }); return null; }
    return admin;
  };
  const getClinician = async (req) => {
    const token = getCookie(req, 'sid');
    if (!token) return null;
    return db.get(
      `SELECT u.id, u.name, u.email, u.hospital_id
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.role = 'clinician' AND u.hospital_id IS NOT NULL`,
      sha(token), Date.now()
    );
  };
  const clinicianRequired = async (req, res) => {
    const clinician = await getClinician(req);
    if (!clinician) { send(res, 403, { error: 'An authorized clinician account is required.' }); return null; }
    return clinician;
  };
  const cookieAttrs = () => 'Path=/; HttpOnly; SameSite=Lax' + (process.env.NODE_ENV === 'production' ? '; Secure' : '');
  const startSession = async (res, userId) => {
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions VALUES (?,?,?)', sha(token), userId, Date.now() + 7 * 864e5);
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
  const loadAssessment = async (id, userId) => {
    const r = await db.get('SELECT a.*, p.reference, p.age AS p_age, p.sex AS p_sex, p.condition AS p_condition, p.profile_json AS p_profile_json FROM assessments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ? AND a.user_id = ?', id, userId);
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
    await ready;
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
    if (req.method === 'GET' && (p === '/admin' || p === '/admin/' || p === '/admin/login')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'admin.html')));
    }
    if (req.method === 'GET' && (p === '/clinician' || p === '/clinician/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'clinician.html')));
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    // CSRF: reject cross-origin state-changing requests
    if (req.method !== 'GET' && req.headers.origin) {
      let oh; try { oh = new URL(req.headers.origin).host; } catch {}
      if (oh !== req.headers.host) return send(res, 403, { error: 'Cross-origin request blocked' });
    }

    if (p === '/api/health' && req.method === 'GET') {
      try { await db.get('SELECT 1'); return send(res, 200, { ok: true, database: 'connected', ai: aiAvailable() ? 'configured' : 'not_configured' }); }
      catch { return send(res, 500, { ok: false, database: 'error' }); }
    }
    if (p === '/api/config' && req.method === 'GET') {
      return send(res, 200, { alleles: pgx.SUPPORTED_ALLELES, alleleFunctions: pgx.ALLELE_FUNCTION, genotypes: pgx.GENOTYPES, phenotypes: pgx.PHENOTYPES, medications: pgx.MEDICATIONS, conditions: pgx.CONDITIONS, genes: ['CYP2C19', ...Object.keys(pgx.EXTRA_GENES)], extraGenes: pgx.EXTRA_GENES, aiAvailable: aiAvailable() });
    }

    // --- separate Super Admin authentication and audited administration APIs ---
    if (p === '/api/admin/login' && req.method === 'POST') {
      if (limited('admin-login:' + ip, 8, 60_000)) return send(res, 429, { error: 'Too many admin login attempts. Try again later.' });
      const b = await readJson(req);
      const configuredEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
      const configuredPassword = String(process.env.ADMIN_PASSWORD || '');
      const email = String(b.email || '').trim().toLowerCase();
      const password = String(b.password || '');
      if (!configuredEmail || !configuredPassword) return send(res, 503, { error: 'Admin credentials are not configured on the server.' });
      const a = Buffer.from(password), expected = Buffer.from(configuredPassword);
      const passwordOk = a.length === expected.length && crypto.timingSafeEqual(a, expected);
      if (email !== configuredEmail || !passwordOk) return send(res, 401, { error: 'Invalid admin email or password.' });
      await db.run('DELETE FROM admin_sessions WHERE expires_at <= ?', Date.now());
      await db.run('INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?,?,?,?)', null, 'admin_login', 'admin', email);
      return send(res, 200, { admin: { email } }, await startAdminSession(res, email));
    }
    if (p === '/api/admin/logout' && req.method === 'POST') {
      const token = getCookie(req, 'admin_sid');
      if (token) await db.run('DELETE FROM admin_sessions WHERE token_hash = ?', sha(token));
      return send(res, 200, { ok: true }, { 'Set-Cookie': `admin_sid=; Max-Age=0; ${cookieAttrs()}` });
    }
    if (p.startsWith('/api/admin/')) {
      const admin = await adminRequired(req, res);
      if (!admin) return;
      if (p === '/api/admin/me' && req.method === 'GET') return send(res, 200, { admin: { email: admin.email } });

      if (p === '/api/admin/dashboard' && req.method === 'GET') {
        const [users, patients, assessments, hospitals, admissions, therapies, clinicians] = await Promise.all([
          db.get('SELECT COUNT(*) AS n FROM users'), db.get('SELECT COUNT(*) AS n FROM patients'),
          db.get('SELECT COUNT(*) AS n FROM assessments'), db.get('SELECT COUNT(*) AS n FROM hospitals'),
          db.get('SELECT COUNT(*) AS n FROM admissions'), db.get('SELECT COUNT(*) AS n FROM therapies'),
          db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'clinician'")
        ]);
        await audit(admin.email, 'admin_view_dashboard', 'admin', admin.email);
        return send(res, 200, { counts: {
          users:Number(users.n), patients:Number(patients.n), assessments:Number(assessments.n),
          hospitals:Number(hospitals.n), admissions:Number(admissions.n), therapies:Number(therapies.n),
          clinicians:Number(clinicians.n)
        }});
      }

      if (p === '/api/admin/patients' && req.method === 'GET') {
        const rows = await db.all(`SELECT p.id, p.reference, p.age, p.sex, p.condition, p.profile_json, p.consent_given, p.created_at,
          u.name AS owner_name, u.email AS owner_email,
          (SELECT COUNT(*) FROM assessments a WHERE a.patient_id = p.id) AS assessment_count,
          (SELECT COUNT(*) FROM admissions ad WHERE ad.patient_id = p.id) AS admission_count,
          (SELECT COUNT(*) FROM therapies th WHERE th.patient_id = p.id) AS therapy_count
          FROM patients p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 500`);
        await audit(admin.email, 'admin_view_patient_list', 'patient', 'all');
        return send(res, 200, { patients: rows.map(r => ({ ...r, profile: (() => { try { return JSON.parse(r.profile_json || '{}'); } catch { return {}; } })() })) });
      }

      const patientDetail = p.match(/^\/api\/admin\/patients\/([a-f0-9-]+)$/i);
      if (patientDetail && req.method === 'GET') {
        const id = patientDetail[1];
        const row = await db.get(`SELECT p.*, u.name AS owner_name, u.email AS owner_email
          FROM patients p JOIN users u ON u.id=p.user_id WHERE p.id=?`, id);
        if (!row) return send(res, 404, { error: 'Patient not found.' });
        const [assessments, admissions, therapies] = await Promise.all([
          db.all('SELECT id, diplotype, drug, result_json, rule_version, ai_status, ai_explanation, ai_model, created_at FROM assessments WHERE patient_id=? ORDER BY created_at DESC', id),
          db.all(`SELECT ad.*, h.name AS hospital_name FROM admissions ad LEFT JOIN hospitals h ON h.id=ad.hospital_id WHERE ad.patient_id=? ORDER BY ad.admitted_at DESC`, id),
          db.all(`SELECT th.*, h.name AS hospital_name FROM therapies th LEFT JOIN hospitals h ON h.id=th.hospital_id WHERE th.patient_id=? ORDER BY th.created_at DESC`, id)
        ]);
        await audit(admin.email, 'admin_view_patient_detail', 'patient', id);
        return send(res, 200, { patient: {
          ...row, profile: (() => { try { return JSON.parse(row.profile_json || '{}'); } catch { return {}; } })(),
          assessments: assessments.map(a => ({ ...a, result: (() => { try { return JSON.parse(a.result_json || '{}'); } catch { return {}; } })() })),
          admissions, therapies
        }});
      }

      if (p === '/api/admin/hospitals' && req.method === 'GET') {
        const hospitals = await db.all('SELECT * FROM hospitals ORDER BY created_at DESC');
        await audit(admin.email, 'admin_view_hospitals', 'hospital', 'all');
        return send(res, 200, { hospitals });
      }
      if (p === '/api/admin/hospitals' && req.method === 'POST') {
        const b = await readJson(req);
        const name = String(b.name || '').trim();
        const code = String(b.code || '').trim().toUpperCase();
        const city = String(b.city || '').trim();
        if (!name || name.length > 120) return send(res, 400, { error: 'Hospital name is required (max 120 characters).' });
        if (code && !/^[A-Z0-9_-]{2,24}$/.test(code)) return send(res, 400, { error: 'Hospital code must be 2–24 letters, numbers, _ or -.' });
        if (city.length > 100) return send(res, 400, { error: 'City must be 100 characters or fewer.' });
        const id = uid();
        try {
          await db.run('INSERT INTO hospitals (id,name,code,city) VALUES (?,?,?,?)', id, name, code || null, city || null);
        } catch (e) {
          if (/unique|duplicate/i.test(e.message)) return send(res, 409, { error: 'That hospital code is already in use.' });
          throw e;
        }
        await audit(admin.email, 'admin_create_hospital', 'hospital', id);
        return send(res, 201, { hospital: await db.get('SELECT * FROM hospitals WHERE id=?', id) });
      }

      if (p === '/api/admin/admissions' && req.method === 'GET') {
        const admissions = await db.all(`SELECT ad.*, p.reference, p.age, p.sex, h.name AS hospital_name
          FROM admissions ad JOIN patients p ON p.id=ad.patient_id
          LEFT JOIN hospitals h ON h.id=ad.hospital_id ORDER BY ad.admitted_at DESC LIMIT 500`);
        await audit(admin.email, 'admin_view_admissions', 'admission', 'all');
        return send(res, 200, { admissions });
      }
      if (p === '/api/admin/admissions' && req.method === 'POST') {
        const b = await readJson(req);
        const reference = String(b.patientReference || '').trim();
        const reason = String(b.admissionReason || '').trim();
        const status = String(b.status || 'admitted').trim().toLowerCase();
        if (!reference || !reason || reason.length > 500) return send(res, 400, { error: 'Patient reference and admission reason are required (reason max 500 characters).' });
        if (!['admitted','discharged','transferred','cancelled'].includes(status)) return send(res, 400, { error: 'Invalid admission status.' });
        const patient = await db.get('SELECT id FROM patients WHERE reference=?', reference);
        if (!patient) return send(res, 404, { error: 'Patient reference not found.' });
        const hospitalId = String(b.hospitalId || '').trim() || null;
        if (hospitalId && !(await db.get('SELECT id FROM hospitals WHERE id=?', hospitalId))) return send(res, 404, { error: 'Hospital not found.' });
        const id = uid();
        const admittedAt = b.admittedAt ? new Date(b.admittedAt) : null;
        if (b.admittedAt && Number.isNaN(admittedAt.getTime())) return send(res, 400, { error: 'Invalid admission date.' });
        if (admittedAt) {
          await db.run('INSERT INTO admissions (id,patient_id,hospital_id,admission_reason,admitted_at,status) VALUES (?,?,?,?,?,?)', id, patient.id, hospitalId, reason, admittedAt.toISOString(), status);
        } else {
          await db.run('INSERT INTO admissions (id,patient_id,hospital_id,admission_reason,status) VALUES (?,?,?,?,?)', id, patient.id, hospitalId, reason, status);
        }
        await audit(admin.email, 'admin_create_admission', 'admission', id);
        return send(res, 201, { admission: await db.get('SELECT * FROM admissions WHERE id=?', id) });
      }

      if (p === '/api/admin/therapies' && req.method === 'GET') {
        const therapies = await db.all(`SELECT th.*, p.reference, h.name AS hospital_name
          FROM therapies th JOIN patients p ON p.id=th.patient_id
          LEFT JOIN hospitals h ON h.id=th.hospital_id ORDER BY th.created_at DESC LIMIT 500`);
        await audit(admin.email, 'admin_view_therapies', 'therapy', 'all');
        return send(res, 200, { therapies });
      }

      if (p === '/api/admin/clinicians' && req.method === 'GET') {
        const clinicians = await db.all(`SELECT u.id, u.name, u.email, u.hospital_id, h.name AS hospital_name
          FROM users u LEFT JOIN hospitals h ON h.id=u.hospital_id WHERE u.role='clinician' ORDER BY u.name`);
        await audit(admin.email, 'admin_view_clinicians', 'clinician', 'all');
        return send(res, 200, { clinicians });
      }
      if (p === '/api/admin/clinicians' && req.method === 'POST') {
        const b = await readJson(req);
        const email = String(b.email || '').trim().toLowerCase();
        const hospitalId = String(b.hospitalId || '').trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'Enter a valid registered user email.' });
        if (!hospitalId || !(await db.get('SELECT id FROM hospitals WHERE id=?', hospitalId))) return send(res, 404, { error: 'Select an existing hospital.' });
        const user = await db.get('SELECT id, name, email FROM users WHERE email=?', email);
        if (!user) return send(res, 404, { error: 'No registered account exists for that email.' });
        await db.run("UPDATE users SET role='clinician', hospital_id=? WHERE id=?", hospitalId, user.id);
        await audit(admin.email, 'admin_assign_clinician', 'user', user.id);
        return send(res, 200, { clinician: { ...user, hospital_id: hospitalId } });
      }

      if (p === '/api/admin/audit-logs' && req.method === 'GET') {
        const logs = await db.all('SELECT id, user_id, action, entity_type, entity_id, ts FROM audit_logs ORDER BY ts DESC LIMIT 300');
        await audit(admin.email, 'admin_view_audit_logs', 'audit_log', 'all');
        return send(res, 200, { logs });
      }
      return send(res, 404, { error: 'Admin endpoint not found.' });
    }

    // --- authorized clinician therapy APIs (regular user session + server-side role check) ---
    if (p.startsWith('/api/clinician/')) {
      const clinician = await clinicianRequired(req, res);
      if (!clinician) return;
      if (p === '/api/clinician/me' && req.method === 'GET') {
        return send(res, 200, { clinician: { id: clinician.id, name: clinician.name, email: clinician.email, hospitalId: clinician.hospital_id } });
      }
      if (p === '/api/clinician/patients' && req.method === 'GET') {
        const patients = await db.all(`SELECT DISTINCT p.id, p.reference, p.age, p.sex, p.condition
          FROM patients p JOIN admissions ad ON ad.patient_id=p.id
          WHERE ad.hospital_id=? ORDER BY p.reference LIMIT 500`, clinician.hospital_id);
        return send(res, 200, { patients });
      }
      if (p === '/api/clinician/therapies' && req.method === 'GET') {
        const therapies = await db.all(`SELECT th.*, p.reference FROM therapies th JOIN patients p ON p.id=th.patient_id
          WHERE th.hospital_id=? ORDER BY th.created_at DESC LIMIT 500`, clinician.hospital_id);
        return send(res, 200, { therapies });
      }
      if (p === '/api/clinician/therapies' && req.method === 'POST') {
        const b = await readJson(req);
        const patientId = String(b.patientId || '').trim();
        const therapyName = String(b.therapyName || '').trim();
        const notes = String(b.notes || '').trim();
        if (!patientId || !therapyName || therapyName.length > 160 || notes.length > 2000) return send(res, 400, { error: 'Patient and therapy name are required. Therapy max 160 characters; notes max 2000.' });
        const patient = await db.get(`SELECT p.id FROM patients p JOIN admissions ad ON ad.patient_id=p.id
          WHERE p.id=? AND ad.hospital_id=?`, patientId, clinician.hospital_id);
        if (!patient) return send(res, 404, { error: 'Patient is not admitted to your assigned hospital.' });
        const id = uid();
        await db.run('INSERT INTO therapies (id,patient_id,hospital_id,therapy_name,notes,created_by) VALUES (?,?,?,?,?,?)',
          id, patientId, clinician.hospital_id, therapyName, notes || null, clinician.id);
        await audit(clinician.id, 'clinician_create_therapy', 'therapy', id);
        return send(res, 201, { therapy: await db.get('SELECT * FROM therapies WHERE id=?', id) });
      }
      const therapyMatch = p.match(/^\/api\/clinician\/therapies\/([a-f0-9-]+)$/i);
      if (therapyMatch && req.method === 'PUT') {
        const b = await readJson(req);
        const therapyName = String(b.therapyName || '').trim();
        const notes = String(b.notes || '').trim();
        if (!therapyName || therapyName.length > 160 || notes.length > 2000) return send(res, 400, { error: 'Therapy name is required (max 160 characters); notes max 2000.' });
        const existing = await db.get('SELECT id FROM therapies WHERE id=? AND hospital_id=?', therapyMatch[1], clinician.hospital_id);
        if (!existing) return send(res, 404, { error: 'Therapy record not found in your hospital.' });
        await db.run('UPDATE therapies SET therapy_name=?, notes=? WHERE id=? AND hospital_id=?',
          therapyName, notes || null, therapyMatch[1], clinician.hospital_id);
        await audit(clinician.id, 'clinician_update_therapy', 'therapy', therapyMatch[1]);
        return send(res, 200, { therapy: await db.get('SELECT * FROM therapies WHERE id=?', therapyMatch[1]) });
      }
      return send(res, 404, { error: 'Clinician endpoint not found.' });
    }

    // --- auth ---
    if (p === '/api/register' && req.method === 'POST') {
      if (limited('reg:' + ip, 10, 60_000)) return send(res, 429, { error: 'Too many attempts. Try again in a minute.' });
      const b = await readJson(req);
      const name = String(b.name || '').trim(), email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
      if (!name || name.length > 80) return send(res, 400, { error: 'Name is required (max 80 characters).' });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email.' });
      if (pw.length < 8) return send(res, 400, { error: 'Password must be at least 8 characters.' });
      if (await db.get('SELECT 1 FROM users WHERE email = ?', email)) return send(res, 409, { error: 'An account with this email already exists.' });
      const id = uid();
      await db.run('INSERT INTO users (id,name,email,password_hash) VALUES (?,?,?,?)', id, name, email, hashPw(pw));
      await audit(id, 'register', 'user', id);
      return send(res, 201, { user: { id, name, email } }, await startSession(res, id));
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (limited('login:' + ip, 10, 60_000)) return send(res, 429, { error: 'Too many attempts. Try again in a minute.' });
      const b = await readJson(req);
      const u = await db.get('SELECT * FROM users WHERE email = ?', String(b.email || '').trim().toLowerCase());
      if (!u || !checkPw(String(b.password || ''), u.password_hash)) return send(res, 401, { error: 'Wrong email or password.' });
      await audit(u.id, 'login', 'user', u.id);
      return send(res, 200, { user: { id: u.id, name: u.name, email: u.email } }, await startSession(res, u.id));
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const t = getCookie(req, 'sid');
      if (t) await db.run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
      return send(res, 200, { ok: true }, { 'Set-Cookie': `sid=; Max-Age=0; ${cookieAttrs()}` });
    }

    // --- everything below needs login ---
    const user = await getUser(req);
    if (p === '/api/me' && req.method === 'GET') return send(res, 200, { user });
    if (!user) return send(res, 401, { error: 'Please sign in.' });

    if (p === '/api/patients' && req.method === 'GET') {
      return send(res, 200, { patients: (await db.all('SELECT id, reference, age, sex, condition, profile_json, created_at FROM patients WHERE user_id = ? ORDER BY created_at DESC', user.id)).map(row => ({ ...row, profile: (() => { try { return JSON.parse(row.profile_json || '{}'); } catch { return {}; } })() })) });
    }
    const readPatient = (b) => {
      const age = Number(b.age);
      const condition = String(b.condition || '').trim();
      if (!Number.isInteger(age) || age < 0 || age > 120) return { error: 'Age must be a whole number from 0 to 120.' };
      if (!['female', 'male', 'other'].includes(b.sex)) return { error: 'Select a sex.' };
      if (condition.length > 120) return { error: 'Condition is too long (max 120 characters).' };
      if (condition && !pgx.CONDITIONS.includes(condition)) return { error: 'Select one of the approved medical conditions.' };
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
      await db.run('INSERT INTO patients (id,user_id,reference,age,sex,condition,consent_given,profile_json) VALUES (?,?,?,?,?,?,1,?)', id, user.id, reference, v2.age, v2.sex, v2.condition, JSON.stringify(v2.profile));
      await audit(user.id, 'create_patient', 'patient', id);
      return send(res, 201, { patient: { id, reference, age: v2.age, sex: v2.sex, condition: v2.condition, profile: v2.profile } });
    }
    let m = p.match(/^\/api\/patients\/([\w-]+)$/);
    if (m && req.method === 'PUT') {
      const b = await readJson(req);
      const v2 = readPatient(b);
      if (v2.error) return send(res, 400, { error: v2.error });
      const existing = await db.get('SELECT profile_json FROM patients WHERE id = ? AND user_id = ?', m[1], user.id);
      const profileJson = b.profile && typeof b.profile === 'object' && !Array.isArray(b.profile) ? JSON.stringify(v2.profile) : (existing?.profile_json || '{}');
      const r = await db.run('UPDATE patients SET age = ?, sex = ?, condition = ?, profile_json = ? WHERE id = ? AND user_id = ?', v2.age, v2.sex, v2.condition, profileJson, m[1], user.id);
      if (!r.changes) return send(res, 404, { error: 'Not found' });
      await audit(user.id, 'update_patient', 'patient', m[1]);
      const row = await db.get('SELECT id, reference, age, sex, condition, profile_json FROM patients WHERE id = ?', m[1]);
      return send(res, 200, { patient: { ...row, profile: (() => { try { return JSON.parse(row.profile_json || '{}'); } catch { return {}; } })() } });
    }
    if (m && req.method === 'DELETE') {
      const r = await db.run('DELETE FROM patients WHERE id = ? AND user_id = ?', m[1], user.id);
      if (!r.changes) return send(res, 404, { error: 'Not found' });
      await audit(user.id, 'delete_patient', 'patient', m[1]);
      return send(res, 200, { ok: true });
    }

    if (p === '/api/assessments' && req.method === 'GET') {
      const rows = await db.all('SELECT a.*, p.reference, p.age AS p_age, p.sex AS p_sex, p.condition AS p_condition, p.profile_json AS p_profile_json FROM assessments a JOIN patients p ON p.id = a.patient_id WHERE a.user_id = ? ORDER BY a.created_at DESC', user.id);
      return send(res, 200, { assessments: rows.map(shapeAssessment) });
    }
    if (p === '/api/assessments' && req.method === 'POST') {
      const b = await readJson(req);
      const patient = await db.get('SELECT id FROM patients WHERE id = ? AND user_id = ?', String(b.patientId || ''), user.id);
      if (!patient) return send(res, 404, { error: 'Patient not found.' });
      const result = pgx.assess(b.diplotype, b.drug, b.gene || 'CYP2C19');
      if (result.status !== 'ok') return send(res, 422, { error: result.message, status: result.status });
      const id = uid();
      await db.run('INSERT INTO assessments (id,user_id,patient_id,diplotype,drug,result_json,rule_version) VALUES (?,?,?,?,?,?,?)',
        id, user.id, patient.id, result.diplotype, result.drug, JSON.stringify(result), result.ruleVersion);
      await audit(user.id, 'create_assessment', 'assessment', id);
      return send(res, 201, { assessment: await loadAssessment(id, user.id) });
    }
    m = p.match(/^\/api\/assessments\/([\w-]+)$/);
    if (m && req.method === 'GET') {
      const a = await loadAssessment(m[1], user.id);
      return a ? send(res, 200, { assessment: a }) : send(res, 404, { error: 'Not found' });
    }
    m = p.match(/^\/api\/assessments\/([\w-]+)\/explain$/);
    if (m && req.method === 'POST') {
      const a = await loadAssessment(m[1], user.id);
      if (!a) return send(res, 404, { error: 'Not found' });
      if (limited('ai:' + user.id, 10, 60_000)) return send(res, 429, { error: 'Too many AI requests. Wait a minute.' });
      if (!aiAvailable()) {
        await db.run("UPDATE assessments SET ai_status='unavailable' WHERE id = ?", a.id);
        return send(res, 200, { assessment: await loadAssessment(a.id, user.id) });
      }
      try {
        const text = await explain(a.result);
        await db.run("UPDATE assessments SET ai_status='ok', ai_explanation=?, ai_model=? WHERE id = ?", text, aiModel(), a.id);
        await audit(user.id, 'ai_explanation', 'assessment', a.id);
      } catch (e) {
        console.error('AI error:', e.message); // no patient data in logs
        await db.run("UPDATE assessments SET ai_status='failed' WHERE id = ?", a.id);
      }
      return send(res, 200, { assessment: await loadAssessment(a.id, user.id) });
    }
    return send(res, 404, { error: 'Not found' });
  }



  const server = http.createServer(async (req, res) => {
    try { await handle(req, res); }
    catch (e) {
      if (e.message === 'bad_json') return send(res, 400, { error: 'Invalid JSON.' });
      if (e.message === 'too_large') return send(res, 413, { error: 'Request too large.' });
      console.error('Server error:', e.message);
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' });
    }
  });
  server.ready = ready;
  server.closeDatabase = () => db.close();
  return server;
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp(process.env.DB_FILE || path.join(__dirname, 'data.db'));
  app.ready.then(() => {
    app.listen(port, () => {
      console.log(`MEDI-MATCH AI running at http://localhost:${port}`);
      console.log(process.env.DATABASE_URL ? 'Database: PostgreSQL' : 'Database: local SQLite');
      console.log(process.env.GEMINI_API_KEY
        ? 'AI explanations: configured'
        : 'AI explanations: NOT configured (add GEMINI_API_KEY to .env)');
    });
  }).catch((e) => {
    console.error('Database startup failed:', e.message);
    process.exit(1);
  });
}
