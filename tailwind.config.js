/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Hanken Grotesk"',
          '"Noto Sans Devanagari"',
          '"Noto Sans Telugu"',
          'system-ui',
          'sans-serif',
        ],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
      },
      colors: {
        canvas: '#EFF1EC',
        paper: '#FBFCF9',
        rule: '#DCE0D6',
        ruleink: '#C4CBBA',
        ink: {
          DEFAULT: '#2E3A33',
          soft: '#5C6A62',
          faint: '#8A968E',
          invert: '#EFF1EC',
        },
        night: {
          900: '#1C2621',
        },
        lamp: {
          50: '#FBF4E4',
          100: '#F5E6C6',
          300: '#E2BB6D',
          400: '#D7A34A',
          500: '#C58B30',
          600: '#A87124',
          700: '#8A5A1B',
        },
        moss: {
          50: '#EBF2EC',
          100: '#D5E6D9',
          300: '#9BC4A8',
          500: '#5C9A74',
          600: '#47805E',
          700: '#36634A',
        },
        clay: {
          300: '#DCA698',
          500: '#BE6A5A',
          600: '#A35344',
          700: '#843F33',
        },
        iris: {
          500: '#8278A6',
          600: '#6A5F8C',
        },
      },
      boxShadow: {
        panel: '0 1px 2px rgba(46, 58, 51, 0.04)',
      },
      backgroundSize: {
        grid: '30px 30px',
      },
    },
  },
  plugins: [],
};
