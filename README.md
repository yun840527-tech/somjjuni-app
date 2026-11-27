# 솜이쭈니 (우리집 가족앱)

엄마 · 아빠 · 솜이 · 쭈니를 위한 가족 앱입니다. `index.html` 한 파일로 동작하는 웹 앱이고, 같은 주소를 Android 앱이 그대로 불러와 씁니다.

## 바로 열기

- 웹: <https://yun840527-tech.github.io/somjjuni-app/>
- 관리자 모드: <https://yun840527-tech.github.io/somjjuni-app/admin> (또는 `/?admin=1`, `/#admin`)
- Android: `솜이쭈니.apk` 설치 (앱을 열면 위 주소의 최신 버전을 불러옵니다)

## 들어 있는 것

| 경로 | 내용 |
|---|---|
| `index.html` | 앱 본체 (HTML/CSS/JS 단일 파일, 버전 1.7.1) |
| `stickers/*.webp` | 수채화 화풍 코아 🐶 · 냥이 🐱 스티커 36종 |
| `admin/index.html` | 관리자 모드로 들어가는 짧은 주소 (`../?admin=1` 로 이동) |
| `manifest.webmanifest` | 홈 화면에 앱처럼 설치되게 하는 PWA 설정 |
| `sw.js` | 네트워크 우선 서비스 워커 (Chrome 「설치」 버튼 + 오프라인 사본) |
| `icon-192.png` · `icon-512.png` · `favicon.png` | 코아 아이콘 |
| `.nojekyll` | GitHub Pages가 파일을 그대로 올리도록 하는 표시 파일 |

## 관리자 모드

연결 코드(GitHub 토큰 · 실시간 톡 주소 · Gemini 키)와 기기 주인 변경은 **관리자 모드에서만** 보입니다.
일반 화면에서는 저장된 설정으로 가족 공유 · 가족톡 · AI가 그대로 동작합니다.

- 웹: <https://yun840527-tech.github.io/somjjuni-app/admin> 으로 들어가면 관리자 모드가 켜지고, 설정 화면 위에 `🔧 관리자 모드` 배지와 **관리자 모드 나가기** 버튼이 나옵니다.
- Android 앱(주소창 없음): ⚙️ 설정 맨 아래 **버전 1.7.1** 글자를 5번 빠르게 누르면 관리자 모드가 켜집니다.
- 이 기기 주인(한 명) 바꾸기도 관리자 모드에서만 됩니다.

## 기기 1인 설정

설치 후 처음 열면 **「이 폰은 누구의 폰인가요?」** 에서 한 명을 고릅니다. 그 뒤로는 일반 화면에서 다른 사람으로 바뀌지 않고(내 애칭만 수정 가능), 관리자 모드에서만 다시 고를 수 있습니다.

## 업데이트 방법

앱은 따로 설치하지 않고 이 저장소의 **`gh-pages` 브랜치**에 올라간 파일을 그대로 불러옵니다.
`index.html`이나 스티커를 바꿀 때는 `main`과 `gh-pages` **두 브랜치에 모두** 올려 주세요.

```bash
git checkout main && git add -A && git commit -m "..." && git push origin main
git push origin main:gh-pages      # 실제 배포되는 브랜치
```

이미 설치된 Android 앱도 다음에 열 때 새 버전을 받습니다. (앱 재설치 불필요)

## 개인정보

가족 기록은 각 기기의 브라우저 저장소(localStorage)에 저장되고, 가족 공유를 켜면 사용자가 지정한 비공개 저장소로만 모입니다. 이 저장소에는 토큰이나 열쇠 같은 비밀 값이 들어 있지 않습니다 — GitHub 연결 토큰은 관리자 모드 화면에서 직접 입력하고 기기에만 저장됩니다.
