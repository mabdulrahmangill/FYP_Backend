/** Creates an in-app notification and (optionally) sends the same message by email. */
import { Notification, User } from '../models/index.js';
import { sendEmail } from './email.js';

export async function notify(userId, { type, title, message = '', link = '' }, { email = true } = {}) {
  try {
    await Notification.create({ userId, type, title, message, link });
    if (email) {
      const user = await User.findById(userId).select('email fullName');
      if (user) {
        // fire-and-forget: never block the API response on SMTP
        sendEmail({
          to: user.email,
          subject: `[MicroPath] ${title}`,
          text: `Hi ${user.fullName},\n\n${message}\n\n— MicroPath`,
        });
      }
    }
  } catch (err) {
    console.warn('[notify] failed:', err.message);
  }
}
