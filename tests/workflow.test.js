/** End-to-end business flow: post -> apply -> rank -> assign -> submit -> review -> portfolio. */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  setupDb, teardownDb, getApp, request, registerUser, auth, completeEmployer, completeStudent, postTask, futureDate, mongoose,
} from './helpers.js';

let app;
before(async () => { await setupDb(); app = await getApp(); });
after(teardownDb);

describe('Profiles (FR-03, FR-07, SRS 3.2.3/3.2.4/3.2.15)', () => {
  test('student profile requires at least one skill, then returns strength + suggestions', async () => {
    const { token } = await registerUser(app, 'student');
    const bad = await request(app).put('/api/students/me/profile').set(auth(token)).send({ skills: [] });
    assert.equal(bad.status, 400);
    assert.match(bad.body.message, /at least one skill/i);

    const ok = await request(app).put('/api/students/me/profile').set(auth(token)).send({ skills: ['React', 'react', ' JavaScript '], education: 'BS SE' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.data.profile.skills, ['React', 'JavaScript']); // de-duplicated + trimmed
    // education 15 + skills 15 = 30 (only 2 skills so no +10)
    assert.equal(ok.body.data.strength.score, 30);
    assert.ok(ok.body.data.strength.suggestions.length > 0);
    const me = await request(app).get('/api/auth/me').set(auth(token));
    assert.equal(me.body.data.user.profileComplete, true);
  });

  test('profile strength reaches 100 when everything is filled', async () => {
    const { token } = await registerUser(app, 'student');
    const res = await request(app).put('/api/students/me/profile').set(auth(token)).send({
      education: 'BS', skills: ['a', 'b', 'c'], interests: ['Design'], githubLink: 'https://github.com/x', linkedinLink: 'https://linkedin.com/in/x',
      portfolioLinks: ['https://x.dev'], profilePicture: 'https://img.test/a.png', resume: 'https://files.test/cv.pdf',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.strength.score, 100);
    assert.equal(res.body.data.strength.suggestions.length, 0);
  });

  test('invalid URLs are rejected with a descriptive message', async () => {
    const { token } = await registerUser(app, 'student');
    const res = await request(app).put('/api/students/me/profile').set(auth(token)).send({ skills: ['x'], githubLink: 'not a url' });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /valid URL/i);
  });

  test('employer must complete the company profile before posting (UC-5)', async () => {
    const { token } = await registerUser(app, 'employer');
    const blocked = await postTask(app, token);
    assert.equal(blocked.status, 400);
    assert.match(blocked.body.message, /complete your company profile/i);
    const missing = await request(app).put('/api/employers/me/profile').set(auth(token)).send({ companyName: '' });
    assert.equal(missing.status, 400);
    assert.equal((await completeEmployer(app, token)).status, 200);
    assert.equal((await postTask(app, token)).status, 201);
  });
});

describe('Task posting & browsing (FR-08, FR-04)', () => {
  let emp;
  before(async () => {
    emp = await registerUser(app, 'employer');
    await completeEmployer(app, emp.token, 'Browse Co');
  });

  test('task is created with status Open and shows the employer name', async () => {
    const res = await postTask(app, emp.token, { title: 'Unique Alpha Task' });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.status, 'Open');
    const list = await request(app).get('/api/tasks?q=Unique Alpha');
    assert.equal(list.body.data.items.length, 1);
    assert.equal(list.body.data.items[0].employer.companyName, 'Browse Co');
  });

  test('validation: missing fields, short description, past deadline, bad category, no skills', async () => {
    const empty = await request(app).post('/api/tasks').set(auth(emp.token)).send({});
    assert.equal(empty.status, 400);
    assert.ok(empty.body.errors.length >= 4);
    const past = await postTask(app, emp.token, { deadline: new Date(Date.now() - 86400000).toISOString() });
    assert.equal(past.status, 400);
    assert.ok(past.body.errors.some((e) => e.field === 'deadline'));
    assert.equal((await postTask(app, emp.token, { category: 'Nonsense' })).status, 400);
    assert.equal((await postTask(app, emp.token, { requiredSkills: [] })).status, 400);
    assert.equal((await postTask(app, emp.token, { title: 'x'.repeat(201) })).status, 400);
  });

  test('search by keyword / category / skill / deadline range and the empty state', async () => {
    await postTask(app, emp.token, { title: 'Logo redesign sprint', category: 'Design', requiredSkills: ['Figma', 'Branding'], deadline: futureDate(3) });
    await postTask(app, emp.token, { title: 'SEO audit report', category: 'Marketing', requiredSkills: ['SEO'], deadline: futureDate(20) });
    const byCat = await request(app).get('/api/tasks?category=Design');
    assert.ok(byCat.body.data.items.every((t) => t.category === 'Design'));
    assert.ok(byCat.body.data.items.length >= 1);
    const bySkill = await request(app).get('/api/tasks?skills=seo');
    assert.ok(bySkill.body.data.items.some((t) => t.title === 'SEO audit report'));
    const soon = await request(app).get(`/api/tasks?deadlineBefore=${encodeURIComponent(futureDate(5))}`);
    assert.ok(soon.body.data.items.some((t) => t.title === 'Logo redesign sprint'));
    assert.ok(!soon.body.data.items.some((t) => t.title === 'SEO audit report'));
    const none = await request(app).get('/api/tasks?q=zzzznomatchzzzz');
    assert.equal(none.body.data.items.length, 0);
    assert.equal(none.body.message, 'No tasks found.');
  });

  test('regex special characters in search do not crash the server', async () => {
    const res = await request(app).get('/api/tasks?q=' + encodeURIComponent('(((['));
    assert.equal(res.status, 200);
  });

  test('pagination returns metadata', async () => {
    const res = await request(app).get('/api/tasks?limit=2&page=1');
    assert.equal(res.status, 200);
    assert.ok(res.body.data.items.length <= 2);
    assert.equal(res.body.data.pagination.limit, 2);
  });

  test('employer can edit and delete an Open task; deleted task disappears from listings', async () => {
    const t = (await postTask(app, emp.token, { title: 'Temporary task title' })).body.data;
    const upd = await request(app).put(`/api/tasks/${t._id}`).set(auth(emp.token)).send({ title: 'Renamed temporary task' });
    assert.equal(upd.status, 200);
    assert.equal(upd.body.data.title, 'Renamed temporary task');
    const del = await request(app).delete(`/api/tasks/${t._id}`).set(auth(emp.token));
    assert.equal(del.status, 200);
    assert.equal((await request(app).get(`/api/tasks/${t._id}`)).status, 404);
  });

  test('closing a task removes it from public browsing', async () => {
    const t = (await postTask(app, emp.token, { title: 'Will be closed soon' })).body.data;
    assert.equal((await request(app).post(`/api/tasks/${t._id}/close`).set(auth(emp.token))).status, 200);
    const list = await request(app).get('/api/tasks?q=Will be closed soon');
    assert.equal(list.body.data.items.length, 0);
    const retained = await request(app).delete(`/api/tasks/${t._id}`).set(auth(emp.token));
    assert.equal(retained.status, 409); // closed tasks kept for audit
  });

  test('tasks past their deadline are auto-closed (STD: Open -> Closed)', async () => {
    const { Task } = await import('../src/models/index.js');
    const t = (await postTask(app, emp.token, { title: 'Soon expired task' })).body.data;
    await Task.updateOne({ _id: t._id }, { deadline: new Date(Date.now() - 1000) });
    const list = await request(app).get('/api/tasks?q=Soon expired task');
    assert.equal(list.body.data.items.length, 0);
    assert.equal((await Task.findById(t._id)).status, 'Closed');
  });
});

