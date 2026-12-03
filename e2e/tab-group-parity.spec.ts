import {
  activateTabInCollapsedGroup,
  closeActiveTabOfGroup,
  closeLastTabOfWindow,
  collapseGroupOfActiveTab,
  createTabAfterGroups,
  PARITY_EXPECTATIONS,
  type ParityBrowser,
} from '../src/browser/tab-group-parity';
import { type Chrome, expect, test } from './fixtures';

// The tab group spike's findings (ADR-0002), checked against real Chromium. The fake browser
// runs the same scenarios in src/browser/tab-group-parity.test.ts, so it can't drift.
test.use({ bareExtension: true });

/** Runs a scenario in the bare extension's service worker, against Chrome's own APIs. */
function inChrome<T>(scenario: (browser: ParityBrowser) => Promise<T>): string {
  return `(${scenario.toString()})(chrome)`;
}

test('collapsing the group that holds the active tab leaves the tab active', async ({ serviceWorker }) => {
  expect(await serviceWorker.evaluate(inChrome(collapseGroupOfActiveTab))).toEqual(PARITY_EXPECTATIONS.collapseGroupOfActiveTab);
});

test('activating a tab in a collapsed group expands the group', async ({ serviceWorker }) => {
  expect(await serviceWorker.evaluate(inChrome(activateTabInCollapsedGroup))).toEqual(
    PARITY_EXPECTATIONS.activateTabInCollapsedGroup,
  );
});

test('a created tab opens outside every group, at the end of the strip', async ({ serviceWorker }) => {
  expect(await serviceWorker.evaluate(inChrome(createTabAfterGroups))).toEqual(PARITY_EXPECTATIONS.createTabAfterGroups);
});

test('closing the active tab stays in its group, and closing the group’s last tab moves to another group', async ({
  serviceWorker,
}) => {
  expect(await serviceWorker.evaluate(inChrome(closeActiveTabOfGroup))).toEqual(PARITY_EXPECTATIONS.closeActiveTabOfGroup);
});

test('closing a window’s last tab closes the window', async ({ serviceWorker }) => {
  // Another window, so the browser doesn't quit along with its last one.
  await serviceWorker.evaluate(() => (globalThis as unknown as { chrome: Chrome }).chrome.windows.create());
  expect(await serviceWorker.evaluate(inChrome(closeLastTabOfWindow))).toEqual(PARITY_EXPECTATIONS.closeLastTabOfWindow);
});
