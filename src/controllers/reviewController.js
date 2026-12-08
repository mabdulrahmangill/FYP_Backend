/** Review & rating (SRS 3.2.11) + automatic portfolio generation (SRS 3.2.12). */
import { Task, Submission, Review, Portfolio, EmployerProfile, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';
import { notify } from '../services/notify.js';
import { ensurePortfolio } from '../services/domain.js';

/** POST /api/reviews - employer accepts work or requests a revision. */
export const createReview = asyncHandler(async (req, res) => {
  const { submissionId, rating, feedback, decision } = req.body;
  const submission = await Submission.findById(submissionId);
  if (!submission) throw ApiError.notFound('Submission not found.');
  const task = await Task.findById(submission.taskId);
  if (!task || String(task.employerId) !== String(req.user._id)) throw ApiError.forbidden('You can only review work for your own tasks.');
  if (submission.reviewed || task.status !== 'Submitted') throw ApiError.conflict('This submission has already been reviewed.');

  const review = await Review.create({
    submissionId,
    taskId: task._id,
    employerId: req.user._id,
    studentId: submission.studentId,
    rating,
    feedback,
    decision,
  });
  submission.reviewed = true;
  await submission.save();

  if (decision === 'Accepted') {
    await Task.updateOne({ _id: task._id }, { status: 'Completed', completedAt: new Date(), revisionRequested: false });
    const company = (await EmployerProfile.findOne({ userId: req.user._id }).lean())?.companyName || req.user.fullName;
    const portfolio = await ensurePortfolio(submission.studentId);
    portfolio.entries.push({
      taskId: task._id,
      title: task.title,
      company,
      skills: task.requiredSkills,
      rating,
      feedback,
      completedAt: new Date(),
      files: submission.files,
      githubLink: submission.githubLink,
      demoLink: submission.demoLink,
    });
    await portfolio.save();
  } else {
    await Task.updateOne({ _id: task._id }, { status: 'Assigned', revisionRequested: true });
  }

  notify(submission.studentId, {
    type: 'review',
    title: decision === 'Accepted' ? 'Your work was accepted!' : 'Revision requested',
    message:
      decision === 'Accepted'
        ? `"${task.title}" was accepted with ${rating}/5 stars and added to your portfolio.`
        : `The employer requested changes on "${task.title}" (${rating}/5). Feedback: ${feedback}`,
    link: decision === 'Accepted' ? '/student/portfolio' : `/student/tasks/${task._id}/submit`,
  });
  sendSuccess(res, review, decision === 'Accepted' ? 'Review saved. Task completed and added to the student portfolio.' : 'Review saved. Revision requested.', 201);
});

/** GET /api/reviews/mine - student's received feedback; employer's given reviews. */
export const myReviews = asyncHandler(async (req, res) => {
  const filter = req.user.role === 'student' ? { studentId: req.user._id } : { employerId: req.user._id };
  const reviews = await Review.find(filter).sort({ reviewedAt: -1 }).lean();
  const tasks = await Task.find({ _id: { $in: reviews.map((r) => r.taskId) } }).select('title').lean();
  const tMap = Object.fromEntries(tasks.map((t) => [String(t._id), t.title]));
  sendSuccess(res, reviews.map((r) => ({ ...r, taskTitle: tMap[String(r.taskId)] || 'Deleted task' })));
});
