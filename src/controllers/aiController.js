/** AI endpoints (SRS 3.2.13 - 3.2.16, UC-12). */
import { Task, StudentProfile, Application } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';
import { recommendTasks, analyzeProfileStrength, suggestSkillGaps, proposalFeedback } from '../services/ai.js';
import { closeExpiredTasks, withEmployer, applicantCounts } from '../services/domain.js';

const myProfile = async (userId) => (await StudentProfile.findOne({ userId }).lean()) || { skills: [], interests: [] };

/** GET /api/ai/recommendations?limit=5 */
export const recommendations = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const limit = Math.min(20, Math.max(1, parseInt(req.query.limit, 10) || 5));
  const [profile, openTasks, apps] = await Promise.all([
    myProfile(req.user._id),
    Task.find({ status: 'Open' }),
    Application.find({ studentId: req.user._id }).select('taskId'),
  ]);
  const counts = await applicantCounts(openTasks.map((t) => t._id));
  const { insufficientData, items } = recommendTasks(profile, openTasks, {
    limit,
    appliedTaskIds: new Set(apps.map((a) => String(a.taskId))),
    applicantCounts: counts,
  });
  const withCompany = await withEmployer(items.map((i) => i.task));
  const data = items.map((i, idx) => ({
    task: { ...withCompany[idx], applicantCount: counts[String(i.task._id)] || 0 },
    matchPercentage: i.matchPercentage,
    matchedSkills: i.matchedSkills,
    missingSkills: i.missingSkills,
  }));
  sendSuccess(
    res,
    { items: data, insufficientData, message: insufficientData ? 'Complete your profile (add skills) to get personalised matches.' : null },
    insufficientData ? 'Showing popular tasks. Complete your profile for better recommendations.' : 'Recommendations ready.'
  );
});

/** GET /api/ai/profile-strength */
export const profileStrength = asyncHandler(async (req, res) => {
  sendSuccess(res, analyzeProfileStrength(await myProfile(req.user._id)));
});

/** GET /api/ai/skill-gaps */
export const skillGaps = asyncHandler(async (req, res) => {
  await closeExpiredTasks();
  const [profile, openTasks] = await Promise.all([myProfile(req.user._id), Task.find({ status: 'Open' }).select('requiredSkills')]);
  sendSuccess(res, suggestSkillGaps(profile.skills, openTasks));
});

/** POST /api/ai/proposal-feedback - optional Gemini text analysis with rule-based fallback. */
export const proposalFeedbackHandler = asyncHandler(async (req, res) => {
  const task = await Task.findById(req.body.taskId);
  if (!task) throw ApiError.notFound('Task not found.');
  sendSuccess(res, await proposalFeedback(req.body.proposal, task), 'Feedback generated.');
});
