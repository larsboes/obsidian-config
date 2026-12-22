import { setIcon } from 'obsidian';
import type { Kind } from './path';

export interface HeaderRefs {
  head: HTMLElement;
  pathTitleEl: HTMLElement;
  planBtn: HTMLButtonElement;
  touchedBtn: HTMLButtonElement;
  touchedEl: HTMLElement;
  timerEl: HTMLElement;
  badgeEl: HTMLElement;
  dotsEl: HTMLElement;
  planEl: HTMLElement;
  scopeEl: HTMLElement;
  teachBtn: HTMLButtonElement;
  practiceBtn: HTMLButtonElement;
  curateBtn: HTMLButtonElement;
  moreSel: HTMLSelectElement;
  finishBtn: HTMLButtonElement;
  idleBar: HTMLElement;
  continueBtn: HTMLButtonElement;
  newBtn: HTMLButtonElement;
  historyBtn: HTMLButtonElement;
  planner: HTMLDetailsElement;
  targetSel: HTMLSelectElement;
  outcomeInput: HTMLInputElement;
  minutesInput: HTMLInputElement;
  startBtn: HTMLButtonElement;
}

export interface HeaderCallbacks {
  onTogglePlan: () => void;
  onToggleTouched: () => void;
  onMode: (kind: Kind) => void;
  onQuickReview: () => void;
  onFinish: () => void;
  onContinue: () => void;
  onNew: () => void;
  onHistory: () => void;
  onTargetChange: () => void;
  onStartPlanned: () => void;
  onPlannerToggle: (open: boolean) => void;
}

function iconButton(parent: HTMLElement, icon: string, label: string, cls = 'pi-learn-chip pi-learn-icon-btn'): HTMLButtonElement {
  const btn = parent.createEl('button', { cls, attr: { type: 'button', 'aria-label': label } });
  setIcon(btn.createSpan({ cls: 'pi-learn-chip-icon' }), icon);
  btn.createSpan({ cls: 'pi-learn-btn-label', text: label });
  return btn;
}

