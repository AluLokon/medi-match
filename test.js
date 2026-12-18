// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const { assess, phenotypeForDiplotype } = require('./pgx');
const { createApp } = require('./server');

test('CYP2C19 genotype to phenotype (CPIC 2022)', () => {
  const cases = [['*1/*1','Normal Metabolizer'],['*1/*17','Rapid Metabolizer'],['*17/*17','Ultrarapid Metabolizer'],
    ['*1/*2','Intermediate Metabolizer'],['*1/*3','Intermediate Metabolizer'],['*2/*17','Likely Intermediate Metabolizer'],
    ['*3/*17','Likely Intermediate Metabolizer'],['*2/*2','Poor Metabolizer'],['*2/*3','Poor Metabolizer'],['*3/*3','Poor Metabolizer']];
  for (const [d, p] of cases) assert.strictEqual(phenotypeForDiplotype(d), p, d);
  assert.strictEqual(phenotypeForDiplotype('*1/*99'), null);
  assert.strictEqual(phenotypeForDiplotype('*1'), null);
  assert.strictEqual(phenotypeForDiplotype(undefined), null);
});

test('every phenotype has a clopidogrel rule with evidence', () => {
  for (const d of ['*1/*1','*1/*17','*17/*17','*1/*2','*2/*17','*2/*2']) {
    const r = assess(d, 'Clopidogrel');
    assert.strictEqual(r.status, 'ok');
    assert.ok(r.evidence.url.includes('PMC9287492'));
    assert.ok(r.recommendation && r.ruleVersion);
  }
});

test('every enabled drug has a cited rule for every genotype', () => {
  const { GENOTYPES, SUPPORTED_DRUGS } = require('./pgx');
  assert.strictEqual(SUPPORTED_DRUGS.length, 6);
  for (const drug of SUPPORTED_DRUGS) for (const g of GENOTYPES) {
    const r = assess(g.diplotype, drug);
    assert.strictEqual(r.status, 'ok', `${drug} ${g.diplotype}`);
    assert.ok(r.recommendation && r.implication && r.strength, `${drug} ${g.diplotype}`);
    assert.ok(r.evidence.url.startsWith('https://pmc.ncbi.nlm.nih.gov/articles/PMC'));
    assert.ok(['standard', 'adjust', 'alternative'].includes(r.category));
    assert.ok(r.limitations.length >= 3);
  }
});

test('spot checks against the CPIC tables', () => {
  assert.match(assess('*17/*17', 'Omeprazole').recommendation, /100%/);
  assert.match(assess('*2/*2', 'Pantoprazole').recommendation, /standard starting daily dose/);
  assert.match(assess('*17/*17', 'Escitalopram').recommendation, /alternative antidepressant/);
  assert.match(assess('*2/*2', 'Citalopram').recommendation, /20 mg\/day/);
  assert.doesNotMatch(assess('*2/*2', 'Escitalopram').recommendation, /20 mg\/day/);
  assert.match(assess('*17/*17', 'Voriconazole').recommendation, /alternative agent/);
  assert.match(assess('*1/*1', 'Voriconazole').recommendation, /standard-of-care/);
  assert.strictEqual(assess('*2/*17', 'Omeprazole').phenotype, 'Likely Intermediate Metabolizer');
});

test('drugs that need another gene are refused with a reason', () => {
  for (const d of ['Sertraline', 'Amitriptyline']) {
    const r = assess('*1/*1', d);
    assert.strictEqual(r.status, 'no_verified_rule');
    assert.match(r.message, /CYP2B6|CYP2D6/);
  }
});

test('unsupported drug, genotype and missing data are not given recommendations', () => {
  assert.strictEqual(assess('*1/*1', 'Warfarin').status, 'no_verified_rule');
  assert.strictEqual(assess('*1/*99', 'Clopidogrel').status, 'unsupported_genotype');
  assert.strictEqual(assess(undefined, 'Clopidogrel').status, 'missing_data');
});

