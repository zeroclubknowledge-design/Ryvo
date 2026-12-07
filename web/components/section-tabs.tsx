"use client";

/** A row of tabs that swaps one section of a page for another, so pages stay short instead of scrolling. */
export function SectionTabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; text: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="section-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={value === t.id} aria-controls={`panel-${t.id}`} className={value === t.id ? "is-on" : ""} onClick={() => onChange(t.id)}>
          {t.text}{t.count ? <small>{t.count}</small> : null}
        </button>
      ))}
    </div>
  );
}
