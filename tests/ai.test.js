/** AI module unit tests + HTTP endpoints (FR-12, FR-13, SRS 3.2.13-3.2.16). */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cosine, coverage, taskMatchScore, applicantScore, analyzeProfileStrength, suggestSkillGaps, recommendTasks, ruleBasedProposalFeedback, proposalFeedback, proposalQuality } from '../src/services/ai.js';
import { setupDb, teardownDb, getApp, request, registerUser, auth, completeEmployer, completeStudent, postTask } from './helpers.js';

describe('AI algorithms (pure functions)', () => {
  test('cosine similarity is case-insensitive and bounded 0..1', () => {
    assert.equal(cosine(['React', 'CSS'], ['react', 'css']), 1);
    assert.equal(cosine(['A'], ['B']), 0);
    assert.equal(cosine([], ['B']), 0);
    const v = cosine(['a', 'b', 'c'], ['a', 'x']);
    assert.ok(v > 0 && v < 1);
  });

  test('coverage = share of required skills the student has', () => {
    assert.equal(coverage(['react'], ['React', 'CSS']), 0.5);
    assert.equal(coverage(['react', 'css'], ['React', 'CSS']), 1);
    assert.equal(coverage(['x'], []), 0);
  });

  test('match score ranks a perfect candidate above a partial one above none', () => {
    const task = { requiredSkills: ['React', 'CSS'], category: 'Development' };
    const perfect = taskMatchScore({ skills: ['react', 'css'], interests: [] }, task);
    const partial = taskMatchScore({ skills: ['react'], interests: [] }, task);
    const none = taskMatchScore({ skills: ['python'], interests: [] }, task);
    assert.equal(perfect, 100);
    assert.ok(perfect > partial && partial > none);
    assert.equal(none, 0);
    assert.ok(taskMatchScore({ skills: ['react'], interests: ['Development'] }, task) > partial);
  });

  test('applicant score blends skills, profile strength and proposal quality (0..100)', () => {
    const task = { requiredSkills: ['React'] };
    const strong = applicantScore({ student: { skills: ['React'], profileStrengthScore: 100 }, task, proposal: 'I built a React project and worked with React hooks for two years in several university projects.' });
    const weak = applicantScore({ student: { skills: [], profileStrengthScore: 0 }, task, proposal: 'hi' });
    assert.ok(strong > 90 && strong <= 100);
    assert.ok(weak < 10);
  });

  test('profile strength: empty = 0, scores in checklist order, suggestions list the gaps', () => {
    const empty = analyzeProfileStrength({});
    assert.equal(empty.score, 0);
    assert.equal(empty.suggestions.length, 9);
    const some = analyzeProfileStrength({ education: 'x', skills: ['a'] });
    assert.equal(some.score, 30);
  });

  test('skill gaps: frequency analysis ignores skills the student has, with learning links', () => {
    const tasks = [{ requiredSkills: ['React', 'Node.js'] }, { requiredSkills: ['React', 'SQL'] }, { requiredSkills: ['Figma'] }];
    const r = suggestSkillGaps(['figma'], tasks);
    assert.equal(r.general, false);
    assert.equal(r.items[0].skill, 'React');
    assert.equal(r.items[0].demand, 2);
    assert.ok(!r.items.some((i) => i.skill === 'Figma'));
    assert.ok(r.items.every((i) => /^https?:\/\//.test(i.resource)));
  });

  test('skill gaps with no open tasks falls back to general industry skills', () => {
    const r = suggestSkillGaps([], []);
    assert.equal(r.general, true);
    assert.ok(r.items.length > 0);
  });

  test('recommendations: insufficient data -> popular tasks; with skills -> sorted by match', () => {
    const mk = (id, skills, createdAt = 1) => ({ _id: id, requiredSkills: skills, category: 'Development', createdAt });
    const tasks = [mk('1', ['python']), mk('2', ['react', 'css']), mk('3', ['react'])];
    const none = recommendTasks({ skills: [] }, tasks, { applicantCounts: { 1: 5 } });
    assert.equal(none.insufficientData, true);
    assert.equal(none.items[0].task._id, '1');
    const some = recommendTasks({ skills: ['react', 'css'], interests: [] }, tasks);
    assert.equal(some.insufficientData, false);
    assert.equal(some.items[0].task._id, '2');
    assert.equal(some.items[0].matchPercentage, 100);
    const skipApplied = recommendTasks({ skills: ['react'] }, tasks, { appliedTaskIds: new Set(['3']) });
    assert.ok(!skipApplied.items.some((i) => i.task._id === '3'));
    assert.equal(recommendTasks({ skills: ['react'] }, tasks, { limit: 1 }).items.length, 1);
  });

  test('proposal feedback falls back to rules when Gemini is not configured (SRS 2.4)', async () => {
    const r = await proposalFeedback('short', { requiredSkills: ['React'], title: 'x' });
    assert.equal(r.source, 'rule-based');
    assert.ok(r.tips.length >= 1);
    assert.ok(proposalQuality('', []) === 0);
    const good = ruleBasedProposalFeedback('I built a React app and worked on several projects using React hooks and state management for a university society website over a semester. I am confident I can deliver this task on time, communicate clearly, and learn anything I am missing quickly while working with your team.', ['React']);
    assert.ok(good.score >= 80);
  });
});

let app;
describe('AI endpoints', () => {
  let emp, stu;
  before(async () => {
    await setupDb(); app = await getApp();
    emp = await registerUser(app, 'employer'); await completeEmployer(app, emp.token);
    stu = await registerUser(app, 'student');
    await postTask(app, emp.token, { title: 'React dashboard', requiredSkills: ['React', 'CSS'] });
    await postTask(app, emp.token, { title: 'Python scripts', requiredSkills: ['Python', 'SQL'], category: 'Data & Analytics' });
  });
  after(teardownDb);

  test('recommendations with an empty profile -> popular tasks + prompt to complete profile', async () => {
    const res = await request(app).get('/api/ai/recommendations').set(auth(stu.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.insufficientData, true);
    assert.match(res.body.data.message, /Complete your profile/);
    assert.equal(res.body.data.items.length, 2);
    assert.equal(res.body.data.items[0].task.employer.companyName, 'Acme Labs');
  });

  test('after adding skills, top matches come first with match %, and applied tasks disappear', async () => {
    await completeStudent(app, stu.token, ['React', 'CSS']);
    const res = await request(app).get('/api/ai/recommendations?limit=5').set(auth(stu.token));
    assert.equal(res.body.data.insufficientData, false);
    assert.equal(res.body.data.items[0].task.title, 'React dashboard');
    assert.ok(res.body.data.items[0].matchPercentage >= 90);
    assert.deepEqual(res.body.data.items[0].missingSkills, []);
    await request(app).post('/api/applications').set(auth(stu.token)).send({ taskId: res.body.data.items[0].task._id, proposal: 'I use React and CSS every day for projects.' });
    const after2 = await request(app).get('/api/ai/recommendations').set(auth(stu.token));
    assert.ok(!after2.body.data.items.some((i) => i.task.title === 'React dashboard'));
  });

  test('skill gaps + profile strength + proposal feedback endpoints', async () => {
    const gaps = await request(app).get('/api/ai/skill-gaps').set(auth(stu.token));
    assert.equal(gaps.status, 200);
    assert.ok(gaps.body.data.items.some((i) => ['Python', 'SQL'].includes(i.skill)));
    const strength = await request(app).get('/api/ai/profile-strength').set(auth(stu.token));
    assert.equal(strength.body.data.score, 40);
    const tasks = (await request(app).get('/api/tasks')).body.data.items;
    const fb = await request(app).post('/api/ai/proposal-feedback').set(auth(stu.token)).send({ taskId: tasks[0]._id, proposal: 'I like this task' });
    assert.equal(fb.status, 200);
    assert.ok(fb.body.data.tips.length >= 1);
    assert.equal((await request(app).post('/api/ai/proposal-feedback').set(auth(stu.token)).send({ taskId: tasks[0]._id, proposal: '' })).status, 400);
  });

  test('task listing shows personalised match % + hasApplied flags for students only', async () => {
    const asStudent = (await request(app).get('/api/tasks').set(auth(stu.token))).body.data.items;
    assert.ok(asStudent.every((t) => typeof t.matchPercentage === 'number'));
    assert.ok(asStudent.some((t) => t.hasApplied === true));
    const anon = (await request(app).get('/api/tasks')).body.data.items;
    assert.ok(anon.every((t) => t.matchPercentage === undefined));
  });
});
