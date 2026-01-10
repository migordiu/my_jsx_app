import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'


export default defineConfig({
  base: '/my_jsx_app/'   // ← trailing slash required
});
