/**
 * Email notifications via Nodemailer / SMTP (SRS 3.1.1).
 * When SMTP is not configured the message is only logged, so the app never
 * breaks because of a missing mail server. Failures are swallowed on purpose.
 */
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter;
const smtpEnabled = () => Boolean(env.smtp.host);

function getTransporter() {
  if (transporter) return transporter;
  transporter = smtpEnabled()
    ? nodemailer.createTransport({
        host: env.smtp.host,
        port: env.smtp.port,
        secure: env.smtp.secure,
        auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
      })
    : nodemailer.createTransport({ jsonTransport: true });
  return transporter;
}

export async function sendEmail({ to, subject, text }) {
  if (!to) return false;
  try {
    const info = await getTransporter().sendMail({ from: env.smtp.from, to, subject, text });
    if (!smtpEnabled() && !env.isTest) console.log(`[email:dev] -> ${to} | ${subject}`);
    return Boolean(info);
  } catch (err) {
    console.warn('[email] delivery failed:', err.message);
    return false;
  }
}
