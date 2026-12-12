// Undo/redo by JSON snapshots. Songs are small (a few hundred KB at most), so snapshots
// are simpler and safer than inverse operations.

export class History {
  constructor(limit = 120) {
    this.limit = limit;
    this.stack = [];
    this.index = -1;
  }

  reset(state) {
    this.stack = [JSON.stringify(state)];
    this.index = 0;
  }

  /** Record the state after an edit. Returns false if nothing changed. */
  commit(state) {
    const snap = JSON.stringify(state);
    if (snap === this.stack[this.index]) return false;
    this.stack.length = this.index + 1;
    this.stack.push(snap);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    return true;
  }

  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.stack.length - 1; }

  undo() {
    if (!this.canUndo) return null;
    return JSON.parse(this.stack[--this.index]);
  }

  redo() {
    if (!this.canRedo) return null;
    return JSON.parse(this.stack[++this.index]);
  }
}
