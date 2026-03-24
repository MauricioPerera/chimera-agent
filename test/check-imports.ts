import { resolve } from 'path';

const base = resolve(import.meta.dirname, '../..');

const ashellPath = 'file:///' + resolve(base, 'agent-shell/dist/index.js').replace(/\\/g, '/');
try {
  const m = await import(ashellPath);
  console.log('Agent-Shell: OK (' + Object.keys(m).length + ' exports)');
} catch (e: any) {
  console.log('Agent-Shell: FAIL -', e.message.slice(0, 80));
}

const repoPath = 'file:///' + resolve(base, 'repomemory-v2/dist/index.js').replace(/\\/g, '/');
try {
  const m = await import(repoPath);
  console.log('RepoMemory: OK (' + Object.keys(m).length + ' exports)');
} catch (e: any) {
  console.log('RepoMemory: FAIL -', e.message.slice(0, 80));
}
