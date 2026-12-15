---
name: ppl3-story-card-s3v4
description: >-
  PPL 3 Step 3 (s3v4) Agent-Native 故事卡架构师技能。面向需要把原始构思、聊天记录、旧稿或大纲转化为高质量
  PPL 3 故事卡（兼容下游 slice_story_card.mjs 与 Step 4/5/6A）的任务。采用「原材确定性透视 →
  双向 5 条剧作发动机 No-Go 早停请示 → 半页骨架拍板 → run_workflow 填血＋环内 CLI 自检削脂＋快模无损拆卡编译」
  四阶段状态机，彻底替代单轮大提示词盲写。
---

# `ppl3-story-card-s3v4`：Agent-Native 故事卡编剧室工作流

> **核心原则**：本 Skill 把**确定性计算**（字数统计、引号原话提取、噪音体量预警、跨栏重复检测、皮肉/黑话扫描、锁词守恒、无损拆卡套壳）全部交给同目录确定性脚本 `scripts/s3v4_cli.mjs`，让高智力模型 100% 专注**剧作发动机排雷、人物潜台词与呼吸留白**。

## 一、 渐进按需读取表（严禁一次把全部 references 塞进上下文！）

| 当前阶段 | 必读参考（只读本行） | 禁止此时提前读取 |
| :--- | :--- | :--- |
| **Phase 1：原材透视与 No-Go 早停** | `references/00_bidirectional_nogo_charter.md` | `01_*`、`02_*`、`03_*` |
| **Phase 2：半页骨架立骨与请旨** | **二选一互斥**：中短篇只读 `references/01_short_fiction_craft.md`；连载/VN 只读 `references/02_serial_vn_craft.md` | 另一份体裁参考、`03_*` |
| **Phase 3：按骨填血 + 环内自检** | `references/03_bone_blood_skin_and_subtext.md`（由 `run_workflow` 子代理读） | `00_*`（已在锁定骨架生效） |
| **Phase 4：快模剪辑 + 无损编译** | 无需再读剧作参考；快模型仅读锁定总单 + 短 ID 菜单输出剪辑指针 JSON | 所有剧作参考 |

---

## 二、 四阶段强制状态机（开工第一步立刻调用 `update_steps` 挂起这 4 步）

### Phase 1｜原材确定性透视与双向 No-Go 早停（交互式会话执行，~20–30s）

1. **先跑硬代码 X 光透视，再读原材**（绝不靠裸眼数文件或漏抓原话）：
   ```powershell
   node "<skill_root>/scripts/s3v4_cli.mjs" inspect-raw --files "<file1>,<file2>,..." [--target-cjk <目标字数>] --json
   ```
   - 重点看 JSON 返回的 5 项事实：① `noise_dominance_warnings`（跑偏旧稿体量是否碾压主创笔记）；② `quoted_lines`（全部引号原话与疑似翻译腔/过长硬锁预警）；③ `ban_and_exclusion_cues`（禁用词/排除项线索，提前隔离防粉红大象）；④ `entity_hints`（高频人名与道具）；⑤ `recommended_scene_budget`（按目标篇幅推荐的场数范围）。
2. 读取 `references/00_bidirectional_nogo_charter.md` 与原始文件（按权威层级：**主创当期指令/对话 > 主创大纲/批注 > 跑偏旧稿/第三方初稿**；跑偏旧稿只抽生活细节矿，剥离其跑偏说教壳）。
3. 落盘草稿区 `<work_dir>/00_intake_and_skeleton.md` 的**前半段（Intake 体检区）**：
   - 逐项核定 **`NG-1` 至 `NG-5`** 状态（只允许 `PASS` / `EXEMPT(原因)` / `NO_GO(具体漏洞)`）；
   - 写明 **真源权威排序**、**`已排除走向`**（如排除某旧线/某跑偏风味）、**`合法艺术留白保护清单`**（防止后续误问或误填）。
4. **严格 Early Stop 拒拍闸门**：
   - 只要 `NG-1..5` 中**任意一项为 `NO_GO`**，**立刻停止，拒绝进入骨架与写卡**！用白话（禁提脚本名与内部编号）调用 `ask_question` 向主创呈报具体漏洞与 2–3 个贴合原材底色的具象拍板选项；
   - 除非主创已明确拍板解雷，或主创显式下达免请示代行指令（“去修道，大臣批奏折” → 标记 `PROVISIONAL_OVERRIDE(假设与风险)`），否则严禁越过本闸门。

### Phase 2｜半页骨架立骨与请旨拍板（交互式会话执行，~30s）

