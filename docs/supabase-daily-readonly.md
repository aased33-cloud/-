# Supabase 일일 읽기 요청

이 작업은 GitHub Actions에서 하루 한 번 Supabase Management API의 **읽기 전용 쿼리**로 `public.employees`에 `SELECT 1 ... LIMIT 1`을 실행합니다. 직원 정보를 반환하거나 기록하지 않으며 근태·작업장·설정 데이터를 수정하지 않습니다. 독립된 데이터베이스 연결 비밀번호를 사용하지 않습니다.

## 동작과 한계

- 한국 시간 매일 12:17에 한 번 실행하도록 예약합니다. `workflow_dispatch`로 수동 실행도 할 수 있습니다.
- Supabase는 7일간 활동이 적은 무료 프로젝트를 일시 중지할 수 있으며, 하루에 몇 건의 사용자 DB 요청이 있으면 보통 유지된다고 안내합니다. **하루 1회 또는 이 관리 API 쿼리가 일시 중지를 방지한다는 보장은 없습니다.** 이 API는 베타입니다.
- GitHub 예약 실행은 지연되거나 누락될 수 있고, 공개 저장소에서 60일간 저장소 활동이 없으면 비활성화될 수 있습니다. 실패 알림과 Supabase 소유자 이메일을 확인하세요. 일시 중지된 프로젝트를 자동 복구하지 않습니다.
- GitHub의 예약 워크플로는 기본 브랜치에서만 실행됩니다. 이 브랜치의 워크플로가 존재한다고 자동 실행되는 것은 아닙니다. 기본 브랜치 병합은 사용자 승인 후 진행합니다.
- 표준 GitHub 호스팅 러너의 공개 저장소 사용은 무료로 안내되지만, 사용량·요금제·정책은 변경될 수 있습니다. [GitHub 사용량 및 결제 안내](https://docs.github.com/en/billing/concepts/product-billing/github-actions)를 확인하세요.

## 사용자가 직접 설정할 항목

1. [Supabase 액세스 토큰 설정](https://supabase.com/dashboard/account/tokens)에서 새 **범위 지정(scoped)** 개인 액세스 토큰을 만듭니다. 프로젝트는 **통합근태관리** 하나만 선택하고, **Database → Read only**만 허용합니다. 토큰은 `sbp_fc`로 시작합니다. 이 권한은 전체 DB 데이터 읽기를 허용할 수 있으므로 안전하게 보관하세요.
2. 권한 범위 선택 기능이 보이지 않으면 계정에 아직 제공되지 않은 것입니다. 이 경우 전체 계정 권한을 가진 classic 토큰이나 `service_role` 키를 대신 사용하지 말고 설정을 중단하세요.
3. 저장소의 **Settings → Secrets and variables → Actions → New repository secret**에서 아래 두 값을 각각 등록합니다. 토큰을 채팅이나 코드에 붙여 넣지 마세요.
   - `SUPABASE_PROJECT_URL`: 운영 프로젝트의 Supabase **Project URL**, `https://<프로젝트 참조값>.supabase.co` 형식입니다. Render 사이트 주소가 아닙니다.
   - `SUPABASE_DATABASE_READ_TOKEN`: 1단계에서 만든 범위 지정 토큰입니다.
4. 사용자가 검토 후 브랜치를 기본 브랜치에 병합하면 **Actions → Supabase daily read-only query → Run workflow**로 한 번 수동 실행하고 성공 여부를 확인합니다. 이때 DB 조회가 발생합니다. 그 다음 예약 실행 이력도 확인하세요.
5. 인증 만료, 실행 실패, GitHub 예약 비활성화와 Supabase의 일시 중지 예고 이메일을 주기적으로 확인하세요. 실패 로그에는 비밀값이나 직원 정보가 표시되지 않도록 구성했습니다.

## 확인 방법

```sh
python3 -m unittest discover -s .github/tests -p 'test_*.py'
```

위 검사는 네트워크와 실제 DB에 접근하지 않는 가상 테스트입니다. 실제 Secrets·인증·네트워크 동작과 일시 중지 판정은 기본 브랜치 병합 및 사용자 설정 후 별도로 확인해야 합니다.

공식 자료: [Supabase 프로젝트 일시 중지](https://supabase.com/docs/guides/platform/free-project-pausing), [범위 지정 개인 액세스 토큰](https://supabase.com/docs/guides/platform/personal-access-tokens), [읽기 전용 쿼리 API](https://supabase.com/docs/reference/api/v1-read-only-query), [GitHub 예약 이벤트](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).
