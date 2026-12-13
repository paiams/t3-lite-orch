<div align="center">

# t3-lite-orch

**T3 Code에서 여러 AI 구독을 쓰고, 중단된 작업을 이어 가세요.**

![Node 22+](https://img.shields.io/badge/node-22%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

[T3 Code](https://github.com/pingdotgg/t3code)에서 프로젝트마다 허용할 모델과 한도 소진 시 대체할 대상을 한 번 정해 두세요.<br>
**t3-lite-orch**는 리드가 워커별 추론 강도를 고르고, 작업을 재개할 때 마지막 검증 뒤 무엇이 바뀌었는지 확인하도록 돕습니다.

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
  워커에게 허용한 모델과 한도 소진 시 대체할 수 있는 모델을 프로젝트별로 저장합니다. 리드는 T3가 기록한 사용량과 지원하는 추론 강도를 확인합니다. 지정한 모델을 쓸 수 없으면 전환을 보류하고 이유를 알립니다.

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

### 여러 구독을 쓸 때

[T3 기본 위임](https://t3.codes/docs/subagents)에서는 `@모델`로 워커를 지목하거나 별도 worktree를 사용할 수 있습니다. [프로젝트 설정](https://t3.codes/docs/project-settings)에서는 제공자를 켜고 끌 수 있습니다. 같은 제공자의 여러 계정 중 어떤 모델을 쓸지 매번 지정하고 싶지 않다면 `providerInstanceId/model`을 한 번 저장하세요. 다음 예시의 `one`과 `two`는 가상의 구독 인스턴스입니다.

```sh
node bin/cli.mjs config --repo . --allow "one/model,two/model" --prefer "one/*"
# 한도 소진이나 장애 때 two/model로 워커를 재배정해도 될 때만 지정
node bin/cli.mjs config --repo . --fallback "two/model"
# one의 한도가 소진됐다고 가정하고 남은 후보를 오프라인으로 확인
node bin/cli.mjs config --show --repo . --candidates "two/model,other/model"
```

이 예시에서는 `Within policy`와 `Worker replacements`에 모두 `two/model`만 남습니다. `Fallback`을 저장하기 전에는 대체 후보가 없습니다. `config --show --candidates`는 입력한 ID에 저장된 필터만 적용합니다.

- `Allow`는 워커를 지정한 ID로 한정합니다. 생략하면 기존 정책을 따릅니다. `Fallback`은 자동 선택한 워커가 한도나 장애로 멈췄을 때 쓸 수 있는 대체 대상입니다. 생략하면 사전 승인이 없습니다. 두 항목 모두 정확한 ID만 받습니다. `none`은 해당 동작을 막고 `inherit`는 현재 범위의 설정만 지웁니다.
- `Prefer`는 선호도, `Tight-Quota`는 아껴 쓸 대상, `Avoid`는 자동 선택에서 제외할 대상입니다. 이 세 항목에는 `one/*`, `one/model-*` 같은 패턴도 쓸 수 있습니다. 사용자가 지목한 모델은 고정됩니다. 호스트가 전환을 금지하거나 자료 전달 권한이나 추가 비용이 불분명하면 대체하지 않습니다.
- `--repo`를 생략하면 전역에 적용합니다. 프리셋과 선호도는 Git 루트 경로, 이름 순으로 찾고 연결된 worktree에 해당 설정이 없으면 원본 checkout을 확인합니다. `Allow`와 `Fallback`은 전역·원본·worktree에서 경로와 이름에 일치하는 목록을 항목별로 교차해 적용합니다. 프리셋을 바꿔도 유지할 모델 제한은 `Scope Gate` 문장과 별개로 `--allow`에 지정하세요.
- 정책 파일을 직접 편집할 때 전역 `Allow`와 `Fallback`은 첫 하위 제목 위에 한 번씩만 씁니다. `## Project Overrides` 아래에는 `- my-repo: allow=one/model|two/model, fallback=two/model`처럼 프로젝트마다 한 줄로 적습니다.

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

### 워커 선택과 한도 확인

이후에는 리드가 작업에 맞는 후보와 추론 강도를 고릅니다. 아래는 리드가 선택 근거를 확인하는 예시입니다. `one`과 `two`를 실제 T3 인스턴스와 모델 ID로 바꿔야 추천을 받을 수 있습니다.

```sh
node bin/cli.mjs route --repo . --host codex --candidates "one/model,two/model" --effort medium
node bin/cli.mjs route --repo . --host codex --failed "one/model"
```

`route`는 준비된 로컬 T3 모델과 [사용량 기록](https://t3.codes/docs/usage)을 읽습니다. 현재 호스트, 허용·제외 목록, 지원 옵션, 한도 소진 여부를 검사하고 `target`과 제외 이유를 JSON으로 반환합니다. 후보가 없으면 `target`은 `null`이고 종료 코드는 1입니다. 실제 한도 오류나 장애가 발생하면 `--failed`로 이번 작업에서 실패한 ID를 모두 넘깁니다. 이때는 `Fallback`에 남은 후보만 검토합니다. 지목한 모델에는 `--pin`을 사용하며 임의로 교체하지 않습니다.

일반 작업에서는 `Tight-Quota`를 아껴 둡니다. 대체 시에도 일반 후보를 먼저 보고, 같은 조건에서는 잔여량이 확인된 후보, `Prefer`에 해당하는 후보, 잔여 비율이 큰 후보 순으로 봅니다. 여러 한도가 적용되면 가장 적게 남은 비율을 씁니다. 수치가 없거나 10분이 넘었거나 갱신 시각이 지난 기록은 `unknown`입니다. 연결 방식에 따라 T3가 수치를 제공하지 않을 수 있습니다. 리드는 실제 위임 전에 호스트의 현재 기능, 대화와 사용자 규칙, 자료 전달 권한과 비용을 확인합니다. CLI는 구독 서비스에 직접 접속하거나 워커를 실행하거나 과금을 통제하지 않습니다.

#### CLIProxy 사용량 제공자 연결

모델 요청과 [T3 사용량 허브](https://t3.codes/docs/usage)가 같은 서버의 서로 다른 주소를 쓸 때, `~/.t3-lite-orch/cache/usage-hubs.json`에 확인한 주소 쌍을 저장할 수 있습니다. 왼쪽은 모델 연결 주소, 오른쪽은 T3에 등록한 허브 주소입니다. 주소가 같으면 양쪽에 같은 값을 씁니다. HTTPS 출처만 허용하며 키나 경로를 넣지 마세요.

```json
{ "https://gateway.example": "https://usage.example" }
```

`route`는 허용된 후보의 기본 사용량을 알 수 없을 때만 실행 중인 로컬 T3에서 해당 허브의 최신 기록을 읽습니다. T3 CLI의 `orchestration:read` 권한을 30초 기한으로 발급받아 조회 직후 회수합니다. 허브에 직접 접속하거나 관리 키를 읽지 않습니다. 매핑 파일을 지우면 연결이 꺼집니다. `--target-home`에서는 로컬 서버 조회를 생략합니다.

`source: cliproxy`일 때 `accounts`는 해당 모델을 제공하는 계정의 상태별 수입니다. `basis: best-account`의 `remainingPercent`는 사용 가능한 계정 중 가장 여유 있는 한 계정의 잔여율입니다. 계정별 비율을 합산하지 않습니다. 모든 대상 계정의 소진을 확인해야 후보에서 제외합니다. 자료가 누락되거나 오래됐으면 `unknown`으로 남을 수 있습니다.

### 위임, 중단과 검증

- 실험 결과에 따라 다음 판단이 달라지면 같은 맥락에서 이어 갑니다. 독립된 조사나 겹치지 않는 구현은 인계 비용을 감안해 리드가 자율적으로 나눕니다. 새 근거가 있어야 재시도하며 같은 작업의 위임은 최대 세 번입니다.
- 모델이 하나여도 [워커마다 추론 강도와 맥락](templates/orchestrator-skill/references/routing-guide.md)을 고릅니다. 단순 대조에는 고정 강도를 쓰고, 반복 관찰로 판단이 달라지는 워커나 결과를 종합하는 리드에만 `persistent`를 고려합니다. Codex 전체 대화 분기는 강도도 상속합니다. 다른 강도는 새 맥락에서 지정하고 T3 위임에는 지원되는 옵션과 필요한 근거를 전달합니다.
- **워커가 멈추면** 리드는 기존 실행이 종료됐는지 확인하고 원래 기준 커밋과 담당 경로로 부분 변경을 검사합니다. 검증한 결과를 보존하고, 허용된 대상에 남은 질문과 필요한 근거만 넘깁니다. 대체할 수 없으면 막힌 이유와 재개 지점을 남깁니다.
- **리드가 멈추면** 호스트나 사용자가 재개해야 합니다. [T3의 대화 인계](https://t3.codes/docs/portable-handoffs)에는 긴 기록의 일부나 첨부 파일이 빠질 수 있습니다. 반복 비용이 큰 작업은 도중에 제약, 마지막 검증 결과, 산출물 위치, 남은 질문을 [짧은 진행 기록](templates/orchestrator-skill/references/brief-templates.md#checkpoint)으로 대화에 남깁니다. 재개하면 현재 정책과 실제 변경, 실행 중인 작업을 먼저 대조합니다.
- `verify`는 리뷰 판단에 쓸 근거를 제공합니다. 리뷰 범위에는 기준 커밋 이후의 변경, 스테이징 여부와 관계없이 아직 커밋하지 않은 변경, 관련 미추적 파일이 모두 포함됩니다. 이름만 바꾼 작업은 리뷰가 불필요할 수 있지만, 권한 판정 한 줄을 바꾼 작업은 리뷰가 필요할 수 있습니다. 자세한 기준은 [오케스트레이터 스킬](templates/orchestrator-skill/SKILL.md)을 참고하세요.

### 중단된 작업 이어가기

비용이 큰 Git 작업에서는 리드가 검증한 시점에 짧은 인계문을 저장합니다. 같은 T3 스레드와 체크아웃에서 “중단됐던 작업을 이어서 마무리해 줘”라고 요청하면 리드가 기록과 현재 상태를 대조합니다. 다음 명령은 설치한 CLI로 직접 확인할 때 쓸 수 있습니다.

```sh
echo "Keep existing edits. Parser checks passed. Next check empty input." | node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" checkpoint --repo . --base HEAD --owned src,tests
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" resume --repo .
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" checkpoint --repo . --clear
```

- 첫 기록에는 작업 시작 커밋을 지정하세요. 위 예시는 `HEAD`가 아직 시작 커밋을 가리키는 경우입니다. 이후 저장할 때는 기준과 담당 경로를 그대로 사용합니다. `--ignore`에는 처음부터 있던 무관한 미추적 파일의 정확한 상대 경로만 지정합니다. 이 파일도 덮어쓰기나 삭제 여부를 확인하기 위해 해시 비교에 포함합니다.
- `resume`은 엄격한 범위 검사를 다시 실행합니다. `unchanged`는 비교한 Git 상태와 정책이 일치한다는 뜻입니다. `review`는 브랜치, 커밋, 인덱스, 파일 내용 또는 정책이 달라졌거나 비교가 불완전하다는 뜻입니다. `blocked`는 범위 위반, 테스트 경고, 검증 불가 등을 알립니다. 뒤의 두 상태는 종료 코드 1입니다. 인계문은 과거 기록이며 새 권한을 부여하지 않습니다.
- `~/.t3-lite-orch/handoffs/`에 짧은 일반 텍스트 인계문과 기준·범위·해시를 로컬로 저장합니다. 파일 본문이나 대화 전체를 복사하지 않습니다. 인계문은 UTF-8 기준 8,192바이트 이내로 작성하고 비밀 정보는 넣지 마세요. 일반 제거 후에도 남으므로 작업이 끝나면 `checkpoint --clear`로 해당 기록만 지웁니다.

실제 비용과 재지시 감소 효과, 핵심 정책과 검증만 남긴 C+의 효과는 [비교 실험에서 검증할 가설](https://github.com/paiams/t3-lite-orch/blob/main/docs/decisions/2026-12-12-orchestration.ko.md)입니다.

### CLI 레퍼런스

```sh
node bin/cli.mjs install [options]     # 공용 저장소·정책·선택 하네스 진입점 설치
node bin/cli.mjs config [options]      # 화살표 UI 또는 플래그로 정책/하네스 변경
node bin/cli.mjs doctor                # 공용 저장소·정책·드리프트·하네스 마커·스킬·T3 감지 상태 진단
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync  # policy.md의 Hosts 적용 (POSIX·PowerShell 공용)
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> [--owned <csv>] [--ignore <csv>] [--strict] [--json]
node bin/cli.mjs uninstall [--force]   # 하네스 마커·스킬 제거 (--force 시 캐시와 인계 기록까지 삭제)
```

| 옵션 | 동작 |
|---|---|
| `--repo <root>` | Git 체크아웃 경로 또는 프로젝트 이름(`config` 전용) |
| `--base <ref>` | 비교 기준 Git 리비전 |
| `--owned <csv>` | 쉼표로 구분한 담당 파일 경로 (생략 시 전체 통합 diff 검사) |
| `--ignore <csv>` | 검증에서 제외할 기존 미추적 파일 경로 |
| `--strict` | 테스트 skip/focus 마커 경고가 발견되면 `verify`를 실패 처리 |
| `--json` | 검증 결과를 JSON으로 출력 |
| `--preset <name>` | `lead` \| `balanced` \| `token-saver` \| `quality-first` |
| `--hosts <csv>` | 연결할 하네스 목록 (`antigravity,claude,codex`) 또는 `none` |
| `--allow <csv>` | 워커에 허용할 정확한 인스턴스/모델 ID, `none` 또는 `inherit` |
| `--fallback <csv>` | 한도·장애 시 워커 대체를 사전 승인한 ID, `none` 또는 `inherit` |
| `--candidates <csv>` | `route`의 후보 범위를 제한하거나 `config --show --repo`에서 정책만 점검 |
| `--host <id>` | `route`에 필요한 현재 하네스 ID |
| `--pin <id>` / `--failed <csv>` | 고정한 모델 또는 한도·장애로 중단한 자동 선택 워커들 |
| `--effort <value>` | 모델의 캐시에 명시된 추론 옵션 값 요구 |
| `--thread <id>` | `checkpoint`와 `resume`의 스레드 키. 기본값은 `T3CODE_THREAD_ID` |
| `--clear` | 현재 체크아웃과 스레드의 인계 기록만 삭제 |
| `--prefer <csv>` | 우선 사용할 모델/프로바이더 (예: `codex/*`) |
| `--tight-quota <csv>` | 아껴 쓸 모델/프로바이더 (예: `antigravity/claude-*`) |
| `--avoid <csv>` | 자동 선택에서 제외할 모델/프로바이더 |
| `--interactive` | 대화형 화살표 마법사 강제 실행 |
| `--yes`, `-y` | 대화형 질문 생략하고 기본값/플래그 적용 |
| `--show` | 현재 `policy.md` 출력 (`config`와 함께 사용) |
| `--unset` | 일치하는 프로젝트 오버라이드 제거 (`config --repo`와 함께 사용) |
| `--target-home <path>` | 기본 홈 대신 지정 경로 사용 (격리 테스트용) |
| `--dry-run` | 실제 파일 쓰기/삭제 없이 예정 내역만 출력 |
| `--force` | 설치 시 기존 캐시 덮어쓰기 / 제거 시 캐시와 인계 기록까지 삭제 |
| `--skip-t3-sync` | `~/.t3/userdata/providers/antigravity/*/config/skills` 동기화 생략 |
| `--help`, `-h` | 도움말 출력 |

### 설치되는 경로

- `~/.t3-lite-orch/cli/` — 에이전트용 CLI. Gate 1 `verify`는 담당 범위 밖의 변경이나 테스트 파일 삭제가 있으면 실패합니다. 직접 검토할 테스트 파일을 나열하고 새 skip/focus 마커를 경고합니다(`--strict`에서는 실패). `diffStats`와 `riskSignals`는 `ok`나 종료 코드를 바꾸지 않습니다. 통계 집계가 실패하면 JSON에 `diffStats: null`, `diffStatsError`와 확인된 신호만 표시합니다. `doctor`는 설치된 CLI와 공용 스킬, 하네스 마커와 복사본, 깨진 심볼릭 링크, 비활성 호스트에 남은 항목을 점검합니다.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — 단일 원본 (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (선택적 모델 메모), `outcomes.md` (최대 40행), `usage-hubs.json` (선택적 허브 주소 매핑)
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
