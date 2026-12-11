# Guide d'utilisation de PaperSearch

L'installation, les clés API et la configuration du téléchargement via l'établissement sont décrites dans le [README](../README.fr.md). Les commandes ci-dessous se lancent aussi directement dans un terminal ou un script ; la sortie est en JSON par défaut.

## Exemples de commandes

```bash
# Chercher des articles (ensemble de sources qui ne demande aucune clé)
paper-search search "machine learning clinical prediction" --sources no-key --max-results 5 --pretty

# Une seule source, par exemple PubMed
paper-search search "SGLT2 inhibitor heart failure" --platform pubmed --max-results 10 --pretty

# Vérifier un DOI
paper-search run get_paper_by_doi --arg doi="10.1038/nature12373" --pretty

# Articles citants ; pour les références, remplacer get_paper_citations par get_paper_references
paper-search run get_paper_citations --arg doi="10.1038/nature12373" --pretty

# Facteur d'impact et rang des revues (clé EasyScholar requise)
paper-search journal-metrics "Nature" "BMJ" --pretty

# Trouver comment les Methods sont rédigées dans le texte des articles (clé Sciverse ou Semantic Scholar ; Sciverse recommandé)
paper-search run search_snippets --arg query="propensity score matching" --arg limit=3 --pretty

# Télécharger un article
paper-search download "<DOI>" --platform crossref

# Télécharger en lot les PDF et les annexes (content : pdf, supplements ou les deux ; sans content, PDF seuls)
paper-search run download_batch --json-args '{"items":[{"doi":"<DOI-1>"},{"doi":"<DOI-2>"}],"content":"pdf,supplements"}'

# Articles non téléchargés et raisons
paper-search failures --format text

# Zotero : lecture et écriture possibles maintenant ? (open lance Zotero s'il n'est pas ouvert)
paper-search zotero --format text
paper-search zotero open

# Documents sans PDF d'une collection Zotero, avec leurs DOI
paper-search run zotero_items --json-args '{"collection":"SGLT2 insuffisance cardiaque","missingPdf":true}'

# Enregistrer un dossier de téléchargement dans Zotero : dryRun liste seulement ce qui serait fait ; sans lui, c'est écrit
paper-search run zotero_save --json-args '{"folder":"<dossier de téléchargement>","collection":"SGLT2 insuffisance cardiaque","dryRun":true}'
```

## Fonctionnement

```text
Demande bibliographique de l'utilisateur
│
├─ Trouver des articles, vérifier DOI/PMID → paper-search search (Crossref, PubMed, OpenAlex, etc.)
│    └─ Références confirmées, texte intégral voulu → voir « Télécharger » ci-dessous
├─ Articles citants, références → paper-search run get_paper_citations / get_paper_references
├─ Facteur d'impact, rang → paper-search journal-metrics (clé EasyScholar requise)
├─ Rédaction des Methods, paramètres → paper-search run search_snippets (clé Sciverse ou Semantic Scholar)
├─ Enregistrer dans Zotero, trouver les documents sans PDF → paper-search zotero / run zotero_* (le Zotero de l'ordinateur)
│
└─ Télécharger le texte, les annexes → paper-search download / run download_with_fallback / run download_batch
     Une même commande de téléchargement essaie dans l'ordre :
     ├─ ① Accès libre (inclus par défaut) : téléchargement propre à la source, PMC, Unpaywall, page de notice vers laquelle pointe le DOI, API des éditeurs
     ├─ ② Sci-Hub en secours (activé par défaut, désactivable ; seulement pour les articles publiés en 2021 ou avant)
     ├─ ③ Téléchargement via l'établissement (extension de bureau) : le navigateur se connecte à votre établissement via sa fédération d'identité académique ou OpenAthens, et récupère le PDF et les annexes sur le site de l'éditeur
     ├─ ④ Prépublication arXiv : seulement si aucune version publiée n'a été obtenue avant, et signalée comme prépublication
     ├─ À chaque étape, le DOI et le titre de la première page du fichier sont vérifiés ; s'ils correspondent, il est enregistré et les étapes suivantes ne sont pas essayées
     └─ Rien obtenu → paper-search failures donne la raison
```

