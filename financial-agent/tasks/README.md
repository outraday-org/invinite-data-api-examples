# Financial Research Agent tasks

Author tasklists in this project's `tasks/<feature>/` directory. Each tasklist owns a README and numbered implementation specs. Workflow skills live at the Examples repository root.

| Tasklist | Scope | Status |
| --- | --- | --- |
| [Pi Financial Agent](pi-financial-agent/README.md) | Interactive, free-form Pi research with local skills and read-only Data MCP; retires fixed demos | Complete — offline verified; live smoke not run |
| [Pi Research Terminal v1](pi-research-terminal-v1/README.md) | One NVIDIA proxy question, verified terminal output, and a recordable run | Complete |
| [Pi Research Terminal: Microsoft](pi-research-terminal-microsoft/README.md) | Microsoft Intelligent Cloud: as-reported vs. recast FY2024, verified comparison and demo | Complete |
| [Pi Research Terminal: Apple buybacks](pi-research-terminal-apple-buybacks/README.md) | New authorization vs. prior actual repurchases, with two exact SEC sources | Offline verified; live verification blocked |

From the repository root:

```text
/write-tasks financial-agent/tasks/<feature> <goal>
/validate-tasklist financial-agent/tasks/pi-financial-agent
/execute-tasklist financial-agent/tasks/pi-financial-agent
```
