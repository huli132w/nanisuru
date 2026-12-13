import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nanisuru.app',
  appName: 'Nanisuru',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    // Insets (system bars + IME) are handled once in MainActivity.java to prevent double IME padding.
    SystemBars: {
      insetsHandling: 'disable',
    },
  },
};

export default config;
