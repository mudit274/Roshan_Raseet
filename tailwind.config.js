/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          cream: '#F5EFE6',
          forest: '#1F3A2E',
          amber: '#E59A2B',
          sand: '#EAE2D6',
        },
      },
    },
  },
  plugins: [],
};
