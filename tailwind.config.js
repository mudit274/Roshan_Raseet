/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"DM Sans"',
          '"Noto Sans Devanagari"',
          '"Noto Sans Telugu"',
          'system-ui',
          'sans-serif',
        ],
        display: [
          '"Manrope"',
          '"Noto Sans Devanagari"',
          'system-ui',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'Menlo', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.72rem', { lineHeight: '1rem' }],
      },
      colors: {
        canvas: 'var(--bg)',
        paper: 'var(--card)',
        rule: 'var(--line)',
        ruleink: 'var(--line)',
        ink: {
          DEFAULT: 'var(--text)',
          soft: 'var(--muted)',
          faint: 'var(--muted)',
          invert: '#EEF3E6',
        },
        night: {
          900: '#0E1511',
        },
        lamp: {
          50: 'var(--warn-bg)',
          100: 'var(--warn-bg)',
          300: '#F4A93E',
          400: '#E8962A',
          500: '#E8962A',
          600: 'var(--accent-ink)',
          700: 'var(--accent-ink)',
        },
        moss: {
          50: 'var(--ok-bg)',
          100: 'var(--ok-bg)',
          300: '#4ADE80',
          500: '#22C55E',
          600: 'var(--ok-ink)',
          700: 'var(--ok-ink)',
        },
        clay: {
          300: '#F87171',
          500: '#EF4444',
          600: 'var(--bad-ink)',
          700: 'var(--bad-ink)',
        },
        iris: {
          500: '#8278A6',
          600: '#6A5F8C',
        },
      },
      boxShadow: {
        panel: 'var(--shadow)',
      },
      backgroundSize: {
        grid: '30px 30px',
      },
    },
  },
  plugins: [],
};
