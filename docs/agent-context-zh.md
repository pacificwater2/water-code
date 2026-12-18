# Water Code 如何管理长会话

假设你让 Water Code 查一次构建失败。第一次工具调用读回一大段日志，真正的错误在末尾。接着你让它修改配置。前一版每轮都重发完整记录。现在，本地会话保留原文，Anthropic 请求按预算选取消息，超长的最新工具结果同时保留开头和末尾。

这项改动解决的是请求大小问题。它不会自动总结历史，也无法保证模型记住已移出窗口的要求。把需要跨轮保留的项目约定写进 `WATER.md`，临时任务的关键限制在继续工作时可以重申。

## 1. 一轮请求怎样组成

| 内容 | 进入模型请求的条件 | 代码入口 |
| --- | --- | --- |
| 项目约定 | 按顺序选首个非空文件，最多 4,000 个字符 | [project-instructions.js](../src/core/project-instructions.js) |
| 技能 | 未激活的目录技能提供简短索引，显式激活的技能提供正文 | [system-prompt.js](../src/core/system-prompt.js) |
| 工具 | Anthropic 通过原生定义接收工具，JSON 协议仍用提示词列表 | [anthropic-provider.js](../src/provider/anthropic-provider.js) |
| 历史 | 从当前请求向前选择可容纳的消息 | [message-window.js](../src/provider/message-window.js) |
| 本地记录 | 保留完整的工具调用、结果和最终回答 | [agent-loop.js](../src/core/agent-loop.js) |

[Anthropic 关于会话与执行环境的设计说明](https://www.anthropic.com/research/managed-agents)将持久记录和运行时决策分开。[OpenAI 对 Codex 运行时的介绍](https://developers.openai.com/blog/codex-as-a-platform)也把上下文维护、工具调用和审批放在同一条执行路径中。Water Code 在现有循环中保留工具审批，把消息选择放进具体的模型适配器。这样，离线 planner 仍能看到完整的工具结果。

## 2. 超出预算时，哪些内容留下来

`WATER_CODE_MESSAGE_CHARS` 默认值为 96000，最小值为 1024。它计算序列化后 `messages` 数组的 JavaScript 字符串长度，单位是 UTF-16 码元。换行、引号转义以及工具输入也占空间。系统提示、工具定义和模型输出另计。该值不能直接换算成 token 数或费用。

1. 保留当前用户请求全文。
2. 从最近一次工具调用向前选取连续的调用与结果。每对消息一起进出窗口，保留原来的调用 ID 和错误标记。这符合 [Claude 工具结果顺序要求](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)。
3. 如果最近一对也放不下，只缩短结果正文，中间插入明确标记。用户请求和工具参数始终保持完整。连这些内容都放不下时，适配器会在发请求前报错。
4. 当前轮完整放入后，再按从新到旧的顺序加入完整的历史轮次。遇到放不下的轮次就停止。最近一次历史轮次很大时，即使上一条回答很短，也可能一起被省略。

发生裁剪时，模型会得到提示，`--json --stream` 会发出 `context.trimmed` 事件。查看 `omittedMessages`、`shortenedToolResult` 和 `messageChars` 可以区分省略旧消息和缩短最新结果。需要日志中段时，让模型使用 `read_file` 的 `start`、`lines` 重新读取。原始会话保存在 `.water-code/sessions/`，裁剪不会清除磁盘上的敏感信息。

## 3. 项目如何复用已有约定

在当前项目根目录依次查找 `WATER.md`、`.water-code/WATER.md`、`AGENTS.md`。通过 `/instructions` 查看实际来源。这里只支持根目录回退，未实现 [AGENTS.md](https://agents.md/) 的嵌套目录规则。已有 `AGENTS.md` 的项目可以直接启动。执行 `--init` 生成的 `WATER.md` 会取得优先权。

参考 [Agent Skills 文件规范](https://agentskills.io/specification) 和 [Codex 的技能发现方式](https://developers.openai.com/codex/skills)，在 `.agents/skills/check-build/SKILL.md` 中可以写入以下内容。

```markdown
---
name: check-build
description: 构建失败时定位第一个报错，并验证最小修改。
---

读取项目声明的构建脚本，复现失败。
记录第一个报错的位置，修改后重跑同一条命令。
报告命令、退出状态和未验证的部分。
```

- 同名时依次优先使用 `.water-code/skills/<name>.md` 或 `.txt`、`.water-code/skills/<name>/SKILL.md`、`.agents/skills/<name>/SKILL.md`。只扫描项目根下这两处目录。
- 目录技能需要与目录同名的 `name`、单行 `description` 和非空正文。名称由小写英文字母、数字和分隔用的单个连字符组成，最长 64 个字符。头部只解析简单单行字段，复杂 YAML、自动运行脚本和 `allowed-tools` 授权均不支持。
- 运行时在本地读取技能文件。默认只给模型列出前 32 个未激活的目录技能，每条描述最多 240 个字符。模型可以用 `read_file` 查阅正文。显式执行 `/skill check-build` 后，正文随系统提示发送。目录技能正文保留原样，旧式单文件技能继续支持模板变量。
- `/skills` 查看完整列表，`/refresh-skills` 重新扫描，`/skill none` 取消显式激活。取消后目录技能仍可被发现。

## 4. 怎样验证行为

[Anthropic 的智能体评测指南](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)建议检查任务结束后的环境状态。这里用固定的模拟响应驱动真实运行时，再检查请求、会话和文件。运行以下命令无需 API 密钥。

```bash
node --test test/agent-context.test.js test/anthropic-provider.test.js
npm run verify -- --bridge
npm run ship-check
```

例如，测试给模型写权限，再让它返回一个描述写文件操作的 JSON 示例。只有文件原文保持不变且回答仍是示例，测试才通过。另一个测试让模型真的发出原生写入调用，再检查只读模式是否拒绝写入并把错误返回给模型。

这些测试验证协议与运行时行为。要评估真实模型的任务成功率，需要另行记录模型版本、任务集、重复次数、实际用量和最终代码检查结果。也要关注裁剪是否增加了重复读取次数，再决定是否调整默认预算。

请只在信任的项目里启动 Water Code。启动时项目 JavaScript 插件和本地 MCP 配置可以执行代码。工具权限模式约束已注册工具的调用，无法隔离项目启动代码。
