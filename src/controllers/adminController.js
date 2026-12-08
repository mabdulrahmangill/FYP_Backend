/**
 * Admin panel (SRS 3.2.17, UC-13): monitor everything, deactivate users,
 * moderate tasks/reviews. Every action is written to the audit log.
 */
import { User, StudentProfile, EmployerProfile, Task, Application, Submission, Review, Portfolio, Notification, AuditLog } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess, getPagination, pageMeta, escapeRegex } from '../utils/helpers.js';
import { closeExpiredTasks, withEmployer } from '../services/domain.js';

const audit = (req, action, targetType, targetId, details = '') =>
  AuditLog.create({ adminId: req.user._id, adminName: req.user.fullName, action, targetType, targetId: String(targetId), details });

/** GET /api/admin/stats - analytics for the dashboard. */
export const stats = asyncHandler(async (_req, res) => {
  await closeExpiredTasks();
  const [users, students, employers, inactive, tasks, byStatus, applications, submissions, reviews, avg, topSkills, recent] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ role: 'student' }),
    User.countDocuments({ role: 'employer' }),
    User.countDocuments({ isActive: false }),
    Task.countDocuments(),
    Task.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Application.countDocuments(),
    Submission.countDocuments(),
    Review.countDocuments(),
    Review.aggregate([{ $group: { _id: null, avg: { $avg: '$rating' } } }]),
    Task.aggregate([{ $unwind: '$requiredSkills' }, { $group: { _id: { $toLower: '$requiredSkills' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 6 }]),
    User.aggregate([
      { $match: { createdAt: { $gte: new Date(Date.now() - 6 * 24 * 3600 * 1000) } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, n: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
  ]);
  sendSuccess(res, {
    users, students, employers, admins: users - students - employers, inactive,
    tasks, tasksByStatus: Object.fromEntries(byStatus.map((s) => [s._id, s.n])),
    applications, submissions, reviews, avgRating: avg[0] ? Math.round(avg[0].avg * 10) / 10 : 0,
    topSkills: topSkills.map((s) => ({ skill: s._id, count: s.n })),
    signupsLast7Days: recent.map((r) => ({ date: r._id, count: r.n })),
  });
});

/** GET /api/admin/users?q=&role=&status=&sort=&order=&page=&limit= */
export const listUsers = asyncHandler(async (req, res) => {
  const { q, role, status, sort = 'createdAt', order = 'desc' } = req.query;
  const { page, limit, skip } = getPagination(req.query, 10, 100);
  const filter = {};
  if (['student', 'employer', 'admin'].includes(role)) filter.role = role;
  if (status === 'active') filter.isActive = true;
  if (status === 'inactive') filter.isActive = false;
  if (q) {
    const rx = new RegExp(escapeRegex(String(q).slice(0, 80)), 'i');
    filter.$or = [{ fullName: rx }, { email: rx }];
  }
  const sortKey = ['fullName', 'email', 'role', 'createdAt', 'lastLoginAt'].includes(sort) ? sort : 'createdAt';
  const [total, items] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter).sort({ [sortKey]: order === 'asc' ? 1 : -1 }).skip(skip).limit(limit),
  ]);
  sendSuccess(res, { items, pagination: pageMeta(total, page, limit) });
});

async function setActive(req, ids, isActive) {
  const targets = await User.find({ _id: { $in: ids }, role: { $ne: 'admin' } });
  if (!targets.length) throw ApiError.badRequest('No eligible users selected (admin accounts cannot be deactivated).');
  await User.updateMany({ _id: { $in: targets.map((t) => t._id) } }, { isActive });
  for (const t of targets) await audit(req, isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'User', t._id, t.email);
  return targets.length;
}

/** PATCH /api/admin/users/:id/status */
export const setUserStatus = asyncHandler(async (req, res) => {
  const n = await setActive(req, [req.params.id], req.body.isActive);
  sendSuccess(res, { updated: n }, req.body.isActive ? 'User activated.' : 'User deactivated.');
});

/** POST /api/admin/users/bulk */
export const bulkUsers = asyncHandler(async (req, res) => {
  const n = await setActive(req, req.body.ids, req.body.action === 'activate');
  sendSuccess(res, { updated: n }, `${n} user(s) ${req.body.action}d.`);
});

/** DELETE /api/admin/users/:id - permanent; the UI shows a confirm dialog first. */
export const deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found.');
  if (user.role === 'admin') throw ApiError.forbidden('Admin accounts cannot be deleted.');
  const uid = user._id;
  if (user.role === 'employer') {
    // tasks are retained for audit (SRS 3.7) but closed; pending work cannot continue without an owner
    await Task.updateMany({ employerId: uid, status: { $in: ['Open'] } }, { status: 'Closed' });
    await EmployerProfile.deleteOne({ userId: uid });
  } else {
    await Promise.all([
      StudentProfile.deleteOne({ userId: uid }),
      Portfolio.deleteOne({ studentId: uid }),
      Application.deleteMany({ studentId: uid, status: 'Pending' }),
    ]);
    await Task.updateMany({ assignedTo: uid, status: { $in: ['Assigned', 'Submitted'] } }, { status: 'Closed' });
  }
  await Promise.all([Notification.deleteMany({ userId: uid }), User.deleteOne({ _id: uid })]);
  await audit(req, 'USER_DELETED', 'User', uid, `${user.email} (${user.role})`);
  sendSuccess(res, null, 'User deleted.');
});

