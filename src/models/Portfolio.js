/** Portfolios collection (SRS 3.7). Entries are appended automatically when work is accepted. */
import mongoose from 'mongoose';

const entrySchema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task' },
    title: String,
    company: String,
    skills: [String],
    rating: Number,
    feedback: String,
    completedAt: Date,
    files: [String],
    githubLink: String,
    demoLink: String,
  },
  { _id: false }
);

const portfolioSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    entries: { type: [entrySchema], default: [] },
  },
  { timestamps: true }
);

export const Portfolio = mongoose.model('Portfolio', portfolioSchema);
