import type { Page, Worker } from '@playwright/test';
import { type Chrome, coreStarted, expect, test } from './fixtures';

/** The window's Space groups as Chrome reports them: title, whether collapsed, and their tabs' URLs, with `*` on the active tab. */
function spaceGroups(serviceWorker: Worker, windowId: number) {
  return serviceWorker.evaluate(async (windowId) => {
    const { tabs, tabGroups } = (globalThis as unknown as { chrome: Chrome }).chrome;
    const windowTabs = await tabs.query({ windowId });
    return Object.fromEntries(
      (await tabGroups.query({ windowId })).map((group) => [
        `${group.title}${group.collapsed ? ' (collapsed)' : ''}`,
        windowTabs.filter((tab) => tab.groupId === group.id).map((tab) => `${tab.url}${tab.active ? '*' : ''}`),
      ]),
    );
  }, windowId);
}

/** Adds a tab to the window's Active Space, as a Today tab. */
function addTab(serviceWorker: Worker, windowId: number, url: string) {
  return serviceWorker.evaluate(
    async ({ windowId, url }) => {
      await (globalThis as unknown as { chrome: Chrome }).chrome.tabs.create({ windowId, url, active: false });
    },
    { windowId, url },
  );
}

/** Creates a Space from the sidebar and switches to it. It starts with a new tab. */
async function createSpace(sidebar: Page, name: string) {
  await sidebar.getByRole('button', { name: 'New Space' }).click();
  await sidebar.getByRole('textbox', { name: 'Name' }).fill(name);
  await sidebar.getByRole('button', { name: 'Create Space' }).click();
  await expect(sidebar.getByRole('heading', { name })).toBeVisible();
}

test.beforeEach(async ({ serviceWorker }) => {
  await coreStarted(serviceWorker);
});

/** The sidebar page in a tab of its own, which shows that tab's window and is a Today tab in Home. */
const openSidebar = async (page: Page, extensionId: string) => {
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const todayTabs = page.getByRole('list', { name: 'Today tabs' });
  await expect(todayTabs.getByRole('listitem')).toHaveCount(1);
  const windowId = await page.evaluate(
    async () => (await (globalThis as unknown as { chrome: Chrome }).chrome.windows.getCurrent()).id!,
  );
  return { todayTabs, windowId };
};

test('tabs close with the cross, from the menu, with a middle click and from the keyboard', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const sidebar = await context.newPage();
  const { todayTabs, windowId } = await openSidebar(sidebar, extensionId);
  await createSpace(sidebar, 'Work');
  for (const name of ['a', 'b', 'c', 'd', 'e']) {
    await addTab(serviceWorker, windowId, `about:blank#${name}`);
    await expect(todayTabs.getByRole('button', { name: `about:blank#${name}`, exact: true })).toBeVisible();
  }
  const row = (name: string) => todayTabs.getByRole('button', { name: `about:blank#${name}`, exact: true });
  const cross = (name: string) => todayTabs.getByRole('button', { name: `Close about:blank#${name}`, exact: true });
  const openTabs = () => spaceGroups(serviceWorker, windowId).then((groups) => groups.Work);

  // The cross shows only on the row under the mouse. Clicking it doesn't switch to the tab.
  await expect(cross('a')).toHaveCSS('opacity', '0');
  await row('a').hover();
  await expect(cross('a')).toHaveCSS('opacity', '1');
  await expect(cross('b')).toHaveCSS('opacity', '0');
  await cross('a').click();
  await expect(row('a')).toHaveCount(0);
  expect(await openTabs()).toEqual(['chrome://newtab/*', 'about:blank#b', 'about:blank#c', 'about:blank#d', 'about:blank#e']);

  await row('b').click({ button: 'right' });
  await sidebar.getByRole('menuitem', { name: 'Close tab' }).click();
  await expect(row('b')).toHaveCount(0);

  await row('c').click({ button: 'middle' });
  await expect(row('c')).toHaveCount(0);

  // From the keyboard, the cross comes after its row, and then the focus is on the next row.
  await row('d').focus();
  await sidebar.keyboard.press('Tab');
  await expect(cross('d')).toBeFocused();
  await expect(cross('d')).toHaveCSS('opacity', '1');
  await sidebar.keyboard.press('Enter');
  await expect(row('d')).toHaveCount(0);
  await expect(row('e')).toBeFocused();
  expect(await openTabs()).toEqual(['chrome://newtab/*', 'about:blank#e']);

  // After the last row, it's on the one before.
  await sidebar.keyboard.press('Tab');
  await sidebar.keyboard.press('Enter');
  await expect(row('e')).toHaveCount(0);
  await expect(todayTabs.getByRole('button').first()).toBeFocused();
});

