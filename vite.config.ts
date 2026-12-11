/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** 빌드 뒤 sw.js에 화면 조각 목록을 넣는다 (PDF 읽기 조각은 커서 필요할 때만 받음) */
function precacheList() {
  return {
    name: 'matmullim-precache',
    apply: 'build' as const,
    closeBundle() {
      const sw = join('dist', 'sw.js');
      if (!existsSync(sw)) return;
      const files = readdirSync(join('dist', 'assets')).filter((f) => /\.(js|css)$/.test(f) && !/^pdf/.test(f));
      writeFileSync(sw, readFileSync(sw, 'utf8').replace('/*__ASSETS__*/', files.map((f) => JSON.stringify(`assets/${f}`)).join(', ')));
    },
  };
}

// GitHub Pages 배포 시 저장소 이름이 경로가 된다. 로컬에서는 '/'.
export default defineConfig({
  base: process.env.PAGES_BASE ?? '/',
  plugins: [react(), precacheList()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
