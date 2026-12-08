/** Zod-based request validation returning field-specific errors (SRS 3.2.5 error handling). */
import { ApiError } from '../utils/ApiError.js';

export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const errors = result.error.issues.map((i) => ({
      field: i.path.join('.') || source,
      message: i.message,
    }));
    return next(ApiError.badRequest(errors[0]?.message || 'Validation failed.', errors));
  }
  req[source] = result.data;
  next();
};
