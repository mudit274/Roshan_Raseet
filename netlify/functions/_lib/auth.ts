import { SignJWT, jwtVerify } from 'jose';
import crypto from 'node:crypto';
import type { HandlerEvent } from '@netlify/functions';
import type { AuthSession } from '../../../shared/types';

const COOKIE_NAME = 'rr_session';

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NETLIFY === 'true' || process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET environment variable must be set in Netlify.');
    }
    return new TextEncoder().encode('local-dev-only-jwt-secret-change-in-prod');
  }
  return new TextEncoder().encode(secret);
}

export async function signStaffSession(session: AuthSession): Promise<string> {
  return new SignJWT({ ...session })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .sign(getJwtSecretBytes());
}

export async function verifyStaffSession(token: string): Promise<AuthSession | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes());
    if (!payload.account_id || !payload.role) return null;
    return {
      account_id: String(payload.account_id),
      role: payload.role as AuthSession['role'],
      display_name: String(payload.display_name ?? ''),
      login_code: String(payload.login_code ?? ''),
      assigned_ward: String(payload.assigned_ward ?? 'ALL'),
    };
  } catch {
    return null;
  }
}

export function extractTokenFromEvent(event: HandlerEvent): string | null {
  const authHeader = event.headers.authorization || event.headers.Authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const rawCookie = event.headers.cookie || event.headers.Cookie || '';
  for (const part of rawCookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === COOKIE_NAME) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

export async function requireStaffRole(
  event: HandlerEvent,
  allowedRoles: Array<AuthSession['role']>
): Promise<AuthSession | null> {
  const token = extractTokenFromEvent(event);
  if (!token) return null;
  const session = await verifyStaffSession(token);
  if (!session || !allowedRoles.includes(session.role)) return null;
  return session;
}

export function makeSessionCookieHeader(jwt: string | null): string {
  const isProd = process.env.NETLIFY === 'true' || process.env.URL?.startsWith('https://');
  const secureFlag = isProd ? '; Secure' : '';
  if (!jwt) {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
  }
  return `${COOKIE_NAME}=${encodeURIComponent(jwt)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secureFlag}`;
}

export function normalizeIndianPhone(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+')) {
    if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
    if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('91')) {
      return `+${digits}`;
    }
  }
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  throw new Error('Please enter a valid 10-digit Indian mobile number (or +country E.164 number).');
}

export function maskPhone(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, '');
  const last4 = digits.slice(-4);
  if (digits.startsWith('91') && digits.length === 12) {
    return `+91 ••••••${last4}`;
  }
  if (phoneE164.startsWith('+') && digits.length > 6) {
    const ccLen = Math.max(1, digits.length - 10);
    const cc = digits.slice(0, ccLen);
    return `+${cc} ••••••${last4}`;
  }
  return `+91 ••••••${last4}`;
}

export function signCaptureNonce(woId: string, contractorId: string): string {
  const issuedAt = Date.now();
  const payload = `${woId}|${contractorId}|${issuedAt}`;
  const sig = crypto
    .createHmac('sha256', getJwtSecretBytes())
    .update(payload)
    .digest('hex')
    .slice(0, 24);
  return Buffer.from(`${payload}|${sig}`).toString('base64url');
}

export function verifyCaptureNonce(
  nonce: string,
  expectedWoId: string,
  expectedContractorId: string,
  maxAgeMs = 300000
): boolean {
  try {
    const decoded = Buffer.from(nonce, 'base64url').toString('utf8');
    const [woId, contractorId, issuedAtStr, sig] = decoded.split('|');
    if (woId !== expectedWoId || contractorId !== expectedContractorId) return false;
    const issuedAt = Number(issuedAtStr);
    if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > maxAgeMs) return false;
    const expectedSig = crypto
      .createHmac('sha256', getJwtSecretBytes())
      .update(`${woId}|${contractorId}|${issuedAtStr}`)
      .digest('hex')
      .slice(0, 24);
    return sig === expectedSig;
  } catch {
    return false;
  }
}