test('full flow through the API', async (t) => {
  delete process.env.GEMINI_API_KEY;
  const server = createApp(':memory:');
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  t.after(() => server.close());

  const call = async (method, path, body, cookie) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };

  assert.strictEqual((await call('GET', '/api/health')).data.database, 'connected');
  assert.strictEqual((await call('GET', '/api/patients')).status, 401);

  const u1 = await call('POST', '/api/register', { name: 'Ann', email: 'ann@test.com', password: 'password123' });
  assert.strictEqual(u1.status, 201);
  assert.strictEqual((await call('POST', '/api/register', { name: 'Ann', email: 'ann@test.com', password: 'password123' })).status, 409);
  assert.strictEqual((await call('POST', '/api/register', { name: 'X', email: 'bad', password: 'password123' })).status, 400);
  assert.strictEqual((await call('POST', '/api/login', { email: 'ann@test.com', password: 'wrong-password' })).status, 401);

  assert.strictEqual((await call('POST', '/api/patients', { age: 40, sex: 'female', consent: false }, u1.cookie)).status, 400);
  assert.strictEqual((await call('POST', '/api/patients', { age: 999, sex: 'female', consent: true }, u1.cookie)).status, 400);
  const pat = await call('POST', '/api/patients', { age: 40, sex: 'female', condition: 'Acute coronary syndrome, post PCI', reference: 'MM-2026-1234', profile: { name: 'Demo Person', heightCm: '170', weightKg: '72', bloodGroup: 'O+', cyp2d6: '*1/*4' }, consent: true }, u1.cookie);
  assert.strictEqual(pat.status, 201);
  assert.strictEqual(pat.data.patient.reference, 'MM-2026-1234');
  assert.strictEqual(pat.data.patient.profile.heightCm, '170');
  const patientList = await call('GET', '/api/patients', null, u1.cookie);
  assert.strictEqual(patientList.data.patients[0].profile.weightKg, '72');
  assert.strictEqual((await call('PUT', `/api/patients/${pat.data.patient.id}`, { age: 41, sex: 'female', condition: '' }, u1.cookie)).data.patient.age, 41);
  const cfg = (await call('GET', '/api/config')).data;
  assert.strictEqual(cfg.genotypes.length, 10);
  assert.ok(cfg.genotypes.every((g) => g.phenotype));
  assert.deepStrictEqual(cfg.medications.filter((m) => m.enabled).map((m) => m.name), ['Clopidogrel', 'Omeprazole', 'Pantoprazole', 'Escitalopram', 'Citalopram', 'Voriconazole']);
  assert.ok(cfg.medications.filter((m) => !m.enabled).every((m) => m.reason));

  assert.strictEqual((await call('POST', '/api/assessments', { patientId: pat.data.patient.id, diplotype: '*1/*99', drug: 'Clopidogrel' }, u1.cookie)).status, 422);
  const asmt = await call('POST', '/api/assessments', { patientId: pat.data.patient.id, diplotype: '*2/*2', drug: 'Clopidogrel' }, u1.cookie);
  assert.strictEqual(asmt.status, 201);
  assert.strictEqual(asmt.data.assessment.result.phenotype, 'Poor Metabolizer');
  assert.strictEqual(asmt.data.assessment.result.category, 'alternative');
  assert.strictEqual(asmt.data.assessment.patient.age, 41);
  assert.strictEqual(asmt.data.assessment.patient.profile.name, 'Demo Person');
  assert.strictEqual(asmt.data.assessment.patient.profile.cyp2d6, '*1/*4');
  assert.strictEqual((await call('POST', '/api/assessments', { patientId: pat.data.patient.id, diplotype: '*1/*1', drug: 'Sertraline' }, u1.cookie)).status, 422);
  const ppi = await call('POST', '/api/assessments', { patientId: pat.data.patient.id, diplotype: '*1/*17', drug: 'Omeprazole' }, u1.cookie);
  assert.strictEqual(ppi.status, 201);
  assert.strictEqual(ppi.data.assessment.result.category, 'adjust');

  // AI must be honestly unavailable without a key
  const ex = await call('POST', `/api/assessments/${asmt.data.assessment.id}/explain`, null, u1.cookie);
  assert.strictEqual(ex.data.assessment.ai.status, 'unavailable');
  assert.strictEqual(ex.data.assessment.ai.explanation, null);

  // A second user cannot see the first user's data
  const u2 = await call('POST', '/api/register', { name: 'Bob', email: 'bob@test.com', password: 'password123' });
  assert.strictEqual((await call('GET', `/api/assessments/${asmt.data.assessment.id}`, null, u2.cookie)).status, 404);
  assert.strictEqual((await call('DELETE', `/api/patients/${pat.data.patient.id}`, null, u2.cookie)).status, 404);
  assert.strictEqual((await call('PUT', `/api/patients/${pat.data.patient.id}`, { age: 5, sex: 'male' }, u2.cookie)).status, 404);
  assert.strictEqual((await call('POST', '/api/assessments', { patientId: pat.data.patient.id, diplotype: '*1/*1', drug: 'Clopidogrel' }, u2.cookie)).status, 404);
  assert.strictEqual((await call('GET', '/api/assessments', null, u2.cookie)).data.assessments.length, 0);

  // Deleting a patient removes their assessments
  assert.strictEqual((await call('DELETE', `/api/patients/${pat.data.patient.id}`, null, u1.cookie)).status, 200);
  assert.strictEqual((await call('GET', '/api/assessments', null, u1.cookie)).data.assessments.length, 0);

  // Logout ends the session
  await call('POST', '/api/logout', null, u1.cookie);
  assert.strictEqual((await call('GET', '/api/me', null, u1.cookie)).data.user, null);
});


