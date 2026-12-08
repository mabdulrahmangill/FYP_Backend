/** MongoDB connection via Mongoose (SRS 3.1.1). */
import mongoose from 'mongoose';
import { env } from './env.js';
import dns from 'node:dns'
dns.setServers(['1.1.1.1', '1.0.0.1', '8.8.8.8'])
mongoose.set('strictQuery', true);

export async function connectDB(uri = env.mongoUri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  return mongoose.connection;
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
