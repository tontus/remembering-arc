import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { type MouseEvent, useEffect, useId, useRef, useState } from 'react';
import type { OpenPinnedTab, SidebarCommand, TodayTab } from '../core/sidebar-protocol';
import type { Folder, PinnedTab, Space, SpaceItem } from '../library/structure';
import { type RunCommand, useBrowser, useMessages } from './browser-context';
import { useContextMenu } from './context-menu';
import { faviconUrl } from './favicon';
import { commandErrorMessage, spaceColorStyle } from './space-forms';

/** Sends a command, showing the user a message if it fails. */
type Send = (command: SidebarCommand) => void;

/** Closes an open tab, by Chrome's tab ID. */
type CloseTab = (tabId: number) => void;

const PINNED_SECTION = 'pinned-section';

/**
 * The Active Space's Pinned tabs and Folders, then its Today tabs. Clicking a Pinned tab
 * opens it, or switches to its open tab. Dragging a Today tab in among the Pinned tabs, or
 * choosing Pin from its menu, pins it. Open tabs can be closed with the cross on their row,
 * from their menu or with a middle click.
 */
export function SpaceTabs({
  space,
  openPinnedTabs,
  todayTabs,
  run,
}: {
  space: Space;
  openPinnedTabs: Record<string, OpenPinnedTab>;
  todayTabs: TodayTab[];
  run: RunCommand;
}) {
  const t = useMessages();
  const [error, setError] = useState<string | null>(null);
  const [dragged, setDragged] = useState<TodayTab | null>(null);
  /** Where a Today tab being dragged would land among the Pinned tabs and Folders. */
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const send: Send = (command) => {
    setError(null);
    void run(command).then((outcome) => {
      if (!outcome.ok) setError(commandErrorMessage(t, outcome));
    });
  };

  const close = useCloseTab(send, openPinnedTabs, todayTabs);

  /** The position among the Space's top-level Pinned tabs and Folders under the pointer. */
  const indexAt = ({ over, activatorEvent, delta }: DragMoveEvent | DragEndEvent): number | null => {
    if (!over) return null;
    if (over.id === PINNED_SECTION) return space.items.length;
    const index = (over.data.current as { index?: number } | undefined)?.index;
    if (index === undefined) return null;
    const pointerY = (activatorEvent as PointerEvent).clientY + delta.y;
    return pointerY < over.rect.top + over.rect.height / 2 ? index : index + 1;
  };

  const draggedTitle = (data: unknown) => (data as { tab?: TodayTab } | undefined)?.tab?.title ?? '';
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('tabPickedUp', draggedTitle(active.data.current)),
    onDragOver: () => undefined,
    onDragEnd: ({ active, over }) =>
      over ? t('tabPinnedAnnouncement', draggedTitle(active.data.current)) : t('tabNotPinned', draggedTitle(active.data.current)),
    onDragCancel: ({ active }) => t('tabNotPinned', draggedTitle(active.data.current)),
  };

  const endDrag = () => {
    setDragged(null);
    setDropIndex(null);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pinnedSectionCollision}
      accessibility={{ announcements, screenReaderInstructions: { draggable: '' } }}
      onDragStart={({ active }) => setDragged((active.data.current as { tab: TodayTab }).tab)}
      onDragMove={(event) => setDropIndex(indexAt(event))}
      onDragEnd={(event) => {
        const index = indexAt(event);
        const tab = (event.active.data.current as { tab: TodayTab }).tab;
        endDrag();
        if (index !== null) send({ type: 'pinTab', tabId: tab.id, toIndex: index });
      }}
      onDragCancel={endDrag}
    >
      {error && (
        <p className="form-error tabs-error" role="alert">
          {error}
        </p>
      )}
      <PinnedSection space={space} openPinnedTabs={openPinnedTabs} dropIndex={dropIndex} send={send} close={close} />
      {todayTabs.length > 0 && (
        <ul className="today-tabs" aria-label={t('todayTabsLabel')}>
          {todayTabs.map((tab) => (
            <TodayTabRow key={tab.id} tab={tab} dragging={dragged?.id === tab.id} send={send} close={close} />
          ))}
        </ul>
      )}
      <DragOverlay dropAnimation={null}>
        {dragged && (
          <div className="tab-row drag-preview">
            <TabLabel url={dragged.url} title={dragged.title} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/**
 * Returns a function that closes a tab. If the focus is on a row or its cross when the tab
 * closes and they go away, it moves to the row that takes that place, so that someone closing
 * tabs with the keyboard can go on from there.
 */
function useCloseTab(send: Send, openPinnedTabs: Record<string, OpenPinnedTab>, todayTabs: TodayTab[]): CloseTab {
  const focused = useRef<{ tabId: number; rowIndex: number } | null>(null);

  useEffect(() => {
    if (!focused.current) return;
    const { tabId, rowIndex } = focused.current;
    const open = todayTabs.some((tab) => tab.id === tabId) || Object.values(openPinnedTabs).some((tab) => tab.tabId === tabId);
    if (open) return;
    focused.current = null;
    // The focus may have moved on by itself in the meantime.
    if (document.activeElement !== document.body) return;
    const rows = tabRows();
    rows[Math.min(rowIndex, rows.length - 1)]?.focus({ preventScroll: true });
  }, [openPinnedTabs, todayTabs]);

  return (tabId) => {
    const rowIndex = tabRows().findIndex((row) => row.parentElement!.contains(document.activeElement));
    focused.current = rowIndex === -1 ? null : { tabId, rowIndex };
    send({ type: 'closeTab', tabId });
  };
}

/** The button of every Pinned tab and Today tab in the sidebar, in order. */
function tabRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.tab-item > .tab-row')];
}

/** Makes a middle click close a row's tab, as in Chrome's tab strip. */
function closeOnMiddleClick(close: () => void) {
  return {
    onMouseDown: (event: MouseEvent) => {
      // Otherwise it starts scrolling on Windows and Linux.
      if (event.button === 1) event.preventDefault();
    },
    onAuxClick: (event: MouseEvent) => {
      if (event.button === 1) close();
    },
  };
}

/** The cross at the end of an open tab's row. It shows when the mouse or the keyboard focus is on the row. */
function CloseButton({ name, close }: { name: string; close: () => void }) {
  const t = useMessages();
  return (
    <button
      type="button"
      className="icon-button close-button"
      title={t('closeTab')}
      aria-label={t('closeNamedTab', name)}
      onClick={close}
      {...closeOnMiddleClick(close)}
    >
      <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  );
}

/**
 * A Today tab dropped anywhere in the Pinned section lands next to the nearest top-level
 * Pinned tab or Folder, or in the empty section.
 */
const pinnedSectionCollision: CollisionDetection = ({ droppableContainers, droppableRects, pointerCoordinates }) => {
  const section = droppableContainers.find((container) => container.id === PINNED_SECTION);
  const sectionRect = droppableRects.get(PINNED_SECTION);
  if (!section || !sectionRect || !pointerCoordinates) return [];
  const { x, y } = pointerCoordinates;
  if (x < sectionRect.left || x > sectionRect.right || y < sectionRect.top || y > sectionRect.bottom) return [];

  let nearest = section;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const container of droppableContainers) {
    const rect = droppableRects.get(container.id);
    if (container === section || !rect) continue;
    const distance = Math.abs(y - (rect.top + rect.height / 2));
    if (distance < nearestDistance) {
      nearest = container;
      nearestDistance = distance;
    }
  }
  return [{ id: nearest.id, data: { droppableContainer: nearest, value: nearestDistance } }];
};

