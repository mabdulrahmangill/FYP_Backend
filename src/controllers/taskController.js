/** Task posting, management and discovery (SRS 3.2.5, 3.2.6, 3.2.9). */
import { Task, Application, StudentProfile, EmployerProfile, Submission, Review } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess, getPagination, pageMeta, escapeRegex, cleanTags, TASK_CATEGORIES } from '../utils/helpers.js';
import { closeExpiredTasks, isEmployerProfileComplete, withEmployer, applicantCounts } from '../services/domain.js';
import { taskMatchScore } from '../services/ai.js';

/** GET /api/tasks - public browse/search/filter of OPEN tasks. */
export const listTasks = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const { q, category, skills, deadlineBefore, deadlineAfter, sort = 'recent', minStipend } = req.query;
  const { page, limit, skip } = getPagination(req.query, 9, 50);
  const filter = { status: 'Open' };
  if (category && TASK_CATEGORIES.includes(category)) filter.category = category;
  if (skills) {
    const list = cleanTags(String(skills));
    if (list.length) filter.requiredSkills = { $in: list.map((s) => new RegExp(`^${escapeRegex(s)}$`, 'i')) };
  }
  if (deadlineBefore || deadlineAfter) {
    filter.deadline = {};
    const b = new Date(deadlineBefore);
    const a = new Date(deadlineAfter);
    if (deadlineBefore && !isNaN(b)) filter.deadline.$lte = b;
    if (deadlineAfter && !isNaN(a)) filter.deadline.$gte = a;
    if (!Object.keys(filter.deadline).length) delete filter.deadline;
  }
  if (minStipend && !isNaN(Number(minStipend))) filter.stipend = { $gte: Number(minStipend) };
  if (q && String(q).trim()) {
    const rx = new RegExp(escapeRegex(String(q).trim().slice(0, 100)), 'i');
    filter.$or = [{ title: rx }, { description: rx }, { requiredSkills: rx }, { category: rx }];
  }
  const sortBy = sort === 'deadline' ? { deadline: 1 } : sort === 'stipend' ? { stipend: -1, createdAt: -1 } : { createdAt: -1 };
  const [total, tasks] = await Promise.all([Task.countDocuments(filter), Task.find(filter).sort(sortBy).skip(skip).limit(limit)]);
  const items = await withEmployer(tasks);
  const counts = await applicantCounts(tasks.map((t) => t._id));
  // personalise: add match % when a student is logged in
  let student = null;
  let applied = new Set();
  let saved = new Set();
  if (req.user?.role === 'student') {
    student = await StudentProfile.findOne({ userId: req.user._id }).lean();
    const apps = await Application.find({ studentId: req.user._id, taskId: { $in: tasks.map((t) => t._id) } }).select('taskId');
    applied = new Set(apps.map((a) => String(a.taskId)));
    saved = new Set((student?.savedTasks || []).map(String));
  }
  const data = items.map((t) => ({
    ...t,
    applicantCount: counts[String(t._id)] || 0,
    ...(student ? { matchPercentage: taskMatchScore(student, t), hasApplied: applied.has(String(t._id)), isSaved: saved.has(String(t._id)) } : {}),
  }));
  sendSuccess(res, { items: data, pagination: pageMeta(total, page, limit), categories: TASK_CATEGORIES }, total ? 'Tasks loaded.' : 'No tasks found.');
});

/** GET /api/tasks/:id - public task detail (adds student-specific flags when logged in). */
export const getTask = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found.');
  const [item] = await withEmployer([task]);
  const extra = { applicantCount: await Application.countDocuments({ taskId: task._id }) };
  if (req.user?.role === 'student') {
    const [app, profile] = await Promise.all([
      Application.findOne({ taskId: task._id, studentId: req.user._id }),
      StudentProfile.findOne({ userId: req.user._id }).lean(),
    ]);
    extra.application = app;
    extra.hasApplied = Boolean(app);
    extra.matchPercentage = profile ? taskMatchScore(profile, task) : 0;
    extra.isSaved = (profile?.savedTasks || []).some((id) => String(id) === String(task._id));
    extra.isAssignedToMe = String(task.assignedTo) === String(req.user._id);
  }
  if (req.user && String(task.employerId) === String(req.user._id)) extra.isOwner = true;
  sendSuccess(res, { ...item, ...extra });
});

/** POST /api/tasks - employer creates a task (status Open). */
export const createTask = asyncHandler(async (req, res) => {
  const profile = await EmployerProfile.findOne({ userId: req.user._id });
  if (!isEmployerProfileComplete(profile)) {
    throw ApiError.badRequest('Please complete your company profile before posting a task.');
  }
  const task = await Task.create({ ...req.body, requiredSkills: cleanTags(req.body.requiredSkills), employerId: req.user._id, status: 'Open' });
  sendSuccess(res, task, 'Task published successfully.', 201);
});

const ownTask = async (req) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found.');
  if (String(task.employerId) !== String(req.user._id)) throw ApiError.forbidden('You can only manage your own tasks.');
  return task;
};

/** PUT /api/tasks/:id - employer edits an Open task. */
export const updateTask = asyncHandler(async (req, res) => {
  const task = await ownTask(req);
  if (task.status !== 'Open') throw ApiError.conflict('Only open tasks can be edited.');
  const data = { ...req.body };
  if (data.requiredSkills) data.requiredSkills = cleanTags(data.requiredSkills);
  if (req.body.stipend === undefined && 'stipend' in req.body) data.stipend = null;
  Object.assign(task, data);
  await task.save();
  sendSuccess(res, task, 'Task updated successfully.');
});

/** DELETE /api/tasks/:id - removes an Open task (and its applications) from student listings. */
export const deleteTask = asyncHandler(async (req, res) => {
  const task = await ownTask(req);
  if (task.status === 'Closed') throw ApiError.conflict('Closed tasks are retained for audit and cannot be deleted.');
  if (task.status !== 'Open') throw ApiError.conflict('This task is already in progress and cannot be deleted.');
  await Promise.all([Task.deleteOne({ _id: task._id }), Application.deleteMany({ taskId: task._id })]);
  await StudentProfile.updateMany({ savedTasks: task._id }, { $pull: { savedTasks: task._id } });
  sendSuccess(res, null, 'Task deleted successfully.');
});

/** POST /api/tasks/:id/close - Open -> Closed. */
export const closeTask = asyncHandler(async (req, res) => {
  const task = await ownTask(req);
  if (task.status !== 'Open') throw ApiError.conflict('Only open tasks can be closed.');
  task.status = 'Closed';
  await task.save();
  sendSuccess(res, task, 'Task closed.');
});

/** GET /api/tasks/mine - employer's tasks with applicant / submission counts. */
export const myTasks = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const { status } = req.query;
  const filter = { employerId: req.user._id };
  if (status) filter.status = status;
  const tasks = await Task.find(filter).sort({ createdAt: -1 });
  const ids = tasks.map((t) => t._id);
  const counts = await applicantCounts(ids);
  const pendingSubs = await Submission.aggregate([{ $match: { taskId: { $in: ids }, reviewed: false } }, { $group: { _id: '$taskId', n: { $sum: 1 } } }]);
  const subMap = Object.fromEntries(pendingSubs.map((s) => [String(s._id), s.n]));
  sendSuccess(res, tasks.map((t) => ({ ...t.toObject(), applicantCount: counts[String(t._id)] || 0, pendingSubmissions: subMap[String(t._id)] || 0 })));
});

/** GET /api/tasks/meta/categories */
export const categories = (_req, res) => sendSuccess(res, TASK_CATEGORIES);
