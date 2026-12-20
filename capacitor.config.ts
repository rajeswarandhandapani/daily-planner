import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.rajeswarandhandapani.dailyplanner',
  appName: 'Daily Planner',
  webDir: 'dist/daily-planner/browser',
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
