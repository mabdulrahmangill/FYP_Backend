/** Student & employer profile management, portfolio and wishlist (SRS 3.2.3, 3.2.4, 3.2.12). */
import { StudentProfile, EmployerProfile, User, Portfolio, Task, Review } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess, cleanTags } from '../utils/helpers.js';
import { analyzeProfileStrength } from '../services/ai.js';
import { refreshStudentStrength, withEmployer, ensurePortfolio, studentReputation } from '../services/domain.js';

const getStudentProfile = async (userId) =>
  (await StudentProfile.findOne({ userId })) || StudentProfile.create({ userId });

/** GET /api/students/me/profile */
export const getMyStudentProfile = asyncHandler(async (req, res) => {
  const profile = await getStudentProfile(req.user._id);
  const { score, suggestions } = analyzeProfileStrength(profile);
  sendSuccess(res, { user: req.user, profile, strength: { score, suggestions } });
});

/** PUT /api/students/me/profile - validates, stores, recomputes completion score. */
export const updateMyStudentProfile = asyncHandler(async (req, res) => {
  const { fullName, skills, interests, portfolioLinks, ...rest } = req.body;
  const profile = await getStudentProfile(req.user._id);
  Object.assign(profile, rest);
  profile.skills = cleanTags(skills);
  if (interests) profile.interests = cleanTags(interests);
  if (portfolioLinks) profile.portfolioLinks = portfolioLinks;
  if (rest.gpa === undefined) profile.gpa = null;
  if (fullName) {
    req.user.fullName = fullName;
    await req.user.save();
  }
  const strength = await refreshStudentStrength(profile);
  sendSuccess(res, { user: req.user, profile, strength }, 'Profile saved successfully.');
});

/** GET /api/employers/me/profile */
export const getMyEmployerProfile = asyncHandler(async (req, res) => {
  const profile = (await EmployerProfile.findOne({ userId: req.user._id })) || (await EmployerProfile.create({ userId: req.user._id }));
  sendSuccess(res, { user: req.user, profile });
});

/** PUT /api/employers/me/profile */
export const updateMyEmployerProfile = asyncHandler(async (req, res) => {
  const { fullName, ...fields } = req.body;
  const profile = (await EmployerProfile.findOne({ userId: req.user._id })) || (await EmployerProfile.create({ userId: req.user._id }));
  for (const k of ['companyName', 'industry', 'website', 'description', 'contactEmail', 'logo']) {
    profile[k] = fields[k] ?? '';
  }
  await profile.save();
  req.user.profileComplete = true;
  if (fullName) req.user.fullName = fullName;
  await req.user.save();
  sendSuccess(res, { user: req.user, profile }, 'Company profile saved successfully.');
});

/** GET /api/employers/:id/profile - public company card shown to applicants. */
export const getPublicEmployer = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: 'employer' }).select('fullName');
  if (!user) throw ApiError.notFound('Employer not found.');
  const profile = await EmployerProfile.findOne({ userId: user._id }).lean();
  const openTasks = await Task.find({ employerId: user._id, status: 'Open' }).sort({ createdAt: -1 }).limit(20);
  sendSuccess(res, { employer: { id: user._id, fullName: user.fullName, ...profile }, openTasks: await withEmployer(openTasks) });
});

/** GET /api/students/me/portfolio */
export const getMyPortfolio = asyncHandler(async (req, res) => {
  const portfolio = await ensurePortfolio(req.user._id);
  sendSuccess(res, portfolio);
});

/** GET /api/portfolio/:studentId - public portfolio page (SRS 3.2.12). */
export const getPublicPortfolio = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.studentId, role: 'student', isActive: true }).select('fullName createdAt');
  if (!user) throw ApiError.notFound('Portfolio not found.');
  const [profile, portfolio, rep] = await Promise.all([
    StudentProfile.findOne({ userId: user._id }).select('-savedTasks').lean(),
    ensurePortfolio(user._id),
    studentReputation([user._id]),
  ]);
  sendSuccess(res, { student: { id: user._id, fullName: user.fullName, memberSince: user.createdAt }, profile, entries: portfolio.entries, reputation: rep[String(user._id)] || { avgRating: 0, completed: 0 } });
});

/** POST /api/students/me/saved/:taskId - toggle wishlist entry. */
export const toggleSaved = asyncHandler(async (req, res) => {
  const task = await Task.findById(req.params.taskId).select('_id');
  if (!task) throw ApiError.notFound('Task not found.');
  const profile = await getStudentProfile(req.user._id);
  const has = profile.savedTasks.some((id) => String(id) === String(task._id));
  profile.savedTasks = has ? profile.savedTasks.filter((id) => String(id) !== String(task._id)) : [...profile.savedTasks, task._id];
  await profile.save();
  sendSuccess(res, { saved: !has, savedTasks: profile.savedTasks }, has ? 'Removed from wishlist.' : 'Saved to wishlist.');
});

/** GET /api/students/me/saved */
export const listSaved = asyncHandler(async (req, res) => {
  const profile = await getStudentProfile(req.user._id);
  const tasks = await Task.find({ _id: { $in: profile.savedTasks } });
  sendSuccess(res, { ids: profile.savedTasks, tasks: await withEmployer(tasks) });
});
