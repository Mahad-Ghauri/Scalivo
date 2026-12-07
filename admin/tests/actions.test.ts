import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ adminApi: vi.fn(), login: vi.fn() }));
const session = vi.hoisted(() => ({ startSession: vi.fn(), endSession: vi.fn() }));

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), ...api }));
vi.mock('@/lib/session', () => session);
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { ApiError } = await import('@/lib/api');
const {
  changePlan,
  hideReview,
  issuePasswordLink,
  mergeCustomers,
  recordPayment,
  setListing,
  setOwnerAccess,
  signIn,
  takeDownImage,
  transferOwnership,
} = await import('@/lib/actions');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  api.adminApi.mockResolvedValue(null);
});

describe('signIn', () => {
  it('starts a session for an admin and goes to the overview', async () => {
    api.login.mockResolvedValue({ token: 'tok', role: 'admin' });
    await expect(signIn({}, form({ email: 'a@scalivo.test', password: 'pw' }))).rejects.toThrow('REDIRECT /');
    expect(session.startSession).toHaveBeenCalledWith('tok');
  });

  it('refuses an owner account without starting a session', async () => {
    api.login.mockResolvedValue({ token: 'tok', role: 'owner' });
    const state = await signIn({}, form({ email: 'o@salon.test', password: 'pw' }));
    expect(state.message).toMatch(/cannot use the admin panel/);
    expect(session.startSession).not.toHaveBeenCalled();
  });

  it('says so plainly on a wrong password', async () => {
    api.login.mockRejectedValue(new ApiError(401, 'invalid credentials'));
    expect((await signIn({}, form({ email: 'a@scalivo.test', password: 'nope' }))).message).toBe('Wrong email or password.');
  });

  it('validates before calling the API', async () => {
    const state = await signIn({}, form({ email: 'not-an-email', password: '' }));
    expect(Object.keys(state.fields ?? {})).toEqual(['email', 'password']);
    expect(api.login).not.toHaveBeenCalled();
  });
});

describe('changePlan', () => {
  it('sends the plan and reason, leaving the trial alone by default', async () => {
    const state = await changePlan('b1', {}, form({ plan: 'pro', trial: 'keep', reason: 'Raast TX 99' }));
    expect(state.ok).toBe(true);
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/plan', expect.anything(), {
      method: 'PUT',
      body: { plan: 'pro', reason: 'Raast TX 99' },
    });
  });

  it('ends the trial with null and extends it to a date', async () => {
    await changePlan('b1', {}, form({ plan: 'growth', trial: 'end', reason: 'Owner asked' }));
    expect(api.adminApi.mock.calls[0]![2].body.trialEndsAt).toBeNull();
    await changePlan('b1', {}, form({ plan: 'growth', trial: 'extend', trialDays: '30', reason: 'Slow onboarding' }));
    const until = new Date(api.adminApi.mock.calls[1]![2].body.trialEndsAt).getTime();
    expect(until - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
  });

  it.each([
    [{ plan: 'pro', trial: 'keep', reason: '' }, 'reason'],
    [{ plan: 'gold', trial: 'keep', reason: 'Paid' }, 'plan'],
    [{ plan: 'pro', trial: 'extend', reason: 'Paid' }, 'trialDays'],
    [{ plan: 'pro', trial: 'extend', trialDays: '200', reason: 'Paid' }, 'trialDays'],
  ])('rejects %j on %s without calling the API', async (fields, field) => {
    const state = await changePlan('b1', {}, form(fields));
    expect(state.fields?.[field]).toBeTruthy();
    expect(api.adminApi).not.toHaveBeenCalled();
  });

  it('shows the API’s field errors on the form', async () => {
    api.adminApi.mockRejectedValue(new ApiError(400, 'invalid request', { reason: 'Say why' }));
    const state = await changePlan('b1', {}, form({ plan: 'pro', trial: 'keep', reason: 'Paid ok' }));
    expect(state).toEqual({ message: 'invalid request', fields: { reason: 'Say why' } });
  });

  it('escapes the business id in the path', async () => {
    await changePlan('../x', {}, form({ plan: 'pro', trial: 'keep', reason: 'Paid ok' }));
    expect(api.adminApi.mock.calls[0]![0]).toBe('/admin/businesses/..%2Fx/plan');
  });
});

describe('recordPayment', () => {
  const valid = {
    kind: 'payment',
    amount: '3,999',
    method: 'raast',
    transactionId: 'RAAST-123',
    receivedOn: '2026-12-07',
    periodStart: '2026-12-07',
    periodEnd: '2027-01-06',
  };

  it('converts rupees to paisa and dates to Pakistan-time instants', async () => {
    expect((await recordPayment('b1', {}, form(valid))).message).toBe('Payment recorded.');
    const body = api.adminApi.mock.calls[0]![2].body;
    expect(body).toEqual({
      amountMinor: 399_900,
      method: 'raast',
      transactionId: 'RAAST-123',
      receivedAt: '2026-12-07T07:00:00.000Z',
      periodStart: '2026-12-06T19:00:00.000Z',
      periodEnd: '2027-01-06T18:59:59.000Z',
    });
  });

  it('records a refund as a negative amount', async () => {
    await recordPayment('b1', {}, form({ ...valid, kind: 'refund', note: 'Pro rata' }));
    expect(api.adminApi.mock.calls[0]![2].body).toMatchObject({ amountMinor: -399_900, note: 'Pro rata' });
  });

  it.each([
    [{ amount: 'lots' }, 'amount'],
    [{ amount: '-5' }, 'amount'],
    [{ amount: '0' }, 'amount'],
    [{ transactionId: 'x' }, 'transactionId'],
    [{ periodEnd: '2026-12-01' }, 'periodEnd'],
    [{ receivedOn: '' }, 'receivedOn'],
  ])('rejects %j', async (override, field) => {
    const state = await recordPayment('b1', {}, form({ ...valid, ...override }));
    expect(state.fields?.[field]).toBeTruthy();
    expect(api.adminApi).not.toHaveBeenCalled();
  });

  it('reports a duplicate transaction on its field', async () => {
    api.adminApi.mockRejectedValue(new ApiError(409, 'already recorded', { transactionId: 'This transaction is already recorded' }));
    const state = await recordPayment('b1', {}, form(valid));
    expect(state.fields?.transactionId).toMatch(/already recorded/);
  });
});

