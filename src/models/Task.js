/** Tasks collection (SDD 4.2). Lifecycle follows SRS 4.3.1 state-transition table. */
import mongoose from 'mongoose';

export const TASK_STATUS = ['Open', 'Assigned', 'Submitted', 'Completed', 'Closed'];

const taskSchema = new mongoose.Schema(
  {
    employerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    requiredSkills: {
      type: [String],
      validate: [(v) => v.length >= 1, 'At least one required skill is needed.'],
    },
    category: { type: String, required: true, trim: true },
    deadline: { type: Date, required: true },
    status: { type: String, enum: TASK_STATUS, default: 'Open', index: true },
    stipend: { type: Number, min: 0, default: null }, // display only - no payments in v1 (SRS 3.6)
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    assignedAt: Date,
    revisionRequested: { type: Boolean, default: false }, // "Assigned (Revision)" state
    completedAt: Date,
  },
  { timestamps: true }
);

taskSchema.index({ status: 1, deadline: 1 });
taskSchema.index({ title: 'text', description: 'text', requiredSkills: 'text' });

export const Task = mongoose.model('Task', taskSchema);
