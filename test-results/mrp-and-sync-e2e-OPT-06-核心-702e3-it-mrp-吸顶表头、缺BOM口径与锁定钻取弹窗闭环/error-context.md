# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: mrp-and-sync-e2e.test.ts >> OPT-06 核心业财链路 E2E 回归 >> 2. 登录后 /cockpit/mrp 吸顶表头、缺BOM口径与锁定钻取弹窗闭环
- Location: tests/playwright/mrp-and-sync-e2e.test.ts:20:3

# Error details

```
Error: browserType.launch: Executable doesn't exist at /home/zhaoyh/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell
╔════════════════════════════════════════════════════════════╗
║ Looks like Playwright was just installed or updated.       ║
║ Please run the following command to download new browsers: ║
║                                                            ║
║     pnpm exec playwright install                           ║
║                                                            ║
║ <3 Playwright Team                                         ║
╚════════════════════════════════════════════════════════════╝
```