function PinnedSection({
  space,
  openPinnedTabs,
  dropIndex,
  send,
  close,
}: {
  space: Space;
  openPinnedTabs: Record<string, OpenPinnedTab>;
  dropIndex: number | null;
  send: Send;
  close: CloseTab;
}) {
  const t = useMessages();
  const { setNodeRef } = useDroppable({ id: PINNED_SECTION });
  const empty = space.items.length === 0;
  return (
    <div
      ref={setNodeRef}
      className={`pinned${empty && dropIndex !== null ? ' drop-target' : ''}`}
      style={spaceColorStyle(space.color)}
    >
      {empty ? (
        <p className="empty">{t('emptySpace')}</p>
      ) : (
        <SpaceItems
          items={space.items}
          label={t('pinnedTabsLabel')}
          openPinnedTabs={openPinnedTabs}
          send={send}
          close={close}
          dropIndex={dropIndex}
        />
      )}
    </div>
  );
}

/**
 * Pinned tabs and Folders in bookmark order. `dropIndex` is given only for the Space's own
 * items, where Today tabs can be dropped.
 */
function SpaceItems({
  items,
  label,
  openPinnedTabs,
  send,
  close,
  dropIndex,
}: {
  items: SpaceItem[];
  label?: string;
  openPinnedTabs: Record<string, OpenPinnedTab>;
  send: Send;
  close: CloseTab;
  dropIndex?: number | null;
}) {
  const topLevel = dropIndex !== undefined;
  return (
    <ul className="items" aria-label={label}>
      {items.map((item, index) => {
        const drop = topLevel
          ? { index, before: dropIndex === index, after: index === items.length - 1 && dropIndex === items.length }
          : undefined;
        return item.kind === 'folder' ? (
          <FolderRow key={item.id} folder={item} openPinnedTabs={openPinnedTabs} send={send} close={close} drop={drop} />
        ) : (
          <PinnedTabRow key={item.id} pinnedTab={item} open={openPinnedTabs[item.id]} send={send} close={close} drop={drop} />
        );
      })}
    </ul>
  );
}