### Deux modes de téléchargement

|  | Accès libre (par défaut) | Téléchargement via l'établissement (extension de bureau) |
|---|---|---|
| Utilisable directement ? | Dès l'installation | Installation séparée : `paper-search school install` |
| Ce que vous obtenez | Le texte intégral en accès ouvert | Le texte intégral auquel votre établissement est abonné ; aussi les annexes, pour les éditeurs qui ont des règles |
| Comment | Téléchargement direct par le programme, en quelques secondes en général, sans connexion : téléchargement propre à la source, lien PDF des métadonnées, PubMed Central, Unpaywall, page de notice vers laquelle pointe le DOI (archives comme Zenodo ou archives institutionnelles des universités), API des éditeurs (vos propres clés Elsevier/Springer) ; en dernier, Sci-Hub en secours, activé par défaut, pour les articles publiés en 2021 ou avant | Ouvre Chrome, se connecte à votre établissement via sa fédération d'identité académique ou OpenAthens, et récupère le PDF sur le site de l'éditeur |
| Ce que vous faites | Rien | Vous connecter à votre établissement dans le navigateur ; les vérifications sont passées automatiquement, et une alerte vous guide si une intervention manuelle est nécessaire |

Les deux modes utilisent la même commande de téléchargement : l'accès libre est essayé d'abord ; s'il échoue, le droit d'accès de l'établissement prend le relais, à condition que l'extension de bureau soit installée.

