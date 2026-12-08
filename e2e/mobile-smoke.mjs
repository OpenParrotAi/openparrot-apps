import assert from 'node:assert/strict';
import path from 'node:path';

const platformName = process.env.OPENPARROT_E2E_PLATFORM ?? 'Android';
const app = process.env.OPENPARROT_E2E_APP;
const credentials = {
  baseUrl: process.env.OPENPARROT_E2E_BASE_URL,
  email: process.env.OPENPARROT_E2E_EMAIL,
  password: process.env.OPENPARROT_E2E_PASSWORD,
};
const providedCredentialCount = Object.values(credentials).filter(Boolean).length;
const credentialLogin = providedCredentialCount === Object.keys(credentials).length;
const requireCredentialLogin = process.env.OPENPARROT_E2E_REQUIRE_LOGIN === 'true';
const authenticated = process.env.OPENPARROT_E2E_AUTHENTICATED === 'true' || credentialLogin;
const isAndroid = platformName.toLowerCase() === 'android';
const isIos = platformName.toLowerCase() === 'ios';
const appId = 'ai.openparrot.mobile';

if (!app) throw new Error('OPENPARROT_E2E_APP must point to the built APK or iOS .app bundle.');
if (!path.isAbsolute(app)) throw new Error('OPENPARROT_E2E_APP must be an absolute path visible to the Appium server.');
if (!isAndroid && !isIos) throw new Error('OPENPARROT_E2E_PLATFORM must be Android or iOS.');
if (providedCredentialCount > 0 && !credentialLogin) {
  throw new Error('Set OPENPARROT_E2E_BASE_URL, OPENPARROT_E2E_EMAIL, and OPENPARROT_E2E_PASSWORD together.');
}
if (requireCredentialLogin && !credentialLogin) {
  throw new Error('This run requires all three OPENPARROT_E2E login values.');
}

const capabilities = isAndroid
  ? {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:app': app,
      'appium:appPackage': appId,
      'appium:autoGrantPermissions': true,
      'appium:fullReset': true,
      'appium:noReset': false,
      'appium:newCommandTimeout': 120,
    }
  : {
      platformName: 'iOS',
      'appium:automationName': 'XCUITest',
      'appium:app': app,
      'appium:bundleId': appId,
      'appium:autoAcceptAlerts': false,
      'appium:fullReset': true,
      'appium:noReset': false,
      'appium:newCommandTimeout': 120,
    };

const appiumUrl = `http://${process.env.APPIUM_HOST ?? '127.0.0.1'}:${process.env.APPIUM_PORT ?? '4723'}`;
let sessionId;

async function waitForAppium(timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${appiumUrl}/status`);
      if (response.ok) {
        const payload = await response.json();
        if (payload.value?.ready !== false) return;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Appium did not become ready at ${appiumUrl}.`, { cause: lastError });
}

