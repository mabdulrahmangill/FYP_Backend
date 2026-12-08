/** MongoDB connection via Mongoose (SRS 3.1.1). */
import mongoose from 'mongoose';
import dns from 'node:dns';
import { env } from './env.js';

// DNS workaround for your PC only, not needed on Vercel
if (!process.env.VERCEL) dns.setServers(['1.1.1.1', '1.0.0.1', '8.8.8.8']);
mongoose.set('strictQuery', true);

let connecting = null;

export async function connectDB(uri = env.mongoUri) {
  if (!connecting) {
    connecting = mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 }).catch((err) => {
      connecting = null; // allow a retry on the next request
      throw err;
    });
  }
  await connecting;
  return mongoose.connection;
}

export async function disconnectDB() {
  await mongoose.disconnect();
  connecting = null;
}