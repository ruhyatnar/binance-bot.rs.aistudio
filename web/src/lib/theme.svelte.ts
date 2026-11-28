export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'binance-bot-theme';

function detectInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Fallback to light default
  }
  return 'light';
}

export interface ChartThemePalette {
  background: string;
  textColor: string;
  gridColor: string;
  borderColor: string;
  crosshairColor: string;
  upColor: string;
  downColor: string;
  fastEmaColor: string;
  slowEmaColor: string;
  buyLineColor: string;
  sellLineColor: string;
  tpLineColor: string;
  entryLineColor: string;
}

export function getChartThemePalette(mode: ThemeMode): ChartThemePalette {
  if (mode === 'dark') {
    return {
      background: '#182230',
      textColor: '#8FA1B5',
      gridColor: '#202C3D',
      borderColor: '#2A384C',
      crosshairColor: 'rgba(76, 141, 246, 0.40)',
      upColor: '#2FA37C',
      downColor: '#E5534B',
      fastEmaColor: '#4C8DF6',
      slowEmaColor: '#D99B38',
      buyLineColor: '#2FA37C',
      sellLineColor: '#E5534B',
      tpLineColor: '#4C8DF6',
      entryLineColor: '#8FA1B5',
    };
  }
  return {
    background: '#F8FAFC',
    textColor: '#536273',
    gridColor: '#E1E6ED',
    borderColor: '#CFD8E3',
    crosshairColor: 'rgba(26, 86, 168, 0.35)',
    upColor: '#146C43',
    downColor: '#B42318',
    fastEmaColor: '#1A56A8',
    slowEmaColor: '#9A5B06',
    buyLineColor: '#146C43',
    sellLineColor: '#B42318',
    tpLineColor: '#1A56A8',
    entryLineColor: '#536273',
  };
}

class ThemeController {
  current = $state<ThemeMode>(detectInitialTheme());

  constructor() {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', this.current);
    }
  }

  set(mode: ThemeMode) {
    this.current = mode;
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', mode);
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Ignore storage failures
    }
  }

  toggle() {
    this.set(this.current === 'light' ? 'dark' : 'light');
  }
}

export const theme = new ThemeController();
