/** Applications: apply, review applicants (AI ranked), assign (SRS 3.2.7 - 3.2.9, 3.2.14). */
import { Task, Application, StudentProfile, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';
import { applicantScore, skillBreakdown } from '../services/ai.js';
import { notify } from '../services/notify.js';
import { closeExpiredTasks, studentReputation, withEmployer } from '../services/domain.js';

/** POST /api/applications - student applies to an Open task. */
export const apply = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const { taskId, proposal } = req.body;
  const task = await Task.findById(taskId);
  if (!task) throw ApiError.notFound('Task not found.');
  if (task.status !== 'Open') throw ApiError.badRequest('This task is no longer accepting applications.');
  if (await Application.findOne({ taskId, studentId: req.user._id })) {
    throw ApiError.conflict('You have already applied for this task.');
  }
  const profile = (await StudentProfile.findOne({ userId: req.user._id }).lean()) || { skills: [], profileStrengthScore: 0 };
  const aiMatchScore = applicantScore({ student: profile, task, proposal });
  let application;
  try {
    application = await Application.create({ taskId, studentId: req.user._id, proposal, aiMatchScore, status: 'Pending' });
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('You have already applied for this task.');
    throw err;
  }
  notify(task.employerId, {
    type: 'application',
    title: 'New application received',
    message: `${req.user.fullName} applied for "${task.title}" (AI match ${aiMatchScore}%).`,
    link: `/employer/tasks/${task._id}/applicants`,
  });
  sendSuccess(res, application, 'Application submitted successfully!', 201);
});

/** GET /api/applications/mine - student's application tracker. */
export const myApplications = asyncHandler(async (req, res) => {
  const apps = await Application.find({ studentId: req.user._id }).sort({ appliedAt: -1 });
  const tasks = await Task.find({ _id: { $in: apps.map((a) => a.taskId) } });
  const tMap = Object.fromEntries((await withEmployer(tasks)).map((t) => [String(t._id), t]));
  sendSuccess(res, apps.map((a) => ({ ...a.toObject(), task: tMap[String(a.taskId)] || null })));
});

async function ownedTask(req) {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found.');
  if (String(task.employerId) !== String(req.user._id) && req.user.role !== 'admin') {
    throw ApiError.forbidden('You can only view applicants for your own tasks.');
  }
  return task;
}

/** GET /api/tasks/:id/applications - applicants sorted by AI match score (desc). */
export const listApplicants = asyncHandler(async (req, res) => {
  const task = await ownedTask(req);
  const apps = await Application.find({ taskId: task._id });
  if (!apps.length) return sendSuccess(res, { task, applicants: [] }, 'No applications received yet.');
  const studentIds = apps.map((a) => a.studentId);
  const [users, profiles, rep] = await Promise.all([
    User.find({ _id: { $in: studentIds } }).select('fullName email').lean(),
    StudentProfile.find({ userId: { $in: studentIds } }).lean(),
    studentReputation(studentIds),
  ]);
  const uMap = Object.fromEntries(users.map((u) => [String(u._id), u]));
  const pMap = Object.fromEntries(profiles.map((p) => [String(p.userId), p]));
  const rows = [];
  for (const a of apps) {
    const profile = pMap[String(a.studentId)] || { skills: [], profileStrengthScore: 0 };
    const score = applicantScore({ student: profile, task, proposal: a.proposal });
    if (score !== a.aiMatchScore) {
      a.aiMatchScore = score;
      await a.save();
    }
    const { matched, missing } = skillBreakdown(profile.skills, task.requiredSkills);
    rows.push({
      ...a.toObject(),
      aiMatchScore: score,
      student: {
        id: a.studentId,
        fullName: uMap[String(a.studentId)]?.fullName || 'Deleted user',
        email: uMap[String(a.studentId)]?.email,
        ...profile,
        savedTasks: undefined,
      },
      matchedSkills: matched,
      missingSkills: missing,
      reputation: rep[String(a.studentId)] || { avgRating: 0, completed: 0 },
    });
  }
  rows.sort((x, y) => y.aiMatchScore - x.aiMatchScore);
  rows.forEach((r, i) => (r.rank = i + 1));
  sendSuccess(res, { task, applicants: rows }, 'Applicants ranked by AI match score.');
});

/** POST /api/tasks/:id/assign - atomically assign an Open task to one applicant. */
export const assignTask = asyncHandler(async (req, res) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found.');
  if (String(task.employerId) !== String(req.user._id)) throw ApiError.forbidden('You can only assign your own tasks.');
  const { applicationId, studentId } = req.body;
  const application = await Application.findOne({
    taskId: task._id,
    ...(applicationId ? { _id: applicationId } : { studentId }),
  });
  if (!application) throw ApiError.notFound('Applicant not found for this task.');
  if (task.status !== 'Open') {
    throw ApiError.conflict(task.status === 'Closed' ? 'This task is closed and can no longer be assigned.' : 'This task has already been assigned.');
  }
  // atomic guard: only one concurrent assignment can win (SRS 3.6 / 3.5.2)
  const updated = await Task.findOneAndUpdate(
    { _id: task._id, status: 'Open' },
    { $set: { status: 'Assigned', assignedTo: application.studentId, assignedAt: new Date() } },
    { new: true }
  );
  if (!updated) throw ApiError.conflict('This task has already been assigned.');
  await Application.updateOne({ _id: application._id }, { status: 'Assigned' });
  const others = await Application.find({ taskId: task._id, _id: { $ne: application._id }, status: 'Pending' }).select('studentId');
  await Application.updateMany({ taskId: task._id, _id: { $ne: application._id }, status: 'Pending' }, { status: 'Not Selected' });
  notify(application.studentId, {
    type: 'assignment',
    title: 'You have been selected!',
    message: `Congratulations! You were assigned to "${task.title}". Submit your work before you are done.`,
    link: `/student/tasks/${task._id}/submit`,
  });
  for (const o of others) {
    notify(o.studentId, { type: 'application', title: 'Application update', message: `"${task.title}" was assigned to another applicant. Keep applying - more tasks are waiting!`, link: '/student/applications' }, { email: false });
  }
  sendSuccess(res, updated, 'Task assigned successfully. The student has been notified.');
});