test('closing a Space’s last open tab opens a new tab there and leaves the other Spaces collapsed', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const sidebar = await context.newPage();
  const { todayTabs, windowId } = await openSidebar(sidebar, extensionId);
  await createSpace(sidebar, 'Work');
  await addTab(serviceWorker, windowId, 'about:blank#only');
  const only = todayTabs.getByRole('button', { name: 'about:blank#only', exact: true });
  await only.click();
  await todayTabs.getByRole('button').first().click({ button: 'middle' });
  await expect.poll(() => spaceGroups(serviceWorker, windowId)).toEqual({ 'Home (collapsed)': [sidebar.url()], Work: ['about:blank#only*'] });

  await only.hover();
  await todayTabs.getByRole('button', { name: 'Close about:blank#only' }).click();

  await expect.poll(() => spaceGroups(serviceWorker, windowId)).toEqual({ 'Home (collapsed)': [sidebar.url()], Work: ['chrome://newtab/*'] });
  await expect(sidebar.getByRole('heading', { name: 'Work' })).toBeVisible();
  await expect(todayTabs.getByRole('listitem')).toHaveCount(1);
});

test('closing a Pinned tab’s open tab keeps the Pinned tab, which then has no cross', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const sidebar = await context.newPage();
  const { todayTabs, windowId } = await openSidebar(sidebar, extensionId);
  await addTab(serviceWorker, windowId, 'about:blank#docs');
  await todayTabs.getByRole('button', { name: 'about:blank#docs', exact: true }).click({ button: 'right' });
  await sidebar.getByRole('menuitem', { name: 'Pin' }).click();
  const pinned = sidebar.getByRole('list', { name: 'Pinned tabs' });
  const docs = pinned.getByRole('button', { name: 'about:blank#docs', exact: true });
  const cross = pinned.getByRole('button', { name: 'Close about:blank#docs' });

  // Browsing away adds the button back to the Pinned URL. It doesn't move when the cross shows.
  await docs.click();
  await context.pages().find((page) => page.url() === 'about:blank#docs')!.goto('data:text/html,<title>Drafts</title>');
  const back = pinned.getByRole('button', { name: 'Back to Pinned URL' });
  const before = await back.boundingBox();
  await docs.hover();
  await expect(cross).toHaveCSS('opacity', '1');
  expect(await back.boundingBox()).toEqual(before);

  await cross.click();

  await expect(docs).toHaveAccessibleDescription('Not open');
  await expect(cross).toHaveCount(0);
  await expect.poll(() => spaceGroups(serviceWorker, windowId)).toEqual({ Home: [`${sidebar.url()}*`] });

  // There's nothing to close now, so a middle click does nothing and the menu only unpins.
  await docs.click({ button: 'middle' });
  await docs.click({ button: 'right' });
  await expect(sidebar.getByRole('menuitem')).toHaveText(['Unpin']);
});

test('staying on a page with unsaved changes keeps its tab, and the sidebar goes on working', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const sidebar = await context.newPage();
  const { todayTabs, windowId } = await openSidebar(sidebar, extensionId);
  const draft = await context.newPage();
  await draft.goto(
    'data:text/html,<title>Draft</title><button>Edit</button><script>addEventListener("beforeunload", (event) => event.preventDefault())</script>',
  );
  // Chrome lets a page ask only once the user has used it.
  await draft.getByRole('button').click();
  const asked = draft.waitForEvent('dialog').then(async (dialog) => {
    await dialog.dismiss();
    return dialog.type();
  });

  await todayTabs.getByRole('listitem').filter({ hasText: 'Draft' }).hover();
  await todayTabs.getByRole('button', { name: 'Close Draft' }).click();

  expect(await asked).toBe('beforeunload');
  await addTab(serviceWorker, windowId, 'about:blank#next');
  const next = todayTabs.getByRole('button', { name: 'about:blank#next', exact: true });
  await next.click();
  await expect(next).toHaveAttribute('aria-current', 'page');
  await expect(todayTabs.getByRole('button', { name: 'Draft', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('alert')).toHaveCount(0);
});
