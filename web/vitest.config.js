// Vitest 配置:前端测试跑在 jsdom 环境(组件挂载/文档事件),不启动浏览器
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.js'],
    // 组件模板里的 <Transition> 在测试中按普通节点渲染即可
    css: false,
  },
});
