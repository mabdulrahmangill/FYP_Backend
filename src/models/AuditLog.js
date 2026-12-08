/** Audit trail of every admin action (SRS 3.2.17: "All admin actions are logged"). */
import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    adminName: String,
    action: { type: String, required: true },
    targetType: String,
    targetId: String,
    details: String,
  },
  { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
