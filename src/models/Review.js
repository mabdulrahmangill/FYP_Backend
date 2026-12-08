/** Reviews collection (SDD 4.2). Exactly one review per submission. */
import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema(
  {
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Submission', required: true, unique: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
    employerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    feedback: { type: String, required: true, trim: true, maxlength: 2000 },
    decision: { type: String, enum: ['Accepted', 'Revision Requested'], required: true },
    reviewedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const Review = mongoose.model('Review', reviewSchema);
