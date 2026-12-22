import { App, FuzzySuggestModal } from "obsidian";

export class VaultPicker<T> extends FuzzySuggestModal<T> {
  constructor(app: App, placeholder: string, private readonly choices: T[], private readonly label: (item: T) => string,
              private readonly pick: (item: T) => void) {
    super(app);
    this.setPlaceholder(placeholder);
  }
  getItems(): T[] { return this.choices; }
  getItemText(item: T): string { return this.label(item); }
  onChooseItem(item: T): void { this.pick(item); }
}
