/** Applications collection (SDD 4.2). A student can apply once per task (unique index). */
import mongoose from 'mongoose';

const applicationSchema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    proposal: { type: String, required: [true, 'A cover note is required.'], trim: true, maxlength: 1000 },
    status: { type: String, enum: ['Pending', 'Assigned', 'Not Selected'], default: 'Pending' },
    aiMatchScore: { type: Number, min: 0, max: 100, default: 0 },
    appliedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

applicationSchema.index({ taskId: 1, studentId: 1 }, { unique: true });
applicationSchema.index({ studentId: 1, appliedAt: -1 });

export const Application = mongoose.model('Application', applicationSchema);
