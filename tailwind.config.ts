import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          50: '#f7f7fb',
          100: '#ececf4',
          200: '#d4d6e5',
          300: '#afb5cc',
          400: '#7e89a8',
          500: '#52607e',
          600: '#36435f',
          700: '#223049',
          800: '#131c2e',
          900: '#0b1020'
        },
        ember: {
          400: '#ff8b5e',
          500: '#ff6438',
          600: '#f2461e'
        },
        aqua: {
          400: '#65e6d5',
          500: '#3dbfb0'
        }
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(101, 230, 213, 0.18), 0 28px 80px rgba(0, 0, 0, 0.35)'
      },
      backgroundImage: {
        'mesh-gradient':
          'radial-gradient(circle at top left, rgba(255, 100, 56, 0.28), transparent 30%), radial-gradient(circle at top right, rgba(61, 191, 176, 0.22), transparent 24%), linear-gradient(135deg, #0b1020 0%, #10192d 50%, #0d1324 100%)'
      }
    }
  },
  plugins: []
};

export default config;
