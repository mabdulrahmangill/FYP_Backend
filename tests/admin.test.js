/** Admin panel (FR-14, FR-15, UC-13) + access-control inverse requirements (SRS 3.6). */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { setupDb, teardownDb, getApp, request, registerUser, auth, completeEmployer, completeStudent, postTask, PASSWORD, uniqueEmail } from './helpers.js';

let app, admin, emp, stu, task;
before(async () => {
  await setupDb();
  app = await getApp();
  const { User } = await import('../src/models/index.js');
  const email = uniqueEmail('admin');
  await User.create({ fullName: 'Root Admin', email, role: 'admin', passwordHash: await bcrypt.hash(PASSWORD, 10) });
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  admin = { token: login.body.data.token, user: login.body.data.user };
  emp = await registerUser(app, 'employer', { fullName: 'Moderated Employer' });
  await completeEmployer(app, emp.token);
  stu = await registerUser(app, 'student', { fullName: 'Moderated Student' });
  await completeStudent(app, stu.token);
  task = (await postTask(app, emp.token, { title: 'Inappropriate task to moderate' })).body.data;
});
after(teardownDb);

describe('Admin access & analytics', () => {
  test('admin can log in with a seeded account and see stats', async () => {
    const res = await request(app).get('/api/admin/stats').set(auth(admin.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.students, 1);
    assert.equal(res.body.data.employers, 1);
    assert.equal(res.body.data.tasks, 1);
    assert.ok(Array.isArray(res.body.data.topSkills));
  });

  test('non-admins get 403, anonymous gets 401', async () => {
    assert.equal((await request(app).get('/api/admin/users').set(auth(emp.token))).status, 403);
    assert.equal((await request(app).get('/api/admin/users').set(auth(stu.token))).status, 403);
    assert.equal((await request(app).get('/api/admin/users')).status, 401);
  });

  test('user list supports search, role filter, sorting and pagination', async () => {
    const all = await request(app).get('/api/admin/users?limit=2&page=1&sort=fullName&order=asc').set(auth(admin.token));
    assert.equal(all.body.data.items.length, 2);
    assert.equal(all.body.data.pagination.total, 3);
    const q = await request(app).get('/api/admin/users?q=moderated student').set(auth(admin.token));
    assert.equal(q.body.data.items.length, 1);
    const role = await request(app).get('/api/admin/users?role=employer').set(auth(admin.token));
    assert.ok(role.body.data.items.every((u) => u.role === 'employer'));
    assert.ok(role.body.data.items.every((u) => u.passwordHash === undefined));
  });
});

describe('User moderation', () => {
  test('deactivated users cannot log in or use an existing token; reactivation restores access', async () => {
    const off = await request(app).patch(`/api/admin/users/${stu.user._id}/status`).set(auth(admin.token)).send({ isActive: false });
    assert.equal(off.status, 200);
    const login = await request(app).post('/api/auth/login').send({ email: stu.email, password: PASSWORD });
    assert.equal(login.status, 403);
    assert.equal((await request(app).get('/api/auth/me').set(auth(stu.token))).status, 403);
    await request(app).patch(`/api/admin/users/${stu.user._id}/status`).set(auth(admin.token)).send({ isActive: true });
    assert.equal((await request(app).post('/api/auth/login').send({ email: stu.email, password: PASSWORD })).status, 200);
  });

  test('bulk deactivate / activate', async () => {
    const r = await request(app).post('/api/admin/users/bulk').set(auth(admin.token)).send({ ids: [stu.user._id, emp.user._id], action: 'deactivate' });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.updated, 2);
    const back = await request(app).post('/api/admin/users/bulk').set(auth(admin.token)).send({ ids: [stu.user._id, emp.user._id], action: 'activate' });
    assert.equal(back.body.data.updated, 2);
    assert.equal((await request(app).post('/api/admin/users/bulk').set(auth(admin.token)).send({ ids: [], action: 'activate' })).status, 400);
  });

  test('admin accounts cannot be deactivated or deleted', async () => {
    assert.equal((await request(app).patch(`/api/admin/users/${admin.user._id}/status`).set(auth(admin.token)).send({ isActive: false })).status, 400);
    assert.equal((await request(app).delete(`/api/admin/users/${admin.user._id}`).set(auth(admin.token))).status, 403);
  });

  test('deleting a user removes the account and related data but keeps the audit trail', async () => {
    const victim = await registerUser(app, 'student');
    const res = await request(app).delete(`/api/admin/users/${victim.user._id}`).set(auth(admin.token));
    assert.equal(res.status, 200);
    const { User, StudentProfile } = await import('../src/models/index.js');
    assert.equal(await User.findById(victim.user._id), null);
    assert.equal(await StudentProfile.findOne({ userId: victim.user._id }), null);
    assert.equal((await request(app).post('/api/auth/login').send({ email: victim.email, password: PASSWORD })).status, 401);
  });
});

