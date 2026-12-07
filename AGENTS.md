# t3-lite-orch 저장소 작업 규칙

이 규칙은 `t3-lite-orch` 소스 저장소에서 작업하는 기여자와 에이전트에 적용한다.

## 브랜치와 동기화

- `main`은 통합 브랜치다. 첫 수정 전에 `git fetch origin`으로 기준을 갱신하고 `origin/main`에서 작업 브랜치를 만든다. 같은 목표의 브랜치가 있으면 이어서 쓰고, 아직 공개하지 않은 선행 변경에 의존하면 해당 커밋을 기준으로 삼는다.
- 브랜치는 변경 목적에 따라 `feature/<topic>`(기능), `fix/<topic>`(버그), `chore/<topic>`(문서·유지보수·릴리스)으로 이름을 짓는다. T3가 만든 워커 브랜치는 담당 변경을 검증한 뒤 작업 브랜치로 통합한다.
- 시작 전에 `git status --short --branch`로 기존 변경을 확인한다. 현재 체크아웃에 다른 작업의 변경이 있으면 그대로 두고, 분리가 필요한 작업은 별도 worktree에서 한다. 병렬 워커에는 겹치지 않는 담당 경로와 시작 커밋을 지정한다.
- 깨끗한 로컬 `main`은 `git pull --ff-only`로 갱신한다. 공개한 작업 브랜치에 최신 `main`이 필요하면 `git fetch origin` 후 `git merge origin/main`을 실행하고 다시 검증한다.

## 커밋, push, PR

- 목표 하나를 PR 하나로 낸다. 구현, 테스트, 문서와 같은 목표의 리뷰·CI 수정은 같은 PR에 담는다. 커밋 메시지는 변경 의도를 담은 `<type>: <요약>` 형식을 쓴다.
- 일반 push는 작업 브랜치로 하고 PR의 대상은 `main`으로 지정한다. 첫 push에 `git push -u origin HEAD`로 추적 브랜치를 설정한다. `main` 직접 push와 force-push는 금지한다.
- 에이전트는 사용자가 요청한 범위에서 커밋, push, PR 생성 또는 병합을 수행한다. 위임된 워커의 역할은 담당 변경과 검증 결과를 상위 에이전트에 전달하는 데까지다.
- PR에 변경 이유, 동작 변화, 실행한 검증과 확인하지 못한 항목을 적는다. 필수 CI가 통과하고 조치가 필요한 리뷰가 해소되면 병합 권한을 가진 사람이나 사용자가 병합을 맡긴 에이전트가 merge commit으로 `main`에 병합한다.

## 검증

- 변경 범위와 `git diff --check` 결과를 확인한다. CLI와 설치 동작 변경은 `npm test`로 검증한다. 문서만 수정했으면 내용, 경로, 링크를 확인한다.
- 워커 변경은 해당 worktree에서 `node bin/cli.mjs verify --repo . --base <시작-커밋> --owned <담당-경로-CSV>`로 확인하고, 변경된 테스트의 diff도 직접 검토한다.
- PR의 CI는 Windows·macOS·Linux에서 Node 22와 24로 `npm test`를 실행한다. 로컬 테스트와 GitHub CI 결과는 각각 확인한 범위대로 기록한다.

참고 [Oh My Hermes 브랜치 규칙](https://github.com/rlaope/oh-my-hermes/blob/main/AGENTS.md#git-and-commits) · [PR 단위](https://github.com/rlaope/oh-my-hermes/blob/main/AGENTS.md#delivery-grain)
