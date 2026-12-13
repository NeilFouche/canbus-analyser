import logo from "../../data/images/CAN_Logo.svg.webp";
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
      {/* The logo is the first word of the name: CAN Bus Analyzer. */}
      <img className="app-logo" src={logo} alt="CAN" draggable={false} />
      <span className="app-name">Bus Analyzer</span>
      <Tabs label="Menu" items={MENUS} active={active} onChange={onChange} />
    </header>
  );
}
