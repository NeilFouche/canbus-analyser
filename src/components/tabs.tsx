type Props<Key extends string> = {
  label: string;
  items: { key: Key; label: string }[];
  active: Key;
  onChange: (key: Key) => void;
};

/** Row of buttons where one is active. */
export function Tabs<Key extends string>({ label, items, active, onChange }: Props<Key>) {
  return (
    <div className="tab-list" role="group" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.key}
          aria-pressed={item.key === active}
          className={item.key === active ? "tab active" : "tab"}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
