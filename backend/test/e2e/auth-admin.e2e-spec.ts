import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { client, cookieOf, createApp, PASSWORD, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let t: Tenant;

beforeAll(async () => {
  app = await createApp();
  t = await registerTenant(app);
});
afterAll(() => app.close());

describe('authentication', () => {
  it('exposes health and plans without a token; everything else needs a session', async () => {
    const anonymous = client(app);
    expect((await anonymous.get('/health')).status).toBe('ok');
    expect((await anonymous.get('/plans')).length).toBe(3);
    await anonymous.get('/products', 401);
    await client(app, 'garbage').get('/auth/me', 401);
  });

  it('signs in, rotates the refresh cookie and detects reuse', async () => {
    const anonymous = client(app);
    await anonymous.post('/auth/login', { tenant: t.slug, email: t.email, password: 'wrong-pass' }, 401);
    await anonymous.post('/auth/login', { tenant: 'missing', email: t.email, password: PASSWORD }, 401);

    const server = app.getHttpServer();
    const login = await request(server).post('/auth/login').send({ tenant: t.slug, email: t.email, password: PASSWORD }).expect(200);
    expect(login.body.refresh_token).toBeUndefined();
    expect(String(login.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(login.headers['set-cookie'])).toContain('SameSite=Strict');

    const first = cookieOf(login);
    const rotated = await request(server).post('/auth/refresh').set('Cookie', first).expect(200);
    await request(server).post('/auth/refresh').set('Cookie', first).expect(401);
    await request(server).post('/auth/refresh').set('Cookie', cookieOf(rotated)).expect(401);
    await request(server).post('/auth/refresh').expect(401);
  });

  it('signs out and changes the password', async () => {
    const other = await registerTenant(app);
    const anonymous = client(app);
    await other.api.post('/auth/logout', undefined, 204);
    await client(app, undefined, other.cookie).post('/auth/refresh', undefined, 401);
    await other.api.post('/auth/change-password', { current_password: PASSWORD, new_password: 'other-pass-456' }, 204);
    await anonymous.post('/auth/login', { tenant: other.slug, email: other.email, password: 'other-pass-456' }, 200);
  });

  it('returns the profile with tenant and branches', async () => {
    const me = await t.api.get('/auth/me');
    expect(me.tenant.slug).toBe(t.slug);
    expect(me.branches.map((b: any) => b.code)).toContain('MAIN');
  });

  it('rejects duplicate or invalid sign-ups', async () => {
    const body = { tenant_name: 'X', slug: t.slug, country_code: 'PE', currency: 'PEN', timezone: 'America/Lima', full_name: 'A', email: 'a@b.test', password: PASSWORD };
    await client(app).post('/auth/register', body, 409);
    await client(app).post('/auth/register', { ...body, slug: 'new-slug', password: 'short' }, 400);
  });
});

describe('account, users and roles', () => {
  it('reads and updates the tenant', async () => {
    expect((await t.api.get('/tenant')).plans.name).toBe('basic');
    expect((await t.api.patch('/tenant', { legal_name: 'Pharmacy Inc' })).legal_name).toBe('Pharmacy Inc');
    await t.api.patch('/tenant', { status: 'active' }, 400);
  });

  it('manages roles', async () => {
    expect(await t.api.get('/roles/permissions')).toContain('sales:write');
    const role = await t.api.post('/roles', { name: 'Auditor', permissions: ['audit:read'] });
    expect((await t.api.get('/roles')).data.length).toBe(4);
    await t.api.get(`/roles/${role.id}`);
    await t.api.patch(`/roles/${role.id}`, { permissions: ['audit:read', 'sales:read'] });
    await t.api.post('/roles', { name: 'Auditor', permissions: ['audit:read'] }, 409);
    await t.api.delete(`/roles/${role.id}`);
  });

  it('manages users and enforces plan limits', async () => {
    const roles = (await t.api.get('/roles')).data;
    const cashier = roles.find((r: any) => r.name === 'Pharmacist');
    const body = { email: 'till@x.test', password: PASSWORD, full_name: 'Till', roles: [{ role_id: cashier.id, branch_id: t.branch_id }] };
    const user = await t.api.post('/users', body);
    expect(user.password_hash).toBeUndefined();
    expect((await t.api.get('/users')).data.length).toBe(2);
    await t.api.get(`/users/${user.id}`);
    await t.api.patch(`/users/${user.id}`, { full_name: 'Till One' });
    await t.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: cashier.id }] });

    // The basic plan allows 50: the administrator, this user and 48 more.
    for (let i = 0; i < 48; i++) await t.api.post('/users', { ...body, email: `u${i}@x.test` });
    await t.api.post('/users', { ...body, email: 'over@x.test' }, 409);
    await t.api.delete(`/users/${user.id}`);
    await client(app).post('/auth/login', { tenant: t.slug, email: body.email, password: PASSWORD }, 401);
  });

  it('never leaves the account without an administrator', async () => {
    await t.api.patch(`/users/${t.user_id}`, { is_active: false }, 409);
    await t.api.delete(`/users/${t.user_id}`, 409);
    await t.api.get('/auth/me');
  });

  it('audits without storing passwords', async () => {
    const logs = (await t.api.get('/audit-logs?entity=users&limit=100')).data;
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(PASSWORD);
  });

  it('manages branches and registers', async () => {
    const branch = await t.api.post('/branches', { code: 'SOUTH', name: 'South' });
    await t.api.post('/branches', { code: 'NORTH', name: 'North' }, 409);
    await t.api.get(`/branches/${branch.id}`);
    await t.api.patch(`/branches/${branch.id}`, { phone: '999' });
    expect((await t.api.get('/branches?q=so')).data.length).toBe(1);

    const register = await t.api.post('/cash-registers', { branch_id: branch.id, name: 'South Till' });
    await t.api.get(`/cash-registers/${register.id}`);
    await t.api.patch(`/cash-registers/${register.id}`, { name: 'South Till 1' });
    await t.api.delete(`/cash-registers/${register.id}`);
    await t.api.delete(`/branches/${branch.id}`);
    await t.api.get(`/branches/${branch.id}`, 404);
  });
});
