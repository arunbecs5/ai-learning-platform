const v = (name) => `hsl(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        background: v('background'),
        surface: v('surface'),
        'surface-2': v('surface-2'),
        border: v('border'),
        foreground: v('foreground'),
        muted: v('muted'),
        'muted-foreground': v('muted-foreground'),
        primary: v('primary'),
        'primary-foreground': v('primary-foreground'),
        accent: v('accent'),
        success: v('success'),
        warning: v('warning'),
        danger: v('danger'),
        info: v('info'),
        sidebar: v('sidebar'),
        'sidebar-foreground': v('sidebar-foreground'),
        'sidebar-border': v('sidebar-border'),
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px 0 hsl(var(--shadow) / 0.06), 0 1px 3px 0 hsl(var(--shadow) / 0.05)',
      },
    },
  },
  plugins: [],
};
