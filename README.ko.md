<p align="center">
  <img src="assets/logo/logo.svg" width="80" alt="PaperSearch 아이콘">
</p>

<h1 align="center">PaperSearch</h1>

<p align="center"><b>가볍고 완전 자동인 AI 문헌 올인원 도구</b><br>
문헌 검색과 저널 확인부터 전문 다운로드, Zotero 저장까지. AI에게 한 문장이면 백그라운드에서 자동으로 끝납니다.</p>

<p align="center"><a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | <a href="README.zh-Hant.md">繁體中文</a> | <a href="README.ja.md">日本語</a> | 한국어 | <a href="README.fr.md">Français</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/papersearch"><img src="https://badgen.net/npm/v/papersearch?style=flat" alt="npm"></a>
  <a href="https://nodejs.org/"><img src="https://badgen.net/npm/node/papersearch?style=flat" alt="필요한 Node.js 버전"></a>
  <a href="#1-데스크톱-확장"><img src="https://img.shields.io/badge/school%20login-eduGAIN%20%2B%20OpenAthens-7284CE?style=flat-square" alt="학교 구독 다운로드: eduGAIN의 학술 인증 연합과 OpenAthens"></a>
  <a href="docs/guide.ko.md#agent-skill"><img src="https://img.shields.io/badge/Agent%20Skill-bundled-D97757?style=flat-square" alt="함께 제공되는 Agent Skill"></a>
  <a href="#빠른-시작"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555555?style=flat-square" alt="macOS와 Windows 지원"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2F9E44?style=flat-square" alt="AGPL-3.0 라이선스"></a>
</p>

<p align="center">
  <a href="#데모-영상">데모 영상</a> · <a href="#빠른-시작">빠른 시작</a> · <a href="#1-데스크톱-확장">데스크톱 확장</a> · <a href="#2-api-key">API key</a> · <a href="#3-zotero">Zotero</a> · <a href="docs/guide.ko.md">사용 안내</a> · <a href="docs/ARCHITECTURE.md">아키텍처 설명</a> · <a href="docs/ROADMAP.md">로드맵</a> · <a href="https://github.com/dr-dumpling/PaperSearch/issues/new/choose">문제 보고</a>
</p>

PaperSearch는 `paper-search` 명령과 Skill 하나를 함께 제공합니다. 설치하면 Claude Code, Codex, DeepSeek, GLM, Kimi Code, Qwen Code, CodeBuddy 등 로컬 명령을 실행할 수 있는 AI 도구가 다음 일을 대신합니다:

- **논문 검색**: PubMed, OpenAlex, Crossref, arXiv, SSRN, ERIC 등 키 없이 쓰는 데이터 소스 30개 가까이를 검색합니다. 분야(의학, 공학, 경제, 사회과학, 교육, 인문 등, [분야별 검색 소스](docs/guide.ko.md#검색-소스) 참고)에 맞춰 소스를 고르고, 관련도 순·최신 순·피인용 많은 순으로 가져올 수 있습니다. 중복은 DOI로 합치며 DOI를 확인합니다. 중국어 문헌을 찾을 때는 CNKI도 검색합니다(여러 조건 조합, 출판 연도 지정, 박사 또는 석사 학위논문만 검색).
  <br><img src="assets/images/06-search-flow.en.png" width="800" alt="분야별 검색: 질문 → AI가 분야 그룹 선택 → 그 그룹의 소스를 동시에 검색(모든 그룹에 OpenAlex와 Crossref 포함) → DOI로 중복 합치기 → 총 건수와 소스별 검색 수. 빠짐없이 찾을 때는 분야 통합 그룹을 더합니다">
  <details><summary>11개 분야 그룹의 소스 펼쳐 보기</summary><img src="assets/images/06-search-groups.en.png" width="460" alt="11개 분야 그룹과 그 소스: 의학, 컴퓨터 과학, 공학, 물리학, 수학, 화학, 경제학, 사회과학, 교육, 인문학, 분야 통합. 모든 그룹에 OpenAlex와 Crossref가 있고, *는 키가 필요한 소스"></details>
- **본문 구절 검색**: 질문에 답하는 논문 본문의 원문 단락(방법, 매개변수, 결과)을 출처와 함께 찾습니다. Sciverse 또는 Semantic Scholar에서 전 분야를 검색하며, 둘 중 한 키만 있으면 됩니다(Sciverse 추천).
- **저널 IF와 분위 조회**: EasyScholar로 JCR 임팩트 팩터와 JCR 분위를 조회합니다.
- **인용 문헌과 참고문헌 조회**: 논문 한 편에서 출발해 그 논문을 인용한 연구와 그 논문이 인용한 문헌을 찾습니다.
- **전문 PDF와 보충 자료 다운로드**:
  - OA 논문: 바로 다운로드합니다.
  - 비 OA 논문: ‘[학교 구독 다운로드](#1-데스크톱-확장)’(추천)나 [API key](#2-api-key)를 설정해 받습니다.
  - CNKI 문헌: 학교 구독으로 PDF를 다운로드합니다([데스크톱 확장](#1-데스크톱-확장) 필요). 사용하기 전에 [이용 고지](#이용-고지)를 읽어 주세요.
- **Zotero에 저장**: 다운로드한 논문을 보충 자료와 함께 내 컴퓨터의 Zotero에 저장합니다. 저장하기 전에 라이브러리를 먼저 확인하므로 중복 저장하지 않습니다. PDF가 없는 항목을 찾아 채우고, 태그와 컬렉션을 정리하고, 참고문헌을 내보낼 수도 있습니다. 플러그인도 계정도 필요 없이 모두 내 컴퓨터에서 처리됩니다.

<p align="center"><img src="assets/images/01-overview.en.png" width="840" alt="PaperSearch로 할 수 있는 일: 논문 검색, 본문 구절 검색, 저널 IF와 분위 조회, 인용 문헌과 참고문헌 조회, 전문과 보충 자료 다운로드, Zotero에 저장"></p>

## 데모 영상





https://github.com/user-attachments/assets/57fcb287-843c-4730-b0c4-8091c3bedf7a





## 빠른 시작

### 1. 설치

AI 도구(Claude Code, Codex, DeepSeek, GLM, Kimi Code, Qwen Code, CodeBuddy 등 모두 됩니다)에 이 문장을 보내세요:

```text
PaperSearch Skill을 설치해 주세요: npx skills add dr-dumpling/PaperSearch -g -y
Node.js 22 이상(Windows에서는 Git도)이 없으면 먼저 설치해 주세요.
설치가 끝나면 "/paper-search 설정을 시작해 주세요"를 보내 설정을 시작하라고 알려 주세요.
```

설치가 끝나면 Skill을 불러 이렇게 보내세요:

```text
/paper-search 설정을 시작해 주세요
```

AI는 설치할지 한 번만 묻고, 동의하면 명령줄 프로그램과 데스크톱 확장을 한 번에 설치한 뒤 설정 창을 열고 학교를 묻습니다.

<p align="center"><img src="assets/animations/01-install.en.webp" width="840" alt="설치 데모: AI에게 한 문장을 보내면 Skill을 설치합니다. Skill을 불러 ‘설정을 시작해 주세요’라고 하면 AI가 한 번만 묻고, 동의하면 명령 하나로 명령줄 프로그램과 데스크톱 확장을 설치한 뒤 설정 창이 열립니다"></p>

### 2. 설정할 때 데스크톱 확장 설치

그 한 번의 질문에 [데스크톱 확장](#1-데스크톱-확장)도 포함됩니다. 학교 구독 다운로드(학교 계정으로 비 OA 논문의 전문과 보충 자료 받기), 진행 캡슐, 설정 창이 이 확장으로 동작하며, 약 100 MB이고 Chrome 또는 Edge가 필요합니다(둘 다 없으면 Chrome을 함께 설치). 동의하면 명령줄 프로그램과 함께 설치하고 설정 창을 연 뒤, 학교를 물어 설정합니다. 그래픽 화면이 없는 컴퓨터(서버 등)에서는 이 확장을 설치하지도, 묻지도 않습니다.

<p align="center"><img src="assets/animations/02-config.en.webp" width="840" alt="설정 데모: AI가 학교를 묻고, 답하면 설정합니다. 설정 창에서 Crossref 연락용 이메일을 입력하고 ‘테스트’를 누른 뒤 저장하고, Zotero 페이지에서 임팩트 팩터와 피인용 수 기록을 켜고 분위 기준과 기록할 필드를 고릅니다"></p>

### 3. 필요한 API key 입력

설치 후에는 두 경우로 나뉩니다:

- **데스크톱 확장을 설치한 경우**: 열린 설정 창의 첫 페이지에 네 페이지가 있으며, API key 외에는 바꾸지 않아도 쓸 수 있습니다:
  - **API key**: AI가 추천하는 6개 항목(‘추천 설정’의 5개와 ‘본문 구절 검색’의 Sciverse)을 모두 입력하도록 권합니다. YesCaptcha(사이트 인증 시 사용), EasyScholar(임팩트 팩터·분위 조회), OpenAlex(논문 검색, 인용 논문과 참고문헌), Sciverse(본문 구절 검색), Unpaywall 이메일(무료 전문 찾기), Crossref 이메일(DOI 확인). 키마다 ‘테스트’를 눌러 확인할 수 있습니다.
  - **다운로드**: 다운로드 폴더 위치, 병렬 또는 순차 다운로드.
  - **대기 및 알림**: 학교 로그인을 기다리는 시간, 시스템 알림.
  - **Zotero**: 논문을 Zotero에 저장하려면 여기서 설정합니다.

  나중에 바꾸려면 AI에게 설정을 열어 달라고 하거나 캡슐의 톱니바퀴를 누르세요.
- **설치하지 않은 경우**(그래픽 화면이 없는 컴퓨터이거나 확장을 원하지 않은 경우): AI가 EasyScholar, Sciverse와 연락용 이메일 두 개를 권합니다([API key](#2-api-key) 참고). 터미널에서 `paper-search setup`을 실행해 입력하며, 입력 내용은 화면에 표시되지 않습니다. 입력이 끝나면 AI가 키마다 쓸 수 있는지 테스트하고 기본 다운로드 폴더를 묻습니다.

### 4. 사용 시작

설정이 끝나면 PaperSearch Skill을 불러 찾고 싶은 내용을 말하세요. 예를 들면:

| 하고 싶은 일 | 이렇게 말하면 됩니다 |
|---|---|
| 논문 검색 | `/paper-search` 2020년 이후 SGLT2 억제제로 심부전을 치료한 무작위 대조 시험을 찾고 DOI를 확인해 주세요 |
| 본문 구절 검색 | `/paper-search` 이 시험들의 주요 평가변수는 원문에서 어떻게 정의했나요? 원문을 몇 단락 발췌해 주세요 |
| 저널 IF와 분위 조회 | `/paper-search` 어떤 저널에 실렸나요? 임팩트 팩터와 분위는 각각 얼마인가요 |
| 인용 문헌과 참고문헌 조회 | `/paper-search` DAPA-HF 시험이 발표된 뒤 어떤 연구가 이 시험을 인용했나요 |
| 전문과 보충 자료 다운로드 | `/paper-search` 이 논문들의 전문과 보충 자료를 지정한 경로에 다운로드해 주세요 |
| Zotero에 저장 | `/paper-search` 방금 받은 논문을 보충 자료와 함께 Zotero의 ‘SGLT2 심부전’ 컬렉션에 저장해 주세요 |
| Zotero에서 빠진 PDF 채우기 | `/paper-search` Zotero의 ‘SGLT2 심부전’ 컬렉션에서 PDF가 없는 항목을 다운로드해 채워 주세요 |

**결과 확인:**

<p align="center"><img src="assets/images/02-chat-results.en.webp" width="840" alt="결과 확인: 논문 검색, 본문 구절 검색, 저널 IF와 분위 조회, 인용 문헌과 참고문헌 조회 결과가 대화에 바로 나옵니다"></p>

<p align="center"><img src="assets/images/03-results.en.webp" width="840" alt="결과 확인: 대화에 받은 논문 6편과 각각의 보충 자료 개수가 나옵니다. 보충 자료가 있으면 다운로드 폴더에 논문마다 폴더가 하나씩 생기고, 보충 자료는 supplements/에 있습니다"></p>

<p align="center"><img src="assets/images/04-results-zotero.en.webp" width="840" alt="Zotero에 저장: AI가 논문 3편을 Zotero의 "SGLT2 heart failure" 컬렉션에 저장합니다. Zotero에서 각 논문에 PDF와 보충 자료가 붙고, 임팩트 팩터·사분위·피인용 수가 Library Catalog, Call Number, Loc. in Archive에 들어갑니다"></p>

- 검색 결과, 본문 구절, 저널 지표, 인용 정보는 대화에 바로 보여 줍니다.
- 다운로드할 때마다 다운로드 폴더에 `연월일-시분초_PaperSearchDownload` 폴더가 새로 생깁니다. PDF는 이 폴더에 바로 들어갑니다. 보충 자료도 받은 논문은 따로 폴더가 생기고, PDF, 보충 자료(supplements/) 모두 그 안에 들어 있습니다. 논문마다 PDF와 보충 자료는 그 논문을 다운로드할 때 한꺼번에 처리됩니다. 받지 못한 논문은 이유를 알려 줍니다.

## 선택 설정

기능 비교:

| | 설치하면 바로 사용 |  API key | 데스크톱 확장 |
|---|:---:|:---:|:---:|
| **검색** | | | |
| &emsp;논문 검색, 인용 문헌과 참고문헌 조회 | ✅ | — | — |
| &emsp;더 많은 검색 소스, 더 높은 한도 | — | ✅ | — |
| **저널과 본문** | | | |
| &emsp;임팩트 팩터·분위 조회 | — | ✅ | — |
| &emsp;본문 구절 검색 | — | ✅ | — |
| **다운로드** | | | |
| &emsp;OA 논문 다운로드 | ✅ | — | — |
| &emsp;비 OA 논문 다운로드 | — | ✅(Elsevier, Springer) | ✅(주요 출판사 30곳 이상) |
| &emsp;보충 자료 다운로드 | — | — | ✅ |
| **Zotero** | | | |
| &emsp;Zotero에 저장, 라이브러리 읽기와 정리 | ✅(Zotero 10 이상) | — | — |

### 1. 데스크톱 확장

데스크톱 확장은 PaperSearch에 브라우저와 창을 더합니다. 학교 구독 다운로드, 보충 자료, 확인 페이지 자동 통과, 진행 캡슐, 설정 창이 모두 이 확장으로 동작합니다. 그래픽 화면과 Google Chrome(Chrome이 없으면 Microsoft Edge)이 필요합니다.

**학교 구독 다운로드**: 오픈 액세스 경로로 받을 수 없는 논문은 학교 구독으로 받을 수 있습니다. 프로그램이 학교가 속한 학술 인증 연합을 거쳐 출판사에 로그인하고, 학교 계정으로 다운로드합니다. 설정할 때 학교 이름만 말하면 로그인해 비 OA 논문을 받을 수 있습니다.

1. [eduGAIN](https://edugain.org/)으로 서로 연결된 연합을 거칩니다. 예: 중국 CARSI, 홍콩 HKAF, 싱가포르 SGAF 등
2. 자국 연합에 가입하지 않은 학교도 [OpenAthens](https://www.openathens.net/) 권한이 있으면 이를 통해 로그인할 수 있습니다.

**지원하는 학술 인증 연합**

<p align="center"><img src="assets/images/05-federation-map.en.png" width="840" alt="학교 구독 다운로드를 쓸 수 있는 국가와 지역: 자국 학술 인증 연합(eduGAIN)을 통한 76개 국가와 지역(아시아, 유럽, 아메리카, 오세아니아, 아프리카), 대만, 태국, 필리핀 등은 OpenAthens 경유"></p>

<details>
<summary>국가별 연합 펼쳐 보기(대륙·지역별)</summary>

| 대륙 | 지역 | 지원(지역: 연합) |
|---|---|---|
| 아시아 | 동아시아 | 중국 본토, 마카오: CARSI; 중국 본토 연구 기관: CSTCloud(중국 과학기술 클라우드 연합); 홍콩: HKAF; 일본: GakuNin(学認); 한국: KAFE; 대만: OpenAthens 경유 |
| 아시아 | 동남아시아 | 싱가포르: SGAF; 말레이시아: SIFULAN; 태국, 필리핀 등: OpenAthens 경유 |
| 아시아 | 남아시아 | 인도: INFED; 스리랑카: LIAF; 방글라데시: TIGERfed; 파키스탄: PKIFED |
| 아시아 | 서아시아 | 튀르키예: YETKİM; 사우디아라비아: Maeen; 키프로스: CyNet; 이스라엘: IUCC; 이란: IRFED; 아제르바이잔: AzScienceNet; 오만: OMREN |
| 유럽 | 서유럽 | 영국: UK federation; 아일랜드: Edugate; 프랑스: RENATER; 네덜란드: SURFconext; 벨기에: Belnet; 룩셈부르크: eduID Luxembourg |
| 유럽 | 북유럽 | 덴마크(아이슬란드, 그린란드 포함): WAYF; 스웨덴: SWAMID; 핀란드: Haka; 노르웨이: Feide |
| 유럽 | 중부 유럽 | 독일: DFN-AAI; 스위스: Switch edu-ID; 오스트리아: ACOnet; 폴란드: PIONIER.Id; 체코: eduID.cz; 슬로바키아: safeID; 헝가리: eduId.hu |
| 유럽 | 남유럽 | 스페인: SIR; 포르투갈: RCTSaai; 이탈리아: IDEM; 그리스: GRNET; 몰타: RiċerkaNET; 슬로베니아: ArnesAAI; 크로아티아: AAI@EduHr; 세르비아: iAMRES; 몬테네그로: IDeduME; 북마케도니아: AAIEduMk; 알바니아: RASH; 불가리아: BIF; 루마니아: RoEduNetID |
| 유럽 | 동유럽 | 에스토니아: TAAT; 라트비아: LAIFE; 리투아니아: LITNET FEDI; 벨라루스: FEBAS; 우크라이나: PEANO; 몰도바: LEAF |
| 아메리카 | 북아메리카 | 미국: InCommon; 캐나다: CAF |
| 아메리카 | 중앙아메리카 | 멕시코: FENIX |
| 아메리카 | 남아메리카 | 브라질: CAFe; 칠레: COFRe; 콜롬비아: COLFIRE; 에콰도르: MINGA |
| 오세아니아 | 호주와 뉴질랜드 | 호주: AAF; 뉴질랜드: Tuakiri |
| 아프리카 | 동아프리카 | 우간다: RIF; 케냐: RAFIKI; 탄자니아: TERNET IF; 말라위: MAREN; 잠비아: FIDERN |
| 아프리카 | 서아프리카 | 나이지리아: NgRENID; 가나: GARNET; 부르키나파소: eduID.bf; 토고: eduID.tg |
| 아프리카 | 북아프리카·남아프리카 | 모로코: eduIDM; 남아프리카 공화국: SAFIRE |

</details>

- 연합별 정식 명칭, 학교 수, 실제로 테스트한 학교는 [학술 연합 지원표](skills/paper-search/references/federation-support.md)를 참고하세요.
- 학교 로그인이 안 되거나 소속 학교 지원을 원하면 ‘학교 로그인 불가’ 템플릿으로 [이슈를 열어](https://github.com/dr-dumpling/PaperSearch/issues/new?template=school-login.yml) 학교 이름, 공식 사이트 도메인, 문제가 생긴 출판사와 논문 DOI를 적어 주세요.

- **학교 계정만 있으면 됩니다**: 키를 따로 발급받을 필요가 없습니다. 출판사 API key는 Elsevier와 Springer 두 곳만 지원합니다.
- **출판사별 맞춤 규칙**: 다운로드의 공통 흐름을 깊이 최적화했고, 30여 개 출판사마다 전용 규칙을 만들었습니다. 기관 로그인 입구가 어디인지, PDF와 보충 자료를 어떻게 가져오는지 출판사별 실제 상황에 맞춰 처리하므로 더 정확하게 받고 빠뜨리는 논문이 적습니다. 주요 출판사:
  - 종합: Elsevier(Cell, Lancet 포함), Springer Nature(Nature, BMC 포함), Wiley, Oxford Academic, Taylor & Francis, Sage, PNAS, Science
  - 의학: NEJM, JAMA, AHA, ASH, Wolters Kluwer, Karger, Thieme
  - 이공학: ACS, IEEE, ACM
  - 전체 목록은 [출판사 지원표](skills/paper-search/references/publisher-support.md) 참고
  - 다른 출판사 지원이 필요하면 접근 권한이 있는 논문의 DOI를 하나 붙여 [이슈를 열어](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) 주세요. 맞춤 규칙은 계속 관리하고 업데이트합니다.
- **확인 상자 자동 클릭**: 봇 확인이 나오면 프로그램이 자동으로 찾아 클릭하고, 사이트가 통과시키면 다운로드를 계속합니다. 통과하지 못할 때만 알려 줍니다.
- **방해 없는 백그라운드 다운로드**: 브라우저는 백그라운드에서 작업합니다. 화면 구석의 진행 캡슐이 진행 상황을 보여 주고, 학교 로그인이나 직접 확인이 필요하면 호박색으로 바뀝니다. 한 번 누르면 브라우저로 전환되고, 처리가 끝나면 프로그램이 이어서 다운로드합니다.

설치:

```bash
paper-search school install                # 설치할 때 학교를 선택
paper-search school status --format text   # 설치됐는지 확인
```

**진행 캡슐**

<p align="center"><img src="assets/animations/03-school-capsule.en.webp" width="840" alt="진행 캡슐: 다운로드 중에는 작은 캡슐로 줄어들고, 마우스를 올리면 논문별 진행 상황이 보입니다. Dock으로 최소화해도 다운로드는 계속되고, 한 번 누르면 돌아옵니다"></p>

**자동 확인 통과**

<p align="center"><img src="assets/animations/04-school-verify.en.webp" width="840" alt="자동 확인 통과: 봇 확인 페이지에 막히면 자동으로 통과해 직접 할 일이 없습니다"></p>

**학교 자동 로그인**

<p align="center"><img src="assets/animations/05-school-signin.en.webp" width="840" alt="학교 자동 로그인: 기관 로그인을 자동으로 누르고 학교를 입력해 학교 로그인 페이지로 이동합니다"></p>

**필요할 때 알림**

<p align="center"><img src="assets/animations/06-school-attention.en.webp" width="840" alt="필요할 때 알림: 학교 로그인이 필요하면 캡슐이 노랗게 바뀝니다. 누르면 브라우저로 전환되고, 이 논문을 건너뛸 수도 있습니다"></p>

**완료 목록**

<p align="center"><img src="assets/animations/07-school-finish.en.webp" width="840" alt="완료 목록: 기다리기 싫은 논문은 건너뜁니다. 다운로드가 끝나면 결과를 보여 주고, 받지 못한 논문은 이유를 적으며, 제목을 누르면 내 브라우저에서 열립니다"></p>

**Zotero에 저장**

<p align="center"><img src="assets/animations/08-zotero.en.webp" width="840" alt="Zotero에 저장: 같은 논문을 Zotero의 새 컬렉션에 PDF와 함께 저장하고, 임팩트 팩터, 분위, 피인용 수를 항목의 필드에 기록합니다"></p>

### 2. API key

용도에 따라 다섯 가지로 나뉩니다. 필요한 종류의 키를 발급받고(이메일은 발급 없이 바로 입력), [빠른 시작 3단계](#3-필요한-api-key-입력)의 방법 중 하나로 입력하세요.

#### 추천 설정

| 기능 | 입력할 키 | 발급처 |
|---|---|---|
| 학교 구독 다운로드 시 사이트 인증 | `YESCAPTCHA_KEY` | [YesCaptcha](https://yescaptcha.com/i/E9n1T5/)([안내](https://docs.qq.com/aio/DTUhYbkVjektKeHdV)) |
| 임팩트 팩터·분위 조회 | `EASYSCHOLAR_KEY` | [EasyScholar](https://www.easyscholar.cc/)([안내](https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN)) |
| 논문 검색, 인용 논문과 참고문헌 | `OPENALEX_API_KEY` | [OpenAlex](https://openalex.org/settings/api-key)([안내](https://docs.qq.com/aio/DTWF3bnV6S1BVSU1m)) |
| 무료 전문 찾기 | `PAPER_SEARCH_UNPAYWALL_EMAIL` | 발급 불필요([Unpaywall 설명](https://unpaywall.org/products/api)) |
| 논문 검색, DOI 실재 확인 | `CROSSREF_MAILTO` | 발급 불필요([Crossref 설명](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)) |


#### 본문 구절 검색 (추천)

| 기능 | 입력할 키 | 발급처 |
|---|---|---|
| 더 정확한 본문 구절 검색, 전 분야 | `SCIVERSE_API_TOKEN` | [Sciverse](https://sciverse.space/tokens)([안내](https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS)) |
| 본문 구절 추가 (신청 번거로움, 선택 사항) | `SEMANTIC_SCHOLAR_API_KEY` | [Semantic Scholar](https://www.semanticscholar.org/product/api)([안내](https://docs.qq.com/aio/DTW9RdFVHc2hJUmpx)) |

#### 더 빠르고 안정적인 검색 (선택)

| 소스 | 입력할 키 | 발급처 |
|---|---|---|
| PubMed | `PUBMED_API_KEY` | [NCBI](https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/) |
| CORE | `CORE_API_KEY` | [CORE](https://core.ac.uk/services/api) |

#### 구독 전문 다운로드 (선택)

| 출판사 | 입력할 키 | 발급처 |
|---|---|---|
| Elsevier | `ELSEVIER_API_KEY`. 학교 밖에서 구독 논문을 받으려면 `ELSEVIER_INSTTOKEN`도 필요 | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` | [Springer Nature](https://dev.springernature.com/) |

#### 검색 소스 추가 (선택)

| 소스 | 입력할 키 | 발급처 |
|---|---|---|
| Web of Science | `WOS_API_KEY` | [Clarivate](https://developer.clarivate.com/apis) |
| IEEE Xplore | `IEEE_API_KEY` | [IEEE](https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API) |
| ScienceDirect, Scopus | `ELSEVIER_API_KEY`(위와 같은 키) | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY`(위와 같은 키) | [Springer Nature](https://dev.springernature.com/) |

설정은 `~/.config/paper-search-cli/config.json`에 저장되며 본인만 읽을 수 있습니다. 다운로드 폴더, 프록시, 자동 업데이트 등 다른 설정은 [사용 안내 · 기타 설정](docs/guide.ko.md#기타-설정)을 참고하세요.

### 3. Zotero

Zotero 10에 다른 프로그램이 Zotero와 통신하며 제어할 수 있는 기능이 추가되었습니다. PaperSearch는 이 기능을 지원해 Zotero를 직접 제어하며 읽고 쓸 수 있습니다.

| 하고 싶은 일 | 이렇게 말하면 됩니다 |
|---|---|
| Zotero에 저장 | `/paper-search` 이번에 받은 논문을 보충 자료와 함께 Zotero의 ‘SGLT2 심부전’ 컬렉션에 저장해 주세요 |
| 다운로드 전에 라이브러리 확인 | `/paper-search` 이 20편 중 Zotero에 이미 있는 건 어느 것인가요? 없는 것만 받아 주세요 |
| 빠진 PDF 채우기 | `/paper-search` Zotero의 ‘SGLT2 심부전’ 컬렉션에서 PDF가 없는 항목을 다운로드해 채워 주세요 |
| 정리 | `/paper-search` 이 논문들에 ‘읽을 것’ 태그를 붙이고 ‘리뷰 자료’ 컬렉션에 넣어 주세요 |
| 내보내기 | `/paper-search` ‘SGLT2 심부전’ 컬렉션을 BibTeX로 내보내고, 이 세 편은 APA 형식 참고문헌으로 정리해 주세요 |
| 중복 찾기 | `/paper-search` Zotero에 중복된 항목이 있는지 보여 주세요 |

실제 모습은 [데스크톱 확장](#1-데스크톱-확장)의 마지막 데모 ‘Zotero에 저장’에서 볼 수 있습니다.

- **중복 저장 없음**: 저장하기 전에 DOI, PMID, 제목으로 라이브러리를 확인합니다. 이미 있는 항목은 새로 만들지 않고 지정한 컬렉션에만 넣습니다(한 항목이 여러 컬렉션에 들어가며 복사본을 만들지 않습니다). PDF가 있는 항목에는 두 번째 PDF를 붙이지 않고, 없으면 채웁니다.
- **저장하는 내용**: 항목 정보(Crossref, PubMed에서 가져옴), PDF, 보충 자료입니다. 보충 자료의 제목과 파일 이름에는 Supplementary가 붙습니다. 보충 자료를 저장하지 않으려면 설정 창의 Zotero 페이지에서 끄면 됩니다.
- **쓰기 전에 확인**: AI가 새로 만들거나 채울 항목을 먼저 보여 주고, 동의한 뒤에만 씁니다. 삭제는 Zotero 휴지통으로 옮기기만 합니다.
- **중복 항목**: 목록만 보여 줍니다. 병합은 Zotero에서 하세요.
- **임팩트 팩터와 피인용 수(선택)**: 설정 창의 Zotero 페이지에서 켜면, 저장할 때 저널의 임팩트 팩터, JCR 분위, 피인용 수를 고른 필드에 기록합니다. 기본 위치는 Zotero One 플러그인과 같습니다. 빈 필드만 채우며, 업데이트는 AI에게 요청하면 됩니다. 임팩트 팩터와 분위에는 EasyScholar 키가 필요합니다.

Zotero에서 한 번씩, 두 가지만 하면 됩니다:

1. Zotero의 ‘Settings → 고급’에서 ‘Allow other applications on this computer to communicate with Zotero’를 선택합니다(라이브러리 읽기).
2. 처음 쓸 때 Zotero가 권한 요청 창을 띄우면 ‘Always Allow’를 선택합니다(라이브러리 쓰기).

## 더 많은 문서

[사용 안내](docs/guide.ko.md): [명령 예시](docs/guide.ko.md#명령-예시), [작동 방식](docs/guide.ko.md#작동-방식), [검색 소스](docs/guide.ko.md#검색-소스), [Agent Skill](docs/guide.ko.md#agent-skill), [전체 명령](docs/guide.ko.md#전체-명령), [문제 해결](docs/guide.ko.md#문제-해결). 터미널에서 `paper-search tools --pretty`를 실행해 모든 도구와 매개변수를 볼 수도 있습니다. 명령 하나의 작성법과 매개변수는 `paper-search <명령> --help`로 볼 수 있습니다.

[변경 기록](CHANGELOG.md)(중국어): 버전마다 설치와 설정, 검색과 확인, 오픈 다운로드, 학교 구독 다운로드, 진행 창, 다운로드 결과, 문서의 일곱 가지 항목으로 정리합니다.

## 로드맵

다음 작업을 계획하고 있습니다:

1. **진행 캡슐 개선**: 알림 시점을 더 정확하게 해, 학교 로그인 페이지가 자동으로 통과될 때는 미리 방해하지 않습니다. Windows에서 브라우저가 시작하거나 페이지를 바꿀 때 잠깐 앞으로 튀어나오는 일을 줄이고, 표시를 개선합니다.

전체 계획은 [로드맵](docs/ROADMAP.md)(영어), 원리와 코드 구조는 [아키텍처 설명](docs/ARCHITECTURE.md)(영어)을 참고하세요. 원하는 기능이 있으면 [이슈](https://github.com/dr-dumpling/PaperSearch/issues/new/choose)와 PR을 환영합니다. 다운로드 실패나 특정 출판사 지원 요청은 해당 이슈 템플릿을 쓰고, 출판사 규칙을 직접 추가하려면 [school/CONTRIBUTING.md](school/CONTRIBUTING.md)를 참고하세요.

## 이용 고지

PaperSearch는 출판사 웹사이트와 CNKI 같은 데이터베이스에서 사용자가 하는 검색과 다운로드를 자동화할 뿐입니다. 사용자 본인의 컴퓨터 브라우저에서, 사용자 본인 또는 소속 기관의 정식 구독으로 이 사이트들에 접속합니다. 페이월을 우회하지 않으며, 어떤 구독 권한도 제공하지 않습니다.

학교 로그인에는 사용자 본인의 계정을 씁니다. 프로그램은 기본적으로 출판사마다 시간당 다운로드 편수를 제한하며(CNKI에는 더 엄격한 제한이 따로 있습니다), 이 프로젝트는 일괄 수집을 권장하지 않습니다. 각 출판사와 데이터베이스(CNKI 포함)의 이용 약관과 소속 기관의 규정을 지키고, 다운로드한 문헌은 개인 학습과 연구에만 사용하십시오. 규정을 위반한 사용의 결과는 사용자 본인이 책임집니다.

## 감사의 말

- [LINUX DO 커뮤니티](https://linux.do/)에 감사드립니다. 명령 + Skill 방식과 워크플로 개선은 커뮤니티의 교류와 오픈소스 공유에서 나왔습니다.

## 라이선스

[AGPL-3.0](LICENSE). 상업용 라이선스도 제공합니다.
