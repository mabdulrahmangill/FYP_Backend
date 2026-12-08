/** Work submission (SRS 3.2.10). Files are validated by multer, then stored in Cloudinary. */
import { Task, Submission, Application, Review, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';
import { storeFile } from '../services/storage.js';
import { notify } from '../services/notify.js';
import { submissionFieldsSchema } from '../utils/validators.js';

const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;

/** POST /api/submissions (multipart: taskId, files[], githubLink, demoLink, notes). */
export const createSubmission = asyncHandler(async (req, res) => {
  const parsed = submissionFieldsSchema.safeParse(req.body);
  if (!parsed.success) throw ApiError.badRequest(parsed.error.issues[0].message, parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const { taskId, githubLink = '', demoLink = '', notes = '' } = parsed.data;
  const files = req.files || [];
  if (!files.length && !githubLink && !demoLink) throw ApiError.badRequest('Please attach work before submitting.');

  const task = await Task.findById(taskId);
  if (!task) throw ApiError.notFound('Task not found.');
  if (String(task.assignedTo) !== String(req.user._id)) throw ApiError.forbidden('You can only submit work for tasks assigned to you.');
  if (task.status !== 'Assigned') {
    throw ApiError.conflict(task.status === 'Submitted' ? 'Your work is already awaiting review.' : 'This task is not accepting submissions.');
  }

  const stored = [];
  for (const f of files) stored.push(await storeFile(f, 'submissions', baseUrl(req)));
  const application = await Application.findOne({ taskId, studentId: req.user._id });
  const revision = (await Submission.countDocuments({ taskId, studentId: req.user._id })) + 1;
  const submission = await Submission.create({
    taskId,
    applicationId: application?._id,
    studentId: req.user._id,
    files: stored.map((s) => s.url),
    githubLink,
    demoLink,
    notes,
    revision,
  });
  // Assigned -> Submitted (guarded so double-clicks can't create two pending reviews)
  const moved = await Task.findOneAndUpdate({ _id: taskId, status: 'Assigned' }, { $set: { status: 'Submitted', revisionRequested: false } });
  if (!moved) {
    await Submission.deleteOne({ _id: submission._id });
    throw ApiError.conflict('Your work is already awaiting review.');
  }
  notify(task.employerId, {
    type: 'submission',
    title: 'New work submitted',
    message: `${req.user.fullName} submitted work for "${task.title}"${revision > 1 ? ` (revision ${revision})` : ''}. Please review it.`,
    link: `/employer/submissions/${submission._id}`,
  });
  sendSuccess(res, submission, 'Submission received. Your work has been submitted!', 201);
});

const shape = async (subs) => {
  const tasks = await Task.find({ _id: { $in: subs.map((s) => s.taskId) } }).select('title requiredSkills status employerId').lean();
  const users = await User.find({ _id: { $in: subs.map((s) => s.studentId) } }).select('fullName email').lean();
  const reviews = await Review.find({ submissionId: { $in: subs.map((s) => s._id) } }).lean();
  const tMap = Object.fromEntries(tasks.map((t) => [String(t._id), t]));
  const uMap = Object.fromEntries(users.map((u) => [String(u._id), u]));
  const rMap = Object.fromEntries(reviews.map((r) => [String(r.submissionId), r]));
  return subs.map((s) => ({ ...s.toObject(), task: tMap[String(s.taskId)] || null, student: uMap[String(s.studentId)] || null, review: rMap[String(s._id)] || null }));
};

/** GET /api/submissions - employer: submissions for own tasks (?pending=true); student: own submissions. */
export const listSubmissions = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.role === 'student') filter.studentId = req.user._id;
  else {
    const mine = await Task.find({ employerId: req.user._id }).select('_id');
    filter.taskId = { $in: mine.map((t) => t._id) };
  }
  if (req.query.pending === 'true') filter.reviewed = false;
  if (req.query.taskId) filter.taskId = req.query.taskId;
  const subs = await Submission.find(filter).sort({ submittedAt: -1 });
  sendSuccess(res, await shape(subs));
});

/** GET /api/submissions/:id */
export const getSubmission = asyncHandler(async (req, res) => {
  const sub = await Submission.findById(req.params.id);
  if (!sub) throw ApiError.notFound('Submission not found.');
  const task = await Task.findById(sub.taskId);
  const isOwner = task && String(task.employerId) === String(req.user._id);
  const isStudent = String(sub.studentId) === String(req.user._id);
  if (!isOwner && !isStudent && req.user.role !== 'admin') throw ApiError.forbidden();
  const [shaped] = await shape([sub]);
  sendSuccess(res, shaped);
});
