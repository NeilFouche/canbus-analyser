import { useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";

/** The smallest width of an open side panel, in pixels. */
export const MIN_PANEL_WIDTH = 200;

/**
 * The two panels beside the main one. Maximizing the main panel collapses both,
 * and restoring it opens the ones that were open before.
 */
export function useSidePanels() {
  const left = useSidePanel();
  const right = useSidePanel();
  const openBefore = useRef({ left: true, right: true });
  const maximized = left.collapsed && right.collapsed;

  function toggleMaximized() {
    if (maximized) {
      // Both can also have been collapsed one by one. Then open both.
      const { left: openLeft, right: openRight } = openBefore.current;
      if (openLeft || !openRight) left.onCollapsed(false);
      if (openRight || !openLeft) right.onCollapsed(false);
      openBefore.current = { left: true, right: true };
    } else {
      openBefore.current = { left: !left.collapsed, right: !right.collapsed };
      left.onCollapsed(true);
      right.onCollapsed(true);
    }
  }

  return { left, right, maximized, toggleMaximized };
}

function useSidePanel() {
  const panelRef = usePanelRef();
  const [collapsed, setCollapsed] = useState(false);
  const openWidth = useRef(MIN_PANEL_WIDTH);

  // Both the buttons and dragging end up here. While the window is resized the
  // strip can briefly be a little wider, so compare with half an open panel.
  function onWidth(width: number) {
    const isStrip = width < MIN_PANEL_WIDTH / 2;
    if (!isStrip) openWidth.current = width;
    setCollapsed(isStrip);
  }

  function onCollapsed(next: boolean) {
    if (next) panelRef.current?.collapse();
    // Not expand(): that does nothing once the window has been resized.
    else panelRef.current?.resize(`${openWidth.current}px`);
  }
  return { panelRef, collapsed, onCollapsed, onWidth };
}
