import type { Handler } from '@netlify/functions';
import bcrypt from 'bcryptjs';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import {
  extractTokenFromEvent,
  makeSessionCookieHeader,
  signStaffSession,
  verifyStaffSession,
} from './_lib/auth';
import type { AuthSession } from '../../shared/types';

export const handler: Handler = async (event) => {
  try {
    if (event.httpMethod === 'GET') {
      const token = extractTokenFromEvent(event);
      const session = token ? await verifyStaffSession(token) : null;
      return jsonResponse(200, { session });
    }

    if (event.httpMethod !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed' });
    }

    const body = JSON.parse(event.body || '{}') as {
      action?: 'login' | 'logout' | 'me';
      login_code?: string;
      pin?: string;
    };

    if (body.action === 'logout') {
      return jsonResponse(
        200,
        { ok: true, session: null },
        { 'Set-Cookie': makeSessionCookieHeader(null) }
      );
    }

    if (body.action === 'me') {
      const token = extractTokenFromEvent(event);
      const session = token ? await verifyStaffSession(token) : null;
      return jsonResponse(200, { session });
    }

    const loginCode = (body.login_code || '').trim().toUpperCase();
    const pin = (body.pin || '').trim();
    if (!loginCode || !pin) {
      return jsonResponse(400, { error: 'Login code and PIN are required.' });
    }

    const supabase = getSupabaseAdmin();
    const { data: account, error } = await supabase
      .from('staff_accounts')
      .select('account_id, role, display_name, login_code, pin_hash, assigned_ward')
      .eq('login_code', loginCode)
      .maybeSingle();

    if (error) {
      return jsonResponse(500, { error: `Database error: ${error.message}` });
    }
    if (!account) {
      return jsonResponse(401, { error: 'Invalid login code or PIN.' });
    }

    const pinValid = bcrypt.compareSync(pin, account.pin_hash);
    if (!pinValid) {
      return jsonResponse(401, { error: 'Invalid login code or PIN.' });
    }

    const session: AuthSession = {
      account_id: account.account_id,
      role: account.role as AuthSession['role'],
      display_name: account.display_name,
      login_code: account.login_code,
      assigned_ward: account.assigned_ward,
    };

    const jwt = await signStaffSession(session);
    await logAuditEvent({
      actor_role: session.role,
      actor_id: session.account_id,
      entity_type: 'staff_accounts',
      entity_id: session.account_id,
      action: 'STAFF_LOGIN',
      summary: `${session.display_name} (${session.role}) signed in.`,
    });

    return jsonResponse(
      200,
      { ok: true, session, token: jwt },
      { 'Set-Cookie': makeSessionCookieHeader(jwt) }
    );
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Unexpected auth error',
    });
  }
};
