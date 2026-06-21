# 상담 예약 관리 페이지

학원 상담 예약을 학생용 화면과 관리자 화면으로 나누어 관리하는 간단한 웹앱입니다.

## 실행

Node.js가 설치되어 있다면 아래 명령으로 실행합니다.

```powershell
npm start
```

현재 Codex 앱 번들 Node로 실행하려면 아래 명령을 사용할 수 있습니다.

```powershell
& 'C:\Users\ozil9\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' server.js
```

브라우저에서 `http://localhost:3000`으로 접속합니다.

## 관리자 접속

- 관리자 탭에서 초기 아이디 `master`, 초기 비밀번호 `master1234`로 접속합니다.
- 실제 운영 시에는 서버 실행 전에 환경변수로 바꾸는 것을 권장합니다.

```powershell
$env:ADMIN_ID='원하는아이디'
$env:ADMIN_PASSWORD='원하는비밀번호'
npm start
```

## 주요 기능

- 학생 이름과 휴대폰 번호로 로그인
- 상담 기간, 시작/종료 시간, 예약 단위 설정
- 기본값: 오전 11시부터 오후 5시까지 20분 단위
- 학생 1명당 예약 1개만 가능
- 이미 예약된 시간은 다른 학생이 선택 불가
- 예약 변경 시 기존 예약을 먼저 취소해야 함
- 관리자 전체 예약 조회, 개별 취소, 수동 예약 추가, 전체 삭제
- 데이터는 `data/store.json`에 누적 저장

## 문자/알림톡 안내

현재 버전은 화면 안내와 데이터 저장까지 구현되어 있습니다. 실제 문자나 알림톡 발송은 운영 방식에 따라 아래 중 하나로 붙이면 좋습니다.

- 문자: 카페24 SMS, 네이버 클라우드 SENS, Twilio 같은 SMS API
- 알림톡: 카카오 비즈메시지 공식 딜러사 API
- 간단 운영: 예약 완료 화면 안내 + 관리자가 예약자 목록을 확인 후 일괄 발송

## Render 배포

`render.yaml`이 포함되어 있어 GitHub 저장소를 Render에 연결하면 Blueprint로 배포할 수 있습니다.

1. 이 폴더를 GitHub 저장소에 push합니다.
2. Render Dashboard에서 `New` > `Blueprint`를 선택합니다.
3. GitHub 저장소를 선택하고 `render.yaml`을 사용해 서비스를 생성합니다.
4. `ADMIN_ID`, `ADMIN_PASSWORD` 값은 Render 화면에서 직접 입력합니다.

현재 설정은 예약 데이터를 유지하기 위해 Render Persistent Disk를 사용합니다. Render 요금제에 따라 비용이 발생할 수 있으니, 무료 테스트만 원하면 `render.yaml`에서 `disk`와 `DATA_DIR` 설정을 제거한 뒤 배포하세요. 다만 그 경우 재배포나 재시작 때 예약 데이터가 사라질 수 있습니다.

도메인을 연결하면 학생에게 공유할 최종 주소는 `https://ryumath.kr`입니다. 기존 테스트 주소인 `/Ryu_Math` 경로도 함께 열리도록 유지되어 있습니다.

Render에서 `https://ryumath.kr`을 사용하려면 서비스의 `Custom Domains` 메뉴에 `ryumath.kr`을 추가하고, 도메인 DNS에 Render가 안내하는 레코드를 설정합니다. 루트 도메인에는 DNS 제공업체가 지원하면 `ANAME` 또는 `ALIAS`를 사용하고, 지원하지 않으면 Render의 A 레코드 IP `216.24.57.1`을 사용할 수 있습니다. `www.ryumath.kr`도 쓰려면 `www` CNAME을 Render 주소로 연결합니다.
