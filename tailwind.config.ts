import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          DEFAULT: '#0B0B0D',
          card: '#131316',
          elevated: '#1A1A1F',
          hover: '#222228',
        },
        ivory: {
          DEFAULT: '#F4F2EC',
          muted: '#A6A29A',
          dim: '#6E6B64',
        },
        amber: {
          warm: '#F59E0B',
          deep: '#D97706',
        },
        status: {
          emerald: '#34D399',
          ochre: '#FBBF24',
          rose: '#FB7185',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        serif: ['var(--font-serif)', 'Georgia', 'serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
      borderColor: {
        hairline: 'rgba(255, 255, 255, 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
