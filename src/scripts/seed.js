/**
 * Seed script (SRS 2.5 / 2.1.2: "admin account is seeded manually").
 *   npm run seed        -> creates/updates the admin account from ADMIN_* env vars
 *   npm run seed:demo   -> also inserts demo employers, students, tasks and applications
 */
import bcrypt from 'bcrypt';
import { env } from '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { User, StudentProfile, EmployerProfile, Portfolio, Task, Application } from '../models/index.js';
import { analyzeProfileStrength, applicantScore } from '../services/ai.js';

const demo = process.argv.includes('--demo');
const hash = (p) => bcrypt.hash(p, env.bcryptRounds);
const day = 24 * 3600 * 1000;

async function upsertUser({ fullName, email, password, role }) {
  let u = await User.findOne({ email });
  if (!u) u = await User.create({ fullName, email, role, passwordHash: await hash(password) });
  return u;
}

async function seedAdmin() {
  const { name, email, password } = env.admin;
  let admin = await User.findOne({ email: email.toLowerCase() });
  if (admin) {
    admin.passwordHash = await hash(password);
    admin.role = 'admin';
    admin.isActive = true;
    await admin.save();
    console.log(`[seed] admin updated: ${email}`);
  } else {
    await User.create({ fullName: name, email: email.toLowerCase(), role: 'admin', passwordHash: await hash(password), profileComplete: true });
    console.log(`[seed] admin created: ${email}`);
  }
}

async function seedDemo() {
  const pw = 'Demo@12345';
  const employers = [
    { fullName: 'Sara Khan', email: 'northstar@demo.com', company: 'Northstar Labs', industry: 'Design Studio' },
    { fullName: 'Ali Raza', email: 'metricflow@demo.com', company: 'MetricFlow', industry: 'SaaS Analytics' },
  ];
  const empUsers = [];
  for (const e of employers) {
    const u = await upsertUser({ fullName: e.fullName, email: e.email, password: pw, role: 'employer' });
    await EmployerProfile.updateOne(
      { userId: u._id },
      { $set: { companyName: e.company, industry: e.industry, contactEmail: e.email, website: 'https://example.com', description: `${e.company} posts small, well-scoped tasks for beginners.` } },
      { upsert: true }
    );
    await User.updateOne({ _id: u._id }, { profileComplete: true });
    empUsers.push(u);
  }

  const students = [
    { fullName: 'Ayesha Noor', email: 'ayesha@demo.com', skills: ['React', 'JavaScript', 'CSS', 'Figma'], interests: ['Development', 'Design'], education: 'BS Software Engineering, IUB' },
    { fullName: 'Hamza Tariq', email: 'hamza@demo.com', skills: ['Python', 'SQL', 'Data Analysis'], interests: ['Data & Analytics'], education: 'BS Computer Science' },
    { fullName: 'Maria Iqbal', email: 'maria@demo.com', skills: ['Writing', 'SEO'], interests: ['Writing & Content', 'Marketing'], education: 'BBA Marketing' },
  ];
  const stuUsers = [];
  for (const s of students) {
    const u = await upsertUser({ fullName: s.fullName, email: s.email, password: pw, role: 'student' });
    const profile = (await StudentProfile.findOne({ userId: u._id })) || new StudentProfile({ userId: u._id });
    Object.assign(profile, { skills: s.skills, interests: s.interests, education: s.education, githubLink: 'https://github.com/example' });
    profile.profileStrengthScore = analyzeProfileStrength(profile).score;
    await profile.save();
    await Portfolio.updateOne({ studentId: u._id }, { $setOnInsert: { entries: [] } }, { upsert: true });
    await User.updateOne({ _id: u._id }, { profileComplete: true });
    stuUsers.push(u);
  }

  if (await Task.countDocuments({ employerId: { $in: empUsers.map((e) => e._id) } })) {
    console.log('[seed] demo tasks already exist - skipping task creation');
    return;
  }
  const mk = (i, title, category, skills, days, stipend, description) => ({
    employerId: empUsers[i]._id, title, category, requiredSkills: skills, deadline: new Date(Date.now() + days * day), stipend, status: 'Open', description,
  });
  const tasks = await Task.insertMany([
    mk(0, 'Design a responsive landing page', 'Design', ['Figma', 'UI Design', 'CSS'], 6, 8000, 'Create a clean, responsive landing page for our new product. Deliver Figma frames for mobile and desktop plus a short style guide.'),
    mk(1, 'Build a React analytics widget', 'Development', ['React', 'JavaScript', 'CSS'], 8, 12000, 'Build a reusable chart widget in React that reads JSON data and renders a responsive bar chart with tooltips.'),
    mk(1, 'Clean and analyse a sales dataset', 'Data & Analytics', ['Python', 'SQL', 'Data Analysis'], 10, 9000, 'Clean a messy CSV of sales records, answer five business questions and summarise findings in a notebook.'),
    mk(0, 'Write 3 SEO blog articles', 'Writing & Content', ['Writing', 'SEO'], 7, 6000, 'Write three 600-word beginner-friendly articles with keyword research and meta descriptions.'),
    mk(0, 'Create social media graphics pack', 'Design', ['Figma', 'Canva'], 9, 5000, 'Design 8 reusable social media templates following our brand colours.'),
    mk(1, 'Research competitor pricing', 'Research', ['Research', 'Excel'], 5, 4000, 'Collect public pricing for 10 competitors and present a comparison table with recommendations.'),
    mk(1, 'Write unit tests for an Express API', 'Development', ['Node.js', 'JavaScript', 'Testing'], 12, 10000, 'Add unit and integration tests for an existing Express REST API using any popular testing framework.'),
    mk(0, 'Edit a 60-second product teaser video', 'Video & Media', ['Video Editing', 'Premiere Pro'], 11, 7000, 'Edit raw footage into a polished 60-second teaser with captions and background music.'),
  ]);

  // a couple of sample applications so the employer / AI-ranking screens have data
  const apply = async (task, stu, proposal) => {
    const profile = await StudentProfile.findOne({ userId: stu._id }).lean();
    await Application.create({ taskId: task._id, studentId: stu._id, proposal, aiMatchScore: applicantScore({ student: profile, task, proposal }) });
  };
  await apply(tasks[0], stuUsers[0], 'I have built several responsive interfaces in Figma and React and would love to work on this landing page project.');
  await apply(tasks[1], stuUsers[0], 'I work with React and JavaScript daily and have created chart components for my university projects.');
  await apply(tasks[2], stuUsers[1], 'I use Python and SQL for data analysis and have cleaned datasets in two course projects.');
  await apply(tasks[3], stuUsers[2], 'I write SEO content for a student society blog and know basic keyword research.');
  await apply(tasks[0], stuUsers[2], 'I am a quick learner and keen to try design work.');
  console.log(`[seed] demo data ready (password for all demo accounts: ${pw})`);
}

(async () => {
  try {
    await connectDB();
    await seedAdmin();
    if (demo) await seedDemo();
  } catch (err) {
    console.error('[seed] failed:', err.message);
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
})();