test('CYP2D6 phenotype module handles supported alleles and copy-number examples', () => {
  const { extraGenePhenotype } = require('./pgx');
  assert.strictEqual(extraGenePhenotype('CYP2D6','*1/*1').phenotype, 'Normal Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2D6','*1/*4').phenotype, 'Intermediate Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2D6','*4/*4').phenotype, 'Poor Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2D6','*1x3/*1').phenotype, 'Ultrarapid Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2D6','*1xN/*4').status, 'indeterminate');
  assert.strictEqual(extraGenePhenotype('CYP2D6','*1/*99'), null);
});

test('CYP2C9 phenotype module handles only supported alleles', () => {
  const { extraGenePhenotype } = require('./pgx');
  assert.strictEqual(extraGenePhenotype('CYP2C9','*1/*1').phenotype, 'Normal Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2C9','*1/*2').phenotype, 'Intermediate Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2C9','*2/*3').phenotype, 'Poor Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2C9','*1/*8').phenotype, 'Intermediate Metabolizer');
  assert.strictEqual(extraGenePhenotype('CYP2C9','*1/*5').phenotype, 'Intermediate Metabolizer');
});

test('new genes provide phenotype interpretation only, never invented drug advice', () => {
  for (const [gene,diplotype] of [['CYP2D6','*1/*4'],['CYP2C9','*1/*3'],['TPMT','*1/*3A'],['NUDT15','*1/*3'],['DPYD','*1/*2A'],['VKORC1','G/A']]) {
    const r = assess(diplotype,'Warfarin',gene);
    assert.strictEqual(r.status,'ok');
    assert.strictEqual(r.gene,gene);
    assert.strictEqual(r.category,'informational');
    assert.match(r.recommendation,/No drug-specific recommendation/);
  }
});


test('expanded CYP2C19 allele interpretation preserves uncertain results', () => {
  assert.strictEqual(phenotypeForDiplotype('*1/*9'), 'Likely Intermediate Metabolizer');
  assert.strictEqual(phenotypeForDiplotype('*2/*9'), 'Likely Poor Metabolizer');
  assert.strictEqual(phenotypeForDiplotype('*1/*12'), 'Indeterminate');
});

