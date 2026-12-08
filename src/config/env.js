/**
 * Central environment configuration.
 * All environment-specific values come from .env (SRS 3.5.5 - never hard-coded).
 */
import dotenv from 'dotenv';
dotenv.config();

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isTest: process.env.NODE_ENV === 'test',
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_micro_internship',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-change-me-please-use-a-long-random-string',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  bcryptRounds: Math.max(10, Number(process.env.BCRYPT_ROUNDS) || 12), // SRS 3.5.4: salt factor >= 10
  clientUrls: list(process.env.CLIENT_URL || 'http://localhost:5173,http://localhost:8443'),
  serveClient: process.env.SERVE_CLIENT === 'true',
  maxFileSizeMB: 10, // SRS 2.4: 10 MB per upload
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },
  smtp: {
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.EMAIL_FROM || 'MicroPath <no-reply@micropath.local>',
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  },
  admin: {
    name: process.env.ADMIN_NAME || 'Platform Admin',
    email: process.env.ADMIN_EMAIL || 'admin@micropath.local',
    password: process.env.ADMIN_PASSWORD || 'Admin@12345',
  },
  rateLimitEnabled: process.env.NODE_ENV !== 'test' && process.env.DISABLE_RATE_LIMIT !== 'true',
};

if (env.isProd && env.jwtSecret.startsWith('dev-only')) {
  console.warn('[security] JWT_SECRET is not set. Set a long random value in production!');
}
