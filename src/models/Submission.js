/** Submissions collection (SDD 4.2). `revision` counts resubmissions after "Revision Requested". */
import mongoose from 'mongoose';

const submissionSchema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Application' },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    files: { type: [String], default: [] }, // Cloudinary (or local fallback) URLs
    githubLink: { type: String, trim: true, maxlength: 500, default: '' },
    demoLink: { type: String, trim: true, maxlength: 500, default: '' },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    revision: { type: Number, default: 1 },
    reviewed: { type: Boolean, default: false },
    submittedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const Submission = mongoose.model('Submission', submissionSchema);
