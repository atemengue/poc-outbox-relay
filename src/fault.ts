// Injection de panne pour les expériences (E03, E06). Test uniquement.
//
// Un point de panne est « armé » de deux façons :
//   - au démarrage, par une variable d'environnement (ex. FAULT_RELAY_CRASH_AFTER_ADD=1) ;
//   - pendant le run, par le signal SIGUSR2 (docker compose kill -s SIGUSR2 <service>),
//     pour choisir le moment exact de la panne sans redémarrer le conteneur.
// Une fois armé, le prochain passage par crashIfArmed() arrête le processus net
// (code 137, comme un SIGKILL) : pas de ROLLBACK propre, pas de fin des
// requêtes en cours.

const armed = new Set<string>();

/** Déclare un point de panne : armé par `envVar=1` ou par SIGUSR2. */
export function registerFault(name: string, envVar: string): void {
  if (process.env[envVar] === '1') {
    armed.add(name);
    console.error(`[fault] ${name} armé au démarrage (${envVar}=1)`);
  }
  process.on('SIGUSR2', () => {
    armed.add(name);
    console.error(`[fault] ${name} armé (SIGUSR2)`);
  });
}

/** Arrête le processus si le point de panne est armé. */
export function crashIfArmed(name: string, detail: string): void {
  if (!armed.has(name)) return;
  console.error(`[fault] ${name} : arrêt du processus ${detail}`);
  process.exit(137);
}
