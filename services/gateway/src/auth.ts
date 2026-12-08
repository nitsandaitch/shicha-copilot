import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

/**
 * אימות WebSocket מבוסס JWT (HS256) — שלב 3.
 * בשלב 7/8 יוחלף המנפיק ב-SSO ארגוני (OIDC/SAML) — ה-Gateway רק מאמת.
 */

export const JWT_ISSUER = 'shicha-gateway';
export const JWT_AUDIENCE = 'shicha-desktop';

const ClaimsSchema = z.object({
  sub: z.string().min(1),
  tid: z.string().min(1),
  role: z.enum(['rep', 'manager', 'admin']).default('rep')
});

export type AuthClaims = z.infer<typeof ClaimsSchema>;

export class GatewayAuth {
  private readonly key: Uint8Array;

  public constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  public async issue(claims: AuthClaims, ttlSeconds = 3600): Promise<string> {
    return new SignJWT({ tid: claims.tid, role: claims.role })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ttlSeconds}s`)
      .sign(this.key);
  }

  public async verify(token: string): Promise<AuthClaims> {
    const { payload } = await jwtVerify(token, this.key, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256']
    });
    return ClaimsSchema.parse(payload);
  }
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}
