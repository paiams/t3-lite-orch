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

**t3-lite-orch**는 T3 Code에서 에이전트가 사용자의 구독과 모델 선호도, 분리된 작업 공간, 변경 검증 결과를 활용하도록 돕습니다. 구체적인 해결 방법은 에이전트가 고릅니다.

- **리드 오케스트레이터 중심 조율.**<br>
  리드는 최종 결과와 통합을 책임집니다. 직접 처리하거나, 각 작업에 필요한 맥락과 의존 관계를 보고 병렬로 진행할 일을 나눕니다.

- **연결된 구독 안에서 자동으로 모델 배분.**<br>
  사용자가 지정한 모델과 쿼터·과금 제한을 따릅니다. 모델을 지정했거나 후보가 하나면 성능 비교를 건너뜁니다. 지정한 모델을 사용할 수 없으면 임의로 바꾸지 않고 알립니다.

- **충돌과 이탈을 막는 안전한 병렬 작업.**<br>
  독립된 구현 작업은 담당 파일이 겹치지 않게 나눠 Git worktree로 병렬 실행합니다. 통합 전에 `verify`로 담당 범위 밖 수정이나 테스트 삭제 여부를 자동으로 걸러내고 변경 규모와 위험 신호를 함께 집계합니다.

- **완료 보고 전 간소화된 검증과 독립 리뷰.**<br>
  Gate 1에서 위임한 변경과 통합 diff를 검사합니다. 리드는 테스트 변경을 직접 살피고 관련 테스트를 실행합니다. 독립 리뷰가 필수이거나 새로운 관점이 남은 위험을 줄일 수 있을 때 Gate 2를 진행합니다.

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

- `lead` (기본값) — 작업에 맞게 추론 강도를 조절합니다. 사용자나 프로젝트가 요구한 리뷰는 반드시 진행하고, 그 외에는 diff와 테스트가 다룬 범위를 보고 독립 리뷰의 필요성을 판단합니다. `riskSignals`나 재시도만으로 리뷰가 시작되지는 않습니다.
- `quality-first` — 기본적으로 높은 추론 강도를 쓰고 모든 코드 변경에 독립 T2 리뷰를 진행합니다. `Effort Policy`와 `Gate 2 Review`는 각각 바꿀 수 있습니다.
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

- 워커에게 목표, 작업 범위, 완료 조건을 전달하고 방법은 맡깁니다. 국소적인 오류는 가능하면 직접 고치고, 한 방법이 막히면 접근을 바꾸거나 독립적인 작업을 계속합니다. 같은 작업의 위임은 총 세 번까지 시도합니다.
- 모델이 하나여도 워커별로 추론 강도를 고릅니다. 리드가 `persistent`여도 단순 대조에는 고정 강도를 쓰고, 반복 실험이 필요한 워커에만 Persistent를 고려합니다. Codex에서 전체 대화를 물려받으면 추론 강도도 상속되므로, 강도를 바꾸려면 새 맥락에서 명시적으로 지정해야 합니다. T3 Code의 `delegate_task`는 옵션 지정, 다른 프로바이더 호출, worktree 격리, 백그라운드 실행, 독립 리뷰를 지원합니다.
- 사용자가 알려준 쿼터와 확인 가능한 한도만 참고합니다. CLI가 계정의 잔여량을 자동 조회하지는 않습니다. [라우팅 가이드](templates/orchestrator-skill/references/routing-guide.md)에 따라 필요할 때만 모델을 비교하며, 주기적인 벤치마크 갱신이나 실패 횟수에 따른 자동 강등은 없습니다.
- `verify`는 리뷰 판단에 쓸 근거를 제공합니다. 리뷰 범위에는 기준 커밋 이후의 변경, 스테이징 여부와 관계없이 아직 커밋하지 않은 변경, 관련 미추적 파일이 모두 포함됩니다. 이름만 바꾼 작업은 리뷰가 불필요할 수 있지만, 권한 판정 한 줄을 바꾼 작업은 리뷰가 필요할 수 있습니다. 자세한 기준은 [오케스트레이터 스킬](templates/orchestrator-skill/SKILL.md)을 참고하세요.

여러 구독을 활용하는 이유와 평가 계획은 [t3-lite-orch의 역할과 유지 기준](docs/decisions/2026-12-12-orchestration.ko.md)에 정리했습니다.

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

- `~/.t3-lite-orch/cli/` — 에이전트용 CLI(`sync`, `config`, `verify`, `doctor`). Gate 1 `verify`는 담당 범위 밖의 변경이나 테스트 파일 삭제가 있으면 실패합니다. 직접 검토할 테스트 파일을 나열하고 새 skip/focus 마커를 경고합니다(`--strict`에서는 실패). `diffStats`와 `riskSignals`는 `ok`나 종료 코드를 바꾸지 않습니다. 통계 집계가 실패하면 JSON에 `diffStats: null`, `diffStatsError`와 확인된 신호만 표시합니다. `doctor`는 설치된 CLI와 공용 스킬, 하네스 마커와 복사본, 깨진 심볼릭 링크, 비활성 호스트에 남은 항목을 점검합니다.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — 단일 원본 (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (선택적 모델 메모), `outcomes.md` (최대 40행)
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