describe('Task / review moderation & audit log', () => {
  test('admin can view all tasks and applications', async () => {
    const t = await request(app).get('/api/admin/tasks?q=moderate').set(auth(admin.token));
    assert.equal(t.body.data.items.length, 1);
    assert.equal(t.body.data.items[0].employer.companyName, 'Acme Labs');
    assert.equal((await request(app).get('/api/admin/applications').set(auth(admin.token))).status, 200);
    assert.equal((await request(app).get('/api/admin/reviews').set(auth(admin.token))).status, 200);
  });

  test('admin can close, then remove an inappropriate task (and applications)', async () => {
    const t2 = (await postTask(app, emp.token, { title: 'Spam task two' })).body.data;
    await request(app).post('/api/applications').set(auth(stu.token)).send({ taskId: t2._id, proposal: 'My application for the spam task.' });
    assert.equal((await request(app).patch(`/api/admin/tasks/${t2._id}/close`).set(auth(admin.token))).status, 200);
    assert.equal((await request(app).delete(`/api/admin/tasks/${t2._id}`).set(auth(admin.token))).status, 200);
    const { Application } = await import('../src/models/index.js');
    assert.equal(await Application.countDocuments({ taskId: t2._id }), 0);
    assert.equal((await request(app).get(`/api/tasks/${t2._id}`)).status, 404);
  });

  test('bulk task close and delete', async () => {
    const a = (await postTask(app, emp.token, { title: 'Bulk one' })).body.data;
    const b = (await postTask(app, emp.token, { title: 'Bulk two' })).body.data;
    assert.equal((await request(app).post('/api/admin/tasks/bulk').set(auth(admin.token)).send({ ids: [a._id, b._id], action: 'close' })).status, 200);
    assert.equal((await request(app).get(`/api/tasks/${a._id}`)).body.data.status, 'Closed');
    assert.equal((await request(app).post('/api/admin/tasks/bulk').set(auth(admin.token)).send({ ids: [a._id, b._id], action: 'delete' })).status, 200);
    assert.equal((await request(app).get(`/api/tasks/${b._id}`)).status, 404);
  });

  test('review moderation removes the review and its portfolio entry', async () => {
    const t = (await postTask(app, emp.token, { title: 'Review moderation task' })).body.data;
    const ap = (await request(app).post('/api/applications').set(auth(stu.token)).send({ taskId: t._id, proposal: 'Applying for review moderation task.' })).body.data;
    await request(app).post(`/api/tasks/${t._id}/assign`).set(auth(emp.token)).send({ applicationId: ap._id });
    const sub = (await request(app).post('/api/submissions').set(auth(stu.token)).field('taskId', t._id).field('githubLink', 'https://github.com/a/b')).body.data;
    const rev = (await request(app).post('/api/reviews').set(auth(emp.token)).send({ submissionId: sub._id, rating: 1, feedback: 'abusive feedback', decision: 'Accepted' })).body.data;
    assert.equal((await request(app).get('/api/students/me/portfolio').set(auth(stu.token))).body.data.entries.length, 1);
    assert.equal((await request(app).delete(`/api/admin/reviews/${rev._id}`).set(auth(admin.token))).status, 200);
    assert.equal((await request(app).get('/api/students/me/portfolio').set(auth(stu.token))).body.data.entries.length, 0);
  });

  test('every admin action is recorded in the audit log', async () => {
    const res = await request(app).get('/api/admin/audit-logs?limit=50').set(auth(admin.token));
    assert.equal(res.status, 200);
    const actions = res.body.data.items.map((l) => l.action);
    for (const a of ['USER_DEACTIVATED', 'USER_ACTIVATED', 'USER_DELETED', 'TASK_REMOVED', 'TASK_CLOSED', 'REVIEW_REMOVED']) {
      assert.ok(actions.includes(a), `missing audit action ${a}`);
    }
    assert.ok(res.body.data.items.every((l) => l.adminName === 'Root Admin'));
  });
});

describe('Inverse requirements (SRS 3.6) & ownership', () => {
  test('student cannot post tasks; employer cannot apply or create portfolio', async () => {
    assert.equal((await postTask(app, stu.token)).status, 403);
    assert.equal((await request(app).post('/api/applications').set(auth(emp.token)).send({ taskId: task._id, proposal: 'employer applying here' })).status, 403);
    assert.equal((await request(app).get('/api/students/me/portfolio').set(auth(emp.token))).status, 403);
  });

  test("an employer cannot touch another employer's task or see its applicants", async () => {
    const other = await registerUser(app, 'employer'); await completeEmployer(app, other.token, 'Other Co');
    assert.equal((await request(app).put(`/api/tasks/${task._id}`).set(auth(other.token)).send({ title: 'Hijacked' })).status, 403);
    assert.equal((await request(app).delete(`/api/tasks/${task._id}`).set(auth(other.token))).status, 403);
    assert.equal((await request(app).post(`/api/tasks/${task._id}/close`).set(auth(other.token))).status, 403);
    assert.equal((await request(app).get(`/api/tasks/${task._id}/applications`).set(auth(other.token))).status, 403);
    assert.equal((await request(app).post(`/api/tasks/${task._id}/assign`).set(auth(other.token)).send({ studentId: stu.user._id })).status, 403);
  });

  test("a student cannot read someone else's submission", async () => {
    const emp2 = await registerUser(app, 'employer'); await completeEmployer(app, emp2.token);
    const s2 = await registerUser(app, 'student'); const s3 = await registerUser(app, 'student');
    const t = (await postTask(app, emp2.token)).body.data;
    const ap = (await request(app).post('/api/applications').set(auth(s2.token)).send({ taskId: t._id, proposal: 'My application text here.' })).body.data;
    await request(app).post(`/api/tasks/${t._id}/assign`).set(auth(emp2.token)).send({ applicationId: ap._id });
    const sub = (await request(app).post('/api/submissions').set(auth(s2.token)).field('taskId', t._id).field('githubLink', 'https://github.com/a/b')).body.data;
    assert.equal((await request(app).get(`/api/submissions/${sub._id}`).set(auth(s2.token))).status, 200);
    assert.equal((await request(app).get(`/api/submissions/${sub._id}`).set(auth(emp2.token))).status, 200);
    assert.equal((await request(app).get(`/api/submissions/${sub._id}`).set(auth(s3.token))).status, 403);
  });
});
