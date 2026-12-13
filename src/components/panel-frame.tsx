import type { ReactNode } from "react";

type Props = {
  title: ReactNode;
  children?: ReactNode;
  /** For a panel with tabs: a new key starts the content at the top again. */
  bodyKey?: string;
  /** Stays in place below the content. */
  footer?: ReactNode;
};

export function PanelFrame({ title, children, bodyKey, footer }: Props) {
  return (
    <section className="panel">
      <header className="panel-header">{title}</header>
      <div className="panel-body" key={bodyKey}>{children}</div>
      {footer}
    </section>
  );
}
