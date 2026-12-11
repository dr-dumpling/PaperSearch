<p align="center">
  <img src="assets/logo/logo.svg" width="80" alt="Icône de PaperSearch">
</p>

<h1 align="center">PaperSearch</h1>

<p align="center"><b>L'outil bibliographique tout-en-un pour l'IA, léger et entièrement automatique</b><br>
De la recherche d'articles et la vérification des revues au téléchargement des textes intégraux et à l'enregistrement dans Zotero : une phrase suffit, l'IA s'en charge en arrière-plan.</p>

<p align="center"><a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | <a href="README.zh-Hant.md">繁體中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | Français</p>

<p align="center">
  <a href="https://www.npmjs.com/package/papersearch"><img src="https://badgen.net/npm/v/papersearch?style=flat" alt="npm"></a>
  <a href="https://nodejs.org/"><img src="https://badgen.net/npm/node/papersearch?style=flat" alt="Version de Node.js requise"></a>
  <a href="#1-extension-de-bureau"><img src="https://img.shields.io/badge/school%20login-eduGAIN%20%2B%20OpenAthens-7284CE?style=flat-square" alt="Téléchargement via l'établissement : fédérations d'identité académiques d'eduGAIN et OpenAthens"></a>
  <a href="docs/guide.fr.md#agent-skill"><img src="https://img.shields.io/badge/Agent%20Skill-bundled-D97757?style=flat-square" alt="Agent Skill inclus dans le paquet"></a>
  <a href="#démarrage-rapide"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555555?style=flat-square" alt="Fonctionne sous macOS et Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2F9E44?style=flat-square" alt="Licence AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#vidéo-de-démonstration">Vidéo de démonstration</a> · <a href="#démarrage-rapide">Démarrage rapide</a> · <a href="#1-extension-de-bureau">Extension de bureau</a> · <a href="#2-clés-api">Clés API</a> · <a href="#3-zotero">Zotero</a> · <a href="docs/guide.fr.md">Guide d'utilisation</a> · <a href="docs/ARCHITECTURE.md">Architecture</a> · <a href="docs/ROADMAP.md">Feuille de route</a> · <a href="https://github.com/dr-dumpling/PaperSearch/issues/new/choose">Signaler un problème</a>
</p>

PaperSearch comprend la commande `paper-search` et un Skill inclus dans le paquet. Une fois PaperSearch installé, Claude Code, Codex, DeepSeek, GLM, Kimi Code, Qwen Code, CodeBuddy et les autres outils d'IA capables de lancer des commandes locales peuvent, à votre place :

