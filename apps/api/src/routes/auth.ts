import { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { loadEnv } from "@chess-club/config";
import { generatePKCE, getGoogleAuthUrl, exchangeCodeForTokens, findOrCreateUser } from "../lib/auth/oauth.js";
import { createSession, loadSession, revokeSession, touchSession } from "../lib/auth/sessions.js";
import { getCookieConfig } from "../lib/auth/cookies.js";

const env = loadEnv();

export type AuthRateLimits = {
  sessionMax?: number;
  oauthMax?: number;
};

/**
 * Register authentication routes
 */
export async function registerAuthRoutes(app: FastifyInstance, limits: AuthRateLimits): Promise<void> {
  // Per-IP, per-process limits run before session lookup. Each OAuth route
  // gets its own bucket so starting a login cannot exhaust callback capacity.
  await app.register(rateLimit, { max: limits.sessionMax ?? 120, timeWindow: "1 minute" });
  const oauthOptions = { config: { rateLimit: { max: limits.oauthMax ?? 20 } } };

  // GET /auth/google/start - Start Google OAuth flow
  app.get("/auth/google/start", oauthOptions, async (request, reply) => {
    const { codeVerifier, codeChallenge, state } = await generatePKCE();

    // Store PKCE verifier and state in short-lived cookies
    reply.setCookie("oauth_state", state, {
      path: "/",
      httpOnly: true,
      secure: env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 10 * 60 // 10 minutes
    });

    reply.setCookie("oauth_code_verifier", codeVerifier, {
      path: "/",
      httpOnly: true,
      secure: env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 10 * 60 // 10 minutes
    });

    const authUrl = getGoogleAuthUrl(state, codeChallenge);
    return reply.redirect(authUrl);
  });

  // GET /auth/google/callback - Handle Google OAuth callback
  app.get<{ Querystring: { code?: string; state?: string } }>("/auth/google/callback", oauthOptions, async (request, reply) => {
    const { code, state } = request.query;

    if (!code || !state) {
      return reply.redirect(`${env.WEB_BASE_URL}/login?error=missing_params`);
    }

    const storedState = request.cookies.oauth_state;
    const codeVerifier = request.cookies.oauth_code_verifier;

    // Clear PKCE cookies
    reply.clearCookie("oauth_state", { path: "/" });
    reply.clearCookie("oauth_code_verifier", { path: "/" });

    if (!storedState || storedState !== state || !codeVerifier) {
      return reply.redirect(`${env.WEB_BASE_URL}/login?error=invalid_state`);
    }

    try {
      const googleUser = await exchangeCodeForTokens(code, codeVerifier);
      const db = app.db;
      const { userId, isNewUser } = await findOrCreateUser(db, googleUser);

      // Create session
      const { token, expiresAt } = await createSession(db, userId);

      // Set session cookie
      reply.setCookie(getCookieConfig().name, token, getCookieConfig());

      // Redirect to web app
      const redirectUrl = isNewUser ? `${env.WEB_BASE_URL}/welcome` : env.WEB_BASE_URL;
      return reply.redirect(redirectUrl);
    } catch (error) {
      console.error("OAuth callback error:", error);
      return reply.redirect(`${env.WEB_BASE_URL}/login?error=oauth_failed`);
    }
  });

  // POST /auth/logout - Logout user
  app.post("/auth/logout", async (request, reply) => {
    const token = request.cookies.sid;
    if (token) {
      await revokeSession(app.db, token);
    }

    reply.clearCookie(getCookieConfig().name);
    return reply.send({ message: "Logged out successfully" });
  });

  // GET /auth/me - Get current user info
  app.get("/auth/me", async (request, reply) => {
    const token = request.cookies.sid;
    if (!token) {
      return reply.status(401).send({
        error: "Unauthorized",
        message: "Not authenticated"
      });
    }

    const session = await loadSession(app.db, token);
    if (!session) {
      reply.clearCookie(getCookieConfig().name);
      return reply.status(401).send({
        error: "Unauthorized",
        message: "Invalid session"
      });
    }

    // Touch session to extend expiry
    await touchSession(app.db, session.sessionId);

    return reply.send({
      user: {
        id: session.id,
        email: session.email,
        name: session.name,
        memberships: session.memberships
      }
    });
  });
}
