/**
 * Shared test helpers. Tests run against a REAL MongoDB:
 *   - MONGODB_URI_TEST=mongodb://127.0.0.1:27017/smi_test  (any local/Atlas database), or
 *   - otherwise an in-memory MongoDB is started automatically (mongodb-memory-server).
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.BCRYPT_ROUNDS = '10';

import mongoose from 'mongoose';
import request from 'supertest';

let memoryServer;

export async function setupDb() {
  let uri = process.env.MONGODB_URI_TEST;
  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    uri = memoryServer.getUri('smi_test');
  }
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const { Task, User, Application } = await import('../src/models/index.js');
  await Promise.all([Task.init(), User.init(), Application.init()]);
}

export async function teardownDb() {
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
}

export async function getApp() {
  const { createApp } = await import('../src/app.js');
  return createApp();
}

let counter = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}${Date.now()}${counter++}@test.com`;
export const PASSWORD = 'Passw0rdX';

/** Register a user and return { token, user, email }. */
export async function registerUser(app, role, overrides = {}) {
  const email = overrides.email || uniqueEmail(role);
  const res = await request(app)
    .post('/api/auth/register')
    .send({ fullName: overrides.fullName || `Test ${role}`, email, password: PASSWORD, role });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.data.token, user: res.body.data.user, email };
}

export const auth = (token) => ({ Authorization: `Bearer ${token}` });
export const futureDate = (days = 7) => new Date(Date.now() + days * 86400000).toISOString();

export async function completeEmployer(app, token, company = 'Acme Labs') {
  return request(app).put('/api/employers/me/profile').set(auth(token)).send({ companyName: company, industry: 'Software' });
}

export async function completeStudent(app, token, skills = ['React', 'JavaScript']) {
  return request(app).put('/api/students/me/profile').set(auth(token)).send({ skills, education: 'BS SE', interests: ['Development'] });
}

export async function postTask(app, token, overrides = {}) {
  return request(app)
    .post('/api/tasks')
    .set(auth(token))
    .send({
      title: 'Build a React widget',
      description: 'Build a reusable React widget with tests and docs for our dashboard.',
      requiredSkills: ['React', 'JavaScript', 'CSS'],
      category: 'Development',
      deadline: futureDate(7),
      stipend: 5000,
      ...overrides,
    });
}

export { request, mongoose };
