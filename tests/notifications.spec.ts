import { expect, test, type Browser, type BrowserContext } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.NOTIFICATION_E2E_BASE_URL || 'http://127.0.0.1:5174';

type Session = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  token_type: string;
  user: { id: string; email?: string };
};

type BackendEnv = Record<string, string>;

function loadBackendEnv(): BackendEnv {
  const envPath = path.resolve(process.cwd(), 'backend', '.env');
  const env: BackendEnv = {};
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const index = line.indexOf('=');
    env[line.slice(0, index).trim()] = line.slice(index + 1).trim().replace(/^["']|["']$/g, '');
  }
  return env;
}

function authStorageKey(supabaseUrl: string): string {
  const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
  return `sb-${projectRef}-auth-token`;
}

async function createMagicLinkSession(env: BackendEnv, email: string): Promise<Session> {
  const supabaseUrl = env.SUPABASE_URL.replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const apiKey = env.SUPABASE_ANON_KEY || serviceKey;

  const linkResponse = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 'magiclink', email }),
  });
  if (!linkResponse.ok) {
    throw new Error(`generate_link failed (${linkResponse.status}): ${await linkResponse.text()}`);
  }
  const linkPayload = (await linkResponse.json()) as { email_otp?: string };
  if (!linkPayload.email_otp) {
    throw new Error('generate_link did not return email_otp');
  }

  const verifyResponse = await fetch(`${supabaseUrl}/auth/v1/verify`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 'email', email, token: linkPayload.email_otp }),
  });
  if (!verifyResponse.ok) {
    throw new Error(`verify failed (${verifyResponse.status}): ${await verifyResponse.text()}`);
  }
  return (await verifyResponse.json()) as Session;
}

async function newAuthenticatedContext(
  browser: Browser,
  env: BackendEnv,
  session: Session
): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: authStorageKey(env.SUPABASE_URL), value: JSON.stringify(session) }
  );
  return context;
}

const ADMIN_EMAIL = process.env.NOTIFICATION_E2E_ADMIN_EMAIL || 'girish008@gmail.com';
const STUDENT_EMAIL = process.env.NOTIFICATION_E2E_STUDENT_EMAIL || 'stu2340867@academic-chain.student.local';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180000);

test('admin publishes a notification and the recipient reads it and saves preferences', async ({ browser }) => {
  const env = loadBackendEnv();
  const adminSession = await createMagicLinkSession(env, ADMIN_EMAIL);
  const studentSession = await createMagicLinkSession(env, STUDENT_EMAIL);

  const adminContext = await newAuthenticatedContext(browser, env, adminSession);
  const adminPage = await adminContext.newPage();

  const title = `E2E notification ${Date.now()}`;
  const message = 'Automated end-to-end check for the centralized notification module.';

  await adminPage.goto(`${BASE_URL}/notifications/admin`);
  await expect(adminPage.getByRole('heading', { name: 'Send school notifications' })).toBeVisible({ timeout: 30000 });
  await expect(adminPage.getByText('Notification admin is restricted')).toHaveCount(0);
  await expect(adminPage.locator('nav').getByText('Notifications', { exact: true })).toBeVisible();
  await expect(adminPage.locator('nav').getByText('Notification Inbox', { exact: true })).toBeVisible();
  await expect(adminPage.locator('nav').getByText('Send Notification', { exact: true })).toBeVisible();

  await adminPage.locator('#campaign-title').fill(title);
  await adminPage.locator('#campaign-body').fill(message);
  await adminPage.getByRole('radio', { name: 'Specific people' }).check();
  await adminPage.getByPlaceholder('Paste profile IDs separated by commas or new lines').fill(studentSession.user.id);

  const audiencePreview = adminPage.locator('aside');
  await expect(audiencePreview.getByText('1 selected person')).toBeVisible({ timeout: 15000 });

  await adminPage.getByRole('button', { name: 'Publish now' }).click();
  await expect(adminPage.getByText(`Published "${title}"`)).toBeVisible({ timeout: 30000 });

  const studentContext = await newAuthenticatedContext(browser, env, studentSession);
  const studentPage = await studentContext.newPage();

  await studentPage.goto(`${BASE_URL}/notifications`);
  await expect(studentPage.getByRole('heading', { name: 'Your notification centre' })).toBeVisible({ timeout: 30000 });

  const notificationItem = studentPage.getByRole('button', { name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await expect(notificationItem).toBeVisible({ timeout: 30000 });

  const bell = studentPage.getByRole('button', { name: /^Notifications/ });
  await expect(bell).toHaveAttribute('aria-label', 'Notifications, 1 unread', { timeout: 15000 });

  await notificationItem.click();
  await expect(bell).toHaveAttribute('aria-label', 'Notifications', { timeout: 15000 });

  await studentPage.getByRole('button', { name: 'Preferences' }).click();
  const toggles = studentPage.locator('input[type="checkbox"][aria-label$="in-app notifications"]');
  await expect(toggles.first()).toBeVisible({ timeout: 15000 });
  const initialChecked = await toggles.first().isChecked();
  await toggles.first().setChecked(!initialChecked);
  await studentPage.getByRole('button', { name: 'Save preferences' }).click();
  await expect(studentPage.getByText('Preferences saved')).toBeVisible({ timeout: 15000 });
  await toggles.first().setChecked(initialChecked);
  await studentPage.getByRole('button', { name: 'Save preferences' }).click();
  await expect(studentPage.getByText('Preferences saved')).toBeVisible({ timeout: 15000 });

  await studentPage.goto(`${BASE_URL}/notifications/admin`);
  await expect(studentPage.getByText('Notification admin is restricted')).toBeVisible({ timeout: 30000 });

  await adminContext.close();
  await studentContext.close();
});