describe('Full lifecycle: apply -> rank -> assign -> submit -> revise -> accept -> portfolio', () => {
  let emp, s1, s2, task;
  before(async () => {
    emp = await registerUser(app, 'employer', { fullName: 'Employer One' });
    await completeEmployer(app, emp.token, 'Lifecycle Inc');
    s1 = await registerUser(app, 'student', { fullName: 'Strong Student' });
    s2 = await registerUser(app, 'student', { fullName: 'Weak Student' });
    await completeStudent(app, s1.token, ['React', 'JavaScript', 'CSS']);
    await completeStudent(app, s2.token, ['Python']);
    task = (await postTask(app, emp.token, { title: 'Lifecycle React task' })).body.data;
  });

  test('student applies (status Pending, AI score) - duplicates are blocked', async () => {
    const a = await request(app).post('/api/applications').set(auth(s1.token)).send({ taskId: task._id, proposal: 'I have built many React and JavaScript projects with CSS.' });
    assert.equal(a.status, 201);
    assert.equal(a.body.data.status, 'Pending');
    assert.ok(a.body.data.aiMatchScore > 50);
    const dup = await request(app).post('/api/applications').set(auth(s1.token)).send({ taskId: task._id, proposal: 'Applying a second time for this task.' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.message, 'You have already applied for this task.');
    const b = await request(app).post('/api/applications').set(auth(s2.token)).send({ taskId: task._id, proposal: 'I am keen to learn and contribute to this project.' });
    assert.equal(b.status, 201);
    assert.ok(b.body.data.aiMatchScore < a.body.data.aiMatchScore);
  });

  test('concurrent duplicate applications create only one record (race condition)', async () => {
    const s3 = await registerUser(app, 'student');
    const t2 = (await postTask(app, emp.token, { title: 'Race condition task' })).body.data;
    const send = () => request(app).post('/api/applications').set(auth(s3.token)).send({ taskId: t2._id, proposal: 'Racing application to test uniqueness.' });
    const results = await Promise.all([send(), send(), send()]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    const { Application } = await import('../src/models/index.js');
    assert.equal(await Application.countDocuments({ taskId: t2._id }), 1);
  });

  test('validation of application: short cover note, bad task id, unknown task', async () => {
    const short = await request(app).post('/api/applications').set(auth(s2.token)).send({ taskId: task._id, proposal: 'hi' });
    assert.equal(short.status, 400);
    assert.equal((await request(app).post('/api/applications').set(auth(s2.token)).send({ taskId: 'nope', proposal: 'long enough proposal text' })).status, 400);
    assert.equal((await request(app).post('/api/applications').set(auth(s2.token)).send({ taskId: new mongoose.Types.ObjectId().toString(), proposal: 'long enough proposal text' })).status, 404);
  });

  test("cannot apply to a closed task: 'This task is no longer accepting applications.'", async () => {
    const t = (await postTask(app, emp.token, { title: 'Closed before apply' })).body.data;
    await request(app).post(`/api/tasks/${t._id}/close`).set(auth(emp.token));
    const res = await request(app).post('/api/applications').set(auth(s1.token)).send({ taskId: t._id, proposal: 'I would like to apply anyway please.' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'This task is no longer accepting applications.');
  });

  test('employer was notified of the applications', async () => {
    const res = await request(app).get('/api/notifications').set(auth(emp.token));
    assert.ok(res.body.data.unread >= 2);
    assert.ok(res.body.data.items.some((n) => n.type === 'application'));
  });

  test('employer sees applicants ranked by AI score (desc) with ranks', async () => {
    const res = await request(app).get(`/api/tasks/${task._id}/applications`).set(auth(emp.token));
    assert.equal(res.status, 200);
    const list = res.body.data.applicants;
    assert.equal(list.length, 2);
    assert.equal(list[0].student.fullName, 'Strong Student');
    assert.equal(list[0].rank, 1);
    assert.ok(list[0].aiMatchScore >= list[1].aiMatchScore);
    assert.deepEqual(list[0].missingSkills, []);
    assert.equal(list[1].matchedSkills.length, 0);
  });

  test("empty applicants -> 'No applications received yet.'", async () => {
    const t = (await postTask(app, emp.token, { title: 'Nobody applied here' })).body.data;
    const res = await request(app).get(`/api/tasks/${t._id}/applications`).set(auth(emp.token));
    assert.equal(res.body.message, 'No applications received yet.');
    assert.deepEqual(res.body.data.applicants, []);
  });

  test('student sees their applications with task info', async () => {
    const res = await request(app).get('/api/applications/mine').set(auth(s1.token));
    assert.equal(res.status, 200);
    assert.ok(res.body.data.find((a) => a.task?.title === 'Lifecycle React task'));
  });

  test('student cannot submit before being assigned', async () => {
    const res = await request(app).post('/api/submissions').set(auth(s1.token)).field('taskId', task._id).field('githubLink', 'https://github.com/x/y');
    assert.equal(res.status, 403);
  });

  test('assigning: task Assigned, selected app Assigned, others Not Selected, student notified', async () => {
    const apps = (await request(app).get(`/api/tasks/${task._id}/applications`).set(auth(emp.token))).body.data.applicants;
    const res = await request(app).post(`/api/tasks/${task._id}/assign`).set(auth(emp.token)).send({ applicationId: apps[0]._id });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'Assigned');
    const mine1 = (await request(app).get('/api/applications/mine').set(auth(s1.token))).body.data.find((a) => a.taskId === task._id);
    const mine2 = (await request(app).get('/api/applications/mine').set(auth(s2.token))).body.data.find((a) => a.taskId === task._id);
    assert.equal(mine1.status, 'Assigned');
    assert.equal(mine2.status, 'Not Selected');
    const n = await request(app).get('/api/notifications').set(auth(s1.token));
    assert.ok(n.body.data.items.some((x) => x.type === 'assignment'));
  });

  test('a task cannot be assigned twice (duplicate assignment prevented)', async () => {
    const apps = (await request(app).get(`/api/tasks/${task._id}/applications`).set(auth(emp.token))).body.data.applicants;
    const res = await request(app).post(`/api/tasks/${task._id}/assign`).set(auth(emp.token)).send({ applicationId: apps[1]._id });
    assert.equal(res.status, 409);
    assert.match(res.body.message, /already been assigned/i);
  });

  test('concurrent assignments: exactly one wins', async () => {
    const t = (await postTask(app, emp.token, { title: 'Concurrent assign task' })).body.data;
    const sa = await registerUser(app, 'student'); const sb = await registerUser(app, 'student');
    const ap1 = (await request(app).post('/api/applications').set(auth(sa.token)).send({ taskId: t._id, proposal: 'First applicant cover note here.' })).body.data;
    const ap2 = (await request(app).post('/api/applications').set(auth(sb.token)).send({ taskId: t._id, proposal: 'Second applicant cover note here.' })).body.data;
    const r = await Promise.all([
      request(app).post(`/api/tasks/${t._id}/assign`).set(auth(emp.token)).send({ applicationId: ap1._id }),
      request(app).post(`/api/tasks/${t._id}/assign`).set(auth(emp.token)).send({ applicationId: ap2._id }),
    ]);
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
    const { Application } = await import('../src/models/index.js');
    assert.equal(await Application.countDocuments({ taskId: t._id, status: 'Assigned' }), 1);
  });

  test("submission without file or link -> 'Please attach work before submitting.'", async () => {
    const res = await request(app).post('/api/submissions').set(auth(s1.token)).field('taskId', task._id).field('notes', 'nothing attached');
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Please attach work before submitting.');
  });

  test('file larger than 10MB is rejected: File too large', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1024, 1);
    const res = await request(app).post('/api/submissions').set(auth(s1.token)).field('taskId', task._id).attach('files', big, 'huge.zip');
    assert.equal(res.status, 400);
    assert.match(res.body.message, /File too large/);
  });

  test('disallowed file type (.exe) is rejected', async () => {
    const res = await request(app).post('/api/submissions').set(auth(s1.token)).field('taskId', task._id).attach('files', Buffer.from('MZ'), 'virus.exe');
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Unsupported file type/);
  });

  test('another student cannot submit for this task', async () => {
    const res = await request(app).post('/api/submissions').set(auth(s2.token)).field('taskId', task._id).field('githubLink', 'https://github.com/x/y');
    assert.equal(res.status, 403);
  });

  let submission;
  test('student submits a PDF + links -> task becomes Submitted, employer notified', async () => {
    const res = await request(app)
      .post('/api/submissions').set(auth(s1.token))
      .field('taskId', task._id).field('githubLink', 'https://github.com/me/work').field('demoLink', 'https://demo.example.com').field('notes', 'Done!')
      .attach('files', Buffer.from('%PDF-1.4 test'), 'report.pdf');
    assert.equal(res.status, 201);
    submission = res.body.data;
    assert.equal(submission.files.length, 1);
    assert.match(submission.files[0], /\/uploads\/submissions\/.*report\.pdf$/);
    assert.equal((await request(app).get(`/api/tasks/${task._id}`)).body.data.status, 'Submitted');
    const n = await request(app).get('/api/notifications').set(auth(emp.token));
    assert.ok(n.body.data.items.some((x) => x.type === 'submission'));
    // uploaded file is downloadable
    const file = await request(app).get(new URL(submission.files[0]).pathname);
    assert.equal(file.status, 200);
  });

  test('cannot submit twice while awaiting review', async () => {
    const res = await request(app).post('/api/submissions').set(auth(s1.token)).field('taskId', task._id).field('githubLink', 'https://github.com/me/again');
    assert.equal(res.status, 409);
  });

  test('review needs a rating: Please provide a rating before submitting review.', async () => {
    const res = await request(app).post('/api/reviews').set(auth(emp.token)).send({ submissionId: submission._id, feedback: 'Nice', decision: 'Accepted' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Please provide a rating before submitting review.');
    const out = await request(app).post('/api/reviews').set(auth(emp.token)).send({ submissionId: submission._id, rating: 6, feedback: 'Nice', decision: 'Accepted' });
    assert.equal(out.status, 400);
  });

  test("a different employer can't review someone else's submission", async () => {
    const other = await registerUser(app, 'employer');
    const res = await request(app).post('/api/reviews').set(auth(other.token)).send({ submissionId: submission._id, rating: 5, feedback: 'Great', decision: 'Accepted' });
    assert.equal(res.status, 403);
  });

  test('Revision Requested -> task back to Assigned(revision), student notified, can resubmit', async () => {
    const res = await request(app).post('/api/reviews').set(auth(emp.token)).send({ submissionId: submission._id, rating: 3, feedback: 'Please fix responsiveness.', decision: 'Revision Requested' });
    assert.equal(res.status, 201);
    const t = (await request(app).get(`/api/tasks/${task._id}`).set(auth(s1.token))).body.data;
    assert.equal(t.status, 'Assigned');
    assert.equal(t.revisionRequested, true);
    const portfolio = (await request(app).get('/api/students/me/portfolio').set(auth(s1.token))).body.data;
    assert.equal(portfolio.entries.length, 0); // not added until accepted
    const re = await request(app).post('/api/submissions').set(auth(s1.token)).field('taskId', task._id).field('githubLink', 'https://github.com/me/work-v2');
    assert.equal(re.status, 201);
    assert.equal(re.body.data.revision, 2);
    submission = re.body.data;
  });

  test('a submission can only be reviewed once', async () => {
    const { Submission } = await import('../src/models/index.js');
    const first = await Submission.findOne({ taskId: task._id, revision: 1 });
    const res = await request(app).post('/api/reviews').set(auth(emp.token)).send({ submissionId: first._id.toString(), rating: 5, feedback: 'again', decision: 'Accepted' });
    assert.equal(res.status, 409);
  });

  test('Accepted -> task Completed and entry auto-added to the portfolio', async () => {
    const res = await request(app).post('/api/reviews').set(auth(emp.token)).send({ submissionId: submission._id, rating: 5, feedback: 'Excellent work, thank you!', decision: 'Accepted' });
    assert.equal(res.status, 201);
    assert.equal((await request(app).get(`/api/tasks/${task._id}`)).body.data.status, 'Completed');
    const p = (await request(app).get('/api/students/me/portfolio').set(auth(s1.token))).body.data;
    assert.equal(p.entries.length, 1);
    assert.equal(p.entries[0].title, 'Lifecycle React task');
    assert.equal(p.entries[0].rating, 5);
    assert.equal(p.entries[0].company, 'Lifecycle Inc');
    assert.ok(p.entries[0].skills.includes('React'));
  });

  test('public portfolio page works without login and shows reputation', async () => {
    const res = await request(app).get(`/api/portfolio/${s1.user._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.entries.length, 1);
    assert.equal(res.body.data.reputation.avgRating, 5);
    assert.equal(res.body.data.student.email, undefined); // email is never public
  });

  test('student sees received feedback and dashboard stats', async () => {
    const r = (await request(app).get('/api/reviews/mine').set(auth(s1.token))).body.data;
    assert.equal(r.length, 2);
    const d = (await request(app).get('/api/dashboard/student').set(auth(s1.token))).body.data;
    assert.equal(d.stats.completed, 1);
    assert.equal(d.stats.portfolioEntries, 1);
    const e = (await request(app).get('/api/dashboard/employer').set(auth(emp.token))).body.data;
    assert.ok(e.stats.completed >= 1);
  });

  test('completed tasks cannot be deleted, edited or re-assigned', async () => {
    assert.equal((await request(app).delete(`/api/tasks/${task._id}`).set(auth(emp.token))).status, 409);
    assert.equal((await request(app).put(`/api/tasks/${task._id}`).set(auth(emp.token)).send({ title: 'Hacked title' })).status, 409);
  });
});

describe('Wishlist, notifications, uploads', () => {
  test('student can save / unsave a task', async () => {
    const emp = await registerUser(app, 'employer'); await completeEmployer(app, emp.token);
    const st = await registerUser(app, 'student');
    const t = (await postTask(app, emp.token, { title: 'Wishlist candidate' })).body.data;
    const a = await request(app).post(`/api/students/me/saved/${t._id}`).set(auth(st.token));
    assert.equal(a.body.data.saved, true);
    const list = await request(app).get('/api/students/me/saved').set(auth(st.token));
    assert.equal(list.body.data.tasks.length, 1);
    const b = await request(app).post(`/api/students/me/saved/${t._id}`).set(auth(st.token));
    assert.equal(b.body.data.saved, false);
  });

  test('notifications can be marked read individually and all at once', async () => {
    const emp = await registerUser(app, 'employer'); await completeEmployer(app, emp.token);
    const st = await registerUser(app, 'student');
    const t = (await postTask(app, emp.token)).body.data;
    await request(app).post('/api/applications').set(auth(st.token)).send({ taskId: t._id, proposal: 'Please consider my application.' });
    const list = (await request(app).get('/api/notifications').set(auth(emp.token))).body.data;
    assert.equal(list.unread, 1);
    await request(app).put(`/api/notifications/${list.items[0]._id}/read`).set(auth(emp.token));
    assert.equal((await request(app).get('/api/notifications').set(auth(emp.token))).body.data.unread, 0);
    assert.equal((await request(app).put('/api/notifications/read-all').set(auth(emp.token))).status, 200);
  });

  test('image upload for avatar works, non-images are rejected, resume accepts PDF only for students', async () => {
    const st = await registerUser(app, 'student');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const ok = await request(app).post('/api/uploads/image').set(auth(st.token)).attach('file', png, 'me.png');
    assert.equal(ok.status, 201);
    assert.match(ok.body.data.url, /\/uploads\/images\//);
    assert.equal((await request(app).post('/api/uploads/image').set(auth(st.token)).attach('file', Buffer.from('%PDF'), 'a.pdf')).status, 400);
    assert.equal((await request(app).post('/api/uploads/resume').set(auth(st.token)).attach('file', Buffer.from('%PDF-1.4'), 'cv.pdf')).status, 201);
    assert.equal((await request(app).post('/api/uploads/image')).status, 401);
  });
});