describe('moderation', () => {
  it('removes a listing with a reason', async () => {
    const state = await setListing('b1', true, {}, form({ reason: 'Fake business' }));
    expect(state.ok).toBe(true);
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/listing', expect.anything(), {
      method: 'PUT',
      body: { removed: true, reason: 'Fake business' },
    });
  });

  it('hides a review with a reason, and refuses without one', async () => {
    expect((await hideReview('r1', {}, form({ reason: 'x' }))).fields?.reason).toBeTruthy();
    expect(api.adminApi).not.toHaveBeenCalled();
    expect((await hideReview('r1', {}, form({ reason: 'Abusive language' }))).ok).toBe(true);
  });

  it('lets unexpected failures reach the error page', async () => {
    api.adminApi.mockRejectedValue(new TypeError('fetch failed'));
    await expect(hideReview('r1', {}, form({ reason: 'Abusive language' }))).rejects.toThrow('fetch failed');
  });
});

describe('owner accounts', () => {
  const link = { url: 'http://web.test/reset-password#token=abc', expiresAt: new Date('2026-12-07T10:00:00Z') };

  it('returns the password link once, for the form to show', async () => {
    api.adminApi.mockResolvedValue(link);
    const state = await issuePasswordLink('b1', 'u1', {}, form({ reason: 'Owner asked, number verified' }));
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/owners/u1/password-link', expect.anything(), {
      method: 'POST',
      body: { reason: 'Owner asked, number verified' },
    });
    expect(state).toMatchObject({ ok: true, link: { url: link.url, expiresAt: '2026-12-07T10:00:00.000Z' } });
  });

  it('disables and re-enables with a reason', async () => {
    expect((await setOwnerAccess('b1', 'u1', true, {}, form({ reason: '' }))).fields?.reason).toBeTruthy();
    expect(api.adminApi).not.toHaveBeenCalled();
    const state = await setOwnerAccess('b1', 'u1', true, {}, form({ reason: 'Fraud report confirmed' }));
    expect(state.message).toMatch(/signed out everywhere/);
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/owners/u1/access', expect.anything(), {
      method: 'PUT',
      body: { disabled: true, reason: 'Fraud report confirmed' },
    });
  });

  it('transfers ownership, showing a setup link only for a new account', async () => {
    api.adminApi.mockResolvedValue({ owners: [], setupLink: link });
    const created = await transferOwnership('b1', {}, form({ email: 'new@example.test', name: '', reason: 'Sold, letter on file' }));
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/owner', expect.anything(), {
      method: 'POST',
      body: { email: 'new@example.test', reason: 'Sold, letter on file' },
    });
    expect(created.link?.url).toBe(link.url);

    api.adminApi.mockResolvedValue({ owners: [], setupLink: null });
    const existing = await transferOwnership('b1', {}, form({ email: 'old@example.test', reason: 'Sold, letter on file' }));
    expect(existing.link).toBeUndefined();
  });

  it('shows the API’s refusal on the email field', async () => {
    api.adminApi.mockRejectedValue(new ApiError(409, 'That account is disabled', { email: 'That account is disabled' }));
    const state = await transferOwnership('b1', {}, form({ email: 'x@example.test', reason: 'Sold, letter on file' }));
    expect(state.fields?.email).toBe('That account is disabled');
  });
});

describe('tenant data', () => {
  const keep = 'a'.repeat(24);
  const dupe = 'b'.repeat(24);

  it('merges two different customers', async () => {
    api.adminApi.mockResolvedValue({ moved: { bookings: 3, reviews: 1 } });
    const state = await mergeCustomers('b1', {}, form({ keepClientId: keep, mergeClientId: dupe, reason: 'Same person' }));
    expect(state.message).toBe('Merged. Moved 3 bookings and 1 review.');
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/clients/merge', expect.anything(), {
      method: 'POST',
      body: { keepClientId: keep, mergeClientId: dupe, reason: 'Same person' },
    });
  });

  it('asks for both customers, and two different ones', async () => {
    expect((await mergeCustomers('b1', {}, form({ keepClientId: keep, reason: 'Same person' }))).fields?.mergeClientId).toBe('Pick a customer');
    const same = await mergeCustomers('b1', {}, form({ keepClientId: keep, mergeClientId: keep, reason: 'Same person' }));
    expect(same.fields?.mergeClientId).toBe('Pick two different customers');
    expect(api.adminApi).not.toHaveBeenCalled();
  });

  it('takes an image down with a reason', async () => {
    const state = await takeDownImage('b1', 'img/1', {}, form({ reason: 'Not their photo' }));
    expect(state.ok).toBe(true);
    expect(api.adminApi).toHaveBeenCalledWith('/admin/businesses/b1/images/img%2F1/takedown', expect.anything(), {
      method: 'POST',
      body: { reason: 'Not their photo' },
    });
  });
});
