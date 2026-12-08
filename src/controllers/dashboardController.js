/** Role dashboards: aggregated numbers for the student and employer home screens. */
import { Task, Application, Submission, StudentProfile, Review, Portfolio } from '../models/index.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';
import { analyzeProfileStrength } from '../services/ai.js';
import { closeExpiredTasks, withEmployer } from '../services/domain.js';

/** GET /api/dashboard/student */
export const studentDashboard = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const uid = req.user._id;
  const [profile, apps, assigned, reviews, portfolio] = await Promise.all([
    StudentProfile.findOne({ userId: uid }).lean(),
    Application.find({ studentId: uid }).select('status'),
    Task.find({ assignedTo: uid, status: { $in: ['Assigned', 'Submitted'] } }).sort({ assignedAt: -1 }),
    Review.find({ studentId: uid, decision: 'Accepted' }).select('rating'),
    Portfolio.findOne({ studentId: uid }).lean(),
  ]);
  const by = (s) => apps.filter((a) => a.status === s).length;
  const strength = analyzeProfileStrength(profile || {});
  sendSuccess(res, {
    stats: {
      applications: apps.length,
      pending: by('Pending'),
      assigned: by('Assigned'),
      notSelected: by('Not Selected'),
      completed: reviews.length,
      avgRating: reviews.length ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10 : 0,
      portfolioEntries: portfolio?.entries?.length || 0,
    },
    profileComplete: req.user.profileComplete,
    strength,
    activeTasks: await withEmployer(assigned),
  });
});

/** GET /api/dashboard/employer */
export const employerDashboard = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const tasks = await Task.find({ employerId: req.user._id }).select('status title');
  const ids = tasks.map((t) => t._id);
  const [applicants, pendingSubs, reviews] = await Promise.all([
    Application.countDocuments({ taskId: { $in: ids } }),
    Submission.find({ taskId: { $in: ids }, reviewed: false }).sort({ submittedAt: -1 }).limit(5),
    Review.find({ employerId: req.user._id }).select('rating'),
  ]);
  const by = (s) => tasks.filter((t) => t.status === s).length;
  const titleMap = Object.fromEntries(tasks.map((t) => [String(t._id), t.title]));
  sendSuccess(res, {
    stats: {
      totalTasks: tasks.length,
      open: by('Open'),
      assigned: by('Assigned'),
      submitted: by('Submitted'),
      completed: by('Completed'),
      closed: by('Closed'),
      applicants,
      reviewsGiven: reviews.length,
    },
    profileComplete: req.user.profileComplete,
    pendingSubmissions: pendingSubs.map((s) => ({ ...s.toObject(), taskTitle: titleMap[String(s.taskId)] })),
  });
});