/** Where a top-level row sits, and whether a dragged Today tab would land just before or after it. */
interface RowDrop {
  index: number;
  before: boolean;
  after: boolean;
}

function useRowDropTarget(id: string, drop: RowDrop | undefined) {
  const { setNodeRef } = useDroppable({ id: `pinned-item:${id}`, disabled: !drop, data: { index: drop?.index } });
  const className = drop?.before ? ' drop-before' : drop?.after ? ' drop-after' : '';
  return { setNodeRef, className };
}

function PinnedTabRow({
  pinnedTab,
  open,
  send,
  close,
  drop,
}: {
  pinnedTab: PinnedTab;
  open: OpenPinnedTab | undefined;
  send: Send;
  close: CloseTab;
  drop: RowDrop | undefined;
}) {
  const t = useMessages();
  const target = useRowDropTarget(pinnedTab.id, drop);
  const label = pinnedTab.title || pinnedTab.pinnedUrl;
  // Closes its open tab. The Pinned tab stays, so one that isn't open has nothing to close.
  const closeOpenTab = open && (() => close(open.tabId));
  const { onContextMenu, menu } = useContextMenu(label, [
    { label: t('unpinTab'), onSelect: () => send({ type: 'unpin', pinnedTabId: pinnedTab.id }) },
    ...(closeOpenTab ? [{ label: t('closeTab'), onSelect: closeOpenTab }] : []),
  ]);
  const state = !open ? 'closed' : open.wandered ? 'wandered' : 'open';
  const wanderedTo = open?.wandered ? t('pinnedTabWandered', open.title) : undefined;
  // Read out after the name: whether it's open, and where its tab has gone.
  const stateText = wanderedTo ?? (open ? undefined : t('pinnedTabNotOpen'));
  const stateId = useId();

  return (
    <li
      ref={target.setNodeRef}
      className={`tab-item pinned-tab${closeOpenTab ? ' closable' : ''}${target.className}`}
      data-state={state}
    >
      <button
        type="button"
        className="tab-row"
        title={wanderedTo ?? pinnedTab.pinnedUrl}
        aria-current={open?.active ? 'page' : undefined}
        aria-describedby={stateText ? stateId : undefined}
        onClick={() => send({ type: 'openPinnedTab', pinnedTabId: pinnedTab.id })}
        onContextMenu={onContextMenu}
        {...(closeOpenTab && closeOnMiddleClick(closeOpenTab))}
      >
        <TabLabel url={pinnedTab.pinnedUrl} title={label} />
      </button>
      {stateText && (
        <span id={stateId} className="visually-hidden">
          {stateText}
        </span>
      )}
      {closeOpenTab && (
        <div className="row-actions">
          {open.wandered && (
            <button
              type="button"
              className="icon-button return-button"
              title={t('returnToPinnedUrl')}
              aria-label={t('returnToPinnedUrl')}
              onClick={() => send({ type: 'returnToPinnedUrl', pinnedTabId: pinnedTab.id })}
            >
              <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden="true">
                <path d="M6 3.5 2.5 7 6 10.5M3 7h6.5a4 4 0 0 1 0 8H8" />
              </svg>
            </button>
          )}
          <CloseButton name={label} close={closeOpenTab} />
        </div>
      )}
      {menu}
    </li>
  );
}