1. 按原材体裁**互斥读取** `references/01_short_fiction_craft.md` **或** `references/02_serial_vn_craft.md`（若体裁未明，已在 `NG-2` 早停问清）。
2. 在 `<work_dir>/00_intake_and_skeleton.md` 补全**后半段（~400–600 字半页骨架）**：
   - 底层公理与主体坐标（规则豁免否、痛感在人物内还是读者外、雾感 vs 首遍打穿门槛）；
   - 主/副问题开闭表（或头号阅读引力 Promise 位移）与贯穿器物三阶弧 / 防缺肢校准桩；
   - **锁死总场数的一句话场次骨架表**（每场必具 `场号 | 档位 | 起手态 → 实质变化 → 落点态`，无变化即砍并；标明 `〔硬〕/〔软〕/〔自由〕` 边界）；
   - 拟硬锁原话归位索引（仅摘原材原生金句，严禁大臣代编 `〔硬〕` 台词）。
3. **先自跑确定性校验，再呈主创**：
   ```powershell
   node "<skill_root>/scripts/s3v4_cli.mjs" validate-intake "<work_dir>/00_intake_and_skeleton.md" [--allow-override] --json
   ```
   - 确定 `validate-intake` 除待批准签外无结构错误后，用白话把这张半页《定调去噪 + 场次骨架》通过 `ask_question` 呈交主创点「准」（若为沙盒免请示批测模式 `--allow-override`，记下 `approved_by: emperor_override` 后直通 Phase 3）。
   - 主创点「准」后，将 `00_intake_and_skeleton.md` frontmatter 的 `approval_status` 更新为 `approved_by_emperor` 并重跑 `validate-intake` 确认 `exit=0`。

### Phase 3｜按骨填血 + 环内 CLI 自检削脂（移交 `run_workflow` 自动执行）

> 主创批准半页骨架后，**不再消耗主创脑力**，调用反重力原生 `run_workflow` 运行 `<s3v4_root>/workflows/s3v4_pipeline.py`（也可在单步调试时手动顺次执行同构步骤）：

1. **填血不填皮**：高智力导演代理（`model="pro"` 或 `"inherit"`）只读 `references/03_bone_blood_skin_and_subtext.md` + 锁定骨架 `00_intake_and_skeleton.md` + 必要原材矿脉，写出 `<work_dir>/01_master_plan.md`（零字数上限提示词、零切片路径税、零跨栏复抄）。
2. **环内确定性体检与定点削脂（Tool-in-the-Loop，最多 2 轮）**：
   ```powershell
   node "<skill_root>/scripts/s3v4_cli.mjs" audit-plan "<work_dir>/01_master_plan.md" --intake "<work_dir>/00_intake_and_skeleton.md" [--target-cjk <N>] [--ack <rule>:<reason>] --json
   ```
   - **禁止死后验尸、禁止悄悄调宽脚本红线**：若返回 `blocking` 错误（如跨栏 6-gram/8-gram 重复复读、短篇超厚倒挂、皮肉比喻偷跑、内部黑话泄露、`§1–§6` 粉红大象、锁词漏失、场数漂移），**同一个导演代理立刻对照精确行号用 `edit_file` 定点削脂**，重跑 `audit-plan` 至 `exit=0`；
   - 软提醒（`advisory`）若属有意艺术选择，通过 `--ack <rule-id>:<理由>` 显式登记放行，绝不静默忽略。

### Phase 4｜低随机度分卷剪辑 + 无损编译验真（`run_workflow` 自动收尾）

1. **快模型只出剪辑指针**：轻量快模型（`model="flash_lite"` 或 `"flash"`）按 `target_modes`（`short_single` / `claude_acts` / `gemini_wenwu`）仅输出纯 JSON 剪辑单 `<work_dir>/cut_sheet_<mode>.json`（**严禁重抄或缩写任何分拍正文**）。
2. **硬代码无损编译与双门禁验真**：
   ```powershell
   node "<skill_root>/scripts/s3v4_cli.mjs" compile --master "<work_dir>/01_master_plan.md" --cut-sheet "<work_dir>/cut_sheet_<mode>.json" --out-dir "<work_dir>/compiled_<mode>" [--target-cjk <N>] --json
   ```
   - 自动完成无损切拍重编号、锁词 100% 守恒校验、短 ID 查表展开 `[0槽安全]` 音叉、`【上/中/下段】` 三段壳封装、单行 `§7.4` 代称表生成、`<s4_0_warm_preview.md>` 输出，以及生产 `slice_story_card.mjs --audit-strict` 严格只读兼容审计。
3. **最终交付前人眼抽查**：主控通读生成的 `<s4_0_warm_preview.md>` 确认音叉 100% 体裁纯净无毒，向主创用白话汇报最终产出卡片路径、核心取舍与 `s3v4` 验真结果。
