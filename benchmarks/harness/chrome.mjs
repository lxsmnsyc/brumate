import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const CANDIDATES = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ],
};

// Returns the launch options for playwright-core, or null when no browser is found.
export function findChrome({ install = false } = {}) {
  if (process.env.CHROME_PATH) {
    if (existsSync(process.env.CHROME_PATH)) {
      return { executablePath: process.env.CHROME_PATH };
    }
    console.warn(`CHROME_PATH is set but ${process.env.CHROME_PATH} does not exist.`);
    return null;
  }
  let found;
  for (const file of CANDIDATES[process.platform] ?? []) {
    if (existsSync(file)) {
      found = file;
      break;
    }
  }
  if (found) {
    return { executablePath: found };
  }
  if (install) {
    // Downloads Playwright's own Chromium build, only when --install-browser is passed.
    const cli = createRequire(import.meta.url).resolve('playwright-core/cli');
    execFileSync(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit' });
    return {};
  }
  return null;
}

// Old Chrome builds that `@puppeteer/browsers` installs, for each platform.
// - 111 is a Chromium snapshot of the main branch, at or before the branch point, so its
//   revision differs per platform. No released 111 has an official download.
// - 113 is the first stable 113, from Chrome for Testing.
export const OLD_CHROMES = {
  111: {
    'darwin-arm64': 'chromium@1097594',
    'darwin-x64': 'chromium@1097561',
    'linux-x64': 'chromium@1097615',
  },
  113: {
    'darwin-arm64': 'chrome@113.0.5672.63',
    'darwin-x64': 'chrome@113.0.5672.63',
    'linux-x64': 'chrome@113.0.5672.63',
  },
};

// Downloads go outside the repo, and every checkout shares them.
const BROWSERS_DIR = path.join(os.homedir(), '.cache/brumate-browsers');

// Returns the launch options for an old Chrome, and downloads it on the first use.
export function installOldChrome(milestone) {
  const build = OLD_CHROMES[milestone]?.[`${process.platform}-${process.arch}`];
  if (!build) {
    throw new Error(
      `No Chrome ${milestone} build is listed for ${process.platform}-${process.arch}. Set CHROME_PATH instead.`,
    );
  }
  // The downloader runs through npx, so it is not a dependency of the repo. It keeps a
  // build that is already in the folder, and prints `<build> <executable>`.
  mkdirSync(BROWSERS_DIR, { recursive: true });
  console.log(`Installing ${build} in ${BROWSERS_DIR}. The first use downloads it.`);
  let output;
  try {
    output = execFileSync(
      'npx',
      ['--yes', '@puppeteer/browsers@3.3.1', 'install', build, '--path', '.'],
      { cwd: BROWSERS_DIR, encoding: 'utf8', stdio: 'pipe' },
    );
  } catch (error) {
    // The first `Error:` line and the reason under it say why. The rest is the usage text and
    // a stack trace.
    const reason = /^Error: .*(?:\n +- .*)?/m.exec(error.stderr ?? '')?.[0] ?? error.message;
    // A build that did not finish installing is named in the reason, relative to the folder.
    const half = /browser folder \((.+?)\) exists/.exec(reason);
    const folder = path.join(BROWSERS_DIR, half?.[1] ?? build.split('@')[0]);
    throw new Error(
      `Could not install ${build}. ${reason}\nIf a part of the build is there, delete ${folder} and run again.`,
      { cause: error },
    );
  }
  const prefix = `${build} `;
  for (const line of output.split('\n')) {
    if (line.startsWith(prefix)) {
      return { executablePath: path.resolve(BROWSERS_DIR, line.slice(prefix.length).trim()) };
    }
  }
  throw new Error(
    `@puppeteer/browsers printed no path for ${build}. Delete ${path.join(BROWSERS_DIR, build.split('@')[0])} and run again.`,
  );
}

export const MISSING_CHROME = `No Chrome found. The browser and waterfall metrics need one.
  - Set CHROME_PATH to a Chrome or Chromium executable, or
  - pass --install-browser to download Playwright's Chromium, or
  - pass --skip browser,waterfall to run the other metrics only.`;
