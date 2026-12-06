import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['src/components/**', 'node_modules/**'], // เทสต์คอมโพเนนต์ใช้ vitest.components.config.ts
  },
});
