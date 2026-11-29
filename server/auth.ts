import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { PikaCartDb } from './dbTypes.ts';

const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');
let warnedMissingSecret = false;

function getSigningSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (
    !warnedMissingSecret &&
    (process.env.NODE_ENV === 'production' || Boolean(process.env.NETLIFY))
  ) {
    warnedMissingSecret = true;
    console.warn(
      'AUTH_SECRET is unset or shorter than 16 characters; using an ephemeral signing key that will reset across serverless invocations.'
    );
  }
  return EPHEMERAL_SIGNING_SECRET;
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

export function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return resolve(false);
    const [salt, expectedHex] = parts;
    if (!salt || !expectedHex) return resolve(false);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err || derivedKey.length !== expectedBuf.length) {
        return resolve(false);
      }
      resolve(crypto.timingSafeEqual(derivedKey, expectedBuf));
    });
  });
}

export interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
  exp: number;
}

export function signAuthToken(
  payload: Omit<TokenPayload, 'exp'>,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  const fullPayload: TokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as Partial<TokenPayload>;
    if (
      typeof parsed.sub !== 'string' ||
      !parsed.sub ||
      typeof parsed.email !== 'string' ||
      typeof parsed.name !== 'string' ||
      (parsed.role !== 'customer' && parsed.role !== 'admin') ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed as TokenPayload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const payload = token ? verifyAuthToken(token) : null;
  if (!payload) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  (req as Request & { authUser?: TokenPayload }).authUser = payload;
  next();
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const payload = token ? verifyAuthToken(token) : null;
  if (!payload || payload.role !== 'admin') {
    res.status(401).json({ error: 'Admin authorization required.' });
    return;
  }
  (req as Request & { authUser?: TokenPayload }).authUser = payload;
  next();
}

export const ADMIN_PASSCODE_KEY = 'admin_passcode_hash';

export async function isAdminPasscodeConfigured(db: PikaCartDb): Promise<boolean> {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode) return true;
  return Boolean(await db.getSetting(ADMIN_PASSCODE_KEY));
}

export async function verifyAdminPasscode(
  db: PikaCartDb,
  candidate: string
): Promise<boolean> {
  if (!candidate || typeof candidate !== 'string') return false;
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPasscode).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const storedHash = await db.getSetting(ADMIN_PASSCODE_KEY);
  if (!storedHash) return false;
  return verifyPassword(candidate, storedHash);
}

export async function claimFirstRunAdminPasscode(
  db: PikaCartDb,
  passcode: string
): Promise<{ ok: boolean; error?: string }> {
  if (process.env.ADMIN_PASSCODE?.trim()) {
    return {
      ok: false,
      error: 'Admin passcode is already managed by server environment configuration.',
    };
  }
  const trimmed = passcode.trim();
  if (trimmed.length < 8) {
    return {
      ok: false,
      error: 'Choose an admin password with at least 8 characters.',
    };
  }
  const hash = await hashPassword(trimmed);
  const inserted = await db.setSettingIfMissing(ADMIN_PASSCODE_KEY, hash);
  if (!inserted) {
    return {
      ok: false,
      error: 'Admin access has already been claimed.',
    };
  }
  return { ok: true };
}

export function verifyHmacSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const trimmed = signatureHeader.trim();
  const hmac = crypto.createHmac('sha256', secret).update(rawBody);
  const expectedBase64 = hmac.digest('base64');
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const candidates = [expectedBase64, expectedHex, `sha256=${expectedHex}`];
  const providedBuf = Buffer.from(trimmed);

  return candidates.some((candidate) => {
    const candidateBuf = Buffer.from(candidate);
    return (
      providedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(providedBuf, candidateBuf)
    );
  });
}
