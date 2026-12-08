/** StudentProfiles collection (SDD 4.2 / SRS 3.4). One-to-one with a student user. */
import mongoose from 'mongoose';

const urlField = { type: String, trim: true, maxlength: 500, default: '' };

const studentProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    education: { type: String, trim: true, maxlength: 300, default: '' },
    skills: { type: [String], default: [] },
    interests: { type: [String], default: [] },
    portfolioLinks: { type: [String], default: [] },
    githubLink: urlField,
    linkedinLink: urlField,
    profilePicture: urlField,
    resume: urlField,
    gpa: { type: Number, min: 0, max: 4, default: null },
    bio: { type: String, trim: true, maxlength: 600, default: '' },
    profileStrengthScore: { type: Number, min: 0, max: 100, default: 0 },
    savedTasks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }], // wishlist (SDD 6.3)
  },
  { timestamps: true }
);

export const StudentProfile = mongoose.model('StudentProfile', studentProfileSchema);
