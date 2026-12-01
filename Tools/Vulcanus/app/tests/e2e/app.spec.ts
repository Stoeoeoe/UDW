import { test, expect, type ElectronApplication } from '@playwright/test';
import { launchApp } from './helpers.js';

/**
 * Core app smoke tests.
 * Each test launches a fresh app instance to guarantee isolation.
 */

let app: ElectronApplication;

test.beforeEach(async () => {
  ({ app } = await launchApp());
});

test.afterEach(async () => {
  await app.close();
});

// ---------------------------------------------------------------------------
// Window properties
// ---------------------------------------------------------------------------

test('a single renderer window is created on launch', async () => {
  const windows = app.windows();
  expect(windows.length).toBe(1);
});

test('the native window stays hidden unless visible tests are requested', async () => {
  const isVisible = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return win.isVisible();
  });
  expect(isVisible).toBe(process.env.VULCANUS_E2E_VISIBLE === '1');
});

test('window has a non-zero size', async () => {
  const { width, height } = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const [w, h] = win.getSize();
    return { width: w, height: h };
  });
  expect(width).toBeGreaterThan(400);
  expect(height).toBeGreaterThan(300);
});

// ---------------------------------------------------------------------------
// Landing screen UI
// ---------------------------------------------------------------------------

test('the renderer has the Vulcanus Editor title', async () => {
  const window = await app.firstWindow();
  await expect(window).toHaveTitle('Vulcanus Editor');
});

test('landing screen shows Open Project action card', async () => {
  const window = await app.firstWindow();
  await expect(window.getByRole('heading', { name: 'Open Project' })).toBeVisible();
});

test('landing screen shows New Project action card', async () => {
  const window = await app.firstWindow();
  await expect(window.getByRole('heading', { name: 'New Project' })).toBeVisible();
});

// ---------------------------------------------------------------------------
// DevTools are NOT open in production mode
// ---------------------------------------------------------------------------

test('DevTools are closed by default in production mode', async () => {
  const devToolsOpen = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return win.webContents.isDevToolsOpened();
  });
  expect(devToolsOpen).toBe(false);
});

test('DevTools stay closed when Electron loads a development renderer URL', async () => {
  await app.close();
  const { app: developmentApp, window } = await launchApp(
    [],
    'data:text/html,<h1>Dev renderer</h1>',
  );
  app = developmentApp;
  await expect(window.getByRole('heading', { name: 'Dev renderer' })).toBeVisible();
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened(),
    ),
  ).toBe(false);
});
