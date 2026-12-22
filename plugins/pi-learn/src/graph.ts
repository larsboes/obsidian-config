import type { TFile } from 'obsidian';
import { resumePoint, type Kind, type LearningPath, type PathNode } from './path';

export interface GraphHooks {
  findNote: (label: string) => TFile | null;
  onOpenNote: (file: TFile) => void;
  onPlanNode: (file: TFile | null, label: string, kind: Kind) => void;
  isSittingActive: () => boolean;
}

/** Topological layering; nodes left unplaced belong to a prerequisite cycle. */
export function layerNodes(path: LearningPath): { layers: PathNode[][]; blocked: Set<string> } {
  const byId = new Map(path.nodes.map((n) => [n.id, n]));
  const remaining = new Set(path.nodes.map((n) => n.id));
  const placed = new Set<string>();
  const layers: PathNode[][] = [];

  while (remaining.size > 0) {
    const ready: PathNode[] = [];
    for (const id of remaining) {
      const node = byId.get(id)!;
      if (node.prerequisites.every((p) => !byId.has(p) || placed.has(p))) ready.push(node);
    }
    if (!ready.length) break;
    layers.push(ready);
    for (const n of ready) {
      remaining.delete(n.id);
      placed.add(n.id);
    }
  }
  return { layers, blocked: remaining };
}

/** Render an interactive layered path graph with node inspection and one-click actions. */
export function renderInteractivePath(container: HTMLElement, path: LearningPath, hooks: GraphHooks): void {
  const wrap = container.createDiv({ cls: 'pi-learn-graph' });
  const { layers, blocked } = layerNodes(path);
  const next = resumePoint(path);
  const byId = new Map(path.nodes.map((n) => [n.id, n]));

  if (blocked.size > 0 || !path.dependenciesKnown) {
    wrap.createDiv({
      cls: 'pi-learn-graph-alert',
      text: blocked.size > 0
        ? `Cycle detected involving ${[...blocked].map((id) => byId.get(id)?.label ?? id).join(', ')}. Repair prerequisites in the path note.`
        : 'Unsupported arrow syntax in this path graph. Open the path note to inspect.',
    });
  }

  let selectedId: string | null = next.node?.id ?? path.nodes[0]?.id ?? null;
  const detail = wrap.createDiv({ cls: 'pi-learn-graph-detail' });
  const nodeBtns = new Map<string, HTMLButtonElement>();

  const renderLayer = (nodes: PathNode[], isCycle = false) => {
    const row = wrap.createDiv({ cls: `pi-learn-graph-layer${isCycle ? ' is-cycle' : ''}` });
    for (const n of nodes) {
      const isNext = next.node?.id === n.id;
      const cls = `pi-learn-graph-node is-${n.state}${isNext ? ' is-next' : ''}${isCycle ? ' is-blocked' : ''}`;
      const btn = row.createEl('button', { cls, attr: { type: 'button' } });
      btn.createSpan({ cls: 'pi-learn-graph-dot' });
      btn.createSpan({ cls: 'pi-learn-graph-label', text: n.label });
      btn.onclick = () => {
        selectedId = n.id;
        paintDetail();
      };
      nodeBtns.set(n.id, btn);
    }
  };

  for (const layer of layers) renderLayer(layer, false);
  if (blocked.size > 0) renderLayer([...blocked].map((id) => byId.get(id)!).filter(Boolean), true);

  // Place inspector panel below layers.
  wrap.appendChild(detail);

  const paintDetail = () => {
    nodeBtns.forEach((b, id) => b.toggleClass('is-selected', id === selectedId));
    detail.empty();
    const node = selectedId ? byId.get(selectedId) : null;
    if (!node) return;

    const head = detail.createDiv({ cls: 'pi-learn-graph-detail-head' });
    head.createSpan({ cls: 'pi-learn-graph-detail-title', text: node.label });
    const stateLabel = blocked.has(node.id) ? 'cycle' : next.node?.id === node.id && node.state === 'open' ? 'ready' : node.state;
    head.createSpan({ cls: `pi-learn-graph-state is-${stateLabel}`, text: stateLabel });

    if (node.prerequisites.length) {
      const reqs = node.prerequisites.map((id) => {
        const p = byId.get(id);
        return `${p?.label ?? id} ${p?.state === 'held' ? '✓' : '○'}`;
      }).join(' · ');
      detail.createDiv({ cls: 'pi-learn-graph-reqs', text: `Requires: ${reqs}` });
    }

    const note = hooks.findNote(node.label);
    const actions = detail.createDiv({ cls: 'pi-learn-graph-actions' });
    if (note) {
      actions.createEl('button', { cls: 'pi-learn-chip', text: 'Open note', attr: { type: 'button' } }).onclick = () => hooks.onOpenNote(note);
    }
    const busy = hooks.isSittingActive();
    const teach = actions.createEl('button', { cls: 'pi-learn-chip', text: 'Plan teach', attr: { type: 'button' } });
    teach.disabled = busy;
    teach.onclick = () => hooks.onPlanNode(note, node.label, 'teach');
    const practice = actions.createEl('button', { cls: 'pi-learn-chip', text: 'Plan practice', attr: { type: 'button' } });
    practice.disabled = busy;
    practice.onclick = () => hooks.onPlanNode(note, node.label, 'practice');
  };

  paintDetail();
}
