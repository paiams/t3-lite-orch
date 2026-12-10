<div align="center">

# t3-lite-orch

**T3 Code를 위한 가벼운 멀티에이전트 오케스트레이터.**

![Node 22+](https://img.shields.io/badge/node-22%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

[T3 Code](https://github.com/pingdotgg/t3code)에서 그대로 작업하세요. **t3-lite-orch**는 T3 Code의 작업 위임 기능을 써서 설정해 둔 모델에 일을 나누고, 독립된 작업을 병렬로 실행한 뒤 결과를 검증합니다.<br>
Antigravity(Gemini), Claude Code, Codex가 같은 정책과 실행 기록을 공유합니다.

</div>

## Install

```sh
npx t3-lite-orch install
```

설치에는 Node.js 22 이상이 필요합니다. 터미널에서 연결할 하네스, 정책 프리셋, 모델 선호도를 고릅니다.

[설치 옵션과 레퍼런스 ↓](#details)

<br>

## What you get

T3 Code가 제공하는 멀티 하네스, 작업 위임, Git worktree 위에 **t3-lite-orch**가 **리드 오케스트레이터(Lead Orchestrator)** 워크플로(기본 프리셋 `lead`), 자동 모델 라우팅, 검증 기준을 더해 여러 모델이 일관되게 협업하도록 만듭니다.

- **리드 오케스트레이터 중심 조율.**<br>
  메인 에이전트가 리드(Lead)로 동작합니다. 목표와 완료 기준을 세우고 명확하고 완결된 작업은 직접 처리하며, 컨텍스트 격리·독립 병렬 실행·worktree 분리·다른 모델/프로바이더 활용이 가치를 더할 때 판단에 따라 위임합니다. 위험 신호나 정책 기준에 해당하면 새 컨텍스트의 독립 리뷰어(`ROLE: review`) 검토를 거쳐 최종 통합까지 조율합니다.

- **연결된 구독 안에서 자동으로 모델 배분.**<br>
  매번 모델을 고르거나 단순 작업에 아껴야 할 쿼터를 쓸 필요가 없습니다. 사용 가능 여부와 이전 실행 결과를 바탕으로 Antigravity, Claude Code, Codex에 작업을 자동 배분하고, 먼저 effort를 높인 뒤 필요하거나 쿼터 한도·장애가 나면 다른 모델로 자동 전환합니다. 기본 프리셋인 `lead`는 판단 기반 위임과 diff 기반 리뷰로 조율하며, `quality-first`는 높은 effort와 코드 변경 상시 독립 리뷰를, `balanced`는 집중된 직접 수정과 위험 기반 리뷰를, `token-saver`는 인계 비용보다 이점이 분명할 때만 위임하는 절약형 구성을 제공합니다.

- **충돌과 이탈을 막는 안전한 병렬 작업.**<br>
  독립된 구현 작업은 담당 파일이 겹치지 않게 나눠 Git worktree로 병렬 실행합니다. 통합 전에 `verify`로 담당 범위 밖 수정이나 테스트 삭제 여부를 자동으로 걸러내고 변경 규모와 위험 신호를 함께 집계합니다.

- **완료 보고 전 간소화된 검증과 독립 리뷰.**<br>
  완료 보고만 믿거나 중복된 중간 검증 절차를 반복하는 대신, 리드가 위임된 변경과 병합 통합 diff에 결정론적 Gate 1(`verify`)을 실행하고 최종 후보에서 테스트 diff 검토와 테스트 실행을 직접 수행합니다. 위험 신호나 정책 기준에 해당하면 새 컨텍스트의 Gate 2 독립 리뷰어(`ROLE: review`)가 `BLOCKER`와 `NIT`를 구분해 최대 2회 수정 라운드 안에서 교차 검토합니다.

- **하네스를 바꿔도 그대로 이어지는 기준.**<br>
  T3 Code에서 Antigravity, Claude Code, Codex를 오가도 같은 정책, 프로젝트별 예외, 모델 실행 기록을 공유합니다. 작업 중 채팅으로 “정책 `token-saver`로 바꿔줘”처럼 바로 조정할 수도 있습니다.

<br>

## Details

<details>
<summary><b>설치 옵션</b></summary>

오프라인으로 소스에서 설치하려면 저장소를 내려받은 뒤 `node bin/cli.mjs install`(Windows PowerShell은 `.\install.ps1`, macOS·Linux는 `bash install.sh`)을 실행합니다:

```sh
git clone https://github.com/paiams/t3-lite-orch.git
cd t3-lite-orch
node bin/cli.mjs install
```

대화형 터미널에서 `↑`/`↓`, `Space`, `Enter`로 하네스, 프리셋(기본값 `lead`, 또는 `balanced`, `token-saver`, `quality-first`), `Tight-Quota`와 `Prefer` 패턴을 고릅니다. 모델 목록은 로컬 T3 Code 캐시(`~/.t3/caches/*.json`)에서 읽어 옵니다. 재설치하면 CLI와 스킬을 갱신하고 `policy.md`에서 수정하지 않은 이전 기본 정책 줄은 최신 기본값으로 자동 업그레이드하며, 사용자 정의 규칙과 `## Project Overrides`는 그대로 유지합니다.

```sh
npx t3-lite-orch install --dry-run  # 설치 변경 사항 미리 보기
npx t3-lite-orch install --yes      # 기본값 또는 지정한 옵션으로 설치
npx t3-lite-orch doctor             # 설치 상태 확인
```

</details>

<details>
<summary><b>레퍼런스</b></summary>

### 라우팅 정책

T3 Code 채팅에서 `~/.t3-lite-orch/cache/policy.md`를 바꿀 수 있습니다. “Codex에서만 오케스트레이터 꺼줘” 또는 “오케스트레이션 전부 멈춰줘(`Hosts: none`)”라고 말해 보세요. 하네스 구성이 바뀌면 에이전트가 `sync`를 실행해 반영합니다. 상태나 모델 평가표를 요청하면 현재 정책, 모델 등급, 최근 실행 결과를 볼 수 있습니다.

프리셋은 위임 판단 기준, 추론 effort, Gate 2 독립 리뷰 조건을 정합니다:

- `lead` (기본값) — 판단 기반 위임, effort 우선 격상, diff 기반 Gate 2 리뷰(`verify`의 `riskSignals`, 재시도 발생, 또는 사용자 요청 시 실행)로 리드가 조율합니다.
- `quality-first` — 리드 조율에 높은 effort와 모든 코드 변경에 대한 상시 독립 T2 리뷰를 적용합니다.
- `balanced` — 집중된 수정은 메인에서 직접 처리하고 병렬 실행, 컨텍스트 격리, 교차 모델 라우팅이 도움이 될 때 위임하며 위험 기반 리뷰를 수행합니다.
- `token-saver` — 기본적으로 메인에서 직접 작업하고 병렬 실행, worktree 격리, 특화 모델 라우팅의 이점이 인계 비용보다 분명히 클 때만 위임하며 낮은 effort를 유지합니다.

모델은 `Prefer`, `Tight-Quota`, `Avoid`로 조정할 수 있습니다. 프로젝트별 설정은 `config --repo <경로-또는-이름>`으로 관리하거나 `policy.md`의 `## Project Overrides` 아래에 `- my-repo: preset=quality-first, prefer=codex/*|antigravity/gemini-*`처럼 추가합니다. 연결된 Git worktree는 자체 경로나 이름에 맞는 설정이 있으면 우선 적용하고, 없으면 원본 checkout의 정책을 따릅니다.

```sh
node bin/cli.mjs config
node bin/cli.mjs config --preset token-saver --tight-quota "antigravity/claude-*"
node bin/cli.mjs config --hosts antigravity
node bin/cli.mjs config --hosts none
node bin/cli.mjs config --show
node bin/cli.mjs config --show --repo .
node bin/cli.mjs config --repo . --preset quality-first --prefer "codex/*"
node bin/cli.mjs config --repo . --unset
```

### 위임과 검증

- 기본 `lead` 프리셋에서 메인 에이전트는 리드로 동작합니다. 목표와 완료 기준을 세우고 명확하고 완결된 작업은 직접 처리하며, 컨텍스트 격리·독립 병렬 worktree·다른 모델/프로바이더가 가치를 더할 때 위임합니다(매 수정마다 위임이나 설계·디버그 인계를 강제하지 않고, 아키텍처나 대상 경로 탐색에 격리된 시각이 실제로 유리할 때만 읽기 전용 `ROLE: design` 브리프를 활용).
- 같은 프로바이더와 설정으로 처리할 단순 작업에는 네이티브 서브에이전트를 쓸 수 있습니다. 모델·옵션 지정, 다른 프로바이더 호출, worktree 격리, 백그라운드 실행, 독립 리뷰에는 `delegate_task`를 씁니다.
- 모델 역량은 `T0`(경량), `T1`(표준), `T2`(설계·고난도 작업·리뷰용 최상위), `T3`(목표 설정·직접 수행·의사결정·통합을 맡는 메인 리드)로 나누며, 모델을 바꾸기 전에 추론 effort를 먼저 높입니다. 평가 기록이 없는 모델은 `T1`부터 시작합니다. 자세한 평가·보정 방식은 [라우팅 가이드](templates/orchestrator-skill/references/routing-guide.md)에 있습니다.
- 검증은 중복된 중간 절차를 덜어내고 근거 중심으로 간결하게 진행합니다. 위임된 변경과 병합 통합 diff에 결정론적 Gate 1(`verify`)을 실행하고, 최종 후보에서 수정된 테스트 diff 검토와 테스트 실행을 리드가 직접 수행하며, `verify`의 `riskSignals`·재시도·사용자 요청·`quality-first` 조건에 따라 신호 기반 Gate 2 새 컨텍스트 T2 독립 리뷰(`ROLE: review`, `BLOCKER`/`NIT` 분류 및 수정 라운드 최대 2회)를 실행합니다. 작업이 막히거나 수정이 실패하면 리드가 먼저 effort를 높이거나 범위를 직접 조정하고, 새 컨텍스트 격리나 교차 모델 라우팅이 도움이 될 때 표적 `ROLE: design` 또는 근본 원인 추적용 `ROLE: debug`를 위임합니다. 전체 워크플로는 [오케스트레이터 스킬](templates/orchestrator-skill/SKILL.md)에 있습니다.

### CLI 레퍼런스

```sh
node bin/cli.mjs install [options]     # 공용 저장소·정책·선택 하네스 진입점 설치
node bin/cli.mjs config [options]      # 화살표 UI 또는 플래그로 정책/하네스 변경
node bin/cli.mjs doctor                # 공용 저장소·정책·드리프트·하네스 마커·스킬·T3 감지 상태 진단
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync  # policy.md의 Hosts 적용 (POSIX·PowerShell 공용)
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> [--owned <csv>] [--ignore <csv>] [--strict] [--json]
node bin/cli.mjs uninstall [--force]   # 하네스 마커·스킬 제거 (--force 시 ~/.t3-lite-orch 캐시까지 삭제)
```

| 옵션 | 동작 |
|---|---|
| `--repo <root>` | Git 저장소 경로(`verify`·`config`) 또는 프로젝트 이름(`config`) |
| `--base <ref>` | 비교 기준 Git 리비전 |
| `--owned <csv>` | 쉼표로 구분한 담당 파일 경로 (생략 시 전체 통합 diff 검사) |
| `--ignore <csv>` | 검증에서 제외할 기존 미추적 파일 경로 |
| `--strict` | 테스트 skip/focus 마커 경고가 발견되면 `verify`를 실패 처리 |
| `--json` | 검증 결과를 JSON으로 출력 |
| `--preset <name>` | `lead` \| `balanced` \| `token-saver` \| `quality-first` |
| `--hosts <csv>` | 연결할 하네스 목록 (`antigravity,claude,codex`) 또는 `none` |
| `--prefer <csv>` | 우선 사용할 모델/프로바이더 (예: `codex/*`) |
| `--tight-quota <csv>` | 아껴 쓸 모델/프로바이더 (예: `antigravity/claude-*`) |
| `--avoid <csv>` | 자동 선택에서 제외할 모델/프로바이더 |
| `--interactive` | 대화형 화살표 마법사 강제 실행 |
| `--yes`, `-y` | 대화형 질문 생략하고 기본값/플래그 적용 |
| `--show` | 현재 `policy.md` 출력 (`config`와 함께 사용) |
| `--unset` | 일치하는 프로젝트 오버라이드 제거 (`config --repo`와 함께 사용) |
| `--target-home <path>` | 기본 홈 대신 지정 경로 사용 (격리 테스트용) |
| `--dry-run` | 실제 파일 쓰기/삭제 없이 예정 내역만 출력 |
| `--force` | 설치 시 기존 캐시 덮어쓰기 / 제거 시 캐시까지 삭제 |
| `--skip-t3-sync` | `~/.t3/userdata/providers/antigravity/*/config/skills` 동기화 생략 |
| `--help`, `-h` | 도움말 출력 |

### 설치되는 경로

- `~/.t3-lite-orch/cli/` — 에이전트용 CLI(`sync`, `config`, `verify`, `doctor`). Gate 1 `verify`는 커밋, 스테이징 영역, 작업 트리에서 담당 범위 밖의 변경이나 삭제된 테스트 파일을 찾으면 실패 처리하고, 추가된 테스트 skip/focus 마커를 경고로 보고(`--strict` 시 실패 처리)하며, 메인 에이전트가 `git diff`를 직접 검토할 수정된 테스트 파일 목록과 Gate 2 리뷰 판단을 위한 객관적 `diffStats` 및 `riskSignals`(`ok` 결과나 종료 코드에는 영향을 주지 않는 중립 신호)를 함께 출력합니다. `doctor`는 설치된 CLI·공용 스킬·하네스 마커/복사본 드리프트, 깨진 심볼릭 링크, 비활성 호스트의 잔여 항목까지 진단합니다.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — 단일 원본 (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (30일 TTL), `outcomes.md` (최대 40행)
- 선택한 하네스 진입점 (비파괴 마커 블록 + 스킬 단위 링크/복사, 다른 로컬 스킬 무접촉):
  - `antigravity`: `~/.gemini/GEMINI.md`, `~/.gemini/config/skills/t3-autonomous-orchestrator`, `~/.t3/userdata/providers/antigravity/*/config/skills`
  - `claude`: `~/.claude/CLAUDE.md`, `~/.claude/skills/t3-autonomous-orchestrator`
  - `codex`: `~/.codex/AGENTS.md`, `~/.agents/skills/t3-autonomous-orchestrator`

### 설치와 백업

- 외부 npm 의존성 0개, 개인 데이터·시크릿·로컬 경로 하드코딩 0건
- T3 시크릿 저장소 미접근, `~/.codex/config.toml` 및 `mcp_config.json` 무접촉
- 예기치 않은 심볼릭 링크·타깃 홈 외부 경로 쓰기 차단
- 재설치 시 수정하지 않은 이전 기본 정책 줄은 자동 업그레이드하고 사용자 정의 규칙과 `## Project Overrides`는 보존
- 최초 수정 전 `<file>.t3orch.bak` 원본 백업 불변 보존
- 자체 검증: `npm test` (임시 홈 격리 단위·E2E 테스트, 화살표 UI 및 심볼릭 링크 보안 검증 포함)

</details>

## License

MIT, see [LICENSE](LICENSE).