- Pour quelques dizaines à quelques centaines d'articles, un seul `download_batch` suffit : chaque article essaie d'abord les voies ouvertes, et celui dont le texte n'est pas obtenu passe aussitôt au téléchargement via l'établissement, les deux avançant en même temps ; la connexion à l'établissement est demandée quelques secondes après le début. À la fin, `paper-search failures` classe les articles non téléchargés en cinq catégories : pas d'accès (avec les éléments de preuve, comme le texte exact de la page), action requise (connexion, vérification, attente), cause externe (problème du site, de l'établissement ou du réseau), non pris en charge (règles à ajouter dans PaperSearch, avec l'emplacement des captures d'écran) et motif inconnu.
- Le téléchargement via l'établissement traite un article à la fois par défaut. Sur la page « Téléchargements » de la fenêtre Réglages, passez « Téléchargement » sur « Parallèle », puis indiquez le nombre d'éditeurs dans « Éditeurs différents » et le nombre d'articles dans « Même éditeur » : chaque article a alors sa propre fenêtre dans le même navigateur dédié au téléchargement, avec une seule connexion à l'établissement.
- Si un lot s'est arrêté ou a été interrompu, demandez à votre IA de « reprendre le téléchargement » : d'après les journaux d'exécution du lot précédent, seuls les textes et annexes manquants sont récupérés, dans le dossier de ce lot.
- Pour les articles arXiv, la version publiée est cherchée d'abord ; la prépublication n'est téléchargée que si rien n'a été obtenu. Le résultat indique `version: "preprint"` et, s'il est connu, le DOI de la version publiée.
- Pour ne pas utiliser Sci-Hub, mettez `"useSciHub": false` dans `download_with_fallback` / `download_batch`. Les articles publiés en 2022 ou après n'y sont de toute façon jamais cherchés (Sci-Hub n'a plus ajouté d'articles depuis).
- Pour chaque PDF, le DOI et le titre de la première page sont vérifiés ; un fichier qui ne correspond pas ne compte pas comme réussi et est mis de côté, à vérifier.

### Résultats du téléchargement

Chaque téléchargement crée un dossier `<AAAAMMJJ-HHmmss>_PaperSearchDownload` dans le dossier de téléchargement, qui contient tous les articles de ce téléchargement : les PDF sont placés directement dans ce dossier ; un article dont on a récupéré les annexes a son propre dossier, avec le texte et son `supplements/` (noms de fichiers d'origine conservés) ; les articles sans annexes restent des PDF à plat. Le texte est nommé « abréviation de la revue_année-mois_titre » (année et mois de première publication) ; les PDF de même nom reçoivent automatiquement un court numéro et ne s'écrasent pas ; si deux articles ont le même nom, `_2` est ajouté au nom du dossier du second. Pour les articles qui ont posé problème ou sont à vérifier, les journaux de diagnostic et les captures d'écran ne vont pas dans le dossier de téléchargement mais dans les journaux d'exécution de PaperSearch (`~/.local/share/paper-search-cli/runs/`, supprimés au bout de 30 jours), pour chercher la cause d'un problème ; ils peuvent contenir des informations de connexion, ne les transmettez à personne. Une revue ou une année manquante est notée « 未知期刊 » ou « 未知年份 » (revue inconnue, année inconnue). Le JSON renvoyé par le téléchargement d'un seul article indique l'emplacement réel de chaque fichier.

Un lot peut être nommé avec `folderName` : son dossier prend alors ce nom, sans horodatage. Le dossier d'un lot contient aussi `_run/` : la demande de téléchargement du lot (`batch-args.json`), son journal de progression (`batch.log`), les journaux de chaque exécution (reprises comprises) et `article_index.csv`, une ligne par article (PDF, source, annexes, motif d'échec, dossier ; mis à jour tous les 25 articles pendant le téléchargement, il s'ouvre directement dans Excel).

## Sources de recherche

Pour chercher par discipline (`--sources <discipline>` ; un outil d'IA la choisit d'après votre question), chaque discipline interroge ces sources :

| Discipline | `--sources` | Sources interrogées |
|---|---|---|
| Médecine, sciences de la vie | `medicine` | PubMed, Europe PMC, PubMed Central, OpenAlex, Crossref |
| Informatique, IA | `cs` | OpenAlex, arXiv, OpenReview, ACM, Crossref, Semantic Scholar* |
| Ingénierie | `engineering` | OpenAlex, Crossref, OSTI, arXiv, engrXiv, TechRxiv, DOAJ, IEEE Xplore* |
| Physique | `physics` | arXiv, OpenAlex, Crossref, OSTI |
| Mathématiques | `math` | arXiv, OpenAlex, Crossref |
| Chimie, matériaux | `chemistry` | OpenAlex, Crossref, ChemRxiv, OSTI, DOAJ |
| Économie, finance, gestion | `economics` | EconBiz, SSRN, NBER, OpenAlex, arXiv, Crossref |
| Sciences sociales, psychologie, droit | `social` | OpenAlex, Crossref, prépublications OSF, SSRN, DOAJ |
| Éducation | `education` | ERIC, EdArXiv, OpenAlex, Crossref, DOAJ |
| Sciences humaines (histoire, philosophie, arts, littérature) | `humanities` | OpenAlex, Crossref, HAL, DOAJ, CORE |
| Plusieurs disciplines ou incertain | `general` | Crossref, OpenAlex, CORE, OpenAIRE, DOAJ, Semantic Scholar* |

* demande sa clé ; sans elle, la source n'est pas interrogée.

| Catégorie | Sources | Clé API requise |
|---|---|---|
| Métadonnées académiques générales | Crossref, OpenAlex, CORE, OpenAIRE, DOAJ, Semantic Scholar, Google Scholar | Aucune (OpenAlex permet environ 100 recherches par jour sans clé, dix fois plus avec une clé gratuite ; Semantic Scholar refuse la plupart des recherches sans clé, et sa recherche d'extraits de texte en exige une) |
| Biomédecine | PubMed, PubMed Central, Europe PMC | Aucune (une clé PubMed relève les limites) |
| Ingénierie, physique, chimie | OSTI, arXiv, engrXiv, TechRxiv, ChemRxiv ; IEEE Xplore | Aucune ; IEEE demande sa clé |
| Informatique | arXiv, OpenReview, ACM, DBLP, USENIX, IACR ePrint | Aucune |
| Économie, finance, gestion | EconBiz, SSRN, NBER | Aucune |
| Sciences sociales, psychologie, droit, éducation | ERIC, prépublications OSF (SocArXiv, PsyArXiv, EdArXiv, LawArXiv) | Aucune |
| Sciences humaines et archives ouvertes | HAL, DOAJ, CORE | Aucune |
| Autres prépublications | bioRxiv, medRxiv, Preprints.org, Research Square | Aucune |
| Éditeurs et bases de citations | ScienceDirect, Scopus, Springer Nature, IEEE Xplore, Web of Science | Chacune demande sa clé (ScienceDirect et Scopus partagent la clé Elsevier) |
| Recherche par DOI seulement | Unpaywall | Une adresse e-mail |
| Indicateurs de revues | EasyScholar | Requise |

- Par discipline : `--sources engineering` interroge les sources de l'ingénierie ; les autres disciplines sont `general`, `medicine`, `cs`, `physics`, `math`, `chemistry`, `economics`, `social`, `education`, `humanities`. Quand un outil d'IA cherche pour vous, il choisit la discipline d'après votre question.
- SSRN, NBER, engrXiv, TechRxiv, ChemRxiv, Preprints.org, Research Square et ACM sont interrogés via Crossref, éditeur par éditeur : titres, auteurs et résumés, classés par pertinence.
- Les sources sans clé couvrent déjà les articles des grands éditeurs ; une clé ajoute la recherche propre de l'éditeur.
- Une seule source avec `--platform`, plusieurs avec `--sources a,b,c` ; `--sources no-key` est l'ensemble qui ne demande aucune clé (Crossref, PubMed, Europe PMC, arXiv, OpenReview).
- Chaque recherche donne d'abord le total après fusion des doublons, puis, source par source, le nombre de correspondances et les articles retenus (les plus pertinents par défaut ; OSTI ne donne que les plus récents) ; les sources qui n'ont pas pu être interrogées sont listées avec la raison (limite de débit, délai dépassé, etc.) ; s'il y a d'autres résultats, elle indique combien chaque source a donné d'abord. Les sources sans clé ne sont pas mentionnées.
- Pour les plus récents ou les plus cités, ajoutez `--sort-by date` ou `--sort-by citations` (avec un outil d'IA, demandez simplement les articles les plus récents) ; une source qui ne trie pas ainsi donne les plus pertinents, et le compte rendu le précise.
- Google Scholar et DBLP affichent souvent des pages de vérification (USENIX passe par DBLP) ; ils ne font donc pas partie de `--sources all`. Utilisez `--platform googlescholar` ou `--platform dblp` si nécessaire.
- Un même article renvoyé par plusieurs sources est fusionné par DOI ; quand une prépublication arXiv est explicitement liée au DOI de sa version publiée, la notice publiée est conservée.
- Sci-Hub n'est pas une source de recherche ; il ne sert que de solution de repli par DOI lors du téléchargement.

## Agent Skill

Le Skill est publié avec le paquet npm (`skills/paper-search/`), entièrement en anglais ; il commence par un schéma de la logique générale et lit au besoin ces fichiers de référence : routage des fonctions et voies du téléchargement en accès libre, conventions des commandes, sources de recherche et groupes de disciplines, configuration (« Lance la configuration »), commandes de gestion, installation et usage du téléchargement via l'établissement, [tableau des éditeurs](../skills/paper-search/references/publisher-support.md), [tableau des fédérations](../skills/paper-search/references/federation-support.md), Zotero, dépannage. Il indique seulement à l'IA comment appeler `paper-search` ; il ne conserve ni clé, ni cookie, ni compte.

Pour installer le Skill seul (Node.js 22 ou plus récent requis), lancez cette commande et choisissez vos outils d'IA :

```bash
npx skills add dr-dumpling/PaperSearch -g
```

À la première utilisation, si l'IA voit que la commande `paper-search` n'est pas encore installée, elle vous le demande d'abord et ne l'installe qu'avec votre accord.

Pour installer vous-même la commande et le Skill dans un terminal, sans passer par l'IA, une ligne suffit (exemple avec Claude Code) :

```bash
npm install -g papersearch && paper-search skills update --targets claude
```

```bash
paper-search skills status --pretty
paper-search skills update
```

Sans `--targets`, seuls les emplacements où le Skill est déjà installé sont vérifiés et mis à jour ; aucune copie n'est ajoutée ailleurs. `--targets` accepte `codex`, `claude`, `cursor`, `gemini`, `antigravity`, `agents` (dossier partagé `~/.agents/skills/`). Pour les autres outils d'IA qui lisent des dossiers de Skills, copiez le Skill du paquet dans leur dossier de Skills : `npm root -g` affiche le dossier npm global, et le Skill du paquet se trouve dans son sous-dossier `papersearch/skills/paper-search/` ; copiez le dossier entier avec `references/`, et recopiez-le depuis la nouvelle version à chaque mise à jour. Après l'installation, ouvrez une nouvelle session d'IA pour l'utiliser.

- `--targets all` synchronise vers tous les emplacements intégrés. La mise à jour écrase les fichiers gérés par le paquet, déplace dans le dossier de sauvegarde `skill-backups` les fichiers installés par une ancienne version et que la nouvelle n'utilise plus, et garde les fichiers que vous avez ajoutés vous-même au dossier du Skill.
- Au premier lancement après une mise à niveau de PaperSearch, le Skill installé se met à jour automatiquement ; les anciens fichiers remplacés sont sauvegardés dans `~/.local/share/paper-search-cli/skill-backups/`. Pour désactiver cette mise à jour automatique : `paper-search config set PAPER_SEARCH_SKILL_AUTO_UPDATE false`. Si le Skill installé est plus récent que le programme en ligne de commande (par exemple un nouveau Skill installé d'abord depuis GitHub), il n'est pas remplacé par l'ancien ; la ligne de commande rappelle une fois par jour de lancer `npm install -g papersearch@latest`.
- Si l'extension de bureau est installée, la première fois qu'elle sert après une mise à niveau, elle se met d'abord à jour automatiquement (une ligne l'indique dans le terminal), puis le téléchargement continue. Pour désactiver : `paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false`, puis lancez vous-même `paper-search school update`.
- `paper-search doctor` affiche l'emplacement et l'état de version du Skill dans les cibles d'installation intégrées.

## Toutes les commandes

| Commande | Usage |
|---|---|
| `paper-search search` | Rechercher les métadonnées d'articles |
| `paper-search journal-metrics` | Indicateurs de revues (EasyScholar) |
| `paper-search download` | Télécharger le PDF d'un article vérifié |
| `paper-search cnki` | Rechercher (`cnki search`) et télécharger (`cnki download`) la littérature chinoise sur CNKI (requiert l'extension de bureau) |
| `paper-search run <outil>` | Appeler précisément un outil, paramètres avec `--arg` ou `--json-args` |
| `paper-search failures` | Récapituler les raisons des échecs de téléchargement |
| `paper-search runs` | Les derniers téléchargements lancés ; `paper-search runs show latest --format text` détaille pour chaque article les étapes, leur résultat et leur durée, et pour un lot en cours, combien d'articles sont terminés |
| `paper-search update check` | Vérifier s'il existe une nouvelle version |
| `paper-search update install` | Mettre à jour vers la nouvelle version (ou cliquer sur « Mettre à jour vers … » dans la page « À propos » de la fenêtre Réglages, qui met à jour tous les composants en une fois) |
| `paper-search update notes` | Ce que chaque version a changé, en une phrase (`--since 0.8.2` pour les versions suivantes ; `0.8.3 --full` pour les notes complètes de cette version) ; les mêmes que « Nouveautés » dans la page « À propos » de la fenêtre Réglages après une vérification |
| `paper-search school` | Installer, vérifier, mettre à jour ou désinstaller l'extension de bureau (téléchargement via l'établissement, annexes, capsule de progression et fenêtre Réglages) |
| `paper-search zotero` | Indique si le Zotero de l'ordinateur peut être lu et écrit ; `open` lance Zotero, `allow` demande l'autorisation d'écrire. La bibliothèque se lit et s'écrit avec `paper-search run` et `zotero_items`, `zotero_item`, `zotero_duplicates`, `zotero_export`, `zotero_save`, `zotero_edit` |
| `paper-search setup` / `config` | Configurer les clés, le Skill et l'extension |
| `paper-search settings` | Ouvrir la fenêtre Réglages : dossier de téléchargement, attente et alertes, clés API, Zotero (requiert l'extension de bureau) |
| `paper-search uninstall` | Désinstaller : liste d'abord ce qui sera supprimé (extension de bureau et connexion à l'établissement, journaux d'exécution, configuration et clés API, Skill dans chaque outil d'IA), puis supprime tout en une fois après confirmation ; les articles téléchargés ne sont pas touchés ; `--dry-run` liste sans supprimer |
| `paper-search doctor` | Bilan de santé : configuration, fonctions disponibles, état du Skill et de l'extension, mode de connexion (direct ou via un proxy) |
| `paper-search status` | Indique si chaque source de recherche fonctionne ; `--validate` teste réellement les clés saisies |
| `paper-search diagnostics` | Clés et réglages nécessaires à chaque fonction, et ceux déjà renseignés |
| `paper-search skills` | État, différences et mise à jour du Skill |
| `paper-search smoke` | Autotest hors ligne ou réel |
| `paper-search tools` | Lister tous les noms d'outils et leurs paramètres |

Les commandes renvoient du JSON par défaut ; `--pretty` le met en forme, `--format text` produit un rapport lisible. Liste complète : `paper-search tools --pretty` ou les [conventions des commandes](../skills/paper-search/references/cli-contract.md). Syntaxe et paramètres d'une commande : `paper-search <commande> --help` (ou `paper-search help <commande>`).

## Autres réglages

Modifiez-les avec `paper-search config set <réglage> <valeur>`, ou lancez `paper-search setup <réglage>`.

| Réglage | Rôle | Par défaut |
|---|---|---|
| `DEFAULT_DOWNLOAD_PATH` | Dossier où sont enregistrés par défaut les articles téléchargés | `PaperSearch` dans le dossier Téléchargements (`~/Downloads/PaperSearch` sous macOS, `C:\Users\<nom>\Downloads\PaperSearch` sous Windows) ; modifiable aussi sur la page « Téléchargements » de la fenêtre des réglages |
| `PAPER_SEARCH_UNPAYWALL_EMAIL`, `CROSSREF_MAILTO` | E-mail de contact pour Unpaywall (recherche par DOI de PDF en accès ouvert) et pour l'accès prioritaire de Crossref | Généré automatiquement si laissé vide dans `paper-search setup` ; peut aussi se saisir dans la fenêtre Réglages |
| `HTTP_PROXY`, `HTTPS_PROXY` | Proxy des requêtes de recherche et de téléchargement en accès libre ; les sites listés dans la variable d'environnement `NO_PROXY` sont joints directement. Le navigateur du téléchargement via l'établissement utilise le proxy du système | Non défini |
| `GOOGLE_SCHOLAR_PROXY_URL` | Proxy de sortie pour Google Scholar ; si les accès directs sont bloqués à répétition, utilisez un proxy autorisé | Non défini |
| `PAPER_SEARCH_SKILL_AUTO_UPDATE` | `false` : après une mise à niveau, le Skill installé n'est plus mis à jour automatiquement | Activé |
| `PAPER_SEARCH_SCHOOL_AUTO_UPDATE` | `false` : après une mise à niveau, l'extension de bureau n'est plus mise à jour automatiquement ; lancez vous-même `paper-search school update` | Activé |
| `PAPER_SEARCH_UPDATE_NOTIFY` | `false` : plus d'avis de nouvelle version | Activé |
| `PAPER_SEARCH_MIRROR` | D'où viennent les installations et mises à jour : `auto` teste les sources officielles et les miroirs de Chine continentale et prend la plus rapide ; `official` n'utilise que les sources officielles ; `china` met les miroirs en premier. Les sources que vous avez réglées pour npm, uv ou pip sont gardées | `auto` |
| `PAPER_SEARCH_SCHOOL_DECLINED` | `true` : l'IA ne propose plus d'elle-même d'installer l'extension de bureau (elle le règle elle-même si vous avez dit non) ; pour l'installer, demandez-le simplement | Non défini |
| `PAPER_SEARCH_SCHOOL_ENABLED` | Interrupteur du téléchargement via l'établissement | Réglé automatiquement par `paper-search school install` |
| `PAPER_SEARCH_ZOTERO_SUPPLEMENTS` | À `false`, les articles sont enregistrés dans Zotero sans leurs annexes | Activé ; aussi sur la page Zotero de la fenêtre Réglages |
| `PAPER_SEARCH_ZOTERO_METRICS` | À `true`, le facteur d'impact, le quartile ou la zone et les citations sont écrits dans les articles enregistrés dans Zotero (champs vides seulement) ; classement : `PAPER_SEARCH_ZOTERO_ZONE` (`jcr`, `cas_upgraded`, `cas_base`, `xr` ; par défaut `jcr`) ; champs : `PAPER_SEARCH_ZOTERO_IMPACT_FIELD`, `PAPER_SEARCH_ZOTERO_ZONE_FIELD`, `PAPER_SEARCH_ZOTERO_CITATIONS_FIELD` (`libraryCatalog`, `callNumber`, `archive`, `archiveLocation`, `rights`, `extra` ; par défaut `libraryCatalog`, `callNumber` et `archiveLocation` respectivement) | Désactivé ; aussi sur la page Zotero de la fenêtre Réglages |

## Dépannage

| Problème | Que faire |
|---|---|
| Commande `paper-search` introuvable | Réinstallez avec `npm install -g papersearch` |
| `EEXIST` à l'installation, ou passage depuis l'ancien paquet `paper-search-cli` | D'abord `npm uninstall -g paper-search-cli`, puis installez `papersearch` ; configuration, Skill, connexion à l'établissement et historique des téléchargements sont conservés |
| Une fonction ne marche pas | `paper-search doctor --format text` pour voir ce qui manque, puis `paper-search setup` pour le configurer |
| Zotero illisible ou rien ne s'enregistre | `paper-search zotero --format text` indique l'étape manquante : ouvrir Zotero, cocher l'option dans Paramètres → Avancé de Zotero, passer à Zotero 10, ou choisir « Toujours autoriser » dans la fenêtre de Zotero |
| Les articles sur abonnement ne se téléchargent pas | `paper-search school status --format text` pour vérifier que l'extension de bureau est installée ; `paper-search failures --format text` pour la raison de chaque article |
| Une source limite le débit | Réduisez `--max-results`, configurez sa clé, ou changez de source |
| Google Scholar affiche une page de vérification | Attendez un moment avant de réessayer, ou utilisez `--sources no-key` |
| L'IA lit un ancien Skill | `paper-search skills status --pretty`, puis `paper-search skills update` ; ouvrez une nouvelle session d'IA |
| Se connecter d'abord à l'établissement, ou tester la connexion | `paper-search school login --doi <DOI d'un article auquel votre établissement est abonné>` : le navigateur dédié s'ouvre, connectez-vous sur la page de connexion de l'établissement |
| Mettre à jour ou désinstaller l'extension de bureau | `paper-search school update` ; `paper-search school uninstall` |
| Désinstaller PaperSearch | `paper-search uninstall`, puis après confirmation `npm uninstall -g papersearch` |
| PowerShell sous Windows bloque `npm` | Utilisez `npm.cmd`, ou lancez la commande dans l'invite de commandes |
| Installation ou mise à jour lente ou bloquée | Lancez `paper-search config set PAPER_SEARCH_MIRROR china`, puis réinstallez ; quand l'IA installe le programme en ligne de commande, elle compare d'abord le registre npm et le miroir npmmirror et prend le plus rapide |
| Signaler un échec de téléchargement | Utilisez le modèle de ticket « Download failure », en indiquant la version, le système, le site et le DOI ; `paper-search failures --export ./failure-report.zip` exporte les échecs enregistrés ; avant de joindre l'archive, vérifiez que le `summary.md` et les captures d'écran qu'elle contient ne comportent pas d'informations personnelles |
| Comment mettre à niveau | `npm install -g papersearch@latest` ; au premier lancement après la mise à niveau, le Skill installé se met à jour automatiquement |
