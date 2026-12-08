import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { setupDb, teardownDb, getApp, request, registerUser, auth, uniqueEmail, PASSWORD } from './helpers.js';

let app;
before(async () => { await setupDb(); app = await getApp(); });
after(teardownDb);

describe('FR-01 registration', () => {
  test('registers a student, returns JWT and never exposes the password hash', async () => {
    const res = await request(app).post('/api/auth/register').send({ fullName: 'Aisha Khan', email: uniqueEmail(), password: PASSWORD, role: 'student' });
    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.token);
    assert.equal(res.body.data.user.role, 'student');
    assert.equal(res.body.data.user.passwordHash, undefined);
    assert.equal(res.body.data.user.password, undefined);
  });

  test('stores the password as a bcrypt hash with salt factor >= 10', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ fullName: 'Hash Check', email, password: PASSWORD, role: 'employer' });
    const { User } = await import('../src/models/index.js');
    const u = await User.findOne({ email }).select('+passwordHash');
    assert.match(u.passwordHash, /^\$2[aby]\$\d{2}\$/);
    assert.ok(Number(u.passwordHash.split('$')[2]) >= 10);
    assert.equal(await bcrypt.compare(PASSWORD, u.passwordHash), true);
  });

  test('rejects duplicate email with the exact SRS message', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ fullName: 'First', email, password: PASSWORD, role: 'student' });
    const res = await request(app).post('/api/auth/register').send({ fullName: 'Second', email: email.toUpperCase(), password: PASSWORD, role: 'student' });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Email already registered.');
  });

  test('validates fields: weak password, bad email, missing name', async () => {
    const weak = await request(app).post('/api/auth/register').send({ fullName: 'Weak', email: uniqueEmail(), password: 'abc', role: 'student' });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.success, false);
    assert.ok(weak.body.errors.some((e) => e.field === 'password'));

    const badEmail = await request(app).post('/api/auth/register').send({ fullName: 'X Y', email: 'not-an-email', password: PASSWORD, role: 'student' });
    assert.equal(badEmail.status, 400);
    assert.ok(badEmail.body.errors.some((e) => e.field === 'email'));

    const noName = await request(app).post('/api/auth/register').send({ email: uniqueEmail(), password: PASSWORD, role: 'student' });
    assert.equal(noName.status, 400);
  });

  test('public registration can never create an admin', async () => {
    const res = await request(app).post('/api/auth/register').send({ fullName: 'Evil Admin', email: uniqueEmail(), password: PASSWORD, role: 'admin' });
    assert.equal(res.status, 400);
  });

  test('ignores injected role/isActive fields (mass-assignment safe)', async () => {
    const email = uniqueEmail();
    const res = await request(app).post('/api/auth/register').send({ fullName: 'Mass Assign', email, password: PASSWORD, role: 'student', isActive: false, profileComplete: true });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.user.isActive, true);
    assert.equal(res.body.data.user.profileComplete, false);
  });
});

describe('FR-02 login / JWT', () => {
  test('logs in with correct credentials', async () => {
    const { email } = await registerUser(app, 'student');
    const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
    assert.equal(res.status, 200);
    assert.ok(res.body.data.token);
    assert.equal(res.body.data.profile.skills.length, 0);
  });

  test("wrong password -> 'Invalid credentials.' and unknown email gives the same answer", async () => {
    const { email } = await registerUser(app, 'student');
    const wrong = await request(app).post('/api/auth/login').send({ email, password: 'WrongPass1' });
    const unknown = await request(app).post('/api/auth/login').send({ email: uniqueEmail('ghost'), password: PASSWORD });
    for (const r of [wrong, unknown]) {
      assert.equal(r.status, 401);
      assert.equal(r.body.message, 'Invalid credentials.');
    }
  });

  test('NoSQL injection in login body is neutralised', async () => {
    await registerUser(app, 'student');
    const res = await request(app).post('/api/auth/login').send({ email: { $gt: '' }, password: { $gt: '' } });
    assert.equal(res.status, 400);
  });

  test('NoSQL operators in query strings are stripped', async () => {
    const res = await request(app).get('/api/tasks?category[$ne]=x&q[$regex]=.*');
    assert.equal(res.status, 200);
  });

  test('protected routes: missing token 401, garbage token 401, valid token 200', async () => {
    assert.equal((await request(app).get('/api/auth/me')).status, 401);
    assert.equal((await request(app).get('/api/auth/me').set(auth('garbage.token.value'))).status, 401);
    const { token } = await registerUser(app, 'employer');
    const ok = await request(app).get('/api/auth/me').set(auth(token));
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.user.role, 'employer');
  });

  test('expired token is rejected with 401', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const { user } = await registerUser(app, 'student');
    const token = jwt.sign({ id: user._id, role: 'student' }, process.env.JWT_SECRET, { expiresIn: -10 });
    assert.equal((await request(app).get('/api/auth/me').set(auth(token))).status, 401);
  });

  test('token signed with another secret is rejected', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const { user } = await registerUser(app, 'student');
    const token = jwt.sign({ id: user._id, role: 'admin' }, 'some-other-secret');
    assert.equal((await request(app).get('/api/auth/me').set(auth(token))).status, 401);
  });

  test('logout acknowledges (token discarded client-side)', async () => {
    const { token } = await registerUser(app, 'student');
    const res = await request(app).post('/api/auth/logout').set(auth(token));
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
  });
});

describe('FR-03/FR-07 role-based access control', () => {
  test('student cannot reach employer or admin endpoints (403)', async () => {
    const { token } = await registerUser(app, 'student');
    assert.equal((await request(app).get('/api/tasks/mine').set(auth(token))).status, 403);
    assert.equal((await request(app).get('/api/admin/stats').set(auth(token))).status, 403);
    assert.equal((await request(app).get('/api/employers/me/profile').set(auth(token))).status, 403);
  });

  test('employer cannot reach student or admin endpoints (403)', async () => {
    const { token } = await registerUser(app, 'employer');
    assert.equal((await request(app).get('/api/applications/mine').set(auth(token))).status, 403);
    assert.equal((await request(app).get('/api/ai/recommendations').set(auth(token))).status, 403);
    assert.equal((await request(app).get('/api/admin/users').set(auth(token))).status, 403);
  });

  test('unknown API route returns 404 JSON', async () => {
    const res = await request(app).get('/api/does-not-exist');
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
  });

  test('health endpoint works and uses the standard envelope', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['data', 'message', 'success']);
  });
});