/** Build the sidebar header: title, quick tools, progress dots, segmented modes, and planner. */
export function buildHeader(root: HTMLElement, cb: HeaderCallbacks): HeaderRefs {
  const head = root.createDiv({ cls: 'pi-learn-head' });

  // Row 1: Title + quick action icons + status badge.
  const top = head.createDiv({ cls: 'pi-learn-head-row' });
  const pathTitleEl = top.createDiv({ cls: 'pi-learn-title' });
  const tools = top.createDiv({ cls: 'pi-learn-head-tools' });

  const planBtn = tools.createEl('button', { cls: 'pi-learn-chip', attr: { type: 'button', 'aria-label': 'Show the path graph' } });
  setIcon(planBtn.createSpan({ cls: 'pi-learn-chip-icon' }), 'git-fork');
  planBtn.createSpan({ text: 'Plan' });
  planBtn.onclick = () => cb.onTogglePlan();

  const newBtn = iconButton(tools, 'plus', 'New session');
  newBtn.onclick = () => cb.onNew();

  const historyBtn = iconButton(tools, 'history', 'History');
  historyBtn.onclick = () => cb.onHistory();

  const timerEl = top.createSpan({ cls: 'pi-learn-timer' });
  timerEl.hide();
  const badgeEl = top.createDiv({ cls: 'pi-learn-badge' });

  // Row 2: Interactive path progress dots + collapsible Plan & Notes-touched drawers.
  const dotsEl = head.createDiv({ cls: 'pi-learn-dots' });
  const planEl = head.createDiv({ cls: 'pi-learn-plan' });
  planEl.hide();
  const touchedEl = head.createDiv({ cls: 'pi-learn-touched' });
  touchedEl.hide();

  // Row 3: Segmented mode selector + Notes touched + Finish sitting (shown when active).
  const controls = head.createDiv({ cls: 'pi-learn-sittings', attr: { 'aria-label': 'Sitting controls' } });
  const segment = controls.createDiv({ cls: 'pi-learn-segment', attr: { role: 'group', 'aria-label': 'Sitting mode' } });
  const teachBtn = segment.createEl('button', { cls: 'pi-learn-seg-btn', text: 'Teach', attr: { type: 'button' } });
  teachBtn.onclick = () => cb.onMode('teach');
  const practiceBtn = segment.createEl('button', { cls: 'pi-learn-seg-btn', text: 'Practice', attr: { type: 'button' } });
  practiceBtn.onclick = () => cb.onMode('practice');
  const curateBtn = segment.createEl('button', { cls: 'pi-learn-seg-btn', text: 'Curate', attr: { type: 'button' } });
  curateBtn.onclick = () => cb.onMode('curate');

  const moreSel = controls.createEl('select', {
    cls: 'pi-learn-more-select dropdown',
    attr: { 'aria-label': 'More modes and tools', title: 'Ingest, Synthesize, or offline Quick review' },
  });
  moreSel.createEl('option', { text: 'More…', value: '' });
  moreSel.createEl('option', { text: 'Ingest source', value: 'ingest' });
  moreSel.createEl('option', { text: 'Synthesize notes', value: 'synthesize' });
  moreSel.createEl('option', { text: 'Quick review (offline)', value: 'quick-review' });
  moreSel.onchange = () => {
    const val = moreSel.value;
    moreSel.value = '';
    if (val === 'ingest' || val === 'synthesize') cb.onMode(val);
    else if (val === 'quick-review') cb.onQuickReview();
  };

  const touchedBtn = controls.createEl('button', { cls: 'pi-learn-chip pi-learn-touched-btn', attr: { type: 'button', 'aria-label': 'Notes touched in this sitting' } });
  setIcon(touchedBtn.createSpan({ cls: 'pi-learn-chip-icon' }), 'file-diff');
  touchedBtn.createSpan({ cls: 'pi-learn-touched-count', text: '0' });
  touchedBtn.hide();
  touchedBtn.onclick = () => cb.onToggleTouched();

  const finishBtn = controls.createEl('button', { cls: 'pi-learn-chip pi-learn-finish', text: 'Finish sitting', attr: { type: 'button' } });
  finishBtn.onclick = () => cb.onFinish();

  // Idle-only bar: Continue CTA (hidden during an active sitting to keep header compact).
  const idleBar = head.createDiv({ cls: 'pi-learn-idle-bar', attr: { 'aria-label': 'Saved sessions' } });
  const continueBtn = idleBar.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Continue', attr: { type: 'button' } });
  continueBtn.onclick = () => cb.onContinue();

  // Curation scope notice (visible only in Curate mode).
  const scopeEl = head.createDiv({ cls: 'pi-learn-scope' });
  scopeEl.hide();

  // Collapsible Session planner (binds to the active segmented mode; no duplicate Mode dropdown).
  const planner = head.createEl('details', { cls: 'pi-learn-planner' });
  planner.createEl('summary', { text: 'Session planner' });
  planner.addEventListener('toggle', () => cb.onPlannerToggle(planner.open));

  const field = (label: string) => {
    const wrapper = planner.createEl('label');
    wrapper.createSpan({ text: label });
    return wrapper;
  };
  const targetSel = field('Note, path or topic').createEl('select', { attr: { 'aria-label': 'Note, path or topic' } });
  targetSel.onchange = () => cb.onTargetChange();

  const row = planner.createDiv({ cls: 'pi-learn-planner-row' });
  const outcomeWrap = row.createEl('label', { cls: 'pi-learn-planner-outcome' });
  outcomeWrap.createSpan({ text: 'Desired outcome' });
  const outcomeInput = outcomeWrap.createEl('input', {
    attr: { type: 'text', placeholder: 'What should become possible?', 'aria-label': 'Desired outcome' },
  });

  const minutesWrap = row.createEl('label', { cls: 'pi-learn-planner-minutes' });
  minutesWrap.createSpan({ text: 'Minutes' });
  const minutesInput = minutesWrap.createEl('input', {
    attr: { type: 'number', min: '1', step: '1', placeholder: 'Optional', 'aria-label': 'Available minutes' },
  });

  const startBtn = planner.createEl('button', { text: 'Start planned sitting', cls: 'mod-cta', attr: { type: 'button' } });
  startBtn.onclick = () => cb.onStartPlanned();

  return {
    head,
    pathTitleEl,
    planBtn,
    touchedBtn,
    touchedEl,
    timerEl,
    badgeEl,
    dotsEl,
    planEl,
    scopeEl,
    teachBtn,
    practiceBtn,
    curateBtn,
    moreSel,
    finishBtn,
    idleBar,
    continueBtn,
    newBtn,
    historyBtn,
    planner,
    targetSel,
    outcomeInput,
    minutesInput,
    startBtn,
  };
}
