// @ts-check
import jwt from '@fastify/jwt';
import cookie from '@fastify/cookie';
import { unauthenticated } from '../errors.js';

export const COOKIE = 'em_token';
const MAX_AGE = 60 * 60 * 24 * 7;

export async function installAuth(app, config) {
  await app.register(cookie);
  await app.register(jwt, {
    secret: config.JWT_SECRET,
    cookie: { cookieName: COOKIE, signed: false },
    sign: { expiresIn: MAX_AGE },
  });

  /** preHandler: sets req.user = { sub, email } or answers 401. */
  app.decorate('authenticate', async req => {
    try {
      await req.jwtVerify();
    } catch {
      throw unauthenticated();
    }
  });
  app.decorate('startSession', (reply, organiser) => {
    const token = app.jwt.sign({ sub: organiser.id, email: organiser.email });
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      path: '/',
      maxAge: MAX_AGE,
    });
  });
  app.decorate('endSession', reply => reply.clearCookie(COOKIE, { path: '/' }));
}
