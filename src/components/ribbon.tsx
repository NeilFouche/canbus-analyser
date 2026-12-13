import type { RibbonSection } from "../config/ribbon";

/** Renders whatever sections it is given; it has no knowledge of menus. */
export function Ribbon({ sections }: { sections: RibbonSection[] }) {
  return (
    <div className="ribbon">
      {sections.map((section) => (
        <section key={section.id} className="ribbon-section" aria-label={section.label}>
          <div className="ribbon-actions">
            {section.actions.map(({ id, label, icon: Icon, hint, active, disabled, run }) => (
              <button
                key={id}
                className={active ? "ribbon-action active" : "ribbon-action"}
                aria-pressed={active}
                disabled={disabled}
                title={hint}
                onClick={run}
              >
                {"src" in Icon ? (
                  <img className={Icon.className} src={Icon.src} alt={Icon.hasName ? label : ""} draggable={false} />
                ) : (
                  <Icon size={24} strokeWidth={1.6} />
                )}
                {!("src" in Icon && Icon.hasName) && <span>{label}</span>}
              </button>
            ))}
          </div>
          <div className="ribbon-section-label">{section.label}</div>
        </section>
      ))}
    </div>
  );
}
