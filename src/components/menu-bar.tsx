import { MENUS, type MenuKey } from "../config/ribbon";
import { Tabs } from "./tabs";

type Props = {
  active: MenuKey;
  onChange: (menu: MenuKey) => void;
};

/** Menu bar, doubling as the window's title bar (see .menu-bar in App.css). */
export function MenuBar({ active, onChange }: Props) {
  return (
    <header className="menu-bar">
      <span className="app-name">Fieldbus Analyzer</span>
      <Tabs label="Menu" items={MENUS} active={active} onChange={onChange} />
    </header>
  );
}
