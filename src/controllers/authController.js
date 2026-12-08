/** Authentication (SRS 3.2.1): register, login, session lookup, logout. */
import bcrypt from 'bcrypt';
import { env } from '../config/env.js';
import { User, StudentProfile, EmployerProfile, Portfolio } from '../models/index.js';
import { signToken } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';

/** Public shape of the logged-in user, including their profile summary. */
export async function buildSession(user) {
  let profile = null;
  if (user.role === 'student') profile = await StudentProfile.findOne({ userId: user._id }).lean();
  if (user.role === 'employer') profile = await EmployerProfile.findOne({ userId: user._id }).lean();
  return { user: user.toJSON(), profile };
}

/** POST /api/auth/register - create account, hash password, issue JWT. */
export const register = asyncHandler(async (req, res) => {
  const { fullName, email, password, role } = req.body;
  if (await User.findOne({ email })) throw ApiError.conflict('Email already registered.');
  const passwordHash = await bcrypt.hash(password, env.bcryptRounds);
  const user = await User.create({ fullName, email, passwordHash, role });
  if (role === 'student') {
    await StudentProfile.create({ userId: user._id });
    await Portfolio.create({ studentId: user._id, entries: [] });
  } else {
    await EmployerProfile.create({ userId: user._id, contactEmail: email });
  }
  const session = await buildSession(user);
  sendSuccess(res, { token: signToken(user), ...session }, 'Registration successful.', 201);
});

/** POST /api/auth/login - verify credentials and issue JWT. */
export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email }).select('+passwordHash');
  // same message for unknown email and wrong password (avoids user enumeration)
  const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!ok) throw new ApiError(401, 'Invalid credentials.');
  if (!user.isActive) throw ApiError.forbidden('Your account has been deactivated. Please contact the administrator.');
  user.lastLoginAt = new Date();
  await user.save();
  const session = await buildSession(user);
  sendSuccess(res, { token: signToken(user), ...session }, 'Login successful.');
});

/** GET /api/auth/me - current user + profile. */
export const me = asyncHandler(async (req, res) => {
  sendSuccess(res, await buildSession(req.user));
});

/** POST /api/auth/logout - JWT is stateless; the client discards the token (SRS 3.2.1). */
export const logout = asyncHandler(async (_req, res) => {
  sendSuccess(res, null, 'Logged out successfully.');
});
