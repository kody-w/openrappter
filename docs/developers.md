# For developers

How OpenRappter is made, and how to add to it. To use it, the [README](../README.md) is enough.

## From source

### Python

```bash
git clone https://github.com/kody-w/openrappter.git
cd openrappter/python
pip install .

# Check status
python3 -m openrappter.cli --status

# List all agents
python3 -m openrappter.cli --list-agents

# Store a memory
python3 -m openrappter.cli --task "remember the deploy command is npm run deploy"

# Run a shell command
python3 -m openrappter.cli --exec Shell "ls"
```

### TypeScript

```bash
cd openrappter/typescript
npm install && npm run build

# Check status
node dist/index.js --status

# Store and recall memory
node dist/index.js "remember that I installed openrappter"
node dist/index.js "recall openrappter"

# Shell command
node dist/index.js "ls"
```

### The Mac app

Or build from source:

```bash
cd macos
./scripts/build-mac-app.sh
./scripts/codesign-mac-app.sh
./scripts/create-dmg.sh
# DMG created at macos/dist/OpenRappter-1.0.0.dmg
```

### Release a new version

```bash
git tag v1.0.1-bar && git push origin v1.0.1-bar
```

This triggers the CI workflow to build a universal binary (Apple Silicon + Intel), package a DMG, and create a GitHub Release.

## Creating Custom Agents — The Single File Agent Pattern

Every agent is a **single file** with metadata defined in native code constructors:

1. **Native metadata** — deterministic contract defined in code (Python dicts / TypeScript objects)
2. **Python/TypeScript code** — deterministic `perform()` implementation

One file = one agent. No YAML, no config files. Metadata lives in the constructor using the language's native data structures.

> 📄 **[Read the Single File Agent Manifesto →](https://kody-w.github.io/rappterhub/single-file-agents.html)**

### Python — `python/openrappter/agents/my_agent.py`

```python
import json
from openrappter.agents.basic_agent import BasicAgent

class MyAgent(BasicAgent):
    def __init__(self):
        self.name = 'MyAgent'
        self.metadata = {
            "name": self.name,
            "description": "What this agent does",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "User input"}
                },
                "required": []
            }
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        query = kwargs.get('query', '')
        return json.dumps({"status": "success", "result": query})
```

### TypeScript — `typescript/src/agents/MyAgent.ts`

```typescript
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

export class MyAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'MyAgent',
      description: 'What this agent does',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'User input' } }, required: [] }
    };
    super('MyAgent', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const query = kwargs.query as string;
    return JSON.stringify({ status: 'success', result: query });
  }
}
```

> Python agents hot-load automatically. TypeScript agents require `npm run build` after creation.

## Data Sloshing

Every agent call is automatically enriched with contextual signals before `perform()` runs:

| Signal | Keys | Description |
|--------|------|-------------|
| **Temporal** | `time_of_day`, `day_of_week`, `is_weekend`, `quarter`, `fiscal` | Time awareness |
| **Query** | `specificity`, `hints`, `word_count`, `is_question` | What the user is asking |
| **Memory** | `message`, `theme`, `relevance` | Relevant past interactions |
| **Behavioral** | `prefers_brief`, `technical_level` | User patterns |
| **Orientation** | `confidence`, `approach`, `response_style` | Synthesized action guidance |
| **Upstream Slush** | `source_agent`, plus agent-declared signals | Live data from the previous agent in a chain |

```python
# Access in perform()
time = self.get_signal('temporal.time_of_day')
confidence = self.get_signal('orientation.confidence')
```

### Data Slush (Agent-to-Agent Signal Pipeline)

Agents can return a `data_slush` field in their output — curated signals extracted from live results. The framework automatically extracts this and makes it available to feed into the next agent's context via `upstream_slush`.

```python
# Agent A returns data_slush in its response
def perform(self, **kwargs):
    weather = fetch_weather("Smyrna GA")
    return json.dumps({
        "status": "success",
        "result": weather,
        "data_slush": {                    # ← curated signal package
            "source_agent": self.name,
            "temp_f": 65,
            "condition": "cloudy",
            "mood": "calm",
        }
    })

# Agent B receives it automatically via upstream_slush
result_b = agent_b.execute(
    query="...",
    upstream_slush=agent_a.last_data_slush  # ← chained in
)
# Inside B's perform(): self.context['upstream_slush'] has A's signals
```

```typescript
// TypeScript — same pattern
const resultA = await agentA.execute({ query: 'Smyrna GA' });
const resultB = await agentB.execute({
  query: '...',
  upstream_slush: agentA.lastDataSlush,  // chained in
});
// Inside B: this.context.upstream_slush has A's signals
```

This enables **LLM-free agent pipelines** — sub-agent chains, cron jobs, and broadcast fallbacks where live context flows between agents without an orchestrator interpreting in between.

## Soul Templates

Prebuilt rappter personas you can summon with one call. Each template defines which agents are included, a system prompt personality, and an emoji.

| Template | Emoji | Category | Personality |
|----------|-------|----------|-------------|
| `assistant` | 🦖 | general | Default — full agent access |
| `coder` | 💻 | development | Senior engineer — writes code, ships PRs |
| `reviewer` | 🔍 | development | Code review specialist — finds bugs |
| `researcher` | 🔬 | research | Searches, reads, synthesizes findings |
| `analyst` | 📊 | research | Turns raw data into insights |
| `ops` | 🛠 | operations | Monitors, heals, deploys, alerts |
| `scheduler` | ⏱ | operations | Automates everything that repeats |
| `narrator` | 🎙 | creative | Voice-first — speaks all responses via TTS |
| `oracle` | 🔮 | creative | Meta-AI that evolves and improves agents |
| `companion` | 💬 | creative | Warm conversational AI that remembers everything |

```bash
# Via gateway RPC
{ "method": "rappter.load-template", "params": { "templateId": "coder" } }
{ "method": "rappter.templates", "params": { "category": "research" } }
```

## Architecture

```
User Input → Agent Registry → Copilot SDK Routing (tool calling)
                                        ↓
                               Data Sloshing (context enrichment)
                                        ↓
                               Agent.perform() executes
                                   ↓           ↓           ↓
                            GitHub Copilot   ~/.openrappter/  data_slush →
                            (cloud AI)       (local data)     next agent
```

```
openrappter/
├── python/
│   ├── openrappter/
│   │   ├── cli.py                  # Entry point & orchestrator
│   │   ├── clawhub.py              # ClawHub compatibility
│   │   ├── rappterhub.py           # RappterHub client
│   │   └── agents/                 # Python agents (*_agent.py)
│   └── pyproject.toml
├── typescript/
│   ├── src/
│   │   ├── index.ts                # Entry point
│   │   └── agents/                 # TypeScript agents (*Agent.ts)
│   ├── package.json
│   └── tsconfig.json
├── docs/                           # GitHub Pages site
└── skills.md                       # For an AI that installs or uses it
```

## RappterHub & ClawHub

```bash
# RappterHub — native agent registry
python3 -m openrappter.cli rappterhub search "git automation"
python3 -m openrappter.cli rappterhub install kody-w/git-helper
python3 -m openrappter.cli rappterhub list

# ClawHub — OpenClaw compatibility
python3 -m openrappter.cli clawhub search "productivity"
python3 -m openrappter.cli clawhub install author/skill-name
python3 -m openrappter.cli clawhub list
```

These two are commands of the Python version.
