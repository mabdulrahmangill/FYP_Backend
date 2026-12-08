/** Domain helpers shared by several controllers. */
import { StudentProfile, EmployerProfile, Task, User, Portfolio, Review, Application } from '../models/index.js';
import { analyzeProfileStrength } from './ai.js';

/** Recalculate + persist a student's profile strength and the user's profileComplete flag. */
export async function refreshStudentStrength(profile) {
  const { score, suggestions } = analyzeProfileStrength(profile);
  profile.profileStrengthScore = score;
  await profile.save();
  await User.updateOne({ _id: profile.userId }, { profileComplete: (profile.skills || []).length >= 1 });
  return { score, suggestions };
}

export const isEmployerProfileComplete = (p) => Boolean(p && p.companyName && p.industry);

/** SRS 4.3.1: Open -> Closed when the deadline passes. Safe to call often. */
export async function closeExpiredTasks() {
  const res = await Task.updateMany({ status: 'Open', deadline: { $lt: new Date() } }, { $set: { status: 'Closed' } });
  return res.modifiedCount || 0;
}

/** Average rating + completed count for a student (shown to employers). */
export async function studentReputation(studentIds) {
  const rows = await Review.aggregate([
    { $match: { studentId: { $in: studentIds }, decision: 'Accepted' } },
    { $group: { _id: '$studentId', avgRating: { $avg: '$rating' }, completed: { $sum: 1 } } },
  ]);
  return Object.fromEntries(rows.map((r) => [String(r._id), { avgRating: Math.round(r.avgRating * 10) / 10, completed: r.completed }]));
}

/** Application counts per task id. */
export async function applicantCounts(taskIds) {
  const rows = await Application.aggregate([
    { $match: { taskId: { $in: taskIds } } },
    { $group: { _id: '$taskId', n: { $sum: 1 } } },
  ]);
  return Object.fromEntries(rows.map((r) => [String(r._id), r.n]));
}

/** Attach employer company info to a list of task documents. */
export async function withEmployer(tasks) {
  const ids = [...new Set(tasks.map((t) => String(t.employerId)))];
  const [profiles, users] = await Promise.all([
    EmployerProfile.find({ userId: { $in: ids } }).lean(),
    User.find({ _id: { $in: ids } }).select('fullName').lean(),
  ]);
  const pMap = Object.fromEntries(profiles.map((p) => [String(p.userId), p]));
  const uMap = Object.fromEntries(users.map((u) => [String(u._id), u]));
  return tasks.map((t) => {
    const o = typeof t.toObject === 'function' ? t.toObject() : t;
    const p = pMap[String(o.employerId)];
    const u = uMap[String(o.employerId)];
    return {
      ...o,
      employer: {
        id: o.employerId,
        companyName: p?.companyName || u?.fullName || 'Unknown employer',
        industry: p?.industry || '',
        logo: p?.logo || '',
        website: p?.website || '',
        description: p?.description || '',
      },
    };
  });
}

export async function ensurePortfolio(studentId) {
  return (await Portfolio.findOne({ studentId })) || Portfolio.create({ studentId, entries: [] });
}

export { StudentProfile };
