/** EmployerProfiles collection (SDD 4.2 / SRS 3.4). One-to-one with an employer user. */
import mongoose from 'mongoose';

const employerProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    companyName: { type: String, trim: true, maxlength: 150, default: '' },
    industry: { type: String, trim: true, maxlength: 100, default: '' },
    website: { type: String, trim: true, maxlength: 300, default: '' },
    description: { type: String, trim: true, maxlength: 1500, default: '' },
    logo: { type: String, trim: true, maxlength: 500, default: '' },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 150, default: '' },
  },
  { timestamps: true }
);

export const EmployerProfile = mongoose.model('EmployerProfile', employerProfileSchema);
