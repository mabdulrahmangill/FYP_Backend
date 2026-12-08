/** API route table. Every route is mounted under /api (see app.js). */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { authenticate, optionalAuth, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { uploadSingle, uploadSubmissionFiles } from '../middleware/upload.js';
import * as v from '../utils/validators.js';
import * as auth from '../controllers/authController.js';
import * as profile from '../controllers/profileController.js';
import * as tasks from '../controllers/taskController.js';
import * as apps from '../controllers/applicationController.js';
import * as subs from '../controllers/submissionController.js';
import * as reviews from '../controllers/reviewController.js';
import * as ai from '../controllers/aiController.js';
import * as notif from '../controllers/notificationController.js';
import * as dash from '../controllers/dashboardController.js';
import * as admin from '../controllers/adminController.js';
import { uploadFile } from '../controllers/uploadController.js';

const router = Router();
const student = [authenticate, authorize('student')];
const employer = [authenticate, authorize('employer')];
const adminOnly = [authenticate, authorize('admin')];

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => !env.rateLimitEnabled,
  message: { success: false, message: 'Too many attempts. Please try again in a few minutes.' },
});

router.get('/health', (_req, res) => res.json({ success: true, message: 'OK', data: { status: 'up', time: new Date().toISOString() } }));

// ---- Authentication (FR-01, FR-02) ----
router.post('/auth/register', authLimiter, validate(v.registerSchema), auth.register);
router.post('/auth/login', authLimiter, validate(v.loginSchema), auth.login);
router.get('/auth/me', authenticate, auth.me);
router.post('/auth/logout', authenticate, auth.logout);

// ---- Profiles, portfolio, wishlist (FR-03, FR-07) ----
router.get('/students/me/profile', ...student, profile.getMyStudentProfile);
router.put('/students/me/profile', ...student, validate(v.studentProfileSchema), profile.updateMyStudentProfile);
router.get('/students/me/portfolio', ...student, profile.getMyPortfolio);
router.get('/students/me/saved', ...student, profile.listSaved);
router.post('/students/me/saved/:taskId', ...student, profile.toggleSaved);
router.get('/portfolio/:studentId', profile.getPublicPortfolio);
router.get('/employers/me/profile', ...employer, profile.getMyEmployerProfile);
router.put('/employers/me/profile', ...employer, validate(v.employerProfileSchema), profile.updateMyEmployerProfile);
router.get('/employers/:id/profile', profile.getPublicEmployer);

// ---- Uploads (avatar / logo / resume) ----
router.post('/uploads/image', authenticate, uploadSingle('image'), uploadFile('images'));
router.post('/uploads/resume', ...student, uploadSingle('resume'), uploadFile('resumes'));

// ---- Tasks (FR-04, FR-08) ----
router.get('/tasks', optionalAuth, tasks.listTasks);
router.get('/tasks/mine', ...employer, tasks.myTasks);
router.get('/tasks/categories', tasks.categories);
router.get('/tasks/:id', optionalAuth, tasks.getTask);
router.post('/tasks', ...employer, validate(v.createTaskSchema), tasks.createTask);
router.put('/tasks/:id', ...employer, validate(v.updateTaskSchema), tasks.updateTask);
router.delete('/tasks/:id', ...employer, tasks.deleteTask);
router.post('/tasks/:id/close', ...employer, tasks.closeTask);

// ---- Applications (FR-05, FR-09, FR-10) ----
router.post('/applications', ...student, validate(v.applySchema), apps.apply);
router.get('/applications/mine', ...student, apps.myApplications);
router.get('/tasks/:id/applications', authenticate, authorize('employer', 'admin'), apps.listApplicants);
router.post('/tasks/:id/assign', ...employer, validate(v.assignSchema), apps.assignTask);

// ---- Submissions & reviews (FR-06, FR-11) ----
router.post('/submissions', ...student, uploadSubmissionFiles, subs.createSubmission);
router.get('/submissions', authenticate, authorize('student', 'employer'), subs.listSubmissions);
router.get('/submissions/:id', authenticate, subs.getSubmission);
router.post('/reviews', ...employer, validate(v.reviewSchema), reviews.createReview);
router.get('/reviews/mine', authenticate, authorize('student', 'employer'), reviews.myReviews);

// ---- AI (FR-12, FR-13) ----
router.get('/ai/recommendations', ...student, ai.recommendations);
router.get('/ai/profile-strength', ...student, ai.profileStrength);
router.get('/ai/skill-gaps', ...student, ai.skillGaps);
router.post('/ai/proposal-feedback', ...student, validate(v.proposalFeedbackSchema), ai.proposalFeedbackHandler);

// ---- Dashboards & notifications ----
router.get('/dashboard/student', ...student, dash.studentDashboard);
router.get('/dashboard/employer', ...employer, dash.employerDashboard);
router.get('/notifications', authenticate, notif.listNotifications);
router.put('/notifications/read-all', authenticate, notif.markAllRead);
router.put('/notifications/:id/read', authenticate, notif.markRead);

// ---- Admin (FR-14, FR-15) ----
router.get('/admin/stats', ...adminOnly, admin.stats);
router.get('/admin/users', ...adminOnly, admin.listUsers);
router.post('/admin/users/bulk', ...adminOnly, validate(v.bulkUsersSchema), admin.bulkUsers);
router.patch('/admin/users/:id/status', ...adminOnly, validate(v.statusSchema), admin.setUserStatus);
router.delete('/admin/users/:id', ...adminOnly, admin.deleteUser);
router.get('/admin/tasks', ...adminOnly, admin.listTasks);
router.post('/admin/tasks/bulk', ...adminOnly, validate(v.bulkTasksSchema), admin.bulkTasks);
router.patch('/admin/tasks/:id/close', ...adminOnly, admin.closeTask);
router.delete('/admin/tasks/:id', ...adminOnly, admin.deleteTask);
router.get('/admin/applications', ...adminOnly, admin.listApplications);
router.get('/admin/reviews', ...adminOnly, admin.listReviews);
router.delete('/admin/reviews/:id', ...adminOnly, admin.deleteReview);
router.get('/admin/audit-logs', ...adminOnly, admin.auditLogs);

export default router;
