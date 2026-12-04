<div align="center">

# t3-lite-orch

**하네스를 바꿔도 재설치 없이 이어지는, T3 Code 네이티브 초경량 멀티에이전트 오케스트레이터.**

![Node 20+](https://img.shields.io/badge/node-20%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

**t3-lite-orch**은 [T3 Code](https://github.com/pingdotgg/t3code) 내장 `delegate_task` 위에 얹는 초경량 오케스트레이션 레이어입니다.<br>
공용 저장소(`~/.t3-lite-orch/`) 하나를 Antigravity(Gemini)·Claude Code·Codex 하네스에 연결해, 메인 모델이 바뀌어도 재설치 없이 그대로 이어집니다.<br>
`~/.codex/config.toml`·MCP 설정·API 키는 건드리지 않고, 사용자가 세팅한 모델을 임의로 배제하지 않으며, 실행 증거 없이 완료라고 말하지 않습니다.

</div>

## Install

```powershell
.\install.ps1          # Windows (macOS/Linux: ./install.sh)
node bin/cli.mjs doctor
```

대화형 터미널에서 설치하면 로컬 T3 Code 캐시(`~/.t3/caches/*.json`, 읽기 전용·시크릿 무접촉)에서 활성 모델 목록을 불러와 **화살표(`↑`/`↓`) · `Space` · `Enter` 선택기**로 바로 설정합니다.
1. **연결할 메인 하네스 선택** (`Antigravity / Gemini`, `Claude Code`, `Codex`)
2. **토큰·검증 프리셋 선택** (`balanced`, `token-saver`, `quality-first`)
3. **아껴 쓸 모델/프로바이더 선택** (`Tight-Quota`, 선택 · 엔터로 건너뛰기)
4. **주력으로 쓸 모델/프로바이더 선택** (`Prefer`, 선택 · 엔터로 건너뛰기)

> 무인 설치 / 미리보기: `node bin/cli.mjs install --yes` · `node bin/cli.mjs install --dry-run`

<br>

## 설치 이후 정책 변경 (재설치 불필요)

모든 토큰·라우팅 설정은 단일 파일 `~/.t3-lite-orch/cache/policy.md`에 저장됩니다.

- **T3 Code 채팅에서 말로 바로 변경**: *"정책 `token-saver`로 바꿔줘"*, *"Codex에서만 오케스트레이터 꺼줘"*, *"오케스트레이터 전부 꺼줘(`Hosts: none`)"*라고 말하면 에이전트가 `policy.md`를 직접 수정하고 즉시 반영합니다.
- 하네스를 바꾸면 에이전트가 `sync`를 실행해 마커와 스킬을 연결하거나 제거합니다. 채팅에서 상태나 모델 평가표를 요청하면 현재 정책, 모델 등급, 최근 실행 결과를 표로 보여 줍니다.
- 프로젝트별 설정은 같은 파일의 `## Project Overrides`에 둡니다(예: `- my-repo: preset=quality-first, prefer=codex/*|antigravity/gemini-*`). Git worktree에 경로나 이름으로 지정한 설정이 있으면 우선 적용하고, 없으면 원본 checkout의 설정을 따릅니다. `config --show --repo <path>`로 적용 결과를 확인할 수 있습니다.
- **CLI로 변경 (화살표 선택기 또는 플래그)**:
  ```sh
  node bin/cli.mjs config                                              # 화살표 선택기로 재설정
  node bin/cli.mjs config --preset token-saver --tight-quota "antigravity/claude-*"
  node bin/cli.mjs config --hosts antigravity                          # Antigravity만 켜기 (Codex 끄기)
  node bin/cli.mjs config --hosts none                                 # 전체 일시정지 (상시 토큰 0)
  node bin/cli.mjs config --show                                       # 현재 정책 확인
  ```

<br>

## What you get

- 같은 프로바이더와 설정으로 처리할 단순 작업은 네이티브 서브에이전트에 맡깁니다. 모델·옵션 지정, 다른 프로바이더 호출, 워크트리 격리, 백그라운드 병렬 실행, 독립 리뷰에는 `delegate_task`를 씁니다.

- **메인 모델·하네스가 바뀌어도 재설치 불필요.**<br>
  스킬과 `policy.md`·`models.md`·`outcomes.md`를 하네스 중립 공용 저장소(`~/.t3-lite-orch/`) 1곳에 둡니다.<br>
  Antigravity(`~/.gemini/GEMINI.md`), Claude Code(`~/.claude/CLAUDE.md`), Codex(`~/.codex/AGENTS.md`, `config.toml` 무접촉) 중 원하는 하네스를 한 번만 연결해 두면, 나중에 더 좋은 메인 모델이 다른 하네스로 나와도 T3 Code에서 메인 스레드만 바꿔 바로 이어 쓸 수 있습니다.

- **임의 배제 없는 모델 자동 평가 & 실전 보정.**<br>
  모델명을 고정하거나 T3 Code에 세팅해 둔 모델을 임의로 차단하지 않습니다. 매 세션 `orchestrator_capabilities`의 모든 활성 모델을 후보로 수용합니다.<br>
  활성 모델들을 `models.md`(30일 TTL)에 역량 티어(`T0` 경량 / `T1` 표준 / `T2` 최상위 / `T3` 메인)로 자동 평가하고, `outcomes.md` 실전 기록(동일 카테고리 3회 실패 시 자동 강등, 쿼터/장애 시 즉시 페일오버)으로 보정합니다. 리더보드 미등재·커스텀·로컬 모델도 배제하지 않고 `T1`에서 시작해 실전 보정합니다.

- **토큰 절약 프리셋 (`balanced`, `token-saver`, `quality-first`).**<br>
  규칙 파일을 직접 뜯지 않고 Scope Gate 범위, 워커 effort 상한, Gate 2 리뷰 강도를 제어합니다.<br>
  T3 목록에서 고른 `Prefer` / `Tight-Quota` / `Avoid` 패턴과 함께 동작합니다.

- **원인 증명, 선별적 Red-Green & 증거 기반 Gate 1~3.**<br>
  `ROLE: debug` 워커는 버그를 최소 입력으로 재현하고 호출 경로를 추적한 뒤 가설을 하나씩 검증합니다. 가설이 두 번 빗나가면 `BLOCKED`로 보고합니다.<br>
  워커 보고를 맹신하지 않고 메인이 소유 파일 이탈 diff, 테스트 삭제·완화·skip 여부, 테스트 `exit 0`를 직접 검증한 뒤 Fresh Context `T2` 독립 리뷰어(가용 시 다른 모델 패밀리 우선)를 거칩니다.

- **비파괴 설치 & 100% 오프라인.**<br>
  기존 `GEMINI.md` / `CLAUDE.md` / `AGENTS.md` 문장과 최초 원본 백업(`.t3orch.bak`)을 보존합니다.<br>
  `~/.codex/config.toml` 및 MCP 설정은 절대 건드리지 않습니다.

<br>

## Details

<details>
<summary><b>CLI 레퍼런스</b></summary>

### 커맨드
```sh
node bin/cli.mjs install [options]     # 공용 저장소·정책·선택 하네스 진입점 설치
node bin/cli.mjs config [options]      # 화살표 UI 또는 플래그로 정책/하네스 변경
node bin/cli.mjs doctor                # 공용 저장소·정책·하네스 마커·스킬·T3 감지 상태 진단
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync  # policy.md의 Hosts 적용 (POSIX·PowerShell 공용)
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv> [--json]
node bin/cli.mjs uninstall [--force]   # 하네스 마커·스킬 제거 (--force 시 ~/.t3-lite-orch 캐시까지 삭제)
```

### 옵션
| 옵션 | 동작 |
|---|---|
| `--repo <root>` | 검증할 저장소 경로 (`config --show`와 함께 쓰면 프로젝트별 적용 정책 출력) |
| `--base <ref>` | 비교 기준 Git 리비전 |
| `--owned <csv>` | 쉼표로 구분한 담당 파일 경로 |
| `--json` | 검증 결과를 JSON으로 출력 |
| `--preset <name>` | `balanced` \| `token-saver` \| `quality-first` |
| `--hosts <csv>` | 연결할 하네스 목록 (`antigravity,claude,codex`) |
| `--prefer <csv>` | 우선 사용할 모델/프로바이더 (예: `codex/*`) |
| `--tight-quota <csv>` | 아껴 쓸 모델/프로바이더 (예: `antigravity/claude-*`) |
| `--avoid <csv>` | 자동 선택에서 제외할 모델/프로바이더 |
| `--interactive` | 대화형 화살표 마법사 강제 실행 |
| `--yes`, `-y` | 대화형 질문 생략하고 기본값/플래그 적용 |
| `--show` | 현재 `policy.md` 출력 (`config`와 함께 사용) |
| `--target-home <path>` | 기본 홈 대신 지정 경로 사용 (격리 테스트용) |
| `--dry-run` | 실제 파일 쓰기/삭제 없이 예정 내역만 출력 |
| `--force` | 설치 시 기존 캐시 덮어쓰기 / 제거 시 캐시까지 삭제 |
| `--skip-t3-sync` | `~/.t3/userdata/providers/antigravity/*/config/skills` 동기화 생략 |
| `--help`, `-h` | 도움말 출력 |

</details>

<details>
<summary><b>설치 구조 & 안전성 보장</b></summary>

### 설치되는 경로
- `~/.t3-lite-orch/cli/` — 에이전트용 독립 실행 CLI(`sync`, `config --show --repo`, `verify`). Gate 1 `verify`는 커밋·스테이징·작업 트리를 통틀어 담당 범위 이탈 파일과 삭제된 테스트 파일을 결정적으로 차단하고, 수정된 테스트 파일 목록을 뽑아 메인이 `git diff`를 직접 리뷰하도록 안내합니다.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — 단일 원본 (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (30일 TTL), `outcomes.md` (최대 40행)
- 선택한 하네스 진입점 (비파괴 마커 블록 + 스킬 단위 링크/복사, 다른 로컬 스킬 무접촉):
  - `antigravity`: `~/.gemini/GEMINI.md`, `~/.gemini/config/skills/t3-autonomous-orchestrator`, `~/.t3/userdata/providers/antigravity/*/config/skills`
  - `claude`: `~/.claude/CLAUDE.md`, `~/.claude/skills/t3-autonomous-orchestrator`
  - `codex`: `~/.codex/AGENTS.md`, `~/.agents/skills/t3-autonomous-orchestrator`

### 안전성 보장 & 테스트
- 외부 npm 의존성 0개, 개인 데이터·시크릿·로컬 경로 하드코딩 0건
- T3 시크릿 저장소 미접근, `~/.codex/config.toml` 및 `mcp_config.json` 무접촉
- 예기치 않은 심볼릭 링크·타깃 홈 외부 경로 쓰기 차단
- 최초 수정 전 `<file>.t3orch.bak` 원본 백업 불변 보존
- 자체 검증: `npm test` (임시 홈 격리 단위·E2E 테스트, 화살표 UI 및 심볼릭 링크 보안 검증 포함)

</details>

## License

MIT, see [LICENSE](LICENSE).
