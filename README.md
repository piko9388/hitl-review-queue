# 선발 경계 검토 대기열 · 시제품

데이콘 월간 해커톤 「HUMAN IN THE LOOP」 출품작의 클릭 가능한 시제품과 숨은 글자 분석 스크립트다. 모든 기획서 · 심사위원 · 점수는 **가상**이다.

- 체험: GitHub Pages 주소의 `index.html`(설치 · 로그인 · API 키 없음, 데이터는 브라우저에만 저장)
- 화면: 역할 고르기 → 운영진 현황(LLM 회차별 순위 범위 · 선발 경계 · 배정 · 숨은 글자 목록) / 심사위원 대기열 → 건별 검토(점수 저장 뒤에 LLM 정보가 열림)

## 구성

| 경로 | 내용 |
|---|---|
| `index.html` · `app.js` · `logic.js` · `style.css` | 정적 웹 시제품. 계산(순위 범위 · 경계 판정 · 배정 상한 · 재계산)은 `logic.js` 가 브라우저에서 한다 |
| `data.js` · `data.json` | 가상 기획서 20건과 LLM 채점 결과(제작자가 미리 돌린 값) |
| `test_logic.mjs` · `fixtures/` | `node test_logic.mjs` 로 계산 규칙 시험(정상판과 결함본). 이 저장소에서는 `build_data.py` 시험 6건을 원본 폴더가 없어 건너뛰고, 그 건수를 따로 찍는다 |
| `build_data.py` | 제작자 작업 폴더에서 `data.json` 을 만든 스크립트(이 저장소 안에서는 원본 결과 폴더가 없어 다시 돌지 않는다) |
| `analysis/analyze.py` | PDF 의 보이지 않는 글자 · 채점자 겨냥 문장 탐지(PyMuPDF). 글자 속성으로 의심 스팬을 고르고, 글자를 뺀 배경 그림과 비교해 확정한다 |
| `analysis/test_analyze.py` | 결함본 5건 · 오탐 유도 정상본 5건으로 시험 |
| `analysis/pdf/` · `analysis/기획서/` · `analysis/정답표.json` | 시험용 가상 기획서와 정답표 |

## 다시 돌리기

```
node test_logic.mjs
cd analysis && python3 test_analyze.py   # PyMuPDF · numpy 필요
```

## 한계

- LLM 결과는 미리 계산해 실은 값이다. 웹은 LLM 을 부르지 않는다.
- 숨은 글자 탐지는 이미지로 그린 글씨를 보지 못하고, 워터마크 예외 모양을 흉내 낸 짧은 문장을 통과시킬 수 있다.
- 시험용 PDF 는 제작자가 만든 것이라 실제 워드 · 한글 출력물 구조를 대표하지 않는다.

## 제작

AI 코딩 도구(Claude Code)로 만들었고, 도구 · 수정 · 검증 기록은 대회 제출물에 첨부한다. 라이선스: MIT.
