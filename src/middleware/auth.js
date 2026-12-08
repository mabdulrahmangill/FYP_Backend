/**
 * JWT authentication + role-based access control (SRS 3.2.2).
 * Missing/expired/invalid token -> 401. Role mismatch -> 403.
 */
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/helpers.js';

export const signToken = (user) =>
  jwt.sign({ id: user._id.toString(), role: user.role }, env.jwtSecret, { expiresIn: env.jwtExpiresIn });

async function resolveUser(req, { required }) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    if (required) throw ApiError.unauthorized('Authentication token is missing.');
    return;
  }
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    if (required) throw ApiError.unauthorized('Your session has expired or the token is invalid. Please log in again.');
    return;
  }
  const user = await User.findById(payload.id);
  if (!user) {
    if (required) throw ApiError.unauthorized('Account no longer exists.');
    return;
  }
  if (!user.isActive) throw ApiError.forbidden('Your account has been deactivated. Please contact the administrator.');
  req.user = user;
}

/** Require a valid JWT. */
export const authenticate = asyncHandler(async (req, _res, next) => {
  await resolveUser(req, { required: true });
  next();
});

/** Attach req.user when a valid token is supplied, otherwise continue anonymously. */
export const optionalAuth = asyncHandler(async (req, _res, next) => {
  await resolveUser(req, { required: false });
  next();
});

/** Restrict a route to the given roles (must run after authenticate). */
export const authorize = (...roles) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (!roles.includes(req.user.role)) return next(ApiError.forbidden());
  next();
};
