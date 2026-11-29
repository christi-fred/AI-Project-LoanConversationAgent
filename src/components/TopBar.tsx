import React from 'react';
import { RotateCcw } from 'lucide-react';

export type WorkspaceTab = 'application' | 'documents' | 'submit';

interface TopBarProps {
  activeTab: WorkspaceTab;
  isSubmitted?: boolean;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenApplications: () => void;
  savedAppsCount: number;
  onOpenGuide: () => void;
  onOpenEvaluations: () => void;
  onNewApplication: () => void;
  isCreatingNew: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  isSubmitted = false,
  onSelectTab,
  onOpenApplications,
  savedAppsCount,
  onOpenGuide,
  onOpenEvaluations,
  onNewApplication,
  isCreatingNew,
}) => {
  return (
    <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-6 shrink-0">
      {/* Zone 1: Single-element Brand Wordmark */}
      <a
        href="#top"
        onClick={(e) => {
          e.preventDefault();
          onSelectTab('application');
        }}
        className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
      >
        Vehicle Financing Personal Agent
      </a>

      {/* Zone 2: Concise single-line navigation links */}
      <nav
        aria-label="Primary workspace navigation"
        className="hidden lg:flex items-center gap-5 text-sm font-medium text-slate-600"
      >
        <button
          type="button"
          onClick={() => onSelectTab('application')}
          className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
            activeTab === 'application'
              ? 'text-slate-900 border-[#0F4C81]'
              : 'border-transparent hover:text-slate-900 hover:border-slate-300'
          }`}
        >
          Application
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('documents')}
          className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
            activeTab === 'documents'
              ? 'text-slate-900 border-[#0F4C81]'
              : 'border-transparent hover:text-slate-900 hover:border-slate-300'
          }`}
        >
          Documents
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('submit')}
          className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
            activeTab === 'submit'
              ? 'text-slate-900 border-[#0F4C81]'
              : 'border-transparent hover:text-slate-900 hover:border-slate-300'
          }`}
        >
          {isSubmitted ? 'Decision Suite' : 'Review & Submit'}
        </button>
        <button
          type="button"
          onClick={onOpenApplications}
          className="py-1 border-b-2 border-transparent hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer font-medium"
        >
          Saved Apps{savedAppsCount > 0 ? ` (${savedAppsCount})` : ''}
        </button>
        <button
          type="button"
          onClick={onOpenGuide}
          className="py-1 border-b-2 border-transparent hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Borrowing Guide
        </button>
        <button
          type="button"
          onClick={onOpenEvaluations}
          className="py-1 border-b-2 border-transparent hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Eval Metrics
        </button>
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onNewApplication}
          disabled={isCreatingNew}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F4C81]"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isCreatingNew ? 'Starting...' : 'New Application'}</span>
        </button>
      </div>
    </header>
  );
};