function FolderRow({
  folder,
  openPinnedTabs,
  send,
  close,
  drop,
}: {
  folder: Folder;
  openPinnedTabs: Record<string, OpenPinnedTab>;
  send: Send;
  close: CloseTab;
  drop: RowDrop | undefined;
}) {
  const target = useRowDropTarget(folder.id, drop);
  return (
    <li ref={target.setNodeRef} className={`folder${target.className}`}>
      <div className="folder-name">
        <svg className="folder-icon" viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
          <path d="M1.5 3.5a1 1 0 0 1 1-1h3.6l1.5 1.5h5.9a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />
        </svg>
        <span className="label">{folder.name}</span>
      </div>
      {folder.items.length > 0 && <SpaceItems items={folder.items} openPinnedTabs={openPinnedTabs} send={send} close={close} />}
    </li>
  );
}

/** A Today tab. Clicking it activates it; dragging it among the Pinned tabs pins it. */
function TodayTabRow({ tab, dragging, send, close }: { tab: TodayTab; dragging: boolean; send: Send; close: CloseTab }) {
  const t = useMessages();
  // Only pointer dragging: from the keyboard, Pin is in the tab's menu.
  const { setNodeRef, listeners } = useDraggable({ id: `today-tab:${tab.id}`, data: { tab } });
  const closeThis = () => close(tab.id);
  const { onContextMenu, menu } = useContextMenu(tab.title, [
    { label: t('pinTab'), onSelect: () => send({ type: 'pinTab', tabId: tab.id }) },
    { label: t('closeTab'), onSelect: closeThis },
  ]);
  return (
    <li className={`tab-item closable${dragging ? ' dragging' : ''}`}>
      <button
        ref={setNodeRef}
        {...listeners}
        type="button"
        className="tab-row today-tab"
        title={tab.url}
        aria-current={tab.active ? 'page' : undefined}
        onClick={() => send({ type: 'activateTab', tabId: tab.id })}
        onContextMenu={onContextMenu}
        {...closeOnMiddleClick(closeThis)}
      >
        <TabLabel url={tab.url} title={tab.title} />
      </button>
      <div className="row-actions">
        <CloseButton name={tab.title} close={closeThis} />
      </div>
      {menu}
    </li>
  );
}

function TabLabel({ url, title }: { url: string; title: string }) {
  const { runtime } = useBrowser();
  return (
    <>
      <img src={faviconUrl(runtime, url)} alt="" width={16} height={16} />
      <span className="label">{title}</span>
    </>
  );
}
