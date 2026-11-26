interface Tab {
  id: string
  label: string
}

interface PageTabsProps {
  tabs: Tab[]
  activeTab: string
  onTabChange: (id: string) => void
}

export function PageTabs({ tabs, activeTab, onTabChange }: PageTabsProps) {
  return (
    <div className="flex gap-0 border-b border-neutral-200 bg-white px-4">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onTabChange(tab.id)}
            className={`-mb-px border-b-2 px-3 py-1.5 text-[11px] transition ${
              isActive
                ? 'border-brand-red font-semibold text-neutral-900'
                : 'border-transparent font-normal text-neutral-500 hover:text-neutral-800'
            }`}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}