/** GET /api/admin/tasks?q=&status=&page= */
export const listTasks = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const { q, status, sort = 'createdAt', order = 'desc' } = req.query;
  const { page, limit, skip } = getPagination(req.query, 10, 100);
  const filter = {};
  if (status) filter.status = status;
  if (q) filter.title = new RegExp(escapeRegex(String(q).slice(0, 80)), 'i');
  const sortKey = ['title', 'status', 'deadline', 'createdAt'].includes(sort) ? sort : 'createdAt';
  const [total, tasks] = await Promise.all([Task.countDocuments(filter), Task.find(filter).sort({ [sortKey]: order === 'asc' ? 1 : -1 }).skip(skip).limit(limit)]);
  sendSuccess(res, { items: await withEmployer(tasks), pagination: pageMeta(total, page, limit) });
});

/** DELETE /api/admin/tasks/:id - remove an inappropriate task (moderation). */
export const deleteTask = asyncHandler(async (req, res) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found.');
  await Promise.all([Task.deleteOne({ _id: task._id }), Application.deleteMany({ taskId: task._id })]);
  await StudentProfile.updateMany({ savedTasks: task._id }, { $pull: { savedTasks: task._id } });
  await audit(req, 'TASK_REMOVED', 'Task', task._id, task.title);
  sendSuccess(res, null, 'Task removed.');
});

/** PATCH /api/admin/tasks/:id/close */
export const closeTask = asyncHandler(async (req, res) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found.');
  if (task.status !== 'Open') throw ApiError.conflict('Only open tasks can be closed.');
  task.status = 'Closed';
  await task.save();
  await audit(req, 'TASK_CLOSED', 'Task', task._id, task.title);
  sendSuccess(res, task, 'Task closed.');
});

/** POST /api/admin/tasks/bulk */
export const bulkTasks = asyncHandler(async (req, res) => {
  const { ids, action } = req.body;
  if (action === 'delete') {
    await Task.deleteMany({ _id: { $in: ids } });
    await Application.deleteMany({ taskId: { $in: ids } });
  } else {
    await Task.updateMany({ _id: { $in: ids }, status: 'Open' }, { status: 'Closed' });
  }
  await audit(req, action === 'delete' ? 'TASKS_REMOVED' : 'TASKS_CLOSED', 'Task', ids.join(','), `${ids.length} task(s)`);
  sendSuccess(res, { count: ids.length }, `${ids.length} task(s) processed.`);
});

/** GET /api/admin/applications */
export const listApplications = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query, 10, 100);
  const filter = req.query.status ? { status: req.query.status } : {};
  const [total, apps] = await Promise.all([Application.countDocuments(filter), Application.find(filter).sort({ appliedAt: -1 }).skip(skip).limit(limit)]);
  const [tasks, users] = await Promise.all([
    Task.find({ _id: { $in: apps.map((a) => a.taskId) } }).select('title').lean(),
    User.find({ _id: { $in: apps.map((a) => a.studentId) } }).select('fullName email').lean(),
  ]);
  const tMap = Object.fromEntries(tasks.map((t) => [String(t._id), t.title]));
  const uMap = Object.fromEntries(users.map((u) => [String(u._id), u]));
  sendSuccess(res, { items: apps.map((a) => ({ ...a.toObject(), taskTitle: tMap[String(a.taskId)] || 'Deleted task', student: uMap[String(a.studentId)] || null })), pagination: pageMeta(total, page, limit) });
});

/** GET /api/admin/reviews */
export const listReviews = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query, 10, 100);
  const [total, reviews] = await Promise.all([Review.countDocuments(), Review.find().sort({ reviewedAt: -1 }).skip(skip).limit(limit)]);
  const [tasks, users] = await Promise.all([
    Task.find({ _id: { $in: reviews.map((r) => r.taskId) } }).select('title').lean(),
    User.find({ _id: { $in: reviews.flatMap((r) => [r.studentId, r.employerId]) } }).select('fullName').lean(),
  ]);
  const tMap = Object.fromEntries(tasks.map((t) => [String(t._id), t.title]));
  const uMap = Object.fromEntries(users.map((u) => [String(u._id), u.fullName]));
  sendSuccess(res, { items: reviews.map((r) => ({ ...r.toObject(), taskTitle: tMap[String(r.taskId)] || 'Deleted task', studentName: uMap[String(r.studentId)] || 'Deleted user', employerName: uMap[String(r.employerId)] || 'Deleted user' })), pagination: pageMeta(total, page, limit) });
});

/** DELETE /api/admin/reviews/:id - moderate inappropriate feedback. */
export const deleteReview = asyncHandler(async (req, res) => {
  const review = await Review.findById(req.params.id);
  if (!review) throw ApiError.notFound('Review not found.');
  await Review.deleteOne({ _id: review._id });
  await Portfolio.updateOne({ studentId: review.studentId }, { $pull: { entries: { taskId: review.taskId } } });
  await audit(req, 'REVIEW_REMOVED', 'Review', review._id, `rating ${review.rating}`);
  sendSuccess(res, null, 'Review removed.');
});

/** GET /api/admin/audit-logs */
export const auditLogs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query, 15, 100);
  const [total, items] = await Promise.all([AuditLog.countDocuments(), AuditLog.find().sort({ createdAt: -1 }).skip(skip).limit(limit)]);
  sendSuccess(res, { items, pagination: pageMeta(total, page, limit) });
});
