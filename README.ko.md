<div align="center">

# t3-lite-orch

**T3 Code에서 Gemini가 지휘하고, Codex 워커들이 구현·검증하는 멀티에이전트 오케스트레이터 설치 키트.**

![Node 20+](https://img.shields.io/badge/node-20%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

**t3-lite-orch**은 [T3 Code](https://github.com/pingdotgg/t3code) 내장 `delegate_task` 위에 얹는 초경량 오케스트레이션 레이어입니다.<br>
평소처럼 메인 스레드(Gemini)에 요청하면, 큰 작업만 Codex 워커들에 병렬 위임하고 증거로 검증합니다.<br>
`config.toml`·MCP 설정·API 키는 아예 건드리지 않으며, 실행 증거 없이 완료라고 말하지 않습니다.

</div>

## Install

```powershell
.\install.ps1          # Windows (macOS/Linux: ./install.sh)
node bin/cli.mjs doctor
```

> 미리보기만 하려면 `node bin/cli.mjs install --dry-run` · 네트워크 호출 없이 1초 안에 끝나며 새 스레드부터 반영됩니다.

<br>

## What you get

- **구독 할당량에 맞춘 3-풀 라우팅.**<br>
  모델명을 고정하지 않고 매 세션 `orchestrator_capabilities`로 활성 모델과 옵션을 실시간 조회합니다.<br>
  기본값은 작성자 환경(**Google AI Pro 1개 + ChatGPT Plus 계정 3개**) 기준입니다 — 대용량 Codex GPT(Pool 1)가 탐색·구현·테스트·기본 리뷰를 맡고, 한도가 빠르게 닳는 Antigravity Claude(Pool 2)는 초고위험·비상 시에만 씁니다.

- **작은 일은 바로, 큰 일만 규율 있게.**<br>
  1~2파일 수정과 단순 질문은 위임 없이 메인이 바로 끝냅니다(**Scope Gate**).<br>
  요구사항이 모호하거나 설계 분기가 큰 작업일 때만 코딩 전 핵심 결정 2~3개를 먼저 합의합니다(**조건부 Entry Gate**).

- **원인 증명과 선별적 Red-Green.**<br>
  버그 수정은 최소 재현과 호출 흐름 추적 없이 패치하지 않고, 같은 수정이 2회 연속 실패하면 전제부터 다시 봅니다.<br>
  버그·보안·파서·설정 병합 로직은 실패 테스트(Red)를 먼저 확인한 뒤 통과(Green)를 검증합니다.

- **증거 없이는 완료하지 않음 (Gate 1~3).**<br>
  워커가 "완료"라고 보고해도 메인이 직접 소유 파일 이탈 diff, 테스트 삭제·완화·skip 여부, 테스트 `exit 0`를 확인합니다.<br>
  중요 변경은 구현 워커와 분리된 Fresh Context 리뷰어(Pool 1 최상위 GPT 기본)의 독립 리뷰를 거칩니다.

- **비파괴 설치 & 100% 오프라인.**<br>
  `~/.gemini/GEMINI.md`의 마커 블록과 `t3-autonomous-orchestrator` 스킬·캐시만 설치하고, T3 Antigravity 경로를 자동 동기화합니다.<br>
  기존 `GEMINI.md` 문장과 최초 원본 백업(`.t3orch.bak`), `~/.codex/config.toml`, MCP 설정은 절대 훼손하지 않습니다.

<br>

## Customize for your setup

이 키트는 **그대로 쓰기보다 본인 구독 조합에 맞게 개조해 쓰는 출발점**입니다.

- **작성자 기본 구성**: Google AI Pro 1개(Gemini 지휘 + Claude 비상 전용) + ChatGPT Plus 3개(Codex 주력 Pool 1)
- **Claude 한도가 넉넉하다면**: `SKILL.md`와 `routing-guide.md`에서 Gate 2 기본 리뷰를 Pool 2(Claude)로 올리면 됩니다.
- **단일 프로바이더만 쓴다면**: `routing-guide.md`에서 사용하는 1개 풀의 경량/표준/최상위 티어 라우팅만 남기세요.
- **프록시·커스텀 모델 접두어를 쓰고 있다면**: `gemini-rule-block.md`와 `routing-guide.md`의 `Hard Deny` 목록에 제외할 접두어(예: 개인 프록시·실험용 모델 prefix)를 추가하거나 허용 규칙에 맞게 조정하세요.
- **응답 언어**: 설치되는 템플릿은 토큰 효율을 위해 영문으로 작성되어 있으며, 에이전트가 **사용자의 언어로 응답하도록(`Reply in the user's language`)** 명시되어 있습니다.
- 템플릿을 수정한 뒤 `node bin/cli.mjs install --force`를 실행하면 로컬 환경에 그대로 재반영됩니다.

<br>

## Details

<details>
<summary><b>Install options & CLI</b></summary>

### OS별 설치
- **Windows (PowerShell 5.1 / 7)**: `.\install.ps1` *(정책 차단 시 `powershell -ExecutionPolicy Bypass -File .\install.ps1`)*
- **macOS / Linux**: `chmod +x install.sh && ./install.sh`
- **직접 실행** (Node.js 20+ 필요):
  ```sh
  node bin/cli.mjs install                 # 설치
  node bin/cli.mjs doctor                  # 마커·스킬·캐시·T3 동기화 상태 진단
  node bin/cli.mjs uninstall               # 마커 블록·오케스트레이터 스킬 제거 (기존 문장·캐시 보존)
  ```

### CLI 옵션
| 옵션 | 동작 |
|---|---|
| `--target-home <path>` | 기본 홈 대신 지정 경로에 설치 (격리 테스트용) |
| `--dry-run` | 실제 파일 쓰기 없이 예정 내역만 출력 |
| `--force` | 설치 시 기존 `orchestrator-cache` 덮어쓰기 / 제거 시 `orchestrator-cache`까지 삭제 |
| `--skip-t3-sync` | T3 Antigravity(`~/.t3/userdata/providers/antigravity/*/config/skills`) 동기화 생략 |
| `--help`, `-h` | 도움말 출력 |

</details>

<details>
<summary><b>Reference (files & safety)</b></summary>

### 설치되는 파일
- `~/.gemini/GEMINI.md` — `<!-- t3-autonomous-orchestrator:start/end -->` 마커 블록만 비파괴 병합
- `~/.gemini/config/skills/t3-autonomous-orchestrator/` — `SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`
- `~/.gemini/orchestrator-cache/` — `models.md` (30일 TTL), `outcomes.md` (최대 40행)
- `~/.t3/userdata/providers/antigravity/*/config/skills` — T3 런타임 경로 발견 시 자동 동기화

### 개조할 때 수정할 파일
| 목적 | 파일 |
|---|---|
| 상시 주입 3-풀 쿼터 경계 · Scope Gate 규칙 | [templates/gemini-rule-block.md](templates/gemini-rule-block.md) |
| 티어 매트릭스 · Gate 2 기본 리뷰 풀 · 페일오버 | [templates/orchestrator-skill/SKILL.md](templates/orchestrator-skill/SKILL.md), [templates/orchestrator-skill/references/routing-guide.md](templates/orchestrator-skill/references/routing-guide.md) |
| 워커 지시서 템플릿 | [templates/orchestrator-skill/references/brief-templates.md](templates/orchestrator-skill/references/brief-templates.md) |
| 모델 우선순위 · 벤치마크 메모 | [templates/orchestrator-cache/models.md](templates/orchestrator-cache/models.md) |

### 안전성 보장 & 테스트
- 개인 데이터·시크릿·로컬 경로 0건, 외부 npm 의존성 0개
- `~/.codex/config.toml` 및 `mcp_config.json` 무접촉
- 최초 수정 전 `.t3orch.bak` 원본 백업 생성(재설치·제거 시 덮어쓰기 금지)
- 자체 검증: `npm test` (격리 임시 홈 기반 단위·E2E 테스트)

</details>

## License

MIT, see [LICENSE](LICENSE).