- **Chercher des articles** : près de 30 sources sans clé, dont PubMed, OpenAlex, Crossref, arXiv, SSRN et ERIC, choisies selon la discipline (médecine, ingénierie, économie, sciences sociales, éducation, sciences humaines, etc. ; voir [les sources de chaque discipline](docs/guide.fr.md#sources-de-recherche)) ; les plus pertinents, les plus récents ou les plus cités ; fusionne les doublons par DOI et vérifie les DOI. Pour la littérature en chinois, il cherche aussi sur CNKI (conditions combinées, période de publication, thèses de doctorat ou de master seulement).
  <br><img src="assets/images/06-search-flow.en.png" width="800" alt="Recherche par discipline : votre question → l'IA choisit le groupe de la discipline → les sources du groupe sont interrogées en même temps (chaque groupe comprend OpenAlex et Crossref) → doublons fusionnés par DOI → le total et les résultats de chaque source ; pour une recherche exhaustive, on ajoute le groupe pluridisciplinaire">
  <details><summary>Afficher les sources des 11 groupes de disciplines</summary><img src="assets/images/06-search-groups.en.png" width="460" alt="Les 11 groupes de disciplines et leurs sources : médecine, informatique, ingénierie, physique, mathématiques, chimie, économie, sciences sociales, éducation, sciences humaines et pluridisciplinaire ; chaque groupe comprend OpenAlex et Crossref, * marque les sources qui demandent une clé"></details>
- **Rechercher des extraits de texte** : trouve dans le texte des articles les passages qui répondent à votre question (méthodes, paramètres, résultats), avec leur source, dans toutes les disciplines, depuis Sciverse ou Semantic Scholar : une seule des deux clés suffit (Sciverse recommandé).
- **Facteur d'impact et rang des revues** : via EasyScholar, trouve le facteur d'impact JCR et le quartile JCR.
- **Citations et références** : à partir d'un article, trouve les études qui le citent et les travaux qu'il cite.
- **Télécharger le texte intégral en PDF et les annexes** :
  - Articles en accès ouvert (OA) : téléchargés directement.
  - Articles non OA : configurez le « [téléchargement via l'établissement](#1-extension-de-bureau) » (recommandé) ou des [clés API](#2-clés-api).
  - Littérature de CNKI : PDF téléchargés via l'abonnement de votre établissement (il faut l'[extension de bureau](#1-extension-de-bureau)). Lisez la [déclaration d'utilisation](#déclaration-dutilisation) avant de l'utiliser.
- **Enregistrer dans Zotero** : enregistre les articles téléchargés, avec leurs annexes, dans le Zotero de votre ordinateur, en vérifiant d'abord la bibliothèque pour ne rien enregistrer deux fois ; retrouve aussi les documents sans PDF pour les compléter, range marqueurs et collections, exporte les références. Ni module ni compte : tout se passe sur votre ordinateur.

<p align="center"><img src="assets/images/01-overview.en.png" width="840" alt="Ce que fait PaperSearch : chercher des articles, rechercher des extraits de texte, facteur d'impact et rang des revues, citations et références, télécharger le texte intégral et les annexes, enregistrer dans Zotero"></p>

## Vidéo de démonstration





https://github.com/user-attachments/assets/57fcb287-843c-4730-b0c4-8091c3bedf7a





## Démarrage rapide

### 1. Installation

Envoyez cette phrase à votre outil d'IA (Claude Code, Codex, DeepSeek, GLM, Kimi Code, Qwen Code, CodeBuddy, etc., tous conviennent) :

```text
Installe le Skill de PaperSearch : npx skills add dr-dumpling/PaperSearch -g -y
S'il manque Node.js 22+ (et Git sous Windows), installe-le d'abord.
Une fois installé, rappelle-moi d'envoyer « /paper-search Lance la configuration » pour le configurer.
```

Une fois le Skill installé, mentionnez-le et envoyez :

```text
/paper-search Lance la configuration
```

L'IA demande une seule fois si elle peut installer ; avec votre accord, elle installe d'un coup le programme en ligne de commande et l'extension de bureau, la fenêtre Réglages s'ouvre, puis elle vous demande votre établissement.

<p align="center"><img src="assets/animations/01-install.en.webp" width="840" alt="Démonstration de l'installation : envoyez une phrase à l'IA, elle installe le Skill ; mentionnez le Skill et dites « Lance la configuration », l'IA ne demande qu'une fois, puis une seule commande installe le programme en ligne de commande et l'extension de bureau, et la fenêtre Réglages s'ouvre"></p>

### 2. Ajouter l'extension de bureau pendant la configuration

Cette unique question inclut l'[extension de bureau](#1-extension-de-bureau) : le téléchargement via l'établissement (texte intégral et annexes des articles non OA avec votre compte d'établissement), la capsule de progression et la fenêtre Réglages passent par elle ; elle pèse environ 100 Mo et demande Chrome ou Edge (Chrome est installé en même temps s'il n'y a ni l'un ni l'autre). Avec votre accord, elle est installée avec le programme en ligne de commande, la fenêtre Réglages s'ouvre, puis l'IA demande votre établissement et le configure. Sur un ordinateur sans interface graphique (un serveur, par exemple), l'extension n'est ni installée ni proposée.

<p align="center"><img src="assets/animations/02-config.en.webp" width="840" alt="Démonstration de la configuration : l'IA demande votre établissement et le configure ; dans la fenêtre Réglages, saisissez l'adresse e-mail de contact Crossref, cliquez sur « Tester » et enregistrez, puis, sur la page Zotero, activez l'écriture du facteur d'impact et des citations, et choisissez le classement et les champs"></p>

### 3. Ajouter des clés API selon vos besoins

Une fois l'installation faite, deux cas :

- **Avec l'extension de bureau** : la fenêtre Réglages qui s'ouvre liste quatre pages ; à part API key, elles fonctionnent telles quelles :
  - **API key** : l'IA conseille de remplir les 6 recommandés (les 5 de « Recommandé » et Sciverse dans « Extraits de texte ») : YesCaptcha (utilisé pour la vérification des sites), EasyScholar (facteur d'impact et rang), OpenAlex (recherche, citations et références), Sciverse (extraits de texte), l'e-mail Unpaywall (textes intégraux gratuits) et l'e-mail Crossref (vérification des DOI). Chaque clé a son bouton « Tester ».
  - **Téléchargements** : l'emplacement du dossier de téléchargement, téléchargement en parallèle ou en série.
  - **Attente et alertes** : le temps d'attente de la connexion à l'établissement, les notifications du système.
  - **Zotero** : pour enregistrer les articles dans Zotero, configurez-le ici.

  Pour les modifier ensuite, demandez à l'IA d'ouvrir les réglages, ou cliquez sur la roue dentée de la capsule.
- **Sans** (ordinateur sans interface graphique, ou extension refusée) : l'IA conseille EasyScholar, Sciverse et les deux adresses e-mail de contact (voir aussi [Clés API](#2-clés-api)) ; vous les saisissez en lançant `paper-search setup` dans un terminal, la saisie restant masquée ; ensuite, l'IA vérifie une à une qu'elles fonctionnent et demande le dossier de téléchargement par défaut.

### 4. Utilisation

Une fois la configuration faite, mentionnez le Skill de PaperSearch et dites ce que vous cherchez, par exemple :

| Ce que vous voulez faire | Ce que vous pouvez dire |
|---|---|
| Chercher des articles | `/paper-search` Trouve les essais randomisés sur les inhibiteurs de SGLT2 dans l'insuffisance cardiaque depuis 2020 et vérifie les DOI |
| Rechercher des extraits de texte | `/paper-search` Comment ces essais définissent-ils leur critère principal dans le texte original ? Cite quelques passages |
| Facteur d'impact et rang des revues | `/paper-search` Dans quelles revues sont-ils publiés ? Quels sont leur facteur d'impact et leur rang ? |
| Citations et références | `/paper-search` Quelles études ont cité l'essai DAPA-HF depuis sa publication ? |
| Télécharger le texte intégral et les annexes | `/paper-search` Télécharge le texte intégral et les annexes de ces articles dans le dossier indiqué |
| Enregistrer dans Zotero | `/paper-search` Enregistre les articles qui viennent d'être téléchargés, avec leurs annexes, dans la collection « SGLT2 insuffisance cardiaque » de Zotero |
| Compléter les PDF manquants dans Zotero | `/paper-search` Télécharge les PDF qui manquent dans la collection « SGLT2 insuffisance cardiaque » de Zotero |

**Résultats :**

<p align="center"><img src="assets/images/02-chat-results.en.webp" width="840" alt="Résultats : articles, extraits de texte, facteur d'impact et rang des revues, citations et références sont listés directement dans la conversation"></p>

<p align="center"><img src="assets/images/03-results.en.webp" width="840" alt="Résultats : la conversation liste les 6 articles téléchargés et le nombre d'annexes de chacun ; avec des annexes, chaque article a son propre dossier dans le dossier de téléchargement, les annexes dans supplements/"></p>

<p align="center"><img src="assets/images/04-results-zotero.en.webp" width="840" alt="Enregistré dans Zotero : votre IA enregistre 3 articles dans la collection « SGLT2 heart failure » ; dans Zotero, chaque article a son PDF et ses documents supplémentaires, avec le facteur d'impact, le quartile et les citations dans Library Catalog, Call Number et Loc. in Archive"></p>

- Résultats de recherche, extraits de texte, indicateurs de revues et citations sont listés directement dans la conversation.
- Chaque téléchargement crée un dossier `AAAAMMJJ-HHmmss_PaperSearchDownload` dans le dossier de téléchargement : les PDF sont placés directement dedans ; un article dont on a récupéré les annexes a son propre dossier, qui contient le PDF avec ses annexes (supplements/) ; pour chaque article, le PDF et les annexes sont récupérés ensemble, pendant son téléchargement ; pour les articles non obtenus, la raison vous est donnée.

## Configuration facultative

Comparaison des fonctions :

| | Prêt dès l'installation | Clés API | Extension de bureau |
|---|:---:|:---:|:---:|
| **Recherche** | | | |
| &emsp;Chercher des articles, citations et références | ✅ | — | — |
| &emsp;Plus de sources, limites plus hautes | — | ✅ | — |
| **Revues et texte intégral** | | | |
| &emsp;Facteur d'impact et rang | — | ✅ | — |
| &emsp;Rechercher des extraits de texte | — | ✅ | — |
| **Téléchargement** | | | |
| &emsp;Télécharger les articles OA | ✅ | — | — |
| &emsp;Télécharger les articles non OA | — | ✅ (Elsevier, Springer) | ✅ (30+ grands éditeurs) |
| &emsp;Télécharger les annexes | — | — | ✅ |
| **Zotero** | | | |
| &emsp;Enregistrer dans Zotero, lire et ranger la bibliothèque | ✅ (Zotero 10 ou plus) | — | — |

### 1. Extension de bureau

L'extension de bureau donne à PaperSearch un navigateur et des fenêtres : le téléchargement via l'établissement, les annexes, le passage automatique des vérifications, la capsule de progression et la fenêtre Réglages passent par elle. Elle demande une interface graphique et Google Chrome (Microsoft Edge s'il n'y a pas Chrome).

**Téléchargement via l'établissement** : les articles introuvables par les voies ouvertes peuvent passer par les abonnements de votre établissement : le programme se connecte aux éditeurs via la fédération d'identité académique dont fait partie votre établissement, avec votre compte d'établissement. À la configuration, il suffit de donner le nom de votre établissement pour vous connecter et télécharger les articles non OA.

1. Via les fédérations interconnectées par [eduGAIN](https://edugain.org/), comme CARSI en Chine, HKAF à Hong Kong, SGAF à Singapour, etc. ;
2. Les établissements qui n'ont pas rejoint leur fédération nationale mais disposent d'un accès [OpenAthens](https://www.openathens.net/) peuvent aussi se connecter par ce biais.

**Fédérations d'identité académiques prises en charge**

<p align="center"><img src="assets/images/05-federation-map.en.png" width="840" alt="Pays et régions où le téléchargement via l'établissement fonctionne : 76 pays et régions via leur fédération d'identité académique nationale (eduGAIN), en Asie, en Europe, dans les Amériques, en Océanie et en Afrique ; Taïwan, la Thaïlande, les Philippines, etc. via OpenAthens"></p>

<details>
<summary>Voir les fédérations par pays (par continent et région)</summary>

| Continent | Région | Pris en charge (lieu : fédération) |
|---|---|---|
| Asie | Asie de l'Est | Chine continentale, Macao : CARSI ; instituts de recherche de Chine continentale : CSTCloud ; Hong Kong : HKAF ; Japon : GakuNin ; Corée du Sud : KAFE ; Taïwan : via OpenAthens |
| Asie | Asie du Sud-Est | Singapour : SGAF ; Malaisie : SIFULAN ; Thaïlande, Philippines, etc. : via OpenAthens |
| Asie | Asie du Sud | Inde : INFED ; Sri Lanka : LIAF ; Bangladesh : TIGERfed ; Pakistan : PKIFED |
| Asie | Asie de l'Ouest | Turquie : YETKİM ; Arabie saoudite : Maeen ; Chypre : CyNet ; Israël : IUCC ; Iran : IRFED ; Azerbaïdjan : AzScienceNet ; Oman : OMREN |
| Europe | Europe de l'Ouest | Royaume-Uni : UK federation ; Irlande : Edugate ; France : RENATER ; Pays-Bas : SURFconext ; Belgique : Belnet ; Luxembourg : eduID Luxembourg |
| Europe | Europe du Nord | Danemark (avec l'Islande et le Groenland) : WAYF ; Suède : SWAMID ; Finlande : Haka ; Norvège : Feide |
| Europe | Europe centrale | Allemagne : DFN-AAI ; Suisse : Switch edu-ID ; Autriche : ACOnet ; Pologne : PIONIER.Id ; Tchéquie : eduID.cz ; Slovaquie : safeID ; Hongrie : eduId.hu |
| Europe | Europe du Sud | Espagne : SIR ; Portugal : RCTSaai ; Italie : IDEM ; Grèce : GRNET ; Malte : RiċerkaNET ; Slovénie : ArnesAAI ; Croatie : AAI@EduHr ; Serbie : iAMRES ; Monténégro : IDeduME ; Macédoine du Nord : AAIEduMk ; Albanie : RASH ; Bulgarie : BIF ; Roumanie : RoEduNetID |
| Europe | Europe de l'Est | Estonie : TAAT ; Lettonie : LAIFE ; Lituanie : LITNET FEDI ; Biélorussie : FEBAS ; Ukraine : PEANO ; Moldavie : LEAF |
| Amériques | Amérique du Nord | États-Unis : InCommon ; Canada : CAF |
| Amériques | Amérique centrale | Mexique : FENIX |
| Amériques | Amérique du Sud | Brésil : CAFe ; Chili : COFRe ; Colombie : COLFIRE ; Équateur : MINGA |
| Océanie | Australie et Nouvelle-Zélande | Australie : AAF ; Nouvelle-Zélande : Tuakiri |
| Afrique | Afrique de l'Est | Ouganda : RIF ; Kenya : RAFIKI ; Tanzanie : TERNET IF ; Malawi : MAREN ; Zambie : FIDERN |
| Afrique | Afrique de l'Ouest | Nigeria : NgRENID ; Ghana : GARNET ; Burkina Faso : eduID.bf ; Togo : eduID.tg |
| Afrique | Afrique du Nord et australe | Maroc : eduIDM ; Afrique du Sud : SAFIRE |

</details>

- Nom complet, nombre d'établissements et établissements testés de chaque fédération : voir le [tableau des fédérations](skills/paper-search/references/federation-support.md).
- Si votre établissement n'arrive pas à se connecter, ou pour faire prendre en charge le vôtre, [ouvrez un ticket](https://github.com/dr-dumpling/PaperSearch/issues/new?template=school-login.yml) avec le modèle « School sign-in problem », en indiquant le nom de l'établissement, le domaine de son site officiel, ainsi que l'éditeur et le DOI de l'article en cause.

- **Votre compte d'établissement suffit** : pas de clé à demander ; les clés API d'éditeurs ne couvrent qu'Elsevier et Springer.
- **Éditeurs adaptés en profondeur** : le processus général de téléchargement est optimisé en profondeur, et plus de 30 éditeurs ont chacun leurs règles dédiées : l'emplacement de la connexion établissement et la façon de récupérer le PDF et les annexes suivent le fonctionnement réel de chaque éditeur, pour des téléchargements plus précis et moins d'articles manqués. Principaux éditeurs optimisés :
  - Généralistes : Elsevier (dont Cell, Lancet), Springer Nature (dont Nature, BMC), Wiley, Oxford Academic, Taylor & Francis, Sage, PNAS, Science
  - Médecine : NEJM, JAMA, AHA, ASH, Wolters Kluwer, Karger, Thieme
  - Sciences et ingénierie : ACS, IEEE, ACM
  - Liste complète : [tableau des éditeurs](skills/paper-search/references/publisher-support.md)
  - Besoin d'un autre éditeur ? [Ouvrez un ticket](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) avec le DOI d'un article auquel vous avez accès ; les règles d'adaptation sont maintenues et mises à jour en continu.
- **Clic automatique sur les cases de vérification** : face à une vérification anti-robot, le programme trouve la case et clique dessus, puis reprend le téléchargement une fois que le site laisse passer ; il ne vous alerte que s'il n'y arrive pas.
- **Téléchargement discret en arrière-plan** : le navigateur travaille en arrière-plan. La capsule de progression, dans un coin de l'écran, affiche l'avancement ; quand vous devez vous connecter à votre établissement ou faire une vérification à la main, elle passe à l'ambre : un clic affiche le navigateur, et le téléchargement reprend une fois que c'est fait.

Installation :

```bash
paper-search school install                # choisissez votre établissement pendant l'installation
paper-search school status --format text   # vérifier que c'est bien installé
```

**Capsule de progression**

<p align="center"><img src="assets/animations/03-school-capsule.en.webp" width="840" alt="Capsule de progression : pendant le téléchargement, elle se réduit en petite capsule ; survolez-la pour voir l'avancement de chaque article ; réduite dans le Dock, le téléchargement continue ; un clic la fait revenir"></p>

**Vérifications passées automatiquement**

<p align="center"><img src="assets/animations/04-school-verify.en.webp" width="840" alt="Vérifications passées automatiquement : quand une page de vérification anti-robot bloque le téléchargement, elle est passée automatiquement, sans intervention de votre part"></p>

**Connexion automatique à l'établissement**

<p align="center"><img src="assets/animations/05-school-signin.en.webp" width="840" alt="Connexion automatique à l'établissement : clic automatique sur la connexion institutionnelle, saisie de l'établissement, puis passage à sa page de connexion"></p>

**Alerte quand on a besoin de vous**

<p align="center"><img src="assets/animations/06-school-attention.en.webp" width="840" alt="Alerte quand on a besoin de vous : la capsule passe à l'ambre pour la connexion à l'établissement ; cliquez pour afficher le navigateur, ou passez cet article"></p>

**Bilan final**

<p align="center"><img src="assets/animations/07-school-finish.en.webp" width="840" alt="Bilan final : passez les articles que vous ne voulez pas attendre ; à la fin, la liste des résultats, avec la raison pour les articles non téléchargés ; cliquez sur un titre pour l'ouvrir dans votre propre navigateur"></p>

**Enregistrer dans Zotero**

<p align="center"><img src="assets/animations/08-zotero.en.webp" width="840" alt="Enregistrer dans Zotero : les mêmes articles vont dans une nouvelle collection Zotero, chacun avec son PDF, et le facteur d'impact, le quartile et les citations sont écrits dans les champs du document"></p>

### 2. Clés API

Elles se répartissent en cinq groupes selon leur usage : demandez les clés dont vous avez besoin (un e-mail se saisit directement, sans inscription), puis saisissez-les de l'une des façons décrites à l'[étape 3 du démarrage rapide](#3-ajouter-des-clés-api-selon-vos-besoins).

#### Recommandé

| Fonction | Clé à saisir | Où l'obtenir |
|---|---|---|
| Vérification des sites pendant le téléchargement via l'établissement | `YESCAPTCHA_KEY` | [YesCaptcha](https://yescaptcha.com/i/E9n1T5/) ([guide](https://docs.qq.com/aio/DTUhYbkVjektKeHdV)) |
| Facteur d'impact et rang | `EASYSCHOLAR_KEY` | [EasyScholar](https://www.easyscholar.cc/) ([guide](https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN)) |
| Rechercher des articles, citations et références | `OPENALEX_API_KEY` | [OpenAlex](https://openalex.org/settings/api-key) ([guide](https://docs.qq.com/aio/DTWF3bnV6S1BVSU1m)) |
| Trouver le texte gratuit lors du téléchargement | `PAPER_SEARCH_UNPAYWALL_EMAIL` | Sans inscription ([à propos d'Unpaywall](https://unpaywall.org/products/api)) |
| Chercher des articles, vérifier que les DOI existent | `CROSSREF_MAILTO` | Sans inscription ([à propos de Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)) |


#### Extraits de texte (recommandé)

| Fonction | Clé à saisir | Où l'obtenir |
|---|---|---|
| Extraits de texte plus précis, toutes disciplines | `SCIVERSE_API_TOKEN` | [Sciverse](https://sciverse.space/tokens) ([guide](https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS)) |
| Plus d'extraits (clé longue à obtenir, facultatif) | `SEMANTIC_SCHOLAR_API_KEY` | [Semantic Scholar](https://www.semanticscholar.org/product/api) ([guide](https://docs.qq.com/aio/DTW9RdFVHc2hJUmpx)) |

#### Recherche accélérée (facultatif)

| Source | Clé à saisir | Où l'obtenir |
|---|---|---|
| PubMed | `PUBMED_API_KEY` | [NCBI](https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/) |
| CORE | `CORE_API_KEY` | [CORE](https://core.ac.uk/services/api) |

#### Accès abonnés (facultatif)

| Éditeur | Clé à saisir | Où l'obtenir |
|---|---|---|
| Elsevier | `ELSEVIER_API_KEY` ; hors campus, les articles sur abonnement demandent aussi `ELSEVIER_INSTTOKEN` | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` | [Springer Nature](https://dev.springernature.com/) |

#### Plus de sources (facultatif)

| Source | Clé à saisir | Où l'obtenir |
|---|---|---|
| Web of Science | `WOS_API_KEY` | [Clarivate](https://developer.clarivate.com/apis) |
| IEEE Xplore | `IEEE_API_KEY` | [IEEE](https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API) |
| ScienceDirect, Scopus | `ELSEVIER_API_KEY` (la même que ci-dessus) | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` (la même que ci-dessus) | [Springer Nature](https://dev.springernature.com/) |

La configuration est enregistrée dans `~/.config/paper-search-cli/config.json`, lisible par vous seul. Dossier de téléchargement, proxy, mises à jour automatiques et autres réglages : voir [Guide d'utilisation · Autres réglages](docs/guide.fr.md#autres-réglages).

### 3. Zotero

Zotero 10 a ajouté une fonction qui permet à d'autres logiciels de communiquer avec Zotero et de le piloter ; PaperSearch l'utilise pour lire et écrire directement dans votre bibliothèque Zotero.

| Ce que vous voulez faire | Ce que vous pouvez dire |
|---|---|
| Enregistrer dans Zotero | `/paper-search` Enregistre les articles de ce téléchargement, avec leurs annexes, dans la collection « SGLT2 insuffisance cardiaque » de Zotero |
| Vérifier la bibliothèque avant de télécharger | `/paper-search` Lesquels de ces 20 articles sont déjà dans Zotero ? Télécharge les autres |
| Compléter les PDF manquants | `/paper-search` Télécharge les PDF qui manquent dans la collection « SGLT2 insuffisance cardiaque » de Zotero |
| Ranger | `/paper-search` Ajoute le marqueur « à lire » à ces articles et mets-les dans la collection « Sources de la revue » |
| Exporter | `/paper-search` Exporte la collection « SGLT2 insuffisance cardiaque » en BibTeX ; donne ces trois références au format APA |
| Trouver les doublons | `/paper-search` Quels documents sont en double dans ma bibliothèque Zotero ? |

Pour le voir à l'œuvre, regardez la dernière démonstration de l'[extension de bureau](#1-extension-de-bureau), « Enregistrer dans Zotero ».

- **Rien en double** : avant d'enregistrer, chaque article est cherché dans la bibliothèque par DOI, PMID et titre. Un document déjà présent n'est pas recréé, seulement ajouté à la collection indiquée (un même document dans plusieurs collections, pas une copie) ; un document qui a son PDF n'en reçoit pas un second, et un PDF manquant est ajouté.
- **Ce qui est enregistré** : les informations du document (Crossref ou PubMed), le PDF et les annexes, dont le titre et le nom de fichier commencent par « Supplementary ». Pour ne pas enregistrer les annexes, désactivez-les sur la page Zotero de la fenêtre Réglages.
- **Montré avant d'être écrit** : l'IA liste d'abord les documents à créer ou à compléter et n'écrit qu'après votre accord ; supprimer ne fait que déplacer vers la corbeille de Zotero.
- **Doublons** : seulement listés ; fusionnez-les dans Zotero.
- **Facteur d'impact et citations (facultatif)** : activé dans la page Zotero de la fenêtre Réglages, l'enregistrement écrit aussi le facteur d'impact de la revue, son quartile JCR et le nombre de citations dans les champs choisis, par défaut là où les met le module Zotero One ; seuls les champs vides sont remplis, et l'IA les met à jour sur demande. Le facteur d'impact et le quartile demandent une clé EasyScholar.

Deux choses à faire dans Zotero, une fois chacune :

1. Dans Zotero, Paramètres → Avancé, cochez « Autoriser d'autres applications sur cet ordinateur à communiquer avec Zotero » (lecture de la bibliothèque).
2. À la première écriture, Zotero affiche une fenêtre d'autorisation : choisissez « Toujours autoriser » (écriture dans la bibliothèque).

## Plus de documentation

[Guide d'utilisation](docs/guide.fr.md) : [exemples de commandes](docs/guide.fr.md#exemples-de-commandes), [fonctionnement](docs/guide.fr.md#fonctionnement), [sources de recherche](docs/guide.fr.md#sources-de-recherche), [Agent Skill](docs/guide.fr.md#agent-skill), [toutes les commandes](docs/guide.fr.md#toutes-les-commandes), [dépannage](docs/guide.fr.md#dépannage). Vous pouvez aussi lancer `paper-search tools --pretty` dans un terminal pour voir tous les outils et leurs paramètres, et `paper-search <commande> --help` pour la syntaxe et les paramètres d'une commande.

[Journal des modifications](CHANGELOG.md) (en chinois) : chaque version y est classée en sept aspects (installation et configuration, recherche et vérification, accès libre, téléchargement via l'établissement, fenêtre de suivi, résultats du téléchargement, documentation).

## Feuille de route

Prochaine étape prévue :

1. **Capsule de progression améliorée** : des alertes au bon moment, sans dérangement anticipé quand la page de connexion de l'établissement laisse passer d'elle-même ; moins de passages furtifs du navigateur au premier plan sous Windows au démarrage ou au changement de page ; un meilleur affichage.

Le plan complet est dans la [feuille de route](docs/ROADMAP.md) (en anglais), le principe et la structure du code dans la [présentation de l'architecture](docs/ARCHITECTURE.md) (en anglais). Pour toute autre fonction souhaitée, [tickets](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) et PR sont les bienvenus ; pour un échec de téléchargement ou un éditeur à ajouter, utilisez le modèle de ticket correspondant ; pour ajouter vous-même des règles d'éditeur, voir [school/CONTRIBUTING.md](school/CONTRIBUTING.md).

## Déclaration d'utilisation

PaperSearch ne fait qu'automatiser les recherches et les téléchargements que vous effectuez sur les sites des éditeurs et dans des bases de données comme CNKI : il accède à ces sites dans le navigateur de votre ordinateur, au moyen de votre abonnement légitime ou de celui de votre établissement. Il ne contourne pas les murs payants et ne fournit aucun droit d'abonnement.

Vous vous connectez à votre établissement avec votre propre compte, et le programme limite par défaut le nombre d'articles téléchargés par heure chez chaque éditeur (CNKI a ses propres limites, plus strictes) ; ce projet n'approuve pas la collecte en masse. Veuillez respecter les conditions d'utilisation de chaque éditeur et base de données (CNKI compris) et les règles de votre établissement, et n'utiliser les documents téléchargés que pour l'étude et la recherche personnelles ; les conséquences de toute utilisation contraire incombent à l'utilisateur.

## Remerciements

- Merci à la [communauté LINUX DO](https://linux.do/) : l'approche commande + Skill et les améliorations du flux de travail viennent des échanges et du partage open source de la communauté.

## Licence

[AGPL-3.0](LICENSE), avec une licence commerciale également proposée.
