// Zéro touche PC (Steven 2027-01-01) : le bot s'installe lui-même dans le
// dossier Démarrage Windows et refuse les doublons.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
export function installerDemarrageAuto(journal = () => {}) {
  if (process.platform !== 'win32' || !process.env.APPDATA) return false;
  try {
    const cible = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'prix-de-muse.bat');
    const contenu = `@echo off\r\ncd /d "${process.cwd()}"\r\n:boucle\r\nnode src\\main.js --watch\r\ntimeout /t 10 /nobreak >nul\r\ngoto boucle\r\n`;
    if (!existsSync(cible) || readFileSync(cible, 'utf8') !== contenu) { writeFileSync(cible, contenu); journal('Démarrage automatique Windows installé'); }
    return true;
  } catch { return false; }
}
export function verrouInstanceUnique() {
  const f = 'data/instance.lock';
  try {
    if (existsSync(f)) {
      const pid = parseInt(readFileSync(f, 'utf8'), 10);
      if (pid && pid !== process.pid) { try { process.kill(pid, 0); return false; } catch {} }
    }
    writeFileSync(f, String(process.pid));
    return true;
  } catch { return true; }
}
