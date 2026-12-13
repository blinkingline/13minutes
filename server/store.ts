// Tiny JSON-file store: one file per room, written atomically on every change.
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { State } from '../src/engine/types';

export interface SavedRoom {
  id: string; state: State; tokens: [string | null, string | null];
  created: number; lastMove: number; cancelled: boolean;
  users?: ({ sub: string; name: string } | null)[]; // signed-in account bound to each seat
}

export class Store {
  constructor(private dir: string) { mkdirSync(dir, { recursive: true }); }
  private file(id: string) { return path.join(this.dir, `${id}.json`); }
  save(r: SavedRoom) {
    const tmp = this.file(r.id) + '.tmp';
    writeFileSync(tmp, JSON.stringify(r));
    renameSync(tmp, this.file(r.id));
  }
  remove(id: string) { try { unlinkSync(this.file(id)); } catch { /* already gone */ } }
  loadAll(): SavedRoom[] {
    const out: SavedRoom[] = [];
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try { out.push(JSON.parse(readFileSync(path.join(this.dir, f), 'utf8')) as SavedRoom); } catch { /* skip corrupt file */ }
    }
    return out;
  }
}
