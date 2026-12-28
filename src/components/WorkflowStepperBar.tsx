import React from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import type { WorkflowProgress, WorkflowStepKey } from '../types/project';
import { countCompletedWorkflowSteps, normalizeWorkflowProgress } from '../utils/floorHelpers';

export type WorkspaceTabId =
  | 'floor_setup'
  | 'map'
  | 'floors'
  | 'schedule'
  | 'equipment'
  | 'billing';

export interface WorkflowStepDef {
  key: WorkflowStepKey;
  num: number;
  tab: WorkspaceTabId;
  label: string;
  tooltip: string;
}

export const WORKFLOW_STEPS: WorkflowStepDef[] = [
  {
    key: 'step1_floors',
    num: 1,
    tab: 'floor_setup',
    label: '1. 設定樓層',
    tooltip: '設定標準層、非標準層、排除不計、各層層數與複製樓層',
  },
  {
    key: 'step2_standard',
    num: 2,
    tab: 'map',
    label: '2. 標準層：分戶、門窗編號與分類',
    tooltip: '標準層 2D 平面圖：分戶、門窗編號、分類與浴廁核對',
  },
  {
    key: 'step3_non_standard',
    num: 3,
    tab: 'floors',
    label: '3. 非標準層：分戶、門窗編號與分類',
    tooltip: '非標準層管理與 2D 平面圖：分戶、門窗編號、分類與浴廁核對',
  },
  {
    key: 'step4_schedule',
    num: 4,
    tab: 'schedule',
    label: '4. 鋁門窗細項',
    tooltip: '核對鋁門窗細項尺寸、分類與請款算式',
  },
  {
    key: 'step5_equipment',
    num: 5,
    tab: 'equipment',
    label: '5. 設備與其他',
    tooltip: '設定空間基數、排煙罩、衛浴與工項積木',
  },
  {
    key: 'step6_billing',
    num: 6,
    tab: 'billing',
    label: '6. 請款報價台',
    tooltip: '請款報價總表、建商報價單範本與 Excel 匯出',
  },
];

interface WorkflowStepperBarProps {
  activeTab: WorkspaceTabId;
  workflowProgress?: WorkflowProgress;
  collapsed: boolean;
  preTaxTotal: number;
  onSelectTab: (tab: WorkspaceTabId) => void;
  onToggleStep: (stepKey: WorkflowStepKey) => void;
  onToggleCollapsed: () => void;
}

export const WorkflowStepperBar: React.FC<WorkflowStepperBarProps> = ({
  activeTab,
  workflowProgress,
  collapsed,
  preTaxTotal,
  onSelectTab,
  onToggleStep,
  onToggleCollapsed,
}) => {
  const progress = normalizeWorkflowProgress(workflowProgress);
  const completedCount = countCompletedWorkflowSteps(progress);
  const activeStep =
    WORKFLOW_STEPS.find((s) => s.tab === activeTab) ?? WORKFLOW_STEPS[0];

  if (collapsed) {
    const activeDone = Boolean(progress[activeStep.key]);
    return (
      <nav
        aria-label="6 步驟作業引導進度條（已收合）"
        className="border-t border-slate-800/80 bg-slate-950/95"
      >
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 py-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => onToggleStep(activeStep.key)}
              aria-label={
                activeDone
                  ? `取消標記 ${activeStep.label} 完成`
                  : `標記 ${activeStep.label} 完成`
              }
              title={activeDone ? '點擊取消完成' : '點擊標記已完成'}
              className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold shrink-0 transition cursor-pointer ${
                activeDone
                  ? 'bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-950/50'
                  : 'bg-sky-500/20 border border-sky-400/70 text-sky-200 hover:bg-sky-500/35'
              }`}
            >
              {activeDone ? <Check className="w-3 h-3 stroke-[3]" /> : activeStep.num}
            </button>
            <span
              title={activeStep.tooltip}
              className="text-xs font-bold text-sky-200 truncate"
            >
              {activeStep.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline-flex items-center gap-1 text-xs text-slate-400">
              未稅{' '}
              <strong className="font-mono text-emerald-300">
                ${preTaxTotal.toLocaleString()}
              </strong>
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold ${
                completedCount === 6
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              進度 {completedCount}/6
            </span>
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="展開 6 步驟引導條"
              className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-bold text-slate-300 hover:text-white flex items-center gap-1 transition cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>展開</span>
            </button>
          </div>
        </div>
      </nav>
    );
  }

  return (
    <nav
      aria-label="6 步驟作業引導進度條"
      className="border-t border-slate-800/80 bg-slate-950/95"
    >
      <div className="max-w-7xl mx-auto px-2 sm:px-4 py-1.5 flex items-center gap-2">
        {/* Scrollable 6-Step Horizontal Strip */}
        <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {WORKFLOW_STEPS.map((step) => {
            const isActive = activeTab === step.tab;
            const isDone = Boolean(progress[step.key]);

            return (
              <div
                key={step.key}
                title={step.tooltip}
                onClick={() => onSelectTab(step.tab)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTab(step.tab);
                  }
                }}
                className={`group shrink-0 inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1.5 rounded-xl border text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer select-none ${
                  isActive
                    ? 'bg-sky-500/20 border-sky-400/80 text-sky-100 shadow-sm shadow-sky-950/40'
                    : isDone
                      ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200/90 hover:bg-emerald-950/55 hover:border-emerald-400/60'
                      : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-900 hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleStep(step.key);
                  }}
                  aria-label={
                    isDone ? `取消標記 ${step.label} 完成` : `標記 ${step.label} 完成`
                  }
                  aria-pressed={isDone}
                  title={isDone ? '已完成（點擊取消）' : '標記此步驟已完成'}
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold shrink-0 transition cursor-pointer ${
                    isDone
                      ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      : isActive
                        ? 'bg-sky-400/25 border border-sky-300/80 text-sky-100 hover:bg-sky-400/40'
                        : 'bg-slate-800 border border-slate-700 text-slate-300 hover:border-emerald-400/70 hover:text-emerald-200'
                  }`}
                >
                  {isDone ? <Check className="w-3 h-3 stroke-[3]" /> : step.num}
                </button>
                <span>{step.label}</span>
              </div>
            );
          })}
        </div>

        {/* Right Controls: Progress Badge + Total + Collapse Button */}
        <div className="shrink-0 flex items-center gap-1.5 sm:gap-2">
          <span className="hidden xl:inline-flex items-center gap-1 text-xs text-slate-400 mr-1">
            未稅{' '}
            <strong className="font-mono text-emerald-300 text-sm">
              ${preTaxTotal.toLocaleString()}
            </strong>
          </span>

          <span
            className={`hidden sm:inline-flex px-2 py-1 rounded-lg border text-[11px] font-mono font-bold ${
              completedCount === 6
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}
          >
            {completedCount}/6
          </span>

          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="收合 6 步驟引導條"
            title="收合進度條以放大工作區域"
            className="px-2 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-300 hover:text-white flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
          >
            <ChevronUp className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">收合</span>
          </button>
        </div>
      </div>
    </nav>
  );
};
