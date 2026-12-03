import { describe, expect, it, vi } from 'vitest';
import { openSidebar, startBrowser, stripOf, todayTabs } from './testing';

const DOCS = 'https://docs.example.com/';

/** A browser with the core running, a sidebar open, and a Pinned tab for Docs in Home. */
async function startWithDocs() {
  const started = await startBrowser();
  const { browser, sidebar, home } = started;
  const docs = (await browser.bookmarks.create({ parentId: home.id, title: 'Docs', url: DOCS })).id;
  await vi.waitFor(() => expect(sidebar.view().spaces[0]!.items).toHaveLength(1));
  /** Opens the Pinned tab from the sidebar and returns its tab. */
  const openDocs = async () => {
    expect(await sidebar.run({ type: 'openPinnedTab', pinnedTabId: docs })).toEqual({ ok: true });
    return sidebar.view().openPinnedTabs[docs]!.tabId;
  };
  return { ...started, docs, openDocs };
}

describe('closing a tab from the sidebar', () => {
  it('closes a Today tab, and Chrome activates another tab in the Space', async () => {
    const { browser, sidebar, home, createSpace, openTab } = await startBrowser();
    await openTab('Mail');
    const report = await openTab('Report');
    const work = await createSpace('Work', 'blue');
    await sidebar.switchTo(work.id);
    await sidebar.switchTo(home.id);

    expect(await sidebar.run({ type: 'closeTab', tabId: report })).toEqual({ ok: true });

    expect(todayTabs(sidebar.view())).toEqual(['Mail*']);
    expect(await stripOf(browser)).toEqual([
      { group: 'Home', color: 'grey', collapsed: false, tabs: ['Mail*'] },
      { group: 'Work', color: 'blue', collapsed: true, tabs: ['New Tab'] },
    ]);
  });

  it('leaves the active tab alone when another tab closes', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    await openTab('Report');

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: true });

    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: ['Report*'] }]);
  });

  it('closes an open Pinned tab’s tab and keeps the Pinned tab, shown as not open', async () => {
    const { browser, sidebar, home, openDocs, openTab } = await startWithDocs();
    await openTab('Mail');
    const docsTab = await openDocs();

    expect(await sidebar.run({ type: 'closeTab', tabId: docsTab })).toEqual({ ok: true });

    expect(browser.bookmarks.shape(home.id)).toEqual([{ title: 'Docs', url: DOCS }]);
    expect(sidebar.view().openPinnedTabs).toEqual({});
    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: ['Mail*'] }]);
  });

  it('does nothing when the tab has already closed', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    await openTab('Report');
    browser.tabs.close(mail);

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: true });

    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: ['Report*'] }]);
  });

  it('closes only tabs of the Active Space in the sidebar’s window', async () => {
    const { browser, sidebar, createSpace, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    const music = browser.tabs.open({ url: 'https://example.com/music', title: 'Music', pinned: true }).id!;
    const otherWindow = browser.windows.open();
    const elsewhere = await openTab('Elsewhere', { windowId: otherWindow });
    const work = await createSpace('Work', 'blue');
    await sidebar.switchTo(work.id);
    const before = await browser.tabs.query({});

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: false, reason: 'failed' });
    expect(await sidebar.run({ type: 'closeTab', tabId: music })).toEqual({ ok: false, reason: 'failed' });
    await sidebar.run({ type: 'closeTab', tabId: elsewhere });

    expect(await browser.tabs.query({})).toEqual(before);
  });

  it('closes the tab once the user drops a tab they were dragging', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    await openTab('Report');
    browser.tabs.dragging = true;

    const closing = sidebar.run({ type: 'closeTab', tabId: mail });
    setTimeout(() => (browser.tabs.dragging = false), 300);

    expect(await closing).toEqual({ ok: true });
    expect(todayTabs(sidebar.view())).toEqual(['Report*']);
  });
});

describe('closing a Space’s last open tab from the sidebar', () => {
  it('opens a new tab in the Space instead of moving to another Space', async () => {
    const { browser, sidebar, home, createSpace, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    const work = await createSpace('Work', 'blue');
    await sidebar.switchTo(work.id);
    await sidebar.switchTo(home.id);

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: true });

    expect(sidebar.view().activeSpaceId).toBe(home.id);
    expect(todayTabs(sidebar.view())).toEqual(['New Tab*']);
    expect(await stripOf(browser)).toEqual([
      { group: 'Home', color: 'grey', collapsed: false, tabs: ['New Tab*'] },
      { group: 'Work', color: 'blue', collapsed: true, tabs: ['New Tab'] },
    ]);
  });

  it('keeps the window open when it’s the window’s only tab', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: true });

    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: ['New Tab*'] }]);
  });

  it('counts open Pinned tabs, and opens a new tab when the last one closes', async () => {
    const { browser, sidebar, openDocs, openTab } = await startWithDocs();
    const mail = await openTab('Mail');
    const docsTab = await openDocs();

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: true });
    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: [`${DOCS}*`] }]);

    expect(await sidebar.run({ type: 'closeTab', tabId: docsTab })).toEqual({ ok: true });
    expect(sidebar.view().openPinnedTabs).toEqual({});
    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: ['New Tab*'] }]);
  });

  it('doesn’t count Chrome-pinned tabs, and leaves the active one active', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    browser.tabs.open({ url: 'https://example.com/music', title: 'Music', pinned: true });

    expect(await sidebar.run({ type: 'closeTab', tabId: mail })).toEqual({ ok: true });

    expect(await stripOf(browser)).toEqual([
      { pinned: 'Music*' },
      { group: 'Home', color: 'grey', collapsed: false, tabs: ['New Tab'] },
    ]);
  });

  it('counts only the tabs in the sidebar’s window', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const otherWindow = browser.windows.open();
    const otherSidebar = openSidebar(browser, otherWindow);
    await openTab('Mail');
    const report = await openTab('Report', { windowId: otherWindow });
    await vi.waitFor(() => expect(todayTabs(otherSidebar.view())).toEqual(['Report*']));

    expect(await otherSidebar.run({ type: 'closeTab', tabId: report })).toEqual({ ok: true });

    expect(todayTabs(otherSidebar.view())).toEqual(['New Tab*']);
    expect(todayTabs(sidebar.view())).toEqual(['Mail*']);
  });

  it('opens one new tab when the last two tabs close in quick succession', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    const report = await openTab('Report');

    await Promise.all([
      sidebar.run({ type: 'closeTab', tabId: mail }),
      sidebar.run({ type: 'closeTab', tabId: report }),
      sidebar.run({ type: 'closeTab', tabId: report }),
    ]);

    expect(await stripOf(browser)).toEqual([{ group: 'Home', color: 'grey', collapsed: false, tabs: ['New Tab*'] }]);
  });
});

describe('when the user stays on a page that asks before it closes', () => {
  it('keeps the tab, reports no error, and goes on running other commands', async () => {
    const { browser, sidebar, openTab } = await startBrowser();
    const mail = await openTab('Mail');
    const draft = await openTab('Draft');
    browser.tabs.stayWhenClosing(draft);

    const closing = sidebar.run({ type: 'closeTab', tabId: draft });
    const activating = sidebar.run({ type: 'activateTab', tabId: mail });

    expect(await closing).toEqual({ ok: true });
    expect(await activating).toEqual({ ok: true });
    expect(todayTabs(sidebar.view())).toEqual(['Mail*', 'Draft']);
  });
});
