import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { Panel, type PanelImperativeHandle } from "react-resizable-panels";
import { MIN_PANEL_WIDTH } from "../hooks/use-side-panels";

/** Width of the strip that stays at the edge, in pixels. */
const STRIP_WIDTH = 32;

type Props = {
  title: string;
  side: "left" | "right";
  collapsed: boolean;
  /** Collapses or opens the panel. */
  onCollapsed: (collapsed: boolean) => void;
  /** The panel has a new width, whatever the cause. */
  onWidth: (width: number) => void;
  panelRef: Ref<PanelImperativeHandle | null>;
  children: ReactNode;
};

/**
 * A panel that collapses to a strip at the edge, with its button or by dragging
 * the separator. The content stays in place while hidden, so that it keeps its
 * state, such as which parts of the tree are open.
 */
export function SidePanel({ title, side, collapsed, onCollapsed, onWidth, panelRef, children }: Props) {
  const Open = side === "left" ? PanelLeftOpen : PanelRightOpen;
  const Close = side === "left" ? PanelLeftClose : PanelRightClose;
  return (
    <Panel
      panelRef={panelRef}
      defaultSize="24"
      minSize={`${MIN_PANEL_WIDTH}px`}
      collapsible
      collapsedSize={`${STRIP_WIDTH}px`}
      onResize={({ inPixels }) => onWidth(inPixels)}
    >
      {collapsed && (
        <button className="panel panel-strip" title={`Show ${title}`} onClick={() => onCollapsed(false)}>
          <Open size={16} strokeWidth={1.8} aria-hidden />
          <span>{title}</span>
        </button>
      )}
      <div className="side-panel" hidden={collapsed}>
        {children}
        <button
          className="icon-button"
          title={`Collapse ${title}`}
          aria-label={`Collapse ${title}`}
          onClick={() => onCollapsed(true)}
        >
          <Close size={16} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
    </Panel>
  );
}
