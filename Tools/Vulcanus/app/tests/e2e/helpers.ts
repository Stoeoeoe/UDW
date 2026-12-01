import { _electron as electron, test, type ElectronApplication, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path to the app/ directory. */
export const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function getElectronEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  return environment;
}

/**
 * Launch the Electron app against the production build (dist/).
 * Supply a renderer URL to exercise the same launch path as the development server.
 * Native test windows stay hidden unless VULCANUS_E2E_VISIBLE=1 is set.
 */
export async function launchApp(
  extraArgs: string[] = [],
  rendererUrl = '',
): Promise<{ app: ElectronApplication; window: Page }> {
  const profileArgs = extraArgs.some((arg) => arg.startsWith('--user-data-dir='))
    ? []
    : [`--user-data-dir=${test.info().outputPath('electron-profile')}`];
  const app = await electron.launch({
    // Pass the compiled main entry directly so we don't depend on package.json lookup.
    args: [...profileArgs, ...extraArgs, path.join(appDir, 'dist-electron', 'main.js')],
    cwd: appDir,
    env: {
      ...getElectronEnvironment(),
      VITE_DEV_SERVER_URL: rendererUrl,
      VULCANUS_E2E_HIDDEN: process.env.VULCANUS_E2E_VISIBLE === '1' ? '0' : '1',
      NODE_ENV: 'production',
    },
  });

  const window = await app.firstWindow();
  // Wait until the React tree is mounted – Chakra renders a root div with data-theme.
  await window.waitForLoadState('domcontentloaded');

  return { app, window };
}
