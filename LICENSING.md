# License and credits

## License

MIT — see [`LICENSE`](LICENSE). Copyright (c) 2026 dsh-prompt-optimize contributors.

## Credits

The approach — a composer-side rewriter that wraps the draft in an XML envelope, forbids the model from acting on the draft, and cleans the usual model wrappers off the result — was informed by [cc-haha](https://github.com/NanmiCoder/cc-haha)'s composer prompt optimizer (cc-haha Community Source License 1.0).

This package contains no cc-haha code and no cc-haha prompt text: the instruction, the envelope helpers, and the output cleaner were written for this project, and the behavior is pinned by `scripts/selftest.mjs`.

## Third-party runtime

None bundled. The plugin calls only public DeepSeek Harness host APIs and ships no runtime dependency, install script, or native module.

---

## 中文摘要

- 许可：**MIT**，见 [`LICENSE`](LICENSE)。
- 致谢：思路参考了 cc-haha 的 composer 提示词优化器（其许可为非开源）；本包**不包含** cc-haha 的代码或提示词原文，指令、信封与清洗逻辑均为本项目独立编写，行为由 `scripts/selftest.mjs` 固定。
- 运行时不捆绑任何第三方依赖。
