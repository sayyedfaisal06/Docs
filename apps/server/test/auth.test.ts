import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { ada, bob, signUp, testDatabase } from './helpers.js';

const newApp = testDatabase();

describe('accounts', () => {
  it('signs up, says who is signed in, and signs out', async () => {
    const agent = request.agent(newApp());
    const signup = await agent
      .post('/api/auth/signup')
      .send({ ...ada, email: ' Ada@Example.com ' });

    expect(signup.status).toBe(201);
    expect(signup.body.user).toMatchObject({ name: 'Ada Lovelace', email: 'ada@example.com' });
    expect(JSON.stringify(signup.body)).not.toContain('correct horse');
    const cookie = String(signup.headers['set-cookie']);
    expect(cookie).toMatch(/^sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    expect((await agent.get('/api/auth/me')).body.user).toEqual(signup.body.user);
    await agent.post('/api/auth/logout').expect(204);
    const after = await agent.get('/api/auth/me');
    expect(after.status).toBe(401);
    expect(after.body.error).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('signs in with the right password only', async () => {
    const app = newApp();
    await signUp(app, ada);
    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ email: ada.email, password: 'wrong password' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: ada.password });
    const right = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ADA@example.com', password: ada.password });

    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(unknown.status).toBe(401);
    expect(right.status).toBe(200);
    expect(right.body.user.email).toBe(ada.email);
    expect(String(right.headers['set-cookie'])).toMatch(/^sid=/);
  });

  it('checks what is signed up with', async () => {
    const app = newApp();
    await signUp(app, ada);
    const taken = await request(app)
      .post('/api/auth/signup')
      .send({ ...bob, email: 'ADA@example.com' });
    const short = await request(app)
      .post('/api/auth/signup')
      .send({ ...bob, password: 'short' });
    const email = await request(app)
      .post('/api/auth/signup')
      .send({ ...bob, email: 'not an email' });

    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(short.status).toBe(400);
    expect(short.body.error.message).toMatch(/8 characters/);
    expect(email.status).toBe(400);
  });

  it('changes the name others see', async () => {
    const agent = await signUp(newApp(), ada);
    const res = await agent.patch('/api/auth/me').send({ name: '  Countess  ' });

    expect(res.body.user).toMatchObject({ name: 'Countess', email: ada.email });
    expect((await agent.get('/api/auth/me')).body.user.name).toBe('Countess');
  });

  it('says when a session has expired, rather than that no one signed in', async () => {
    const app = newApp();
    const agent = await signUp(app, ada);
    const signup = await agent.get('/api/auth/me').expect(200);
    expect(signup.body.user.email).toBe(ada.email);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
      const expired = await agent.get('/api/auth/me');
      expect(expired.status).toBe(401);
      expect(expired.body.error).toMatchObject({ code: 'SESSION_EXPIRED' });
      // It stays expired (for every request) until signing in again or out.
      const again = await agent.get('/api/documents');
      expect(again.body.error).toMatchObject({ code: 'SESSION_EXPIRED' });
      await agent.post('/api/auth/logout').expect(204);
      const after = await agent.get('/api/auth/me');
      expect(after.body.error).toMatchObject({ code: 'UNAUTHENTICATED' });
    } finally {
      vi.useRealTimers();
    }

    const unknown = await request(app).get('/api/documents').set('Cookie', 'sid=made-up');
    expect(unknown.body.error).toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('keeps the cookie longer than the session, so an expired one can be told apart', async () => {
    const res = await request(newApp()).post('/api/auth/signup').send(ada);
    const maxAge = Number(/Max-Age=(\d+)/i.exec(String(res.headers['set-cookie']))?.[1]);

    expect(maxAge).toBeGreaterThan(30 * 24 * 60 * 60);
  });

  it('limits sign-in attempts', async () => {
    const app = newApp({ AUTH_RATE_LIMIT_MAX: 2 });
    const attempt = () =>
      request(app).post('/api/auth/login').send({ email: ada.email, password: 'guess' });
    await attempt();
    await attempt();

    expect((await attempt()).status).toBe(429);
  });
});
