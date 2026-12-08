/** Zod schemas for every write endpoint. Messages are user-facing (SRS 3.2.x error handling). */
import { z } from 'zod';
import { TASK_CATEGORIES } from './helpers.js';

const emptyToUndef = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalUrl = z.preprocess(
  emptyToUndef,
  z.string().trim().max(500).url('Please enter a valid URL (include https://).').optional()
);
const urlOrEmpty = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https?:\/\/[^\s]+\.[^\s]+/i.test(v), 'Please enter a valid URL (include https://).');

export const passwordRule = z
  .string({ required_error: 'Password is required.' })
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password is too long.')
  .regex(/[a-z]/, 'Password must contain a lowercase letter.')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter.')
  .regex(/\d/, 'Password must contain a number.');

export const registerSchema = z.object({
  fullName: z.string({ required_error: 'Full name is required.' }).trim().min(2, 'Full name must be at least 2 characters.').max(100, 'Full name must be at most 100 characters.'),
  email: z.string({ required_error: 'Email is required.' }).trim().toLowerCase().email('Please enter a valid email address.'),
  password: passwordRule,
  role: z.enum(['student', 'employer'], { errorMap: () => ({ message: 'Role must be either student or employer.' }) }),
});

export const loginSchema = z.object({
  email: z.string({ required_error: 'Email is required.' }).trim().toLowerCase().email('Please enter a valid email address.'),
  password: z.string({ required_error: 'Password is required.' }).min(1, 'Password is required.'),
});

const tagList = z.array(z.string().trim().min(1).max(40)).max(30);

export const studentProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required.').max(100).optional(),
  education: z.string().trim().max(300).optional(),
  skills: tagList.min(1, 'Please add at least one skill.'),
  interests: tagList.optional(),
  portfolioLinks: z.array(urlOrEmpty.refine((v) => v !== '', 'Please enter a valid URL (include https://).')).max(10).optional(),
  githubLink: urlOrEmpty.optional(),
  linkedinLink: urlOrEmpty.optional(),
  profilePicture: urlOrEmpty.optional(),
  resume: urlOrEmpty.optional(),
  gpa: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().min(0, 'GPA must be between 0 and 4.').max(4, 'GPA must be between 0 and 4.').optional()),
  bio: z.string().trim().max(600).optional(),
});

export const employerProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  companyName: z.string({ required_error: 'Company name is required.' }).trim().min(2, 'Company name is required.').max(150),
  industry: z.string({ required_error: 'Industry is required.' }).trim().min(2, 'Industry is required.').max(100),
  website: urlOrEmpty.optional(),
  description: z.string().trim().max(1500).optional(),
  contactEmail: z.preprocess(emptyToUndef, z.string().trim().toLowerCase().email('Please enter a valid contact email.').optional()),
  logo: urlOrEmpty.optional(),
});

const taskBase = {
  title: z.string({ required_error: 'Title is required.' }).trim().min(3, 'Title must be at least 3 characters.').max(200, 'Title must be at most 200 characters.'),
  description: z.string({ required_error: 'Description is required.' }).trim().min(20, 'Description must be at least 20 characters.').max(5000),
  requiredSkills: tagList.min(1, 'Please add at least one required skill.'),
  category: z.enum(TASK_CATEGORIES, { errorMap: () => ({ message: 'Please select a valid category.' }) }),
  deadline: z.coerce.date({ errorMap: () => ({ message: 'Please provide a valid deadline.' }) }),
  stipend: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().min(0, 'Compensation cannot be negative.').max(10000000).optional()),
};
const futureDeadline = (d) => d.getTime() > Date.now();

export const createTaskSchema = z
  .object(taskBase)
  .refine((v) => futureDeadline(v.deadline), { path: ['deadline'], message: 'Deadline must be a future date.' });

export const updateTaskSchema = z
  .object(taskBase)
  .partial()
  .refine((v) => !v.deadline || futureDeadline(v.deadline), { path: ['deadline'], message: 'Deadline must be a future date.' })
  .refine((v) => !v.requiredSkills || v.requiredSkills.length >= 1, { path: ['requiredSkills'], message: 'Please add at least one required skill.' });

export const applySchema = z.object({
  taskId: z.string({ required_error: 'Task is required.' }).regex(/^[a-f\d]{24}$/i, 'Invalid task id.'),
  proposal: z.string({ required_error: 'Please write a short cover note.' }).trim().min(10, 'Cover note must be at least 10 characters.').max(1000, 'Cover note must be at most 1000 characters.'),
});

export const assignSchema = z
  .object({
    applicationId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    studentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  })
  .refine((v) => v.applicationId || v.studentId, { message: 'Please select an applicant to assign.' });

export const submissionFieldsSchema = z.object({
  taskId: z.string({ required_error: 'Task is required.' }).regex(/^[a-f\d]{24}$/i, 'Invalid task id.'),
  githubLink: z.preprocess(emptyToUndef, z.string().trim().url('Please enter a valid GitHub URL.').max(500).optional()),
  demoLink: z.preprocess(emptyToUndef, z.string().trim().url('Please enter a valid demo URL.').max(500).optional()),
  notes: z.string().trim().max(2000, 'Notes must be at most 2000 characters.').optional(),
});

export const reviewSchema = z.object({
  submissionId: z.string({ required_error: 'Submission is required.' }).regex(/^[a-f\d]{24}$/i, 'Invalid submission id.'),
  rating: z.coerce.number({ invalid_type_error: 'Please provide a rating before submitting review.', required_error: 'Please provide a rating before submitting review.' })
    .int('Rating must be a whole number.')
    .min(1, 'Please provide a rating before submitting review.')
    .max(5, 'Rating must be between 1 and 5.'),
  feedback: z.string({ required_error: 'Please write some feedback.' }).trim().min(3, 'Please write some feedback.').max(2000, 'Feedback must be at most 2000 characters.'),
  decision: z.enum(['Accepted', 'Revision Requested'], { errorMap: () => ({ message: 'Decision must be Accepted or Revision Requested.' }) }),
});

export const proposalFeedbackSchema = z.object({
  taskId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid task id.'),
  proposal: z.string().trim().min(1, 'Write your cover note first.').max(1000),
});

export const bulkUsersSchema = z.object({
  ids: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1, 'Select at least one item.').max(200),
  action: z.enum(['activate', 'deactivate']),
});
export const bulkTasksSchema = z.object({
  ids: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1, 'Select at least one item.').max(200),
  action: z.enum(['close', 'delete']),
});
export const statusSchema = z.object({ isActive: z.boolean({ required_error: 'isActive is required.' }) });
