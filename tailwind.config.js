/** @type {import('tailwindcss').Config} */
// 발표 스크린샷용 정리: 로고 색(남색·파랑·초록) + 카드 의미 색 4개, 글자 크기 4단계
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // 휴대폰·좁은 창(1024px 미만)에서만 덧씌우는 화면 규칙. 데스크톱과 인쇄 화면은 그대로 둔다.
      screens: {
        narrow: { raw: 'screen and (max-width: 1023.98px)' },
        // 그중 손가락으로 쓰는 화면(휴대폰·태블릿 세로). 좁은 PC 창은 빼고 싶을 때
        touch: { raw: 'screen and (max-width: 1023.98px) and (pointer: coarse)' },
      },
      fontFamily: {
        sans: ['"Pretendard Variable"', 'Pretendard', 'system-ui', 'sans-serif'],
        serif: ['"Noto Serif KR"', '"AppleMyungjo"', '"Batang"', 'serif'],
      },
      colors: {
        // 차분한 회색 + 남색 하나. 글자로 쓰는 색은 흰 바탕에서 4.5:1 이상 (ink-3은 흰 바탕 전용)
        ink: { DEFAULT: '#191f28', 2: '#4e5968', 3: '#5b6675' },
        line: { DEFAULT: '#e5e8eb', 2: '#f2f4f6' },
        canvas: '#f2f4f6',
        paper: '#ffffff',
        brand: { navy: '#0b2a5b', 'navy-2': '#163d75', blue: '#1b64da', 'blue-50': '#eef4fd', teal: '#0a6f78', green: '#11703f', 'green-50': '#e8f6ee' },
        sev: { red: '#d22b2b', orange: '#c2410c', gray: '#5b6675', yellow: '#8a6a00' },
      },
      fontSize: {
        // 4단계만: 보조 14 · 본문 17 · 핵심 문장 20 · 화면 제목 30
        help: ['14px', '22px'],
        body: ['17px', '28px'],
        key: ['20px', '30px'],
        title: ['30px', '40px'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(25, 31, 40, 0.06)',
      },
      maxWidth: { page: '1240px' },
    },
  },
  plugins: [],
};
