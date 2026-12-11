验证页和看起来像验证页的页面，取自 Windows 发版测试（2026-12-07 至 12-10）的诊断快照，`test_not_a_verification.py` 用。

脱敏：去掉了 IP 地址、Ray ID、参考编号、时间戳、浏览器标识，以及快照工具加的内容安全策略；不收学校登录页，不收只在 Pro 里的出版社的页面。快照去掉了样式和图片地址，下面写明补回了什么。

| 文件 | 来源 | 是什么 | 应认作 |
|---|---|---|---|
| `cloudflare-rate-limited.html` | BMJ（adc.bmj.com 等） | Cloudflare 的请求过多页，30 秒后自己刷新 | 被网站拦截（`publisher_access_blocked`），不是验证 |
| `sciencedirect-cloudflare-block.html` | ScienceDirect（学会期刊） | “There was a problem providing the content you requested”，CPE00002，Cloudflare 1xxx 错误框 | 被网站拦截，不是验证 |
| `cloudflare-504.html` | BMJ | Cloudflare 的 504 页 | 出版社网站出错（`publisher_temporarily_unavailable`），不是验证 |
| `cloudflare-waiting.html` | Elsevier 学会期刊 | Cloudflare 正在验证（“Verification successful” 那段藏着：快照丢了样式，按实际页面补回 `display:none`） | Cloudflare 5 秒盾，等它放行 |
| `cloudflare-passed-waiting.html` | Karger | 验证已通过，网站还没响应（“Verification successful. Waiting for karger.com to respond”） | 继续等页面，不交给用户 |
| `silverchair-validate-user-recaptcha.html` | ASME | Silverchair 的 Validate User，reCAPTCHA 那种（快照去掉的 reCAPTCHA 框按实际页面补回，地址是测试里的假地址） | reCAPTCHA v2 |
| `silverchair-validate-user-digits.html` | Oxford Academic | Silverchair 的 Validate User，数字图片那种（图片和位置按截图补回） | 图片英数字识别 |
