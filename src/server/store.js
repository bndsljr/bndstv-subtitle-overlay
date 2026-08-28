// Simple JSON-file backed data store for the project.
// Persists timelines to <root>/data/project.json.
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defaultProject } from '../shared/defaults.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export class Store {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.dataDir = path.join(rootDir, 'data');
    this.file = path.join(this.dataDir, 'project.json');
    this.project = null;
    this.saveTimer = null;
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      this.project = JSON.parse(raw);
      if (!this.project || !Array.isArray(this.project.timelines)) {
        throw new Error('bad shape');
      }
    } catch (err) {
      this.project = defaultProject();
      await this.save();
    }
    return this.project;
  }

  // Debounced save.
  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save().catch((e) => console.error('[store] save failed', e));
    }, 200);
  }

  async save() {
    await fs.mkdir(this.dataDir, { recursive: true });
    const tmp = this.file + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(this.project, null, 2));
    await fs.rename(tmp, this.file);
  }

  // ---- query helpers ----
  getTimeline(id) {
    return this.project.timelines.find((t) => t.id === id) || null;
  }

  listTimelines() {
    return this.project.timelines;
  }

  // ---- mutations (mutate in place, then scheduleSave) ----
  createTimeline(data) {
    const { defaultTimeline } = data;
    this.project.timelines.push(defaultTimeline);
    this.scheduleSave();
    return defaultTimeline;
  }

  updateTimeline(id, patch) {
    const tl = this.getTimeline(id);
    if (!tl) return null;
    Object.assign(tl, patch);
    this.scheduleSave();
    return tl;
  }

  deleteTimeline(id) {
    const idx = this.project.timelines.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    this.project.timelines.splice(idx, 1);
    this.scheduleSave();
    return true;
  }

  // Overwrite the whole project document (used by full-state sync).
  setProject(project) {
    this.project = project;
    this.scheduleSave();
    return this.project;
  }
}
