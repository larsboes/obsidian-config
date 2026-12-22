import { App, Modal } from 'obsidian';
import type { PiClient, PiEvent } from './rpc';

export type DialogAnswer = { value?: string; confirmed?: boolean; cancelled?: true };
export type PendingDialog = { controller: AbortController; pi: PiClient; response?: Promise<void> };

/** Confirmation modal when switching sittings while one is still active. */
export function confirmResetModal(app: App, onModal: (modal: Modal | null) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const modal = new Modal(app);
    let reset = false;
    modal.titleEl.setText('Start a new sitting?');
    modal.contentEl.createEl('p', {
      text: 'This sitting has not finished. Keep it and use Finish sitting to close it, or start fresh without completing its closing procedure. Notes already written remain.',
    });
    const actions = modal.contentEl.createDiv({ cls: 'pi-learn-actions' });
    const keep = actions.createEl('button', { text: 'Keep sitting', cls: 'mod-cta' });
    keep.onclick = () => modal.close();
    actions.createEl('button', { text: 'Start fresh' }).onclick = () => {
      reset = true;
      modal.close();
    };
    modal.onClose = () => {
      onModal(null);
      resolve(reset);
    };
    onModal(modal);
    modal.open();
    keep.focus();
  });
}

/** A plain inline dialog for every non-widget extension UI request. */
export function renderGenericDialog(
  streamEl: HTMLElement,
  e: PiEvent,
  dialog: PendingDialog,
  hooks: {
    isCurrent: () => boolean;
    reply: (answer: DialogAnswer) => void;
    reveal: (el: HTMLElement) => void;
    scrollDown: () => void;
  },
) {
  const card = streamEl.createEl('details', { cls: 'pi-learn-card pi-learn-card-dialog' });
  card.open = true;
  hooks.reveal(card);
  const summary = card.createEl('summary', { cls: 'pi-learn-card-label', text: e.title?.split('\n')[0] ?? 'Question' });
  const body = card.createDiv({ cls: 'pi-learn-card-body' });
  if (e.title?.includes('\n')) body.createEl('pre', { cls: 'pi-learn-context', text: e.title });
  if (e.message) body.createDiv({ cls: 'pi-learn-context', text: e.message });

  let expiry: number | null = null;
  const clearExpiry = () => {
    if (expiry !== null) window.clearTimeout(expiry);
    expiry = null;
  };
  const disable = () => {
    card.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement>('button,input,textarea').forEach((el) => {
      el.disabled = true;
    });
  };
  const cancel = () => {
    clearExpiry();
    disable();
    summary.setText('Request cancelled · nothing approved');
    card.addClass('is-done');
    card.open = false;
  };
  dialog.controller.signal.addEventListener('abort', cancel, { once: true });

  const done = (answer: DialogAnswer, label: string) => {
    if (!hooks.isCurrent()) return;
    clearExpiry();
    dialog.controller.signal.removeEventListener('abort', cancel);
    disable();
    hooks.reply(answer);
    summary.setText(`Answered: ${label} · sent to pi`);
    card.addClass('is-done');
    card.open = false;
  };

  if (typeof e.timeout === 'number' && Number.isFinite(e.timeout) && e.timeout > 0) {
    expiry = window.setTimeout(() => {
      if (!hooks.isCurrent()) return;
      dialog.controller.abort();
      hooks.reply({ cancelled: true });
      summary.setText('Request expired · nothing approved');
    }, e.timeout);
  }

  if (e.method === 'select') {
    const list = body.createDiv({ cls: 'pi-learn-options' });
    for (const option of e.options ?? []) {
      list.createEl('button', { cls: 'pi-learn-option', text: option }).onclick = () => done({ value: option }, option);
    }
  } else if (e.method === 'confirm') {
    const actions = body.createDiv({ cls: 'pi-learn-actions' });
    actions.createEl('button', { cls: 'pi-learn-btn', text: 'No' }).onclick = () => done({ confirmed: false }, 'No');
    actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Yes' }).onclick = () => done({ confirmed: true }, 'Yes');
  } else {
    const field = body.createEl('textarea', { cls: 'pi-learn-field', attr: { placeholder: e.placeholder ?? '' } });
    field.value = e.prefill ?? '';
    const actions = body.createDiv({ cls: 'pi-learn-actions' });
    actions.createEl('button', { cls: 'pi-learn-btn', text: 'Cancel' }).onclick = () => done({ cancelled: true }, 'Cancelled');
    actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Send' }).onclick = () =>
      done({ value: field.value }, field.value.split('\n')[0] || '(empty)');
  }
  hooks.scrollDown();
}
