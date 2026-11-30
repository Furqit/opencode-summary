# opencode-summary

Shows a one-line summary of what the agent is doing in the OpenCode session sidebar.

It uses `opencode/big-pickle` by default. It refreshes every 45 seconds while the agent runs and the terminal is focused.

## Install

1. Open `~/.config/opencode/cli.json`.
2. Add the plugin to `plugins`:

```json
{
  "plugins": [
    { "package": "/mnt/work/projects/tools/opencode-summary" }
  ]
}
```

If `plugins` already exists, add the object to the array and leave your other entries alone.

3. Run `/reload` in the TUI.

The path must point to this folder. Update it if you move the project.

## Change the model

Add `options.model` to the plugin entry:

```json
{
  "plugins": [
    {
      "package": "/mnt/work/projects/tools/opencode-summary",
      "options": { "model": "opencode/hy4-flash-free" }
    }
  ]
}
```

It takes `"provider/model"` or `{ "providerID": "...", "id": "...", "variant": "..." }`.