test('TPMT and NUDT15 use 2025 categorical phenotype mapping', () => {
  const { extraGenePhenotype } = require('./pgx');
  assert.strictEqual(extraGenePhenotype('TPMT','*1/*8').phenotype, 'Normal Metabolizer');
  assert.strictEqual(extraGenePhenotype('TPMT','*1/*3A').phenotype, 'Intermediate Metabolizer');
  assert.strictEqual(extraGenePhenotype('TPMT','*3A/*3A').phenotype, 'Poor Metabolizer');
  assert.strictEqual(extraGenePhenotype('TPMT','*3A/*8').phenotype, 'Possible Intermediate Metabolizer');
  assert.strictEqual(extraGenePhenotype('NUDT15','*1/*5').phenotype, 'Normal Metabolizer');
  assert.strictEqual(extraGenePhenotype('NUDT15','*1/*3').phenotype, 'Intermediate Metabolizer');
  assert.strictEqual(extraGenePhenotype('NUDT15','*3/*5').phenotype, 'Poor Metabolizer');
  assert.strictEqual(extraGenePhenotype('NUDT15','*1/*12').status, 'indeterminate');
});

test('DPYD activity and VKORC1 sensitivity are informational only', () => {
  const { extraGenePhenotype } = require('./pgx');
  assert.strictEqual(extraGenePhenotype('DPYD','*1/HapB3').phenotype, 'Intermediate Activity');
  assert.strictEqual(extraGenePhenotype('DPYD','*2A/*2A').phenotype, 'Poor Activity');
  assert.strictEqual(extraGenePhenotype('VKORC1','G/G').phenotype, 'Reference sensitivity');
  assert.strictEqual(extraGenePhenotype('VKORC1','G/A').phenotype, 'Increased sensitivity');
  assert.strictEqual(extraGenePhenotype('VKORC1','A/A').phenotype, 'Higher sensitivity');
});

test('CYP2C19 uncertain and likely-poor phenotypes never crash or receive a drug rule', () => {
  assert.strictEqual(assess('*1/*12','Clopidogrel').status, 'indeterminate');
  assert.strictEqual(assess('*2/*9','Clopidogrel').status, 'indeterminate');
});

test('Super Admin has separate login and protected cross-account dashboard', async (t) => {
  const oldEmail = process.env.ADMIN_EMAIL, oldPassword = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_EMAIL = 'root@example.test';
  process.env.ADMIN_PASSWORD = 'StrongTestPassword!123';
  const app = createApp(':memory:');
  await new Promise((resolve) => app.listen(0, resolve));
  const base = `http://localhost:${app.address().port}`;
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    if (oldEmail === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = oldEmail;
    if (oldPassword === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = oldPassword;
  });
  const call = async (method, path, body, cookie) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type':'application/json', ...(cookie ? { Cookie:cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status:r.status, data:await r.json(), cookie:(r.headers.get('set-cookie')||'').split(';')[0] };
  };
  assert.strictEqual((await call('GET','/api/admin/dashboard')).status,401);
  assert.strictEqual((await call('POST','/api/admin/login',{email:'root@example.test',password:'bad'})).status,401);
  const login = await call('POST','/api/admin/login',{email:'root@example.test',password:'StrongTestPassword!123'});
  assert.strictEqual(login.status,200);
  assert.strictEqual((await call('GET','/api/admin/dashboard',null,login.cookie)).data.counts.patients,0);
  assert.strictEqual((await call('GET','/api/admin/patients',null,login.cookie)).status,200);
  assert.strictEqual((await call('GET','/api/admin/me',null,login.cookie)).data.admin.email,'root@example.test');
  assert.strictEqual((await call('POST','/api/admin/logout',null,login.cookie)).status,200);
  assert.strictEqual((await call('GET','/api/admin/dashboard',null,login.cookie)).status,401);
});
