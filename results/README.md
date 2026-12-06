# Résultats versionnés

Seule la **campagne officielle** (2026-12-04, protocole figé `docs/POC_CANVAS.md`) est versionnée, et seulement ses fichiers de résumé. Le calibrage et les données brutes restent sur la machine de mesure.

| Ce qui est versionné | Contenu |
|---|---|
| `official_s1..s4_<date>/` | Une session : `runs.txt` (runs valides), `invalid.txt`, `campaign.json` (commit des runs et du canvas), `report.md` (rapport brut), `run_*_try*.log` (sortie de chaque run) |
| `official_analysis.md` | Verdicts des hypothèses (`node infra/official-analysis.mjs results/official_s*/runs.txt`) |
| Pour chacun des 132 runs listés dans les `runs.txt` | `context.json` (paramètres, validité), `reconcile.json` (pertes, doublons, délais), `summary.txt`, `events.jsonl` (chronologie des pannes), `k6-summary.json`, `backlog.jsonl` (retard et réceptions dans le temps), `stats.jsonl` (CPU et mémoire des conteneurs) |

**Non versionné** (environ 250 Mo) : `receptions.json`, `payments.csv`, `outbox.csv`, `pg_*.json`, `redis*.{jsonl,txt}`, `logs/`. Avec les fichiers versionnés, chaque chiffre de l'ADR se vérifie ; recalculer l'analyse et les figures demande en plus ces fichiers bruts.

Ces fichiers sont ignorés par `.gitignore` et ont été ajoutés de force :

```bash
for d in $(cat results/official_s*/runs.txt); do
  git add -f "$d"/{context.json,reconcile.json,summary.txt,events.jsonl,k6-summary.json,backlog.jsonl,stats.jsonl}
done
```