async function request(method, path, body) {
  const response = await fetch(`${appiumUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok || payload.value?.error) {
    throw new Error(payload.value?.message ?? `Appium ${method} ${path} failed with ${response.status}`);
  }
  return payload.value;
}

async function waitUntil(check, message, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(message);
}

async function elements(selector) {
  const rows = await request('POST', `/session/${sessionId}/elements`, { using: 'css selector', value: selector });
  return rows.map((row) => row['element-6066-11e4-a52e-4f735466cecf']);
}

async function element(selector) {
  const matches = await elements(selector);
  assert.ok(matches[0], `Expected element matching ${selector}`);
  return matches[0];
}

async function setValue(selector, value) {
  const id = await element(selector);
  await request('POST', `/session/${sessionId}/element/${id}/clear`, {});
  await request('POST', `/session/${sessionId}/element/${id}/value`, { text: value, value: Array.from(value) });
}

async function clickButton(label) {
  let matches = [];
  await waitUntil(async () => {
    const buttonIds = await elements('button');
    matches = [];
    for (const id of buttonIds) {
      const text = await request('GET', `/session/${sessionId}/element/${id}/text`);
      if (text.trim() === label) matches.push(id);
    }
    return matches.length > 0;
  }, `Expected a ${label} button`);
  await request('POST', `/session/${sessionId}/element/${matches.at(-1)}/click`, {});
}

async function switchToWebview() {
  await waitUntil(async () => {
    const contexts = await request('GET', `/session/${sessionId}/contexts`);
    return contexts.some((context) => String(context).includes('WEBVIEW'));
  }, 'Tauri WebView context did not become available');
  const contexts = await request('GET', `/session/${sessionId}/contexts`);
  const webview = contexts.find((context) => String(context).includes('WEBVIEW'));
  assert.ok(webview, 'Expected a WebView context');
  await request('POST', `/session/${sessionId}/context`, { name: String(webview) });
}

async function verifyMobileShell() {
  await waitUntil(async () => (await elements('[data-testid="mobile-shell"]')).length > 0, 'Mobile shell did not appear', 30_000);
  assert.equal((await elements('[data-testid="mobile-content"]')).length, 1, 'Expected one mobile content surface');
  const navigationSurfaces = await elements('[data-testid="mobile-bottom-navigation"], [data-testid="mobile-navigation-rail"]');
  assert.equal(navigationSurfaces.length, 1, 'Expected exactly one phone or tablet navigation surface');
  const navigationElements = await elements('nav[aria-label="Mobile primary navigation"] button');
  const labels = await Promise.all(navigationElements.map((id) => request('GET', `/session/${sessionId}/element/${id}/text`)));
  assert.equal(labels.length, 5, 'Expected five mobile destinations');
  const text = labels.join(' ');
  for (const destination of ['Projects', 'Chats', 'Personal Vault', 'Jobs', 'Skills']) {
    assert.match(text, new RegExp(destination, 'i'));
  }
  assert.doesNotMatch(text, /Admin|Tasks|Workspaces|Profile|Workflows|Results/i);
}

try {
  await waitForAppium();
  const session = await request('POST', '/session', { capabilities: { alwaysMatch: capabilities } });
  sessionId = session.sessionId;
  assert.ok(sessionId, 'Appium did not return a session ID');

  await switchToWebview();

  if (authenticated) {
    if (credentialLogin) {
      await waitUntil(async () => (await elements('[data-testid="login-screen"]')).length > 0, 'Login screen did not appear', 20_000);
      await setValue('input[autocomplete="url"]', credentials.baseUrl);
      await setValue('input[autocomplete="username"]', credentials.email);
      await setValue('input[autocomplete="current-password"]', credentials.password);
      await clickButton('Sign in');
    }
    await verifyMobileShell();

    for (const orientation of ['LANDSCAPE', 'PORTRAIT']) {
      await request('POST', `/session/${sessionId}/orientation`, { orientation });
      await verifyMobileShell();
    }

    if (credentialLogin) {
      await request('POST', `/session/${sessionId}/context`, { name: 'NATIVE_APP' });
      await request('POST', `/session/${sessionId}/appium/device/terminate_app`, { appId });
      await request('POST', `/session/${sessionId}/appium/device/activate_app`, { appId });
      await switchToWebview();
      await verifyMobileShell();

      await clickButton('Profile');
      await waitUntil(async () => (await elements('[data-mobile-page="profile"]')).length > 0, 'Profile did not open');
      await clickButton('Sign out');
      await clickButton('Sign out');
      await waitUntil(async () => (await elements('[data-testid="login-screen"]')).length > 0, 'Logout did not return to login', 20_000);
    }
  } else {
    await waitUntil(async () => (await elements('[data-testid="login-screen"]')).length > 0, 'Login screen did not appear', 20_000);
    const buttonIds = await elements('button');
    const labels = await Promise.all(buttonIds.map((id) => request('GET', `/session/${sessionId}/element/${id}/text`)));
    assert.ok(labels.some((label) => label.trim() === 'Sign in'), 'Sign in button was not displayed');
  }
} finally {
  if (sessionId) await request('DELETE', `/session/${sessionId}`);
}